import { MBTA_API, ALL_ROUTES, GROUPS, ROUTE_TO_GROUP } from '../config';
import { decodePolyline } from './polyline';

// Query string. No API key: the proxy adds it (see config.js).
const params = (obj) => new URLSearchParams(obj);

// Data that changes rarely (routes, shapes, stops): kept in the browser's Cache Storage for a
// day, so a reload doesn't download ~5 MB again. A failed request falls back to an older copy.
const STATIC_CACHE = 'mbta-static-v1';
const DAY_MS = 24 * 3600 * 1000;
export async function getJson(url, { maxAge = 0, signal, what = 'request' } = {}) {
  const cache = maxAge && typeof caches !== 'undefined' ? await caches.open(STATIC_CACHE).catch(() => null) : null;
  const hit = cache ? await cache.match(url).catch(() => null) : null;
  if (hit && Date.now() - Number(hit.headers.get('x-saved') || 0) < maxAge) return hit.json();
  let res;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if (hit && err.name !== 'AbortError') return hit.json(); // offline: yesterday's copy
    throw err;
  }
  if (!res.ok) {
    if (hit) return hit.json();
    throw new Error(`${what} failed: ${res.status}`);
  }
  const text = await res.text();
  cache?.put(url, new Response(text, { headers: { 'content-type': 'application/json', 'x-saved': String(Date.now()) } })).catch(() => {});
  return JSON.parse(text);
}

// Server-sent events endpoint: pushes reset/add/update/remove events for vehicles.
export function vehiclesStreamUrl() {
  return `${MBTA_API}/vehicles?${params({ 'filter[route]': ALL_ROUTES.join(',') })}`;
}
// Every bus (route type 3), Silver Line included: a second stream.
export function busStreamUrl() {
  return `${MBTA_API}/vehicles?${params({ 'filter[route_type]': '3' })}`;
}

// Every bus route: [{ id, short: '39', long }].
export async function fetchBusRoutes() {
  const json = await getJson(`${MBTA_API}/routes?${params({ 'filter[type]': '3', 'fields[route]': 'short_name,long_name' })}`, { maxAge: DAY_MS, what: 'bus routes' });
  return json.data.map((r) => ({ id: r.id, short: r.attributes.short_name, long: r.attributes.long_name }));
}

// Shapes for many bus routes at once (batches of 40 routes): Map routeId -> [{ directionId,
// coords }]. Bus routes have no canonical patterns: per route and direction, the most typical
// patterns (typicality 1, else the lowest there is).
export async function fetchBusShapes(routeIds, batch = 40) {
  const out = new Map();
  const chunks = [];
  for (let i = 0; i < routeIds.length; i += batch) chunks.push(routeIds.slice(i, i + batch));
  await Promise.all(chunks.map(async (ids) => {
    const json = await getJson(
      `${MBTA_API}/route_patterns?${params({
        'filter[route]': ids.join(','),
        include: 'representative_trip.shape',
        'fields[route_pattern]': 'direction_id,typicality',
        'fields[trip]': 'shape',
        'fields[shape]': 'polyline',
      })}`,
      { maxAge: DAY_MS, what: 'bus shapes' },
    );
    const included = new Map((json.included || []).map((r) => [`${r.type}/${r.id}`, r]));
    const best = new Map(); // `${route}|${dir}` -> lowest typicality
    for (const p of json.data) {
      const k = `${p.relationships?.route?.data?.id}|${p.attributes.direction_id}`;
      best.set(k, Math.min(best.get(k) ?? 9, p.attributes.typicality ?? 9));
    }
    for (const p of json.data) {
      const routeId = p.relationships?.route?.data?.id;
      if (!ids.includes(routeId)) continue;
      if (p.attributes.typicality !== best.get(`${routeId}|${p.attributes.direction_id}`)) continue;
      const trip = included.get(`trip/${p.relationships?.representative_trip?.data?.id}`);
      const shape = included.get(`shape/${trip?.relationships?.shape?.data?.id}`);
      if (!shape?.attributes?.polyline) continue;
      if (!out.has(routeId)) out.set(routeId, []);
      out.get(routeId).push({ directionId: p.attributes.direction_id, coords: decodePolyline(shape.attributes.polyline) });
    }
  }));
  return out;
}

