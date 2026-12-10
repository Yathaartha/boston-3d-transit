// Time of day and weather -> everything that lights the scene: the sun (or moon) direction and
// color, sky fill, night amount, haze, snow cover, the sky colors, and the base map's night tint.
// computeEnv() is pure; applyEnv() pushes it into the shared shader uniforms (look.js).
import { LOOK_UNIFORMS } from './look';
import { sunPosition, sunVector } from './sun';
import { BOSTON_VIEW } from '../config';

const [LNG, LAT] = BOSTON_VIEW.center;
const DEG = 180 / Math.PI;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
const toHex = (c) => `#${c.map((v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('')}`;
const fromHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

// Sky colors [zenith, horizon] for clear day, golden hour, twilight, night, and overcast.
const SKY = {
  day: ['#8ec3ee', '#e4ecf1'],
  golden: ['#7fa8dc', '#f6d3a4'],
  dusk: ['#3d4f8c', '#e8956a'],
  night: ['#070b1c', '#18203a'],
  grey: ['#a7b0ba', '#d5d9dd'],
  greyNight: ['#11141c', '#23272f'],
  fog: ['#c3c8cd', '#cfd3d6'],
};

// Hour of day in Boston (0-24, fractional).
function bostonHour(date) {
  const [h, m] = date.toLocaleTimeString('en-GB', { hour12: false, timeZone: 'America/New_York' }).split(':').map(Number);
  return h + m / 60;
}

// Share of rooms with the lights on by hour.
function litShareAt(h) {
  const pts = [[0, 0.26], [2, 0.14], [4.5, 0.1], [6.5, 0.24], [9, 0.18], [16, 0.3], [19, 0.42], [22, 0.38], [24, 0.26]];
  for (let i = 1; i < pts.length; i++) {
    if (h <= pts[i][0]) {
      const [h0, v0] = pts[i - 1];
      const [h1, v1] = pts[i];
      return v0 + ((v1 - v0) * (h - h0)) / (h1 - h0);
    }
  }
  return 0.26;
}

