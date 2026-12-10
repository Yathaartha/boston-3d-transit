// Bridge decks from the vector tile's transportation lines tagged brunnel=bridge. Runs in the
// tile worker next to geometry.js; positions are meters from the tile's north-west corner.
//
// Each bridge line becomes a deck ribbon: road surface (or ballast and rails) on top, concrete
// sides with a parapet, an underside, and piers. Real deck heights aren't in the data, so the
// height comes from the OSM `layer` (stacked interchanges) and ramps up from the bridge's ends.
// Ends cut by the tile edge stay at full height so neighbouring tiles meet.
//
// Also returns the transit (subway / light rail) deck segments, so trains can ride on them, and
// the road deck segments for buses.

import { deckOverride } from '../famous/bridgeSpecs';
import { indexArray } from './gpu';

const STEP = 5; // meters between profile samples
const LAYER_H = 6.5; // deck height per OSM layer
// Meters to climb from a free bridge end to full height. Must stay under the tile buffer
// (64 units, ~28m at z14), so neighbouring tiles agree on heights at their shared edge.
const RAMP = 24;
const THICK = 1.1; // deck slab
const PIER_EVERY = 32;

const ASPHALT_EDGE = [176, 172, 164];
const CONCRETE = [205, 200, 190];
const UNDERSIDE = [150, 146, 138];
const PIER = [186, 180, 170];
const RAIL = [120, 118, 116];
const YELLOW_PAINT = [232, 190, 40];

// width (m; w1 for one-way ways), top color, parapet height, height bias (keeps overlapping
// decks from z-fighting). Road decks are asphalt like the streets in mapStyle.js; two-way main
// road decks get a double yellow center line (center).
const CLASS = {
  motorway: { w: 14, w1: 13, top: [98, 102, 109], parapet: 1.0, bias: 0 },
  trunk: { w: 15, w1: 10.5, top: [98, 102, 109], parapet: 1.0, bias: 0, center: true },
  primary: { w: 15, w1: 10.5, top: [108, 112, 119], parapet: 0.9, bias: 0.05, center: true },
  secondary: { w: 13, w1: 9.5, top: [108, 112, 119], parapet: 0.9, bias: 0.05, center: true },
  tertiary: { w: 11, w1: 8.5, top: [119, 123, 129], parapet: 0.9, bias: 0.1, center: true },
  minor: { w: 9, w1: 7, top: [119, 123, 129], parapet: 0.9, bias: 0.1 },
  service: { w: 5, top: [136, 139, 144], parapet: 0.8, bias: 0.1 },
  track: { w: 4, top: [226, 214, 196], parapet: 0.8, bias: 0.15 },
  path: { w: 3, top: [226, 214, 196], parapet: 1.0, bias: -0.15 },
  rail: { w: 4.6, top: [140, 132, 122], parapet: 0.5, bias: 0.2, rails: true },
  transit: { w: 4.4, top: [140, 132, 122], parapet: 0.5, bias: 0.3, rails: true },
};

class Out {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.idx = [];
    this.n = 0;
  }
  quad(a, b, c, d, nrm, color) {
    const i = this.n;
    for (const p of [a, b, c, d]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(Math.round(nrm[0] * 127), Math.round(nrm[1] * 127), Math.round(nrm[2] * 127));
      this.col.push(color[0], color[1], color[2]);
    }
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    this.n += 4;
  }
  // Oriented box: center (x, y), unit axis (ux, uy), half length/width, z0..z1.
  box(x, y, ux, uy, hl, hw, z0, z1, color) {
    const vx = -uy;
    const vy = ux;
    const c = (sl, sw, z) => [x + ux * hl * sl + vx * hw * sw, y + uy * hl * sl + vy * hw * sw, z];
    this.quad(c(-1, -1, z1), c(1, -1, z1), c(1, 1, z1), c(-1, 1, z1), [0, 0, 1], color);
    this.quad(c(-1, -1, z0), c(1, -1, z0), c(1, -1, z1), c(-1, -1, z1), [-vx, -vy, 0], color);
    this.quad(c(1, 1, z0), c(-1, 1, z0), c(-1, 1, z1), c(1, 1, z1), [vx, vy, 0], color);
    this.quad(c(1, -1, z0), c(1, 1, z0), c(1, 1, z1), c(1, -1, z1), [ux, uy, 0], color);
    this.quad(c(-1, 1, z0), c(-1, -1, z0), c(-1, -1, z1), c(-1, 1, z1), [-ux, -uy, 0], color);
  }
}

