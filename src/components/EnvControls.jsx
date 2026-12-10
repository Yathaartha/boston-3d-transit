// HUD block: live Boston weather and time, sunrise/sunset, a weather override and a time slider
// (hours from now) to see the city at night or in the snow.
import { useMemo } from 'react';
import { sunTimes } from '../lib/sun';
import { BOSTON_VIEW } from '../config';

const MODES = [
  ['live', 'Live'],
  ['clear', 'Clear'],
  ['clouds', 'Clouds'],
  ['rain', 'Rain'],
  ['snow', 'Snow'],
  ['fog', 'Fog'],
];

const bostonTime = (d, opts = {}) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', ...opts });

function icon(weather, env) {
  if (!weather) return env.night > 0.5 ? '🌙' : '☀️';
  if (weather.precip === 'snow') return '🌨️';
  if (weather.precip === 'rain') return weather.code >= 95 ? '⛈️' : '🌧️';
  if (weather.fog > 0.5) return '🌫️';
  if (weather.cloud > 0.7) return '☁️';
  if (env.night > 0.5) return '🌙';
  return weather.cloud > 0.3 ? '⛅' : '☀️';
}

export default function EnvControls({ env, weather, date, offsetH, onOffset, mode, onMode, error }) {
  const [lng, lat] = BOSTON_VIEW.center;
  const times = useMemo(() => sunTimes(date, lat, lng), [date.toDateString()]); // eslint-disable-line react-hooks/exhaustive-deps
  const temp = weather?.tempF != null ? `${Math.round(weather.tempF)}°F` : '–';
  return (
    <div className="env">
      <div className="now">
        <span style={{ fontSize: 20 }}>{icon(weather, env)}</span>
        <b>{temp}</b>
        <span>
          {weather?.label || (error ? 'Weather unavailable' : 'Loading weather…')}
          {weather?.windMph != null && weather.source === 'live' ? ` · wind ${Math.round(weather.windMph)} mph` : ''}
        </span>
      </div>
      <div className="sun">
        {times.sunrise && <>Sunrise {bostonTime(times.sunrise)} · Sunset {bostonTime(times.sunset)}</>}
      </div>
      <div className="modes">
        {MODES.map(([k, label]) => (
          <button key={k} className={mode === k ? 'on' : ''} onClick={() => onMode(k)}>{label}</button>
        ))}
      </div>
      <label>
        <span className="time">
          <span>
            Time <b style={{ color: 'var(--text)' }}>{bostonTime(date, { weekday: 'short' })}</b>
            {offsetH === 0 ? ' (now)' : ''}
          </span>
          {offsetH !== 0 && <button onClick={(e) => { e.preventDefault(); onOffset(0); }}>Back to now</button>}
        </span>
        <input
          type="range"
          min="-12"
          max="12"
          step="0.25"
          value={offsetH}
          onChange={(e) => onOffset(Number(e.target.value))}
          aria-label="Hours from now"
        />
      </label>
    </div>
  );
}
