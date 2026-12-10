import { useEffect, useMemo, useState } from 'react';
import { trainOf, paintFor, carsText, GENERATION } from '../lib/fleet';
import { groupArrivals } from '../hooks/useStationPredictions';
import { GROUP_BY_ID, groupLabel, routeName, vehicleNoun } from '../config';

const clock = (ms) =>
  new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

const EFFECT = {
  SUSPENSION: 'Suspended',
  SHUTTLE: 'Shuttle buses',
  STATION_CLOSURE: 'Closure',
  STOP_CLOSURE: 'Closure',
  DETOUR: 'Detour',
  SERVICE_CHANGE: 'Service change',
  DELAY: 'Delays',
};

function eta(ms, now) {
  const min = Math.round((ms - now) / 60000);
  if (min <= 0) return 'Now';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

// Side panel for the selected station: the lines it serves and the next trains on each line
// and direction, with arrival times. Click a train to select it on the map.
export default function StationPanel({ station, arrivals, vehicles, enabled, onSelectTrain, onClose }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);

  const byId = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const groups = groupArrivals(arrivals.list, enabled, now);
  const lines = station.groups.filter((g) => enabled.has(g));
  const noun = station.bus ? 'bus' : 'train';

  return (
    <aside className="train-panel station-panel" style={{ '--c': GROUP_BY_ID[lines[0] || station.groups[0]]?.color }}>
      <header>
        <div>
          <h2>{station.name}</h2>
          <p className="lines">
            {station.groups.map((g) => (
              <span key={g} style={{ '--lc': GROUP_BY_ID[g].color }}>{groupLabel(g)}</span>
            ))}
          </p>
        </div>
        <button className="close" onClick={onClose} aria-label="Close">×</button>
      </header>

      {arrivals.alerts.length > 0 && (
        <ul className="alerts">
          {arrivals.alerts.map((a) => (
            <li key={a.id}>
              <b>{EFFECT[a.effect] || 'Alert'}</b>
              {a.header}
            </li>
          ))}
        </ul>
      )}

      {arrivals.list && lines.some((g) => !groups.some((x) => x.group === g)) && (
        <p className="no-trains">
          {lines
            .filter((g) => !groups.some((x) => x.group === g))
            .map((g) => (g === 'Bus' ? 'No buses predicted here right now.'
              : g === 'Ferry' ? 'No ferries predicted here right now.'
              : `No ${groupLabel(g)} ${g === 'Silver' ? 'buses' : 'trains'} predicted here right now.`))
            .join(' ')}
        </p>
      )}

      {groups.length ? (
        <div className="arrivals">
          {groups.map((g) => {
            const color = paintFor(g.routeId);
            const heads = [...new Set(g.trains.map((p) => p.headsign).filter(Boolean))];
            return (
              <section key={g.key} style={{ '--c': color }}>
                <h3>
                  <i />
                  {routeName(g.routeId)}
                  {heads.length > 0 && <span> to {heads.join(' / ')}</span>}
                </h3>
                <ol>
                  {g.trains.map((p) => {
                    const v = p.vehicleId ? byId.get(p.vehicleId) : null;
                    const t = v ? trainOf(v) : null;
                    const atPlatform = v && v.stopId === p.stopId;
                    const state = atPlatform && v.status === 'STOPPED_AT' ? 'Boarding'
                      : atPlatform && v.status === 'INCOMING_AT' ? 'Arriving'
                        : p.status;
                    return (
                      <li key={p.id}>
                        <button disabled={!v} onClick={() => v && onSelectTrain(v.id)} title={v ? `Show this ${noun}` : `${noun === 'bus' ? 'Bus' : 'Train'} not on the map yet`}>
                          <span className="who">
                            <strong>{p.headsign || routeName(p.routeId)}</strong>
                            <small>
                              {v ? <>{vehicleNoun(v.routeId)} {v.label}</> : 'Not tracked yet'}
                              {t?.gen && <b style={{ background: GENERATION[t.gen].color }}>{GENERATION[t.gen].label}</b>}
                              {t && t.unit !== 'bus' && <> · {carsText(t)}</>}
                              {state && <> · {state}</>}
                            </small>
                          </span>
                          <span className="time">
                            <b>{state === 'Boarding' ? 'Boarding' : eta(p.time, now)}</b>
                            <small>{clock(p.time)}</small>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })}
        </div>
      ) : (
        <p className="empty">
          {arrivals.loading ? 'Loading arrivals…' : arrivals.error ? 'Couldn’t load predictions.' : `No upcoming ${station.bus ? 'buses' : station.groups.every((g) => g === 'Ferry') ? 'boats' : 'trains'} predicted right now.`}
        </p>
      )}

      <p className="foot">Times are MBTA predictions and update every 20 seconds. Click a {noun} to follow its trip.</p>
    </aside>
  );
}