const smooth = (t) => t * t * (3 - 2 * t);

// Resample a line (tile units) every STEP meters, with distance s along it.
function densify(line, k) {
  const out = [{ x: line[0].x, y: line[0].y, s: 0 }];
  let s = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y) * k;
    if (len < 1e-6) continue;
    const n = Math.max(1, Math.ceil(len / STEP));
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, s: s + len * t });
    }
    s += len;
  }
  return out;
}

// Liang-Barsky: the part of segment a->b inside [0, E]^2 as [t0, t1], or null.
function clipSeg(a, b, E) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x], [dx, E - a.x], [-dy, a.y], [dy, E - a.y]]) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
  }
  return t0 < t1 ? [t0, t1] : null;
}

// Bridge "lines" that are really indoor walkways or platforms: no deck.
const SKIP_SUBCLASS = new Set(['corridor', 'platform']);
// Street classes. Where one of these crosses a highway or railway on dry land, it is a
// street over a cut (the Mass Pike, the Southwest Corridor): it stays at street level.
const STREET = new Set(['primary', 'secondary', 'tertiary', 'minor', 'service', 'track']);
const UNDER = new Set(['motorway', 'trunk', 'rail', 'transit']);
// Decks buses can drive on.
const ROAD_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']);
const FLAT_H = 0.3; // deck height of a street-level bridge
const SIDEWALK_REACH = 16; // meters: a path bridge this close to a flat street bridge is its sidewalk

// Water as a coarse raster over the tile and its buffer (even-odd scanline fill).
function waterRaster(water, E) {
  const N = 512;
  const lo = -128;
  const cell = (E + 256) / N;
  const grid = new Uint8Array(N * N);
  if (water) {
    for (let i = 0; i < water.length; i++) {
      const f = water.feature(i);
      if (f.type !== 3) continue;
      const rings = f.loadGeometry();
      for (let r = 0; r < N; r++) {
        const yc = lo + (r + 0.5) * cell;
        const xs = [];
        for (const ring of rings) {
          for (let j = 0, k = ring.length - 1; j < ring.length; k = j++) {
            const a = ring[k];
            const b = ring[j];
            if ((a.y > yc) !== (b.y > yc)) xs.push(a.x + ((yc - a.y) / (b.y - a.y)) * (b.x - a.x));
          }
        }
        xs.sort((p, q) => p - q);
        for (let j = 0; j + 1 < xs.length; j += 2) {
          const c0 = Math.max(0, Math.ceil((xs[j] - lo) / cell - 0.5));
          const c1 = Math.min(N - 1, Math.floor((xs[j + 1] - lo) / cell - 0.5));
          for (let c = c0; c <= c1; c++) grid[r * N + c] = 1;
        }
      }
    }
  }
  return (p) => {
    const c = Math.floor((p.x - lo) / cell);
    const r = Math.floor((p.y - lo) / cell);
    return c >= 0 && r >= 0 && c < N && r < N && grid[r * N + c] === 1;
  };
}

function segsCross(a, b, c, d) {
  const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

// Does polyline `line` cross any of `unders` ({ line, box })?
function crossesAny(line, unders) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of line) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  for (const u of unders) {
    if (u.box[0] > x1 || u.box[2] < x0 || u.box[1] > y1 || u.box[3] < y0) continue;
    for (let i = 1; i < line.length; i++) {
      for (let j = 1; j < u.line.length; j++) if (segsCross(line[i - 1], line[i], u.line[j - 1], u.line[j])) return true;
    }
  }
  return false;
}