// Every bus stop, minus the ones already part of a station marker (Silver Line stops, merged
// into `skip`): [{ id, name, lng, lat }]. The two sides of a street usually share a name, as do
// the berths of a busway: same-name stops within BUS_MERGE_M become one marker whose id is the
// stop ids comma-joined (predictions and alerts take a list).
const BUS_MERGE_M = 80;
export async function fetchBusStops(skip = new Set()) {
  const stopsJson = await getJson(`${MBTA_API}/stops?${params({ 'filter[route_type]': '3', 'fields[stop]': 'name,latitude,longitude' })}`, { maxAge: DAY_MS, what: 'bus stops' });
  const kmLat = 111.32;
  const kmLng = kmLat * Math.cos((42.36 * Math.PI) / 180);
  const cell = (lng, lat) => `${Math.floor(lng * kmLng * 10)},${Math.floor(lat * kmLat * 10)}`; // 100m grid
  const grid = new Map();
  const merged = [];
  for (const s of stopsJson.data) {
    const a = s.attributes;
    if (a.latitude == null || a.longitude == null || skip.has(s.id)) continue;
    const gx = Math.floor(a.longitude * kmLng * 10);
    const gy = Math.floor(a.latitude * kmLat * 10);
    let m = null;
    for (let dx = -1; dx <= 1 && !m; dx++) {
      for (let dy = -1; dy <= 1 && !m; dy++) {
        m = (grid.get(`${gx + dx},${gy + dy}`) || []).find((x) => x.name === a.name
          && Math.hypot((x.lng - a.longitude) * kmLng, (x.lat - a.latitude) * kmLat) * 1000 < BUS_MERGE_M);
      }
    }
    if (m) {
      m.ids.push(s.id);
      m.lng += (a.longitude - m.lng) / m.ids.length;
      m.lat += (a.latitude - m.lat) / m.ids.length;
      continue;
    }
    m = { ids: [s.id], name: a.name, lng: a.longitude, lat: a.latitude };
    merged.push(m);
    const k = cell(a.longitude, a.latitude);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(m);
  }
  return merged.map((m) => ({ id: m.ids.join(','), name: m.name, lng: m.lng, lat: m.lat }));
}

// Every platform / pier stop of the rail, light rail, Commuter Rail and ferry lines (children of
// stations included): Map stopId -> [lng, lat]. A vehicle's stopId is the platform it is at or
// heading to; motion.js coasts trains toward it between position reports.
export async function fetchStopPoints() {
  const json = await getJson(
    `${MBTA_API}/stops?${params({ 'filter[route_type]': '0,1,2,4', 'fields[stop]': 'latitude,longitude' })}`,
    { maxAge: DAY_MS, what: 'platforms' },
  );
  const out = new Map();
  for (const s of json.data) {
    const a = s.attributes;
    if (a.latitude != null && a.longitude != null) out.set(s.id, [a.longitude, a.latitude]);
  }
  return out;
}

// Returns [{ directionId, coords: [lng, lat][] }] for one route, one entry per canonical pattern.
// Coordinates run in the direction of travel for that pattern.
// /shapes?filter[route]= now returns an empty list, so go through the route's canonical
// patterns and side-load each representative trip's shape.
// Bus routes (Silver Line) have no canonical patterns: use their typical ones (typicality 1),
// which also come back for a sibling route (742 lists 746's), so filter on the route.
export async function fetchRouteShapes(routeId, canonical = true) {
  const json = await getJson(
    `${MBTA_API}/route_patterns?${params({
      'filter[route]': routeId,
      ...(canonical ? { 'filter[canonical]': 'true' } : {}),
      include: 'representative_trip.shape',
    })}`,
    { maxAge: DAY_MS, what: `shapes for ${routeId}` },
  );
  if (canonical && !json.data.length) return fetchRouteShapes(routeId, false);
  const included = new Map((json.included || []).map((r) => [`${r.type}/${r.id}`, r]));
  const out = [];
  const seen = new Set(); // several patterns can share one shape (the ferry loops)
  for (const pattern of json.data) {
    if (!canonical) {
      if (pattern.attributes.typicality !== 1) continue;
      if (pattern.relationships?.route?.data?.id && pattern.relationships.route.data.id !== routeId) continue;
    }
    const tripId = pattern.relationships?.representative_trip?.data?.id;
    const trip = included.get(`trip/${tripId}`);
    const shape = included.get(`shape/${trip?.relationships?.shape?.data?.id}`);
    if (!shape?.attributes?.polyline || seen.has(shape.id)) continue;
    seen.add(shape.id);
    out.push({
      directionId: pattern.attributes.direction_id,
      coords: decodePolyline(shape.attributes.polyline),
    });
  }
  return out;
}

