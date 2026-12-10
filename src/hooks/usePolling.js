import { useEffect, useState } from 'react';

// Calls load(signal) now and every `everyMs` while `active`; returns { data, error }.
// The last good data stays while a later request fails.
export function usePolling(load, everyMs, active = true) {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    if (!active) return undefined;
    let ctrl = null;
    const run = () => {
      ctrl?.abort();
      ctrl = new AbortController();
      load(ctrl.signal)
        .then((data) => setState({ data, error: null }))
        .catch((error) => {
          if (error.name !== 'AbortError') setState((s) => ({ data: s.data, error }));
        });
    };
    run();
    const t = setInterval(run, everyMs);
    return () => {
      clearInterval(t);
      ctrl?.abort();
    };
  }, [load, everyMs, active]);
  return state;
}