// Distance from point p to polyline pts (tile units), and the height there.
function nearestOnLine(p, pts) {
  let best = Infinity;
  let h = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const d = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
    if (d < best) {
      best = d;
      h = a.h + (b.h - a.h) * t;
    }
  }
  return { d: best, h };
}

// OSM splits one bridge into many ways (at every lane change, ramp, layer change...). Each way
// ramping down at its own ends made bridges dip to the ground at every joint. So the bridge
// lines of a tile are joined into a graph at shared end points, and a deck only comes down at
// a free end: an end that touches no other bridge line, isn't cut by the tile edge, and doesn't
// merge into the side of another deck (a ramp joining a viaduct). Heights ramp by the distance,
// along the graph, to the nearest free end, and blend between layers where ways of different
// OSM `layer` meet.
export function buildBridges(layer, z, x, y, origin, water) {
  const E = layer.extent;
  const tm = 1 / 2 ** z;
  const k = tm / E / origin.s; // meters per tile unit
  const corner = [(x * tm - origin.x) / origin.s, (origin.y - y * tm) / origin.s];
  const out = new Out();
  const rail = []; // transit deck segments: ax, ay, ha, bx, by, hb (local meters)
  const road = []; // road deck segments, see addDeck
  const cut = (p) => p.x < -56 || p.y < -56 || p.x > E + 56 || p.y > E + 56; // at the buffer edge

  // 1. Collect the bridge lines and the nodes (shared end points) joining them.
  const items = [];
  const nodes = new Map();
  const nodeAt = (p) => {
    const key = `${Math.round(p.x)},${Math.round(p.y)}`;
    let n = nodes.get(key);
    if (!n) nodes.set(key, (n = { p, cut: cut(p), items: [], dist: Infinity, attach: null }));
    return n;
  };
  const unders = []; // highways and railways not on a bridge (at grade, in a cut or tunnel)
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const pr = f.properties;
    if (f.type !== 2) continue;
    if (pr.brunnel !== 'bridge') {
      if (UNDER.has(pr.class)) {
        for (const line of f.loadGeometry()) {
          const xs = line.map((p) => p.x);
          const ys = line.map((p) => p.y);
          unders.push({ line, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
        }
      }
      continue;
    }
    if (SKIP_SUBCLASS.has(pr.subclass)) continue;
    const base = CLASS[pr.class];
    if (!base) continue;
    const oneway = pr.oneway === 1 || pr.oneway === -1 || pr.ramp === 1;
    const spec = base.w1 ? { ...base, w: oneway ? base.w1 : base.w, center: base.center && !oneway } : base;
    const lvl = Math.max(1, Math.min(4, Number(pr.layer) || 1));
    for (const line of f.loadGeometry()) {
      if (line.length < 2) continue;
      const pts = densify(line, k);
      const L = pts[pts.length - 1].s;
      if (L < 0.5) continue;
      const it = {
        spec, lvl, pts, line, L, H: LAYER_H * lvl, cls: pr.class, transit: pr.class === 'transit',
        road: ROAD_CLASSES.has(pr.class), dir: pr.oneway === 1 ? 1 : pr.oneway === -1 ? -1 : 0,
      };
      it.A = nodeAt(line[0]);
      it.B = nodeAt(line[line.length - 1]);
      it.A.items.push(it);
      it.B.items.push(it);
      items.push(it);
    }
  }

  // Close the short at-grade gaps OSM leaves between two bridges of one road (over a channel,
  // then over the tracks): two loose ends of the same class, a few meters apart and pointing at
  // each other, get a deck between them instead of both dipping to the ground.
  const loose = [];
  for (const it of items) {
    for (const [n, a, b] of [[it.A, it.line[0], it.line[1]], [it.B, it.line[it.line.length - 1], it.line[it.line.length - 2]]]) {
      if (n.cut || n.items.length !== 1) continue;
      const l = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      loose.push({ it, n, dx: (a.x - b.x) / l, dy: (a.y - b.y) / l });
    }
  }
  const GAP = 30 / k;
  for (let i = 0; i < loose.length; i++) {
    for (let j = i + 1; j < loose.length; j++) {
      const p = loose[i];
      const q = loose[j];
      if (p.it === q.it || p.it.cls !== q.it.cls || p.n.items.length !== 1 || q.n.items.length !== 1) continue;
      const vx = q.n.p.x - p.n.p.x;
      const vy = q.n.p.y - p.n.p.y;
      const d = Math.hypot(vx, vy);
      if (d > GAP || d < 1e-6) continue;
      if (p.dx * vx + p.dy * vy < 0.9 * d || -(q.dx * vx + q.dy * vy) < 0.9 * d) continue;
      const line = [p.n.p, q.n.p];
      const pts = densify(line, k);
      const it = { ...p.it, pts, line, L: pts[pts.length - 1].s, A: p.n, B: q.n, wet: false };
      it.H = Math.max(p.it.H, q.it.H);
      p.n.items.push(it);
      q.n.items.push(it);
      items.push(it);
    }
  }

  // 2. Connected groups of bridge lines.
  const isWater = waterRaster(water, E);
  for (const it of items) it.wet = it.pts.some(isWater);
  const groups = [];
  const seen = new Set();
  for (const it of items) {
    if (seen.has(it)) continue;
    const group = [];
    const stack = [it];
    seen.add(it);
    while (stack.length) {
      const c = stack.pop();
      group.push(c);
      c.group = group;
      for (const n of [c.A, c.B]) for (const o of n.items) if (!seen.has(o)) (seen.add(o), stack.push(o));
    }
    groups.push(group);
  }

  // Streets over a cut stay at street level, and so do the sidewalks drawn beside them; the
  // road itself then only gets a curb, the sidewalks keep the railings. Footbridges, bridges
  // over water and anything joined to a higher deck keep their rise.
  const flat = items.filter((it) => STREET.has(it.cls) && it.lvl === 1
    && !it.group.some((o) => o.wet || o.lvl > 1) && crossesAny(it.line, unders));
  for (const it of flat) {
    it.H = FLAT_H;
    it.parapet = 0.15;
  }
  for (const it of items) {
    if (it.cls !== 'path' || it.wet || it.H === FLAT_H) continue;
    const mid = it.pts[it.pts.length >> 1];
    if (flat.some((o) => nearestOnLine(mid, o.pts).d < SIDEWALK_REACH / k)) it.H = FLAT_H;
  }

  // A group that never reaches the tile edge and is short is a small crossing (over a brook,
  // a path) and barely rises.
  for (const group of groups) {
    const len = group.reduce((s, c) => s + c.L, 0);
    const reachesEdge = group.some((c) => c.A.cut || c.B.cut);
    for (const c of group) {
      c.groupLen = reachesEdge ? Infinity : len;
      if (!reachesEdge) c.H = Math.min(c.H, 0.6 + 0.08 * len);
    }
  }

  const profile = () => {
    // Distance along the graph from every node to the nearest free end (Dijkstra; few nodes).
    const free = (n) => !n.cut && !n.attach && n.items.length === 1;
    for (const n of nodes.values()) n.dist = free(n) ? 0 : Infinity;
    const open = [...nodes.values()].filter((n) => n.dist === 0);
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].dist < open[bi].dist) bi = i;
      const n = open.splice(bi, 1)[0];
      for (const it of n.items) {
        const m = it.A === n ? it.B : it.A;
        if (n.dist + it.L < m.dist) {
          if (m.dist === Infinity) open.push(m);
          m.dist = n.dist + it.L;
        }
      }
    }
    // Height each node settles at where ways meet: the mean of their deck heights.
    const nodeH = (n, it) => {
      if (n.attach) return n.attach.h;
      if (n.items.length < 2) return it.H;
      return n.items.reduce((s, o) => s + o.H, 0) / n.items.length;
    };
    for (const it of items) {
      const { L, H, pts } = it;
      const hA = nodeH(it.A, it);
      const hB = nodeH(it.B, it);
      const dA = it.A.dist;
      const dB = it.B.dist;
      let R = Math.min(RAMP, 0.4 * it.groupLen);
      // A ramp merging into another deck must arrive at full height.
      if (it.A.attach) R = Math.min(R, L + dB);
      if (it.B.attach) R = Math.min(R, L + dA);
      const RB = Math.min(30, 0.45 * L);
      for (const p of pts) {
        const s = p.s;
        const ramp = smooth(Math.min(1, Math.min(s + dA, L - s + dB) / Math.max(R, 1e-3)));
        const wa = RB > 0 ? 1 - smooth(Math.min(1, s / RB)) : 0;
        const wb = RB > 0 ? 1 - smooth(Math.min(1, (L - s) / RB)) : 0;
        const level = H + (hA - H) * wa + (hB - H) * wb;
        p.h = Math.max(0.15, level * ramp);
      }
    }
  };

  // 3. First pass, then let loose ends that merge into the side of another deck (slip ramps,
  // sidewalks drawn beside a road bridge) take that deck's height, and settle again.
  profile();
  let attached = false;
  for (const n of nodes.values()) {
    if (n.cut || n.items.length !== 1) continue;
    const own = n.items[0];
    let best = null;
    for (const o of items) {
      if (o === own || Math.abs(o.lvl - own.lvl) > 1) continue;
      const hit = nearestOnLine(n.p, o.pts);
      const reach = (o.spec.w / 2 + 2) / k;
      if (hit.d < reach && hit.h > 1 && (!best || hit.h > best.h)) best = hit;
    }
    if (best) {
      n.attach = best;
      attached = true;
    }
  }
  if (attached) profile();

  // The famous bridges (Zakim, Longfellow, Tobin...) have real deck heights and their own
  // towers, arches and trusses (src/lib/famous): take their heights, and leave out the piers.
  const lngOf = (p) => ((x + p.x / E) / 2 ** z) * 360 - 180;
  const latOf = (p) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p.y / E)) / 2 ** z))) * 180) / Math.PI;
  for (const it of items) {
    for (const p of it.pts) {
      const o = deckOverride(lngOf(p), latOf(p), it.lvl);
      if (!o) continue;
      p.h += (o.h - p.h) * o.w;
      if (o.w > 0.3) p.noPier = true;
    }
  }

  for (const it of items) {
    for (const p of it.pts) p.h += it.spec.bias;
    addDeck(out, it.pts, it.spec, E, k, it.transit ? rail : null, it.parapet ?? it.spec.parapet, it.road ? road : null, it.dir);
  }

  return {
    corner,
    position: new Float32Array(out.pos),
    normal: new Int8Array(out.nrm),
    color: new Uint8Array(out.col),
    index: indexArray(out.idx, out.pos.length / 3),
    rail: new Float32Array(rail),
    road: new Float32Array(road),
  };
}

