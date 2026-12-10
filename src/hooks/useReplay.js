import { useCallback, useEffect, useRef, useState } from 'react';

const TICK_MS = 200;
export const REPLAY_SPEEDS = [1, 5, 20, 60];

// Plays back the recorded feed (recorder.js): { active, playing, speed, t (ms), vehicles,
// range: [start, end], start(), stop(), toggle(), seek(t), setSpeed(n), clock() }.
export function useReplay(recorder) {
  const [state, setState] = useState({ active: false, playing: false, speed: 20, t: 0 });
  const [vehicles, setVehicles] = useState([]);
  const cursor = useRef(null);
  const tRef = useRef(0);
  const live = useRef(state);
  live.current = state;

  const show = useCallback((t) => {
    tRef.current = t;
    setVehicles(cursor.current.advance(t));
    setState((s) => ({ ...s, t }));
  }, []);

  const start = useCallback(() => {
    if (!recorder.start) return;
    // The last hour (or all there is), from its beginning.
    const t0 = Math.max(recorder.start, recorder.end - 60 * 60 * 1000);
    cursor.current = recorder.cursor(t0);
    setState((s) => ({ ...s, active: true, playing: true, t: t0 }));
    show(t0);
  }, [recorder, show]);

  const stop = useCallback(() => {
    cursor.current = null;
    setState((s) => ({ ...s, active: false, playing: false }));
  }, []);

  const seek = useCallback((t) => {
    if (!cursor.current) return;
    cursor.current.seek(t);
    show(t);
  }, [show]);

  useEffect(() => {
    if (!state.active || !state.playing) return undefined;
    const timer = setInterval(() => {
      const s = live.current;
      const end = recorder.end;
      let t = tRef.current + TICK_MS * s.speed;
      if (t >= end) {
        t = end; // caught up with live: pause at the edge
        setState((x) => ({ ...x, playing: false }));
      }
      show(t);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [state.active, state.playing, recorder, show]);

  return {
    ...state,
    vehicles,
    range: [recorder.start, recorder.end],
    start,
    stop,
    seek,
    toggle: () => setState((s) => ({ ...s, playing: !s.playing })),
    setSpeed: (speed) => setState((s) => ({ ...s, speed })),
    clock: () => tRef.current,
  };
}
