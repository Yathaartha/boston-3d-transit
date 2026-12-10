import { useEffect, useRef, useState } from 'react';
import { vehiclesStreamUrl, busStreamUrl, normalizeVehicle } from '../lib/mbta';
import { Recorder } from '../lib/recorder';

// Subscribes to the MBTA vehicle streams and returns the current list of vehicles: one stream
// for the rail lines and the Silver Line (by route), one for every bus (by route type). The
// Silver Line shows up in both; it is taken from the first.
// status: 'connecting' | 'live' | 'reconnecting' | 'error' (of the rail stream)
// recorder: the last hour of the feed, for replay (recorder.js).
export function useVehicles() {
  const [vehicles, setVehicles] = useState([]);
  const [status, setStatus] = useState('connecting');
  const recorder = useRef(null);
  if (!recorder.current) recorder.current = new Recorder();

  useEffect(() => {
    const streams = [];
    let timer = null;

    // Batch bursts of events into one React update.
    const publish = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        const list = streams.flatMap((s) => Array.from(s.byId.values()));
        recorder.current.record(list);
        setVehicles(list);
      }, 200);
    };

    const open = (url, { fallbackGroup = null, only = null, main = false } = {}) => {
      const byId = new Map();
      const upsert = (resource) => {
        const v = normalizeVehicle(resource, fallbackGroup);
        if (v && (!only || v.group === only)) byId.set(v.id, v);
        else byId.delete(resource.id);
      };
      const es = new EventSource(url);
      if (main) {
        es.onopen = () => setStatus('live');
        es.onerror = () => {
          // CLOSED means the browser gave up (e.g. 429 or a bad key); otherwise it retries.
          setStatus(es.readyState === EventSource.CLOSED ? 'error' : 'reconnecting');
        };
      }
      es.addEventListener('reset', (e) => {
        byId.clear();
        JSON.parse(e.data).forEach(upsert);
        publish();
      });
      es.addEventListener('add', (e) => {
        upsert(JSON.parse(e.data));
        publish();
      });
      es.addEventListener('update', (e) => {
        upsert(JSON.parse(e.data));
        publish();
      });
      es.addEventListener('remove', (e) => {
        byId.delete(JSON.parse(e.data).id);
        publish();
      });
      streams.push({ es, byId });
    };

    open(vehiclesStreamUrl(), { main: true });
    open(busStreamUrl(), { fallbackGroup: 'Bus', only: 'Bus' });

    return () => {
      for (const s of streams) s.es.close();
      if (timer) clearTimeout(timer);
    };
  }, []);

  return { vehicles, status, recorder: recorder.current };
}
