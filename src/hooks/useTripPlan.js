import { useEffect, useState } from 'react';
import { fetchTripPredictions, fetchTripShape } from '../lib/mbta';

const REFRESH_MS = 20000;
const shapeCache = new Map(); // tripId -> Promise<coords | null>

// The selected train's trip: predicted stops (refreshed every 20s and whenever the train
// reaches a new stop) and the shape it runs along.
// Returns { plan: { headsign, stops } | null, shape: coords | null, error, loading }.
export function useTripPlan(tripId, stopSeq) {
  const [state, setState] = useState({ plan: null, shape: null, error: null, loading: false, tripId: null });

  // Shape: once per trip.
  useEffect(() => {
    if (!tripId) return undefined;
    let cancelled = false;
    if (!shapeCache.has(tripId)) shapeCache.set(tripId, fetchTripShape(tripId).catch(() => null));
    shapeCache.get(tripId).then((shape) => {
      if (!cancelled) setState((s) => (s.tripId === tripId ? { ...s, shape } : s));
    });
    return () => {
      cancelled = true;
    };
  }, [tripId]);

  // Predictions: now, on a timer, and when the train moves on to another stop.
  useEffect(() => {
    if (!tripId) {
      setState({ plan: null, shape: null, error: null, loading: false, tripId: null });
      return undefined;
    }
    setState((s) => (s.tripId === tripId ? s : { plan: null, shape: null, error: null, loading: true, tripId }));
    let ctrl = null;
    const load = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      fetchTripPredictions(tripId, ctrl.signal)
        .then((plan) => setState((s) => (s.tripId === tripId ? { ...s, plan, error: null, loading: false } : s)))
        .catch((err) => {
          if (err.name === 'AbortError') return;
          setState((s) => (s.tripId === tripId ? { ...s, error: String(err.message || err), loading: false } : s));
        });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearInterval(timer);
      ctrl?.abort();
    };
  }, [tripId, stopSeq]);

  return state.tripId === tripId ? state : { plan: null, shape: null, error: null, loading: !!tripId };
}

// The stops still ahead of the train. A train stopped at a station keeps that station first
// (flagged `here`) until it leaves.
export function remainingStops(plan, vehicle, now = Date.now()) {
  if (!plan) return [];
  const seq = vehicle?.stopSeq;
  const stoppedHere = vehicle?.status === 'STOPPED_AT';
  return plan.stops
    .filter((s) => {
      if (seq != null && s.seq < seq) return false;
      if (seq != null && s.seq === seq) return true;
      // Drop stops whose predicted departure is well past (the feed lags a little).
      const t = s.departure ?? s.time;
      return t == null || t > now - 60000;
    })
    .map((s) => ({ ...s, here: stoppedHere && s.seq === seq }));
}