// Every station on our routes, with the line groups serving it:
// [{ id, name, lng, lat, groups: ['Orange', 'Green'] }]. /stops?filter[route]= returns parent
// stations for subway routes; one request per route tells which lines stop where.
// One request per line group. Silver Line street stops come back as plain stops, one per side of
// the street (location_type 0, no parent): same-name stops within MERGE_M merge into one marker.
const MERGE_M = 150;
export async function fetchStations() {
  const byId = new Map();
  const results = await Promise.allSettled(
    GROUPS.filter((g) => g.mode !== 'localbus').map(async (g) => { // bus stops: fetchBusStops
      const json = await getJson(`${MBTA_API}/stops?${params({ 'filter[route]': g.routes.join(',') })}`, { maxAge: DAY_MS, what: `stops for ${g.id}` });
      return { group: g.id, data: json.data };
    }),
  );
  const loose = []; // street stops, merged below
  for (const r of results) {
    if (r.status !== 'fulfilled') {
      console.warn(r.reason);
      continue;
    }
    const { group } = r.value;
    for (const s of r.value.data) {
      const a = s.attributes;
      if (a.latitude == null || a.longitude == null) continue;
      if (a.location_type !== 1) {
        // Ferry piers list each boarding gate as a stop ("Long Wharf (North) - Gate 5A"): one
        // marker per pier.
        const name = group === 'Ferry' ? a.name.replace(/\s+-\s+Gate\s+\S+$/, '') : a.name;
        loose.push({ id: s.id, name, lng: a.longitude, lat: a.latitude, group });
        continue;
      }
      let st = byId.get(s.id);
      if (!st) byId.set(s.id, (st = { id: s.id, name: a.name, lng: a.longitude, lat: a.latitude, groups: [] }));
      if (!st.groups.includes(group)) st.groups.push(group);
    }
  }
  const merged = [];
  const kmLat = 111.32;
  const kmLng = kmLat * Math.cos((42.36 * Math.PI) / 180);
  const meters = (a, b) => Math.hypot((a.lng - b.lng) * kmLng, (a.lat - b.lat) * kmLat) * 1000;
  // A street stop beside a station of the same name (Chinatown) joins that station: one marker,
  // and its predictions are asked for along with the station's.
  const stations = [...byId.values()];
  for (let i = loose.length - 1; i >= 0; i--) {
    const s = loose[i];
    const st = stations.find((x) => x.name === s.name && meters(x, s) < MERGE_M * 2);
    if (!st) continue;
    st.extra = [...(st.extra || []), s.id];
    if (!st.groups.includes(s.group)) st.groups.push(s.group);
    loose.splice(i, 1);
  }
  for (const st of stations) {
    if (!st.extra) continue;
    byId.delete(st.id);
    st.id = [st.id, ...st.extra].join(',');
    delete st.extra;
    byId.set(st.id, st);
  }
  for (const s of loose) {
    const m = merged.find((x) => x.name === s.name && meters(x, s) < MERGE_M);
    if (m) {
      m.n++;
      m.lng += (s.lng - m.lng) / m.n;
      m.lat += (s.lat - m.lat) / m.n;
      m.ids.push(s.id);
      if (!m.groups.includes(s.group)) m.groups.push(s.group);
    } else {
      merged.push({ id: s.id, ids: [s.id], name: s.name, lng: s.lng, lat: s.lat, groups: [s.group], n: 1 });
    }
  }
  // A merged street stop's id is all its stop ids, comma-joined (predictions take a list).
  for (const m of merged) byId.set(m.ids.join(','), { id: m.ids.join(','), name: m.name, lng: m.lng, lat: m.lat, groups: m.groups });
  return [...byId.values()];
}

