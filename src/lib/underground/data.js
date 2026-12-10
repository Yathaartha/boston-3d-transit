// The underground dataset (src/data/underground.json, built from OSM by scripts/underground/):
// tunnels with a depth per point, platforms, indoor station spaces, entrances. Depths are meters
// below the street, positive down (rail: top of rail; roads and busways: road surface).
//
// Also answers "how deep is this route here": route shapes from the MBTA are 2D, so each point
// takes the depth of the tunnel it runs along (if any), and trains sink with it.
import DATA from '../../data/underground.json';

export { DATA };

const KX = 111320 * Math.cos((42.36 * Math.PI) / 180);
const KY = 110574;
const CELL = 60; // m

// Tunnel segments by family, in a grid: { ax, ay, bx, by, da, db, way }.
function buildIndex(filter) {
  const grid = new Map();
  for (const t of DATA.tunnels) {
    if (!filter(t)) continue;
    const c = t.coords;
    for (let i = 1; i < c.length; i++) {
      const s = {
        ax: c[i - 1][0] * KX, ay: c[i - 1][1] * KY, bx: c[i][0] * KX, by: c[i][1] * KY,
        da: c[i - 1][2], db: c[i][2], way: t,
      };
      const x0 = Math.floor(Math.min(s.ax, s.bx) / CELL);
      const x1 = Math.floor(Math.max(s.ax, s.bx) / CELL);
      const y0 = Math.floor(Math.min(s.ay, s.by) / CELL);
      const y1 = Math.floor(Math.max(s.ay, s.by) / CELL);
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const k = `${x},${y}`;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(s);
        }
      }
    }
  }
  return grid;
}

const indexes = new Map();
const indexFor = (key, filter) => {
  if (!indexes.has(key)) indexes.set(key, buildIndex(filter));
  return indexes.get(key);
};

// Bus routes that use Harvard's bus tunnel (Wikipedia, "Harvard station"); every other bus
// stays on the surface there (route 1 runs right over it on Mass Ave).
const HARVARD_TUNNEL_ROUTES = new Set(['66', '71', '73', '74', '75', '77', '78', '86', '96', '109']);

// Which tunnels a route can run in, how far its shape may stray from them, and whether a stretch
// must enter through a portal to count (road tunnels: buses on the surface streets above the Big
// Dig must not sink into it).
function profile(group, routeId) {
  if (group === 'Red' || group === 'Orange' || group === 'Blue' || group === 'Green') {
    return { key: `metro:${group}`, filter: (t) => t.kind === 'metro' && t.line === group, tol: 22, minRun: 30 };
  }
  if (group === 'CR') return { key: 'rail', filter: (t) => t.kind === 'rail', tol: 16, minRun: 60 };
  if (group === 'Silver') {
    return { key: 'silver', filter: (t) => t.line === 'Silver' || t.kind === 'road', tol: 14, minRun: 60, portal: true };
  }
  if (group === 'Bus') {
    const harvard = HARVARD_TUNNEL_ROUTES.has(routeId);
    return {
      key: harvard ? 'bus+harvard' : 'bus',
      filter: (t) => t.kind === 'road' || (harvard && t.line === 'Bus'),
      tol: 10, minRun: harvard ? 40 : 250, portal: true,
    };
  }
  return null;
}

// Depth (m, positive down) for each point of a route shape [lng, lat][], densified to <= 8m:
// returns [lng, lat, -depth][] (altitude below the street, for track.js).
export function shapeWithDepth(coords, group, routeId) {
  const prof = profile(group, routeId);
  const dense = densify(coords, 8);
  if (!prof) return dense.map(([lng, lat]) => [lng, lat, 0]);
  const grid = indexFor(prof.key, prof.filter);
  const n = dense.length;
  const depth = new Float32Array(n);
  const hit = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = dense[i][0] * KX;
    const y = dense[i][1] * KY;
    // Direction of travel here.
    const j0 = Math.max(0, i - 1);
    const j1 = Math.min(n - 1, i + 1);
    const tx = (dense[j1][0] - dense[j0][0]) * KX;
    const ty = (dense[j1][1] - dense[j0][1]) * KY;
    const tl = Math.hypot(tx, ty) || 1;
    let best = null;
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (const s of grid.get(`${gx},${gy}`) || []) {
          const dx = s.bx - s.ax;
          const dy = s.by - s.ay;
          const l2 = dx * dx + dy * dy;
          if (l2 < 1e-6) continue;
          const along = (dx * tx + dy * ty) / (Math.sqrt(l2) * tl);
          if (Math.abs(along) < 0.6) continue; // crossing it, not running in it
          const u = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / l2));
          let d = Math.hypot(s.ax + dx * u - x, s.ay + dy * u - y);
          if (d > prof.tol) continue;
          // Prefer the tunnel running our way: one-way road tubes, and the stacked tracks at
          // Harvard and Porter (OSM draws each track in its direction of travel).
          if (along < 0) d += s.way.oneway ? 1e3 : s.way.kind === 'metro' ? 12 : 0;
          if (d > 1e3) continue;
          if (!best || d < best.d) best = { d, depth: s.da + (s.db - s.da) * u };
        }
      }
    }
    if (best) {
      depth[i] = best.depth;
      hit[i] = 1;
    }
  }
  // Keep runs long enough to be real (and, for roads, that come in from a portal or a terminal).
  let i = 0;
  while (i < n) {
    if (!hit[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && hit[j + 1]) j++;
    let len = 0;
    for (let k = i + 1; k <= j; k++) len += Math.hypot((dense[k][0] - dense[k - 1][0]) * KX, (dense[k][1] - dense[k - 1][1]) * KY);
    const entersAtPortal = depth[i] < 2.5 || depth[j] < 2.5 || i === 0 || j === n - 1;
    if (len < prof.minRun || (prof.portal && !entersAtPortal)) for (let k = i; k <= j; k++) depth[k] = 0;
    i = j + 1;
  }
  return dense.map(([lng, lat], k) => [lng, lat, -depth[k]]);
}

function densify(coords, step) {
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) {
      const [a0, a1] = coords[i - 1];
      const [b0, b1] = coords[i];
      const L = Math.hypot((b0 - a0) * KX, (b1 - a1) * KY);
      const k = Math.floor(L / step);
      for (let j = 1; j <= k; j++) out.push([a0 + ((b0 - a0) * j) / (k + 1), a1 + ((b1 - a1) * j) / (k + 1)]);
    }
    out.push([coords[i][0], coords[i][1]]);
  }
  return out;
}
