// Trees, shrubs, flowers and grass ground for one z14 tile. Runs in the tile worker.
//
// The tiles have no individual trees (OSM natural=tree points aren't in OpenMapTiles), so they
// are planted procedurally:
// - in green areas (landcover grass / wood / scrub / garden / flowerbed, landuse cemetery),
//   with a density per area type, clustered into groves and open lawns by low-frequency noise;
// - as street trees along residential and main streets, at the sidewalk.
// Nothing is planted on buildings, water, roads, paths or tracks: those are rasterized into a
// 2m mask first. The same mask (plus tree shadows) is sent to the grass shader, which cuts the
// roads and water out of the grass, draws paths as gravel and darkens the ground under trees.
//
// Positions are meters from the tile's north-west corner (x east, y north, so y <= 0).
import { ShapeUtils, Vector2 } from 'three';
import { classifyRings } from '@mapbox/vector-tile';
import { indexArray } from './gpu';

const CELL = 2; // meters per mask cell
const BUILDING = 1;
const WATER = 2;
const ROAD = 4;
const PATH = 8;

// Ground kinds (also the grass shader's aKind).
const LAWN = 1;
const GARDEN = 2;
const WOOD = 3;
const SCRUB = 4;
const FLOWERS = 5;
const PITCH = 6;
const CEMETERY = 7;

const LANDCOVER_GRASS = {
  park: LAWN, grass: LAWN, recreation_ground: LAWN, meadow: LAWN, village_green: LAWN,
  garden: GARDEN, allotments: GARDEN, scrub: SCRUB, heath: SCRUB, flowerbed: FLOWERS,
};
const LANDUSE = { cemetery: CEMETERY, pitch: PITCH, grass: LAWN };

// Half widths (m) of what each transportation class covers on the ground.
const ROAD_HW = {
  motorway: 10, trunk: 9, primary: 7, secondary: 6.5, tertiary: 5.5, minor: 4.5, service: 3,
  track: 2, raceway: 4, busway: 4, rail: 3, transit: 2.5, path: 1.1,
};
// Half widths (m) of runway and taxiway lines (Logan's runways are 150 ft wide).
const AERO_HW = { runway: 23, taxiway: 11.5 };
// Street trees: chance of a tree at each sidewalk slot.
const STREET = { minor: 0.5, tertiary: 0.45, secondary: 0.38, primary: 0.32 };
const STREET_STEP = 9.5;

// Per 1000 m²: trees, shrubs; share of conifers; share of shrubs that are flowering.
const PLANTING = {
  [LAWN]: { trees: 6, shrubs: 1.5, conifer: 0.12, flowers: 0.1 },
  [GARDEN]: { trees: 5, shrubs: 10, conifer: 0.15, flowers: 0.35 },
  [WOOD]: { trees: 16, shrubs: 4, conifer: 0.35, flowers: 0 },
  [SCRUB]: { trees: 1, shrubs: 22, conifer: 0.2, flowers: 0 },
  [FLOWERS]: { trees: 0, shrubs: 30, conifer: 0, flowers: 0.8 },
  [PITCH]: { trees: 0, shrubs: 0, conifer: 0, flowers: 0 },
  [CEMETERY]: { trees: 8, shrubs: 1.5, conifer: 0.3, flowers: 0.05 },
};
const GRID = 5; // meters between candidate spots in green areas

const LEAF = [
  [0.3, 0.52, 0.2], [0.36, 0.58, 0.22], [0.25, 0.46, 0.18], [0.42, 0.6, 0.24],
  [0.29, 0.5, 0.3], [0.48, 0.62, 0.22],
];
const NEEDLE = [[0.15, 0.34, 0.22], [0.18, 0.4, 0.25], [0.13, 0.3, 0.2]];
const SHRUB = [[0.3, 0.5, 0.22], [0.36, 0.56, 0.26], [0.26, 0.44, 0.24]];
const BLOOM = [[0.93, 0.36, 0.5], [0.98, 0.82, 0.26], [0.66, 0.42, 0.85], [0.96, 0.6, 0.72], [0.95, 0.95, 0.9]];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise in [0, 1].
function noise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