// One trip's predicted stops, in order: { headsign, stops: [{ seq, stopId, name, lng, lat,
// time (ms, arrival or else departure), departure (ms) }] }. Skipped stops are left out.
export async function fetchTripPredictions(tripId, signal) {
  const res = await fetch(
    `${MBTA_API}/predictions?${params({
      'filter[trip]': tripId,
      include: 'stop,trip',
      sort: 'stop_sequence',
    })}`,
    { signal },
  );
  if (!res.ok) throw new Error(`predictions failed: ${res.status}`);
  const json = await res.json();
  const included = new Map((json.included || []).map((r) => [`${r.type}/${r.id}`, r]));
  const trip = included.get(`trip/${tripId}`);
  const stops = [];
  for (const p of json.data) {
    const a = p.attributes;
    if (a.schedule_relationship === 'SKIPPED' || a.schedule_relationship === 'CANCELLED') continue;
    const stopId = p.relationships?.stop?.data?.id;
    const stop = included.get(`stop/${stopId}`)?.attributes;
    const arrival = a.arrival_time ? Date.parse(a.arrival_time) : null;
    const departure = a.departure_time ? Date.parse(a.departure_time) : null;
    stops.push({
      seq: a.stop_sequence,
      stopId,
      name: stop?.name || stopId,
      lng: stop?.longitude,
      lat: stop?.latitude,
      time: arrival ?? departure,
      departure,
    });
  }
  return { headsign: trip?.attributes?.headsign || null, stops };
}

// Upcoming trains at a station (a parent `place-*` id covers all its platforms), subway only:
// [{ id, routeId, group, directionId, headsign, platform, stopId, vehicleId, tripId, time (ms,
// arrival or else departure), departure (ms), status }], soonest first.
// busStop: a bus stop marker, whose stops only buses serve: no route filter.
export async function fetchStationPredictions(stationId, signal, busStop = false) {
  const res = await fetch(
    `${MBTA_API}/predictions?${params({
      'filter[stop]': stationId,
      ...(busStop ? {} : { 'filter[route]': ALL_ROUTES.join(',') }),
      include: 'trip,stop',
    })}`,
    { signal },
  );
  if (!res.ok) throw new Error(`predictions failed: ${res.status}`);
  const json = await res.json();
  const included = new Map((json.included || []).map((r) => [`${r.type}/${r.id}`, r]));
  const out = [];
  for (const p of json.data) {
    const a = p.attributes;
    if (a.schedule_relationship === 'SKIPPED' || a.schedule_relationship === 'CANCELLED') continue;
    const arrival = a.arrival_time ? Date.parse(a.arrival_time) : null;
    const departure = a.departure_time ? Date.parse(a.departure_time) : null;
    if (arrival == null && departure == null) continue;
    const rel = p.relationships || {};
    const tripId = rel.trip?.data?.id || null;
    const stopId = rel.stop?.data?.id || null;
    // The last stop has no departure: a train arriving there doesn't go anywhere from here.
    if (departure == null) continue;
    const routeId = rel.route?.data?.id;
    out.push({
      id: p.id,
      routeId,
      group: ROUTE_TO_GROUP[routeId] || (busStop ? 'Bus' : undefined),
      directionId: a.direction_id,
      headsign: a.trip_headsign || included.get(`trip/${tripId}`)?.attributes?.headsign || null,
      platform: included.get(`stop/${stopId}`)?.attributes?.platform_name || null,
      stopId,
      vehicleId: rel.vehicle?.data?.id || null,
      tripId,
      time: arrival ?? departure,
      departure,
      status: a.status || null,
    });
  }
  return out.sort((x, y) => x.time - y.time);
}

