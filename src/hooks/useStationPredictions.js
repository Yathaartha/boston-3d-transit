import { useEffect, useState } from 'react';
import { fetchStationAlerts, fetchStationPredictions } from '../lib/mbta';

const REFRESH_MS = 20000;

// Upcoming trains at the selected station, and the service alerts there, refreshed every 20s.
// Returns { list: prediction[] | null, alerts: alert[], error, loading }.
// busStop: a bus stop marker (every route stopping there, not just the rail lines).
export function useStationPredictions(stationId, busStop = false) {
  const [state, setState] = useState({ list: null, alerts: [], error: null, stationId: null });

  useEffect(() => {
    if (!stationId) return undefined;
    setState((s) => (s.stationId === stationId ? s : { list: null, alerts: [], error: null, stationId }));
    let ctrl = null;
    const mine = (fn) => (value) => setState((s) => (s.stationId === stationId ? fn(s, value) : s));
    const load = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      fetchStationPredictions(stationId, ctrl.signal, busStop)
        .then(mine((s, list) => ({ ...s, list, error: null })))
        .catch((err) => {
          if (err.name !== 'AbortError') mine((s) => ({ ...s, error: String(err.message || err) }))();
        });
      fetchStationAlerts(stationId, ctrl.signal, busStop)
        .then(mine((s, alerts) => ({ ...s, alerts })))
        .catch(() => {}); // alerts are extra; the arrivals still show
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearInterval(timer);
      ctrl?.abort();
    };
  }, [stationId, busStop]);

  if (!stationId || state.stationId !== stationId) return { list: null, alerts: [], error: null, loading: !!stationId };
  return { list: state.list, alerts: state.alerts, error: state.error, loading: state.list == null && !state.error };
}

// Upcoming trains grouped by line and direction, soonest first in each group, at most `per`
// trains per group. Trains whose departure is already past are dropped.
export function groupArrivals(list, enabled, now = Date.now(), per = 4) {
  const groups = new Map();
  for (const p of list || []) {
    if (p.departure < now - 30000) continue;
    if (enabled && p.group && !enabled.has(p.group)) continue;
    const key = `${p.routeId}|${p.directionId}`;
    if (!groups.has(key)) groups.set(key, { key, routeId: p.routeId, group: p.group, directionId: p.directionId, trains: [] });
    const g = groups.get(key);
    if (g.trains.length < per) g.trains.push(p);
  }
  return [...groups.values()];
}
