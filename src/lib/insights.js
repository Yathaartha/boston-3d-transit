// What the map can color vehicles by besides their line: how full they are (the MBTA reports
// it per bus, and per car on the newer trains) and how late they run (Commuter Rail and ferries
// have timetables; the subway runs by headway, buses' timetables are left out: ~20k predictions).
// Also the service alerts drawn on the map (suspensions, shuttles, closures).
import { MBTA_API, GROUPS } from '../config';
import { getJson } from './mbta';

export const COLOR_MODES = [
  ['line', 'Line'],
  ['crowding', 'Crowding'],
  ['delay', 'Delay'],
];

// Crowding levels, least to most.
export const CROWD = [
  { key: 'many', label: 'Many seats', color: '#22a55b' },
  { key: 'few', label: 'Few seats', color: '#e8b923' },
  { key: 'standing', label: 'Standing room', color: '#ee7d22' },
  { key: 'full', label: 'Full', color: '#d7263d' },
];
export const NO_DATA_COLOR = '#9aa3ad';
const CROWD_BY_STATUS = {
  MANY_SEATS_AVAILABLE: 0,
  FEW_SEATS_AVAILABLE: 1,
  STANDING_ROOM_ONLY: 2,
  CRUSHED_STANDING_ROOM_ONLY: 3,
  FULL: 3,
  NOT_ACCEPTING_PASSENGERS: 3,
};

// A level 0-3 from a status string and/or a percentage of capacity, or null.
export function crowdLevel(status, percent) {
  if (percent != null && Number.isFinite(percent)) return percent < 25 ? 0 : percent < 50 ? 1 : percent < 85 ? 2 : 3;
  const l = CROWD_BY_STATUS[status];
  return l == null ? null : l;
}

// Delay classes (seconds late; negative = early).
export const DELAY = [
  { label: 'Early', color: '#2f7fe0', max: -90 },
  { label: 'On time', color: '#22a55b', max: 90 },
  { label: '2–5 min late', color: '#e8b923', max: 300 },
  { label: '5–10 min late', color: '#ee7d22', max: 600 },
  { label: '10+ min late', color: '#d7263d', max: Infinity },
];
export const delayClass = (sec) => DELAY.find((d) => sec <= d.max);
export const delayText = (sec) => {
  if (sec == null) return null;
  const min = Math.round(Math.abs(sec) / 60);
  if (Math.abs(sec) < 90) return 'On time';
  return sec < 0 ? `${min} min early` : `${min} min late`;
};

const TIMETABLED = GROUPS.filter((g) => g.mode === 'commuter' || g.mode === 'ferry').flatMap((g) => g.routes);

// Map vehicleId -> seconds late at its next stop (prediction minus timetable).
export async function fetchDelays(signal) {
  const json = await getJson(
    `${MBTA_API}/predictions?${new URLSearchParams({
      'filter[route]': TIMETABLED.join(','),
      include: 'schedule',
      'fields[prediction]': 'arrival_time,departure_time,stop_sequence',
      'fields[schedule]': 'arrival_time,departure_time',
    })}`,
    { signal, what: 'delays' },
  );
  const schedules = new Map((json.included || []).filter((r) => r.type === 'schedule').map((r) => [r.id, r.attributes]));
  const best = new Map(); // vehicleId -> { seq, sec }
  for (const p of json.data) {
    const vid = p.relationships?.vehicle?.data?.id;
    const sid = p.relationships?.schedule?.data?.id;
    if (!vid || !sid) continue;
    const s = schedules.get(sid);
    const pt = Date.parse(p.attributes.departure_time || p.attributes.arrival_time || '');
    const st = Date.parse(s?.departure_time || s?.arrival_time || '');
    if (!Number.isFinite(pt) || !Number.isFinite(st)) continue;
    const seq = p.attributes.stop_sequence ?? 1e9;
    const cur = best.get(vid);
    if (!cur || seq < cur.seq) best.set(vid, { seq, sec: (pt - st) / 1000 }); // the next stop
  }
  return new Map([...best].map(([k, v]) => [k, v.sec]));
}

// Alerts that change service on the rail, light rail, Commuter Rail and ferry lines now:
// [{ id, effect, header, severity, routes: [routeId], stops: [stopId] }].
const ON_MAP = new Set(['SUSPENSION', 'SHUTTLE', 'STATION_CLOSURE', 'STOP_CLOSURE', 'DETOUR', 'SERVICE_CHANGE', 'DELAY', 'CANCELLATION']);
export async function fetchLineAlerts(signal) {
  const json = await getJson(
    `${MBTA_API}/alerts?${new URLSearchParams({ 'filter[route_type]': '0,1,2,4', 'filter[datetime]': 'NOW' })}`,
    { signal, what: 'alerts' },
  );
  return json.data
    .filter((a) => ON_MAP.has(a.attributes.effect))
    .map((a) => {
      const ents = a.attributes.informed_entity || [];
      return {
        id: a.id,
        effect: a.attributes.effect,
        header: a.attributes.short_header || a.attributes.header,
        severity: a.attributes.severity ?? 0,
        routes: [...new Set(ents.map((e) => e.route).filter(Boolean))],
        stops: [...new Set(ents.map((e) => e.stop).filter(Boolean))],
      };
    })
    .sort((x, y) => y.severity - x.severity);
}
