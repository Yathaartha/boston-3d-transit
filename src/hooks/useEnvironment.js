// Live weather (every 10 minutes) and the clock (every 30 seconds) -> the scene environment
// (environment.js). offsetH shifts the time for the HUD's time slider; weatherMode 'live' or a
// preset name ('clear', 'clouds', 'rain', 'snow', 'fog') overrides the weather.
import { useEffect, useMemo, useState } from 'react';
import { fetchWeather, PRESETS } from '../lib/weather';
import { computeEnv } from '../lib/environment';

export function useEnvironment(offsetH = 0, weatherMode = 'live') {
  const [live, setLive] = useState(null);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = () => fetchWeather()
      .then((w) => {
        if (!cancelled) {
          setLive(w);
          setError(null);
        }
      })
      .catch((e) => !cancelled && setError(String(e.message || e)));
    load();
    const id = setInterval(load, 10 * 60e3);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30e3);
    return () => clearInterval(id);
  }, []);

  // Keep the live temperature/wind on a preset so the HUD still shows them.
  const weather = weatherMode === 'live' ? live : { ...live, ...PRESETS[weatherMode], tempF: live?.tempF };
  const date = useMemo(() => new Date(now + offsetH * 3600e3), [now, offsetH]);
  const env = useMemo(() => computeEnv(date, weather), [date, weather?.code, weather?.cloud, weather?.fog, weather?.snowCover, weather?.intensity, weather?.precip, weather?.windMph, weather?.windDir]); // eslint-disable-line react-hooks/exhaustive-deps
  return { env, weather, live, error, date };
}