// Scanline-fill a polygon (rings in tile units, even-odd) into an N x N raster.
function fillPoly(N, rings, f, apply) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of rings) for (const p of ring) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const r0 = Math.max(0, Math.floor(minY * f));
  const r1 = Math.min(N - 1, Math.ceil(maxY * f));
  const xs = [];
  for (let r = r0; r <= r1; r++) {
    const yc = r + 0.5;
    xs.length = 0;
    for (const ring of rings) {
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        const ay = a.y * f;
        const by = b.y * f;
        if ((ay <= yc) !== (by <= yc)) xs.push(a.x * f + ((yc - ay) / (by - ay)) * (b.x - a.x) * f);
      }
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const c0 = Math.max(0, Math.ceil(xs[i] - 0.5));
      const c1 = Math.min(N - 1, Math.floor(xs[i + 1] - 0.5));
      for (let c = c0; c <= c1; c++) apply(r * N + c);
    }
  }
}

function stampDisc(buf, N, cx, cy, r, bit) {
  const R = Math.ceil(r);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  for (let dy = -R; dy <= R; dy++) {
    const y = y0 + dy;
    if (y < 0 || y >= N) continue;
    for (let dx = -R; dx <= R; dx++) {
      const x = x0 + dx;
      if (x < 0 || x >= N) continue;
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) buf[y * N + x] |= bit;
    }
  }
}

// A thick line (tile units) into the mask.
function stampLine(buf, N, line, f, r, bit) {
  for (let i = 1; i < line.length; i++) {
    const ax = line[i - 1].x * f;
    const ay = line[i - 1].y * f;
    const bx = line[i].x * f;
    const by = line[i].y * f;
    const len = Math.hypot(bx - ax, by - ay);
    // Skip segments far outside the tile.
    if (Math.max(ax, bx) < -r || Math.min(ax, bx) > N + r || Math.max(ay, by) < -r || Math.min(ay, by) > N + r) continue;
    const steps = Math.max(1, Math.ceil(len / 0.7));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      stampDisc(buf, N, ax + (bx - ax) * t, ay + (by - ay) * t, r, bit);
    }
  }
}

// Sutherland-Hodgman against [0, E]^2, on {x, y} points.
function clipRing(pts, E) {
  const inside = [(p) => p.x >= 0, (p) => p.x <= E, (p) => p.y >= 0, (p) => p.y <= E];
  const cut = [
    (a, b) => ({ x: 0, y: a.y + ((b.y - a.y) * (0 - a.x)) / (b.x - a.x) }),
    (a, b) => ({ x: E, y: a.y + ((b.y - a.y) * (E - a.x)) / (b.x - a.x) }),
    (a, b) => ({ x: a.x + ((b.x - a.x) * (0 - a.y)) / (b.y - a.y), y: 0 }),
    (a, b) => ({ x: a.x + ((b.x - a.x) * (E - a.y)) / (b.y - a.y), y: E }),
  ];
  let out = pts;
  for (let k = 0; k < 4 && out.length; k++) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i];
      const b = inp[(i + 1) % inp.length];
      const ain = inside[k](a);
      if (ain) out.push(a);
      if (ain !== inside[k](b)) out.push(cut[k](a, b));
    }
  }
  // Drop repeats and the closing point.
  const clean = [];
  for (const p of out) {
    const q = clean[clean.length - 1];
    if (!q || Math.abs(q.x - p.x) > 1e-6 || Math.abs(q.y - p.y) > 1e-6) clean.push(p);
  }
  while (clean.length > 1 && Math.abs(clean[0].x - clean[clean.length - 1].x) < 1e-6 && Math.abs(clean[0].y - clean[clean.length - 1].y) < 1e-6) clean.pop();
  return clean.length >= 3 ? clean : null;
}