// Alerts that change service at a station right now (suspensions, closures, shuttles...):
// [{ id, effect, header, routes: [routeId] }].
const DISRUPTIVE = new Set(['SUSPENSION', 'SHUTTLE', 'STATION_CLOSURE', 'STOP_CLOSURE', 'DETOUR', 'SERVICE_CHANGE', 'DELAY']);
export async function fetchStationAlerts(stationId, signal, busStop = false) {
  const res = await fetch(
    `${MBTA_API}/alerts?${params({
      'filter[stop]': stationId,
      ...(busStop ? {} : { 'filter[route]': ALL_ROUTES.join(',') }),
      'filter[datetime]': 'NOW',
    })}`,
    { signal },
  );
  if (!res.ok) throw new Error(`alerts failed: ${res.status}`);
  const json = await res.json();
  // The API also returns line-wide alerts for any of the routes (a delay on the Fitchburg
  // Line): keep the ones that name this station or one of its stops.
  // (Station alerts list the parent station id as well as its platforms.)
  const ids = new Set(stationId.split(','));
  return json.data
    .filter((a) => DISRUPTIVE.has(a.attributes.effect))
    .filter((a) => (a.attributes.informed_entity || []).some((e) => e.stop && ids.has(e.stop)))
    .map((a) => ({
      id: a.id,
      effect: a.attributes.effect,
      header: a.attributes.short_header || a.attributes.header,
      routes: [...new Set((a.attributes.informed_entity || []).map((e) => e.route).filter(Boolean))],
    }));
}

// The shape a trip runs along, [lng, lat][] in its direction of travel.
export async function fetchTripShape(tripId, signal) {
  const res = await fetch(`${MBTA_API}/trips/${encodeURIComponent(tripId)}?${params({ include: 'shape' })}`, { signal });
  if (!res.ok) throw new Error(`trip shape failed: ${res.status}`);
  const json = await res.json();
  const shape = (json.included || []).find((r) => r.type === 'shape');
  return shape?.attributes?.polyline ? decodePolyline(shape.attributes.polyline) : null;
}

// Shapes of many trips at once (vehicles running a variant of their route, or shuttles whose
// route has no shape of its own): Map tripId -> { shapeId, directionId, coords } ([lng, lat][] in the trip's
// direction of travel). Trips without a shape are left out.
export async function fetchTripShapes(tripIds, signal) {
  const out = new Map();
  for (let i = 0; i < tripIds.length; i += 50) {
    const ids = tripIds.slice(i, i + 50);
    const res = await fetch(`${MBTA_API}/trips?${params({ 'filter[id]': ids.join(','), include: 'shape', 'fields[trip]': 'direction_id', 'fields[shape]': 'polyline' })}`, { signal });
    if (!res.ok) throw new Error(`trip shapes failed: ${res.status}`);
    const json = await res.json();
    const shapes = new Map((json.included || []).filter((r) => r.type === 'shape').map((r) => [r.id, r.attributes?.polyline]));
    for (const t of json.data || []) {
      const shapeId = t.relationships?.shape?.data?.id;
      const poly = shapeId && shapes.get(shapeId);
      if (poly) out.set(t.id, { shapeId, directionId: t.attributes?.direction_id ?? null, coords: decodePolyline(poly) });
    }
  }
  return out;
}
// JSON:API vehicle resource -> flat object. Returns null if unusable. fallbackGroup: the group
// of a route we don't know (the bus stream: shuttles, or before the bus routes are registered).
export function normalizeVehicle(r, fallbackGroup = null) {
  const a = r.attributes || {};
  const routeId = r.relationships?.route?.data?.id;
  const group = ROUTE_TO_GROUP[routeId] || (routeId ? fallbackGroup : null);
  if (!group || a.latitude == null || a.longitude == null) return null;
  return {
    id: r.id,
    label: a.label || r.id,
    routeId,
    group,
    lng: a.longitude,
    lat: a.latitude,
    bearing: a.bearing,
    status: a.current_status,
    tripId: r.relationships?.trip?.data?.id || null,
    stopId: r.relationships?.stop?.data?.id || null,
    stopSeq: a.current_stop_sequence ?? null,
    direction: a.direction_id,
    occupancy: a.occupancy_status,
    updatedAt: a.updated_at,
    updatedMs: a.updated_at ? Date.parse(a.updated_at) || 0 : 0,
    // Car numbers in the consist, e.g. ['1910', '1911', ...]; identify each car's model.
    carLabels: Array.isArray(a.carriages) ? a.carriages.map((c) => c.label).filter(Boolean) : [],
    // Per car, in the same order: [occupancy status, percent of capacity or null].
    carOccupancy: Array.isArray(a.carriages)
      ? a.carriages.filter((c) => c.label).map((c) => [c.occupancy_status || null, c.occupancy_percentage ?? null])
      : [],
  };
}