export function computeEnv(date, weather) {
  const w = weather || { cloud: 0.2, precip: null, intensity: 0, fog: 0, snowCover: 0, windMph: 8, windDir: 270 };
  const pos = sunPosition(date, LAT, LNG);
  const alt = pos.altitude * DEG;
  const cloud = clamp01(w.cloud ?? 0);
  const fog = clamp01(w.fog ?? 0);
  const wet = w.precip ? w.intensity : 0;

  const day = smooth(-6, 6, alt); // civil twilight to full day
  const night = 1 - smooth(-7, 2, alt) * (1 - 0.25 * cloud * (1 - smooth(2, 12, alt))); // lights on
  const golden = (1 - smooth(4, 22, alt)) * smooth(-4, 2, alt); // low sun
  const twilight = (1 - smooth(-1, 5, alt)) * smooth(-9, -2, alt);
  const overcast = clamp01(cloud * 1.1 - 0.05 + wet * 0.3);

  // Direct light: the sun while up (warmer as it sinks, blocked by clouds); then the moon, dim and
  // blue, from high in the south-southeast.
  const sunUp = smooth(-1, 8, alt);
  let dir = sunVector(pos);
  const moon = [0.25, -0.55, 0.8];
  const t = 1 - sunUp;
  dir = mix3(dir, moon, t);
  dir[2] = Math.max(dir[2], 0.18); // keep light on the roofs when the sun is on the horizon
  const len = Math.hypot(...dir);
  dir = dir.map((v) => v / len);
  const sunCol = mix3([1.0, 0.95, 0.85], [1.0, 0.55, 0.28], golden);
  const sunI = 0.6 * sunUp * (1 - 0.8 * overcast) * (1 - 0.5 * fog);
  const moonI = 0.1 * (1 - sunUp) * (1 - 0.7 * overcast);
  const direct = mix3(sunCol.map((v) => v * sunI), [0.55, 0.65, 0.95].map((v) => v * moonI), t);

  // Sky fill: clear blue; flatter and brighter under clouds (the light comes from everywhere);
  // purple-pink at twilight; deep blue at night.
  let low = mix3([0.43, 0.46, 0.54], [0.58, 0.6, 0.63], overcast);
  let high = mix3([0.6, 0.64, 0.72], [0.72, 0.74, 0.77], overcast);
  low = mix3(low, [0.4, 0.34, 0.42], twilight * 0.6 + golden * 0.25);
  high = mix3(high, [0.55, 0.45, 0.52], twilight * 0.6 + golden * 0.2);
  const darkLow = [0.13, 0.145, 0.22];
  const darkHigh = [0.17, 0.19, 0.3];
  low = mix3(darkLow, low, day);
  high = mix3(darkHigh, high, day);

  // Sky colors.
  const sky = (k) => SKY[k].map(fromHex);
  let [zen, hor] = sky('day');
  [zen, hor] = [mix3(zen, sky('golden')[0], golden), mix3(hor, sky('golden')[1], golden)];
  [zen, hor] = [mix3(zen, sky('dusk')[0], twilight), mix3(hor, sky('dusk')[1], twilight)];
  [zen, hor] = [mix3(sky('night')[0], zen, day * 0.85 + twilight * 0.15), mix3(sky('night')[1], hor, Math.max(day, twilight * 0.9))];
  const greyK = mix3(sky('greyNight')[0], sky('grey')[0], day);
  const greyH = mix3(sky('greyNight')[1], sky('grey')[1], day);
  zen = mix3(zen, greyK, overcast * 0.9);
  hor = mix3(hor, greyH, overcast * 0.85);
  const fogC = mix3(mix3(sky('greyNight')[1], sky('fog')[1], day), hor, 0.3);
  zen = mix3(zen, fogC, fog * 0.7);
  hor = mix3(hor, fogC, fog);

  // Base map: a tint layer over the ground (dark blue at night, grey under heavy cloud) and the
  // low-zoom extrusions lit to match.
  const tintNight = [0.03, 0.05, 0.13];
  const tintGrey = [0.38, 0.4, 0.44];
  const warmth = golden * (1 - overcast) * (1 - night); // low sun on a clear day: amber light
  const tintAmount = Math.max(night * 0.66, overcast * 0.16 * day, twilight * 0.3, warmth * 0.2);
  let tint = mix3(tintGrey, tintNight, clamp01(night * 1.4 + twilight));
  tint = mix3(tint, [1.0, 0.55, 0.22], clamp01(warmth * 1.5));
  const extrusion = mix3([0.3, 0.33, 0.48], mix3([1, 1, 1], [1.05, 0.9, 0.8], golden * 0.6).map((v) => v * (1 - 0.12 * overcast)), day);

  return {
    date,
    alt,
    azimuth: pos.azimuth * DEG,
    day,
    night,
    golden,
    twilight,
    cloud,
    overcast,
    fog,
    dir,
    direct,
    ambLow: low,
    ambHigh: high,
    sky: { sky: toHex(zen), horizon: toHex(hor), fogGround: lerp(0.55, 0.85, fog) },
    fogDensity: 1 + 2.6 * fog + 0.9 * wet,
    snow: clamp01(w.snowCover ?? 0),
    tint: { color: toHex(tint), opacity: tintAmount },
    streetGlow: night,
    extrusion,
    light: {
      anchor: 'map',
      color: toHex(direct.map((v) => v / Math.max(0.05, Math.max(...direct)))),
      intensity: lerp(0.15, 0.4, sunUp * (1 - 0.6 * overcast)),
      position: [1.3, (pos.azimuth * DEG + 360) % 360, Math.min(80, Math.max(20, 90 - Math.max(alt, 10)))],
    },
    // Lit rooms: a new pattern each evening (the night's date), and how many: most in the
    // evening, a few after midnight, people waking up before dawn.
    nightSeed: Math.floor((date.getTime() - 12 * 3600e3 - 5 * 3600e3) / 86400e3) % 97,
    litShare: litShareAt(bostonHour(date)),
    precip: w.precip ? { kind: w.precip, intensity: w.intensity, windMph: w.windMph ?? 8, windDir: w.windDir ?? 270 } : null,
  };
}

export function applyEnv(env) {
  const U = LOOK_UNIFORMS;
  U.uSunDir.value.set(...env.dir);
  U.uSunColor.value.setRGB(...env.direct);
  U.uAmbLow.value.setRGB(...env.ambLow);
  U.uAmbHigh.value.setRGB(...env.ambHigh);
  U.uNight.value = env.night;
  U.uSnow.value = env.snow;
  U.uNightSeed.value = env.nightSeed;
  U.uLitShare.value = env.litShare;
  U.uFogDensity.value = env.fogDensity;
}
