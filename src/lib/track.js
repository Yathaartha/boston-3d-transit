// Route shapes as measurable tracks: snap a point to "distance along the line",
// and turn a distance back into a position + heading.
//
// Distances are meters in a local flat projection around one origin. That's accurate to a
// fraction of a percent across the whole city, which is plenty for snapping and spacing cars.

const R = 6378137;
const DEG = Math.PI / 180;

export function makeProjector([lng0, lat0]) {
  const kx = DEG * R * Math.cos(lat0 * DEG);
  const ky = DEG * R;
  return {
    toXY: (lng, lat) => [(lng - lng0) * kx, (lat - lat0) * ky],
    toLngLat: (x, y) => [lng0 + x / kx, lat0 + y / ky],
  };
}

// coords: [lng, lat] or [lng, lat, altMeters]. Altitude defaults to 0 (street level); the
// underground step will fill it in. meta is copied onto the track (routeId, directionId, ...).
export function buildTrack(coords, proj, meta = {}) {
  const pts = [];
  for (const c of coords) {
    const prev = pts[pts.length - 1];
    if (prev && prev[0] === c[0] && prev[1] === c[1]) continue; // zero-length segment
    pts.push(c);
  }
  const n = pts.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const cum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [x, y] = proj.toXY(pts[i][0], pts[i][1]);
    xs[i] = x;
    ys[i] = y;
    if (i > 0) cum[i] = cum[i - 1] + Math.hypot(x - xs[i - 1], y - ys[i - 1]);
  }
  return { ...meta, coords: pts, xs, ys, cum, length: n ? cum[n - 1] : 0 };
}

// Segment grid for snapping: GRID_M cells, each listing the segments crossing its box. Built
// lazily once per track, O(n) space. A snap then looks at the cells in rings around the point
// and stops as soon as no farther ring can hold a closer segment: O(1) for a vehicle near its
// line, instead of scanning every segment of a 1000-point shape for each GPS fix.
const GRID_M = 150;
const MAX_RING = 3; // beyond this (vehicle far off its line) a plain scan is as cheap
const cellKey = (i, j) => (i + 32768) * 65536 + (j + 32768); // numeric: no string per lookup

function gridOf(track) {
  if (track.grid) return track.grid;
  const { xs, ys } = track;
  const grid = new Map();
  for (let i = 0; i < xs.length - 1; i++) {
    const i0 = Math.floor(Math.min(xs[i], xs[i + 1]) / GRID_M);
    const i1 = Math.floor(Math.max(xs[i], xs[i + 1]) / GRID_M);
    const j0 = Math.floor(Math.min(ys[i], ys[i + 1]) / GRID_M);
    const j1 = Math.floor(Math.max(ys[i], ys[i + 1]) / GRID_M);
    for (let a = i0; a <= i1; a++) {
      for (let b = j0; b <= j1; b++) {
        const k = cellKey(a, b);
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
    }
  }
  track.grid = grid;
  return grid;
}

// Closest point on the track to (x, y): { dist along track, offset from track } in meters.
// maxOffset: past this the caller doesn't care; the search may stop and return offset Infinity.
export function snapToTrack(track, x, y, maxOffset = Infinity) {
  const { xs, ys, cum } = track;
  let best = Infinity;
  let bestDist = 0;
  const seg = (i) => {
    const dx = xs[i + 1] - xs[i];
    const dy = ys[i + 1] - ys[i];
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((x - xs[i]) * dx + (y - ys[i]) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = xs[i] + dx * t - x;
    const py = ys[i] + dy * t - y;
    const d2 = px * px + py * py;
    if (d2 < best) {
      best = d2;
      bestDist = cum[i] + (cum[i + 1] - cum[i]) * t;
    }
  };
  if (xs.length < 2) return { dist: 0, offset: xs.length ? Math.hypot(xs[0] - x, ys[0] - y) : Infinity };

  const grid = gridOf(track);
  const ci = Math.floor(x / GRID_M);
  const cj = Math.floor(y / GRID_M);
  // Distance from the point to the edge of its own cell: ring r only holds points at least
  // (r - 1) * GRID_M + edge away.
  const edge = Math.min(x - ci * GRID_M, (ci + 1) * GRID_M - x, y - cj * GRID_M, (cj + 1) * GRID_M - y);
  for (let r = 0; r <= MAX_RING; r++) {
    for (let a = -r; a <= r; a++) {
      for (let b = -r; b <= r; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue; // ring r only
        const list = grid.get(cellKey(ci + a, cj + b));
        if (list) for (const i of list) seg(i);
      }
    }
    const reach = r * GRID_M + edge; // everything closer than this has been seen
    if (best <= reach * reach) return { dist: bestDist, offset: Math.sqrt(best) };
    if (reach >= maxOffset) return { dist: bestDist, offset: Infinity };
  }
  for (let i = 0; i < xs.length - 1; i++) seg(i); // far from the line: plain scan
  return { dist: bestDist, offset: Math.sqrt(best) };
}

// Position at a distance along the track (clamped to its ends).
// heading: radians counter-clockwise from east, pointing toward increasing distance.
export function pointAt(track, dist) {
  const { coords, xs, ys, cum, length } = track;
  const n = xs.length;
  if (n === 1) return { lng: coords[0][0], lat: coords[0][1], alt: coords[0][2] || 0, heading: 0 };
  const d = dist < 0 ? 0 : dist > length ? length : dist;

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi] - cum[lo];
  const t = seg > 0 ? (d - cum[lo]) / seg : 0;
  const a = coords[lo];
  const b = coords[hi];
  return {
    lng: a[0] + (b[0] - a[0]) * t,
    lat: a[1] + (b[1] - a[1]) * t,
    alt: (a[2] || 0) + ((b[2] || 0) - (a[2] || 0)) * t,
    heading: Math.atan2(ys[hi] - ys[lo], xs[hi] - xs[lo]),
  };
}