class Plants {
  constructor() {
    this.matrix = [];
    this.color = [];
  }
  // Instance matrix: rotate about z, scale (r, r, h), at (x, y, 0). Column-major.
  add(x, y, r, h, angle, color) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.matrix.push(c * r, s * r, 0, 0, -s * r, c * r, 0, 0, 0, 0, h, 0, x, y, 0, 1);
    this.color.push(color[0], color[1], color[2]);
  }
  finish() {
    return { matrix: new Float32Array(this.matrix), color: new Float32Array(this.color) };
  }
}

export function buildGreenery(layers, z, x, y, origin) {
  const E = (layers.landcover || layers.transportation || layers.building)?.extent || 4096;
  const tm = 1 / 2 ** z;
  const k = tm / E / origin.s; // meters per tile unit
  const size = E * k; // tile edge in meters
  const N = Math.ceil(size / CELL);
  const f = k / CELL; // tile units -> mask cells
  const corner = [(x * tm - origin.x) / origin.s, (origin.y - y * tm) / origin.s];
  const mask = new Uint8Array(N * N);
  const ground = new Uint8Array(N * N);
  const occupied = new Uint8Array(N * N);
  const shadow = new Uint8Array(N * N);
  const grassPolys = []; // { kind, poly, lift }
  const rand = rng(x * 73856093 + y * 19349663);

  // Green areas: landuse first, landcover on top.
  for (const [name, kindOf, lift] of [
    ['landuse', (p) => LANDUSE[p.class], 0.04],
    ['landcover', (p) => (p.class === 'wood' ? WOOD : p.class === 'grass' ? LANDCOVER_GRASS[p.subclass] ?? LAWN : null), 0.06],
  ]) {
    const layer = layers[name];
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const ft = layer.feature(i);
      if (ft.type !== 3) continue;
      const kind = kindOf(ft.properties);
      if (!kind) continue;
      for (const poly of classifyRings(ft.loadGeometry())) {
        fillPoly(N, poly, f, (j) => (ground[j] = kind));
        grassPolys.push({ kind, poly, lift });
      }
    }
  }

  // Where nothing grows.
  for (const [name, bit] of [['water', WATER], ['building', BUILDING]]) {
    const layer = layers[name];
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const ft = layer.feature(i);
      if (ft.type !== 3) continue;
      for (const poly of classifyRings(ft.loadGeometry())) fillPoly(N, poly, f, (j) => (mask[j] |= bit));
    }
  }
  // Airports: runways, taxiways and aprons are pavement (the grass shader cuts them out), and
  // nothing taller than grass grows anywhere inside the aerodrome.
  const airfield = new Uint8Array(N * N);
  const aero = layers.aeroway;
  if (aero) {
    for (let i = 0; i < aero.length; i++) {
      const ft = aero.feature(i);
      const cls = ft.properties.class;
      if (ft.type === 3 && (cls === 'aerodrome' || cls === 'apron' || cls === 'runway' || cls === 'taxiway')) {
        for (const poly of classifyRings(ft.loadGeometry())) {
          fillPoly(N, poly, f, cls === 'aerodrome' ? (j) => (airfield[j] = 1) : (j) => (mask[j] |= ROAD));
        }
      } else if (ft.type === 2 && AERO_HW[cls]) {
        for (const line of ft.loadGeometry()) stampLine(mask, N, line, f, AERO_HW[cls] / CELL, ROAD);
      }
    }
  }

  const streets = [];
  const roads = layers.transportation;
  if (roads) {
    for (let i = 0; i < roads.length; i++) {
      const ft = roads.feature(i);
      const p = ft.properties;
      if (ft.type !== 2 || p.brunnel === 'tunnel') continue;
      const hw = ROAD_HW[p.class];
      if (!hw) continue;
      const lines = ft.loadGeometry();
      for (const line of lines) stampLine(mask, N, line, f, hw / CELL, p.class === 'path' ? PATH : ROAD);
      if (STREET[p.class] && p.brunnel !== 'bridge') for (const line of lines) streets.push({ line, hw, chance: STREET[p.class] });
    }
  }

  // Is a disc (cells) clear of these mask bits and of other plants?
  const clear = (cx, cy, r, bits) => {
    const R = Math.ceil(r);
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    for (let dy = -R; dy <= R; dy++) {
      const yy = y0 + dy;
      if (yy < 0 || yy >= N) continue;
      for (let dx = -R; dx <= R; dx++) {
        const xx = x0 + dx;
        if (xx < 0 || xx >= N || dx * dx + dy * dy > r * r + 1) continue;
        const j = yy * N + xx;
        if (occupied[j] || mask[j] & bits) return false;
      }
    }
    return true;
  };
  const occupy = (cx, cy, r) => stampDisc(occupied, N, cx, cy, Math.max(0.6, r), 1);
  // Soft canopy shadow on the ground, cast away from the sun (south-southwest).
  const castShadow = (mx, my, r, h) => {
    const cx = (mx + 0.35 * h * 0.6) / CELL;
    const cy = (my + 0.7 * h * 0.6) / CELL; // my grows southward: shadows fall north
    const rc = r / CELL;
    const R = Math.ceil(rc);
    for (let dy = -R; dy <= R; dy++) {
      const yy = Math.floor(cy) + dy;
      if (yy < 0 || yy >= N) continue;
      for (let dx = -R; dx <= R; dx++) {
        const xx = Math.floor(cx) + dx;
        if (xx < 0 || xx >= N) continue;
        const d = Math.hypot(xx + 0.5 - cx, yy + 0.5 - cy) / rc;
        if (d >= 1) continue;
        const v = Math.round(255 * (1 - d * d));
        const j = yy * N + xx;
        if (v > shadow[j]) shadow[j] = v;
      }
    }
  };

  const deciduous = new Plants();
  const conifer = new Plants();
  const shrub = new Plants();
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const tint = (c, amt = 0.12) => {
    const m = 1 - amt + rand() * amt * 2;
    return [c[0] * m, c[1] * m, c[2] * m];
  };
  // mx, my: meters from the tile's north-west corner, my growing southward.
  const plantTree = (mx, my, r, h, isConifer) => {
    (isConifer ? conifer : deciduous).add(mx, -my, r, h, rand() * Math.PI * 2, tint(pick(isConifer ? NEEDLE : LEAF)));
    occupy(mx / CELL, my / CELL, (r * 0.55) / CELL);
    castShadow(mx, my, r, h);
  };

  // Street trees, one sidewalk slot every STREET_STEP meters on each side.
  for (const { line, hw, chance } of streets) {
    let carry = rand() * STREET_STEP;
    for (let i = 1; i < line.length; i++) {
      const ax = line[i - 1].x * k;
      const ay = line[i - 1].y * k;
      const bx = line[i].x * k;
      const by = line[i].y * k;
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 1e-3) continue;
      const ux = (bx - ax) / len;
      const uy = (by - ay) / len;
      let s = carry;
      for (; s < len; s += STREET_STEP + (rand() - 0.5) * 3) {
        for (const side of [-1, 1]) {
          if (rand() > chance) continue;
          const off = hw + 1.6 + rand() * 0.6;
          const mx = ax + ux * s - uy * off * side;
          const my = ay + uy * s + ux * off * side;
          if (mx < 0 || my < 0 || mx >= size || my >= size) continue;
          if (airfield[Math.floor(my / CELL) * N + Math.floor(mx / CELL)]) continue;
          const r = 2.4 + rand() * 2;
          const cx = mx / CELL;
          const cy = my / CELL;
          // Trunk clear of roads and water; canopy mostly clear of walls.
          if (!clear(cx, cy, 0.5, ROAD | WATER) || !clear(cx, cy, (r * 0.6) / CELL, BUILDING)) continue;
          plantTree(mx, my, r, r * (2.1 + rand() * 0.7), false);
        }
      }
      carry = s - len;
    }
  }

  // Green areas: jittered grid of candidate spots, thinned per area type, grouped into groves.
  const gx0 = x * size;
  const gy0 = y * size;
  const nG = Math.floor(size / GRID);
  const area = (GRID * GRID) / 1000;
  for (let gy = 0; gy < nG; gy++) {
    for (let gx = 0; gx < nG; gx++) {
      const mx = (gx + rand()) * GRID;
      const my = (gy + rand()) * GRID;
      const cx = mx / CELL;
      const cy = my / CELL;
      const j = Math.floor(cy) * N + Math.floor(cx);
      const kind = ground[j];
      if (!kind || mask[j] || airfield[j]) continue;
      const spec = PLANTING[kind];
      const grove = noise((gx0 + mx) / 70, (gy0 + my) / 70);
      const pTree = spec.trees * area * (0.2 + 1.6 * grove * grove);
      const pShrub = spec.shrubs * area * (0.5 + grove);
      const roll = rand();
      if (roll < pTree) {
        const isConifer = rand() < spec.conifer;
        const r = isConifer ? 1.6 + rand() * 1.4 : (kind === WOOD ? 2.5 : 2.8) + rand() * 3;
        const h = isConifer ? r * (3.2 + rand()) : r * (1.9 + rand() * 0.8);
        if (!clear(cx, cy, (r * 0.55) / CELL, BUILDING | WATER | ROAD | PATH)) continue;
        plantTree(mx, my, r, h, isConifer);
      } else if (roll < pTree + pShrub) {
        // A small clump of shrubs (or flowers).
        const flowers = rand() < spec.flowers;
        const n = 1 + Math.floor(rand() * 3);
        for (let q = 0; q < n; q++) {
          const sx = mx + (rand() - 0.5) * 3;
          const sy = my + (rand() - 0.5) * 3;
          const r = flowers ? 0.35 + rand() * 0.3 : 0.6 + rand() * 0.8;
          if (sx < 0 || sy < 0 || sx >= size || sy >= size) continue;
          if (!clear(sx / CELL, sy / CELL, r / CELL, BUILDING | WATER | ROAD | PATH)) continue;
          const h = flowers ? r * (0.9 + rand() * 0.4) : r * (1 + rand() * 0.5);
          shrub.add(sx, -sy, r, h, rand() * Math.PI * 2, tint(pick(flowers ? BLOOM : SHRUB), flowers ? 0.06 : 0.12));
          occupy(sx / CELL, sy / CELL, (r * 0.8) / CELL);
        }
      }
    }
  }

  // Grass ground: green polygons clipped to the tile and triangulated.
  const pos = [];
  const kinds = [];
  const idx = [];
  for (const { kind, poly, lift } of grassPolys) {
    const outer = clipRing(poly[0], E);
    if (!outer) continue;
    const holes = poly.slice(1).map((h) => clipRing(h, E)).filter(Boolean);
    const toV = (r) => r.map((p) => new Vector2(p.x, p.y));
    const contour = toV(outer);
    const holeV = holes.map(toV);
    let tris;
    try {
      tris = ShapeUtils.triangulateShape(contour, holeV);
    } catch {
      continue;
    }
    const base = pos.length / 3;
    for (const v of [contour, ...holeV].flat()) {
      pos.push(v.x * k, -v.y * k, lift);
      kinds.push(kind);
    }
    for (const t of tris) idx.push(base + t[0], base + t[1], base + t[2]);
  }

  // Ground texture for the grass shader: R path, G tree shadow, B road/track, A water.
  const tex = new Uint8Array(N * N * 4);
  for (let j = 0; j < N * N; j++) {
    const m = mask[j];
    tex[j * 4] = m & PATH ? 255 : 0;
    tex[j * 4 + 1] = shadow[j];
    tex[j * 4 + 2] = m & ROAD ? 255 : 0;
    tex[j * 4 + 3] = m & WATER ? 255 : 0;
  }

  return {
    corner,
    size: N * CELL,
    texSize: N,
    tex,
    grass: { position: new Float32Array(pos), kind: new Float32Array(kinds), index: indexArray(idx, pos.length / 3) },
    deciduous: deciduous.finish(),
    conifer: conifer.finish(),
    shrub: shrub.finish(),
  };
}
