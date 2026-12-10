// Where the sun is: azimuth and altitude for a date and place (the low-precision formulas from
// the Astronomical Almanac, as in SunCalc; good to a fraction of a degree, plenty for lighting).
const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J2000 = 2451545;
const OBLIQUITY = 23.4397 * RAD;

const toDays = (date) => date.valueOf() / DAY_MS + 2440587.5 - J2000;

function sunCoords(d) {
  const M = (357.5291 + 0.98560028 * d) * RAD; // mean anomaly
  const C = (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) * RAD;
  const L = M + C + 102.9372 * RAD + Math.PI; // ecliptic longitude
  return {
    dec: Math.asin(Math.sin(OBLIQUITY) * Math.sin(L)),
    ra: Math.atan2(Math.sin(L) * Math.cos(OBLIQUITY), Math.cos(L)),
  };
}

// { azimuth: radians clockwise from north, altitude: radians above the horizon }
export function sunPosition(date, lat, lng) {
  const d = toDays(date);
  const { dec, ra } = sunCoords(d);
  const lw = -lng * RAD;
  const phi = lat * RAD;
  const H = (280.16 + 360.9856235 * d) * RAD - lw - ra; // hour angle
  const altitude = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const azSouth = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  return { azimuth: azSouth + Math.PI, altitude };
}

// Unit vector toward the sun in scene axes (x east, y north, z up).
export function sunVector({ azimuth, altitude }) {
  return [Math.sin(azimuth) * Math.cos(altitude), Math.cos(azimuth) * Math.cos(altitude), Math.sin(altitude)];
}

// Today's sunrise and sunset (Dates) near `date`, by bisection on the altitude (-0.833°).
export function sunTimes(date, lat, lng) {
  const h0 = -0.833 * RAD;
  const noon = new Date(date);
  // Solar noon: the altitude maximum within this local day, found coarsely then refined.
  let best = noon;
  let bestAlt = -Infinity;
  const start = new Date(date.valueOf() - 12 * 3600e3);
  for (let m = 0; m <= 24 * 60; m += 20) {
    const t = new Date(start.valueOf() + m * 60e3);
    const a = sunPosition(t, lat, lng).altitude;
    if (a > bestAlt) {
      bestAlt = a;
      best = t;
    }
  }
  if (bestAlt < h0) return { sunrise: null, sunset: null, noon: best };
  const cross = (from, to) => {
    let a = from.valueOf();
    let b = to.valueOf();
    const above = (t) => sunPosition(new Date(t), lat, lng).altitude > h0;
    const aUp = above(a);
    for (let i = 0; i < 30; i++) {
      const m = (a + b) / 2;
      if (above(m) === aUp) a = m;
      else b = m;
    }
    return new Date((a + b) / 2);
  };
  return {
    noon: best,
    sunrise: cross(new Date(best.valueOf() - 12 * 3600e3), best),
    sunset: cross(best, new Date(best.valueOf() + 12 * 3600e3)),
  };
}
