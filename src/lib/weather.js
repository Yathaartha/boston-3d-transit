// Live Boston weather from Open-Meteo (free, no key; the request carries only Boston's
// coordinates), reduced to what the scene draws: cloud cover, rain/snow, fog, snow on the ground.
import { BOSTON_VIEW } from '../config';

const [LNG, LAT] = BOSTON_VIEW.center;
const URL_ = 'https://api.open-meteo.com/v1/forecast'
  + `?latitude=${LAT.toFixed(3)}&longitude=${LNG.toFixed(3)}`
  + '&current=temperature_2m,apparent_temperature,weather_code,cloud_cover,precipitation,rain,showers,snowfall,'
  + 'snow_depth,wind_speed_10m,wind_direction_10m,visibility,is_day'
  + '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York';

// WMO weather codes -> label and precipitation kind.
const CODES = {
  0: ['Clear', null], 1: ['Mostly clear', null], 2: ['Partly cloudy', null], 3: ['Overcast', null],
  45: ['Fog', null], 48: ['Freezing fog', null],
  51: ['Light drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Heavy drizzle', 'rain'],
  56: ['Freezing drizzle', 'rain'], 57: ['Freezing drizzle', 'rain'],
  61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'],
  66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
  71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
  80: ['Rain showers', 'rain'], 81: ['Rain showers', 'rain'], 82: ['Violent showers', 'rain'],
  85: ['Snow showers', 'snow'], 86: ['Heavy snow showers', 'snow'],
  95: ['Thunderstorm', 'rain'], 96: ['Thunderstorm, hail', 'rain'], 99: ['Thunderstorm, hail', 'rain'],
};
// Precipitation intensity 0-1 by code (the measured amount is hourly and often lags).
const INTENSITY = { 51: 0.2, 53: 0.3, 55: 0.45, 56: 0.3, 57: 0.45, 61: 0.35, 63: 0.6, 65: 0.9, 66: 0.4, 67: 0.7,
  71: 0.35, 73: 0.6, 75: 0.9, 77: 0.3, 80: 0.45, 81: 0.65, 82: 0.95, 85: 0.5, 86: 0.85, 95: 0.85, 96: 0.9, 99: 0.95 };

// The scene's view of the weather: { label, code, tempF, feelsF, cloud 0-1, precip: null | 'rain'
// | 'snow', intensity 0-1, fog 0-1, snowCover 0-1, windMph, windDir (deg, from), source }.
export function describe(code, extra = {}) {
  const [label, precip] = CODES[code] || ['Unknown', null];
  const fog = code === 45 || code === 48 ? 1 : 0;
  return {
    code,
    label,
    precip,
    intensity: precip ? INTENSITY[code] ?? 0.5 : 0,
    cloud: code <= 1 ? 0.1 * code : code === 2 ? 0.45 : 0.95,
    fog,
    snowCover: precip === 'snow' ? 1 : 0,
    windMph: 8,
    windDir: 270,
    ...extra,
  };
}

export async function fetchWeather() {
  const r = await fetch(URL_);
  if (!r.ok) throw new Error(`weather ${r.status}`);
  const c = (await r.json()).current;
  const w = describe(c.weather_code, {
    tempF: c.temperature_2m,
    feelsF: c.apparent_temperature,
    windMph: c.wind_speed_10m,
    windDir: c.wind_direction_10m,
    source: 'live',
    time: c.time,
  });
  w.cloud = Math.max(w.cloud * 0.5, (c.cloud_cover ?? 0) / 100);
  // Visibility under ~5 km reads as haze/mist even without a fog code.
  if (c.visibility != null) w.fog = Math.max(w.fog, 1 - Math.min(1, Math.max(0, (c.visibility - 1000) / 9000)));
  // Snow on the ground (m), even after it stopped falling.
  if (c.snow_depth != null) w.snowCover = Math.max(w.snowCover, Math.min(1, c.snow_depth / 0.05));
  return w;
}

// Picked by hand in the HUD (the weather menu): what each looks like.
export const PRESETS = {
  clear: describe(0, { source: 'preset' }),
  clouds: describe(3, { source: 'preset' }),
  rain: describe(63, { source: 'preset', windMph: 12 }),
  snow: describe(73, { source: 'preset', windMph: 6 }),
  fog: describe(45, { source: 'preset' }),
};