// road: collects road deck segments (ax, ay, ha, bx, by, hb, half width, dir: 1 / -1 one-way
// along / against a->b, 0 two-way), so buses can ride on them.
function addDeck(out, pts, spec, E, k, rail, parapet, road, dir) {
  const hw = spec.w / 2;
  let nextPier = PIER_EVERY / 2;
  for (let i = 1; i < pts.length; i++) {
    const A = pts[i - 1];
    const B = pts[i];
    const span = clipSeg(A, B, E);
    if (!span) continue;
    const lerp = (t) => ({
      x: (A.x + (B.x - A.x) * t) * k,
      y: -(A.y + (B.y - A.y) * t) * k,
      h: A.h + (B.h - A.h) * t,
      s: A.s + (B.s - A.s) * t,
    });
    const a = lerp(span[0]);
    const b = lerp(span[1]);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-3) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const vx = -uy; // left of travel
    const vy = ux;
    // Overlap a little at joints so bends don't open gaps.
    const ext = Math.min(0.6, len * 0.5);
    const ax = a.x - ux * ext;
    const ay = a.y - uy * ext;
    const bx = b.x + ux * ext;
    const by = b.y + uy * ext;
    const P = (px, py, side, h) => [px + vx * hw * side, py + vy * hw * side, h];

    // Top surface.
    out.quad(P(ax, ay, -1, a.h), P(bx, by, -1, b.h), P(bx, by, 1, b.h), P(ax, ay, 1, a.h), [0, 0, 1], spec.top);
    // Double yellow center line, a hair above the asphalt.
    if (spec.center) {
      for (const o of [-0.17, 0.17]) {
        const c = (px, py, s, h) => [px + vx * (o + s), py + vy * (o + s), h + 0.05];
        out.quad(c(ax, ay, -0.06, a.h), c(bx, by, -0.06, b.h), c(bx, by, 0.06, b.h), c(ax, ay, 0.06, a.h), [0, 0, 1], YELLOW_PAINT);
      }
    }
    // Sides, up to the parapet top.
    const za0 = Math.max(0, a.h - THICK);
    const zb0 = Math.max(0, b.h - THICK);
    const pa = a.h + parapet;
    const pb = b.h + parapet;
    out.quad(P(bx, by, 1, zb0), P(ax, ay, 1, za0), P(ax, ay, 1, pa), P(bx, by, 1, pb), [vx, vy, 0], CONCRETE);
    out.quad(P(ax, ay, -1, za0), P(bx, by, -1, zb0), P(bx, by, -1, pb), P(ax, ay, -1, pa), [-vx, -vy, 0], CONCRETE);
    // Parapet caps (thin strips along the edges) read as railings from above.
    for (const side of [-1, 1]) {
      const inner = side * (1 - 0.35 / hw);
      out.quad(P(ax, ay, inner, pa), P(bx, by, inner, pb), P(bx, by, side, pb), P(ax, ay, side, pa),
        [0, 0, 1], ASPHALT_EDGE);
    }
    // Underside.
    if (a.h > THICK + 0.2 || b.h > THICK + 0.2) {
      out.quad(P(ax, ay, 1, za0), P(bx, by, 1, zb0), P(bx, by, -1, zb0), P(ax, ay, -1, za0), [0, 0, -1], UNDERSIDE);
    }
    // Two rails and sleepers on rail decks.
    if (spec.rails) {
      for (const g of [-0.72, 0.72]) {
        const r = (px, py, o, h) => [px + vx * (g + o), py + vy * (g + o), h + 0.18];
        out.quad(r(ax, ay, -0.08, a.h), r(bx, by, -0.08, b.h), r(bx, by, 0.08, b.h), r(ax, ay, 0.08, a.h), [0, 0, 1], RAIL);
      }
      rail?.push(a.x, a.y, a.h, b.x, b.y, b.h);
    }
    road?.push(a.x, a.y, a.h, b.x, b.y, b.h, hw, dir);
    // Piers, spaced along the deck, where it is high enough to need them.
    while (nextPier < b.s) {
      if (nextPier >= a.s) {
        const t = (nextPier - a.s) / Math.max(1e-6, b.s - a.s);
        const h = a.h + (b.h - a.h) * t;
        if (h > 2.5 && !A.noPier && !B.noPier) {
          out.box(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, ux, uy, 0.8, hw * 0.75, 0, h - THICK, PIER);
        }
      }
      nextPier += PIER_EVERY;
    }
  }
}
