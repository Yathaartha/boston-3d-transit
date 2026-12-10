// Vector-tile building footprints -> one mesh's typed arrays (walls + roofs) for a z14 tile.
// Runs in a worker. Positions are meters relative to the tile's north-west corner
// (x east, y north, z up); the mesh is placed at `corner` in the shared scene.
import { ShapeUtils, Vector2 } from 'three';
import { classifyRings } from '@mapbox/vector-tile';
import { classify, parseColour, STYLE, ROOF } from './style';
import { LANDMARK_BY_ID, isReplaced } from '../landmarks';
import { indexArray } from './gpu';

// What each vertex belongs to, read by the shader.
export const KIND = { WALL: 0, ROOF: 1, SLOPE: 2, GABLE: 3 };
const FLAG_FRONT = 1;
const FLAG_PLAIN = 2; // roof-kind surface drawn without roof texture (coping, chimney, HVAC)

const COPING = [214, 208, 196];
const CHIMNEY = [140, 63, 46];
const HVAC = [200, 204, 208];

// The tiles include a buffer around each tile. A footprint whose bounding box sits inside this
// margin arrived whole, so it is built once (in the tile holding its center) without clipping.
const WHOLE_MARGIN = 60; // tile units; the buffer is 64+

class Out {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.wall = [];
    this.col = [];
    this.info = [];
    this.span = [];
    this.idx = [];
    this.count = 0;
  }
  // One vertex. nrm: unit normal; u/len: position along a wall edge and that edge's length;
  // color rgb 0-255; info: [style, seed, kind, flags]; base/top: the wall's vertical span.
  v(x, y, z, n, u, len, color, info, base, top) {
    this.pos.push(x, y, z);
    this.nrm.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127));
    this.wall.push(u, len);
    this.col.push(color[0], color[1], color[2]);
    this.info.push(info[0], info[1], info[2], info[3]);
    this.span.push(base, top);
    return this.count++;
  }
  finish(corner, buildings) {
    return {
      corner,
      buildings,
      position: new Float32Array(this.pos),
      normal: new Int8Array(this.nrm),
      wall: new Float32Array(this.wall),
      color: new Uint8Array(this.col),
      info: new Uint8Array(this.info),
      span: new Float32Array(this.span),
      index: indexArray(this.idx, this.count),
    };
  }
}

const UP = [0, 0, 1];

function signedArea(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

// Sutherland-Hodgman against the tile square [0, E]^2.
function clipRing(pts, E) {
  const edges = [
    (p) => p[0] >= 0, (p) => p[0] <= E, (p) => p[1] >= 0, (p) => p[1] <= E,
  ];
  const cut = [
    (a, b) => { const t = (0 - a[0]) / (b[0] - a[0]); return [0, a[1] + (b[1] - a[1]) * t]; },
    (a, b) => { const t = (E - a[0]) / (b[0] - a[0]); return [E, a[1] + (b[1] - a[1]) * t]; },
    (a, b) => { const t = (0 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, 0]; },
    (a, b) => { const t = (E - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, E]; },
  ];
  let out = pts;
  for (let k = 0; k < 4 && out.length; k++) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i];
      const b = inp[(i + 1) % inp.length];
      const ain = edges[k](a);
      const bin = edges[k](b);
      if (ain) out.push(a);
      if (ain !== bin) out.push(cut[k](a, b));
    }
  }
  return out;
}

// Drop the closing point and repeated points.
function clean(ring) {
  const out = [];
  for (const p of ring) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev[0] - p[0]) < 1e-6 && Math.abs(prev[1] - p[1]) < 1e-6) continue;
    out.push(p);
  }
  while (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) out.pop();
    else break;
  }
  return out;
}

// Minimum-area rectangle aligned with one of the polygon's edges.
function orientedBox(pts) {
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) {
      const pu = p[0] * ux + p[1] * uy;
      const pv = -p[0] * uy + p[1] * ux;
      if (pu < u0) u0 = pu;
      if (pu > u1) u1 = pu;
      if (pv < v0) v0 = pv;
      if (pv > v1) v1 = pv;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, ux, uy, u0, u1, v0, v1 };
  }
  if (!best) return null;
  const cu = (best.u0 + best.u1) / 2;
  const cv = (best.v0 + best.v1) / 2;
  let ax = [best.ux, best.uy]; // long axis
  let bx = [-best.uy, best.ux];
  let hl = (best.u1 - best.u0) / 2;
  let hw = (best.v1 - best.v0) / 2;
  if (hw > hl) {
    // Swap so ax is the long axis, keeping (ax, bx) right-handed.
    [ax, bx] = [bx, [-ax[0], -ax[1]]];
    [hl, hw] = [hw, hl];
  }
  return {
    area: best.area,
    cx: cu * best.ux - cv * best.uy,
    cy: cu * best.uy + cv * best.ux,
    ax, bx, hl, hw,
  };
}

// layer: VectorTileLayer "building". origin: { x, y, s } (Mercator origin + meters->Mercator).
export function buildTile(layer, z, x, y, origin) {
  const E = layer.extent;
  const tm = 1 / 2 ** z;
  const k = tm / E / origin.s; // meters per tile unit
  const corner = [(x * tm - origin.x) / origin.s, (origin.y - y * tm) / origin.s];
  const out = new Out();
  let buildings = 0;

  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const props = f.properties;
    if (props.hide_3d) continue;
    const landmark = f.id != null ? LANDMARK_BY_ID.get(Number(f.id)) : null;
    const colour = parseColour(landmark || props.colour);
    for (const poly of classifyRings(f.loadGeometry())) {
      if (addBuilding(out, poly, props, colour, { E, k, tm, x, y })) buildings++;
    }
  }
  return out.finish(corner, buildings);
}

function addBuilding(out, poly, props, colour, t) {
  const { E, k, tm } = t;
  const extRaw = clean(poly[0].map((p) => [p.x, p.y]));
  if (extRaw.length < 3) return false;

  // Whole footprint or clipped piece of a big one?
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of extRaw) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const whole =
    minX > -WHOLE_MARGIN && minY > -WHOLE_MARGIN && maxX < E + WHOLE_MARGIN && maxY < E + WHOLE_MARGIN;

  // Metrics from the unclipped exterior, in meters, so neighboring tiles agree.
  const extM = extRaw.map(([px, py]) => [px * k, -py * k]);
  const area = Math.abs(signedArea(extM));
  if (area < 4) return false;
  let cx = 0, cy = 0;
  for (const [px, py] of extRaw) { cx += px; cy += py; }
  cx /= extRaw.length;
  cy /= extRaw.length;
  if (whole && (cx < 0 || cy < 0 || cx >= E || cy >= E)) return false; // the neighbor builds it

  const box = orientedBox(extM);
  const mx = (t.x + cx / E) * tm;
  const my = (t.y + cy / E) * tm;
  const lng = mx * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI;
  if (isReplaced(lng, lat)) return false; // a hand-built landmark model stands here

  const c = classify({
    h: props.render_height ?? 5,
    minH: props.render_min_height ?? 0,
    area,
    rect: box ? area / box.area : 0,
    lng,
    lat,
    colour,
    seedA: Math.round(mx * 2 ** 26),
    seedB: Math.round(my * 2 ** 26),
  });

  // Rings in meters: exterior CCW, holes CW; remember which points lie on the tile edge.
  const rings = [];
  for (let r = 0; r < poly.length; r++) {
    let pts = clean(poly[r].map((p) => [p.x, p.y]));
    if (!whole) pts = clean(clipRing(pts, E));
    if (pts.length < 3) {
      if (r === 0) return false;
      continue;
    }
    let m = pts.map(([px, py]) => [px * k, -py * k]);
    let edge = pts.map(([px, py]) =>
      whole ? 0 : (px <= 0 ? 1 : 0) | (px >= E ? 2 : 0) | (py <= 0 ? 4 : 0) | (py >= E ? 8 : 0),
    );
    const a = signedArea(m);
    if (Math.abs(a) < 1e-3) continue;
    if ((r === 0 && a < 0) || (r > 0 && a > 0)) {
      m = m.reverse();
      edge = edge.reverse();
    }
    rings.push({ m, edge });
  }
  if (!rings.length) return false;

  const base = props.render_min_height ?? 0;
  const top = c.height;
  const pitched = whole && c.roof !== ROOF.FLAT && box && rings.length === 1 && box.hl < box.hw * 3.5;
  const roofH = pitched ? Math.min(Math.max(box.hw * 0.75, 1.6), 4.2) : 0;
  const eave = top - roofH;
  const residential = c.style === STYLE.TRIPLE || c.style === STYLE.HOUSE || c.style === STYLE.ROW;

  // Walls.
  for (const { m, edge } of rings) {
    const n = m.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (edge[i] & edge[j]) continue; // lies along the tile edge: inside the building
      const a = m[i];
      const b = m[j];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.05) continue;
      const nrm = [dy / len, -dx / len, 0];
      let flags = 0;
      if (residential && box && len >= 2.5) {
        // Front/back walls face along the long axis (narrow lot, gable or porch to the street).
        const along = Math.abs((dx / len) * box.bx[0] + (dy / len) * box.bx[1]);
        if (along > 0.9 && len >= box.hw * 0.9) flags |= FLAG_FRONT;
      }
      const info = [c.style, c.seed, KIND.WALL, flags];
      const i0 = out.v(a[0], a[1], base, nrm, 0, len, c.wall, info, base, eave);
      const i1 = out.v(b[0], b[1], base, nrm, len, len, c.wall, info, base, eave);
      const i2 = out.v(b[0], b[1], eave, nrm, len, len, c.wall, info, base, eave);
      const i3 = out.v(a[0], a[1], eave, nrm, 0, len, c.wall, info, base, eave);
      out.idx.push(i0, i1, i2, i0, i2, i3);
    }
  }

  if (pitched) addPitchedRoof(out, box, c, eave, top);
  else {
    addFlatRoof(out, rings, c, top);
    if (top - base > 2.5) addCoping(out, rings[0], c, top);
  }
  if (whole && box) addRooftopStuff(out, rings[0].m, box, c, pitched ? eave : top, top, pitched);
  return true;
}

// Light strip along the roof's outer edge: gives each flat roof a crisp outline.
function addCoping(out, ring, c, top) {
  const W = c.style === STYLE.HOUSE || c.style === STYLE.TRIPLE ? 0.3 : 0.45;
  const info = [c.style, c.seed, KIND.ROOF, FLAG_PLAIN];
  const z = top + 0.04;
  const { m, edge } = ring;
  for (let i = 0; i < m.length; i++) {
    const j = (i + 1) % m.length;
    if (edge[i] & edge[j]) continue;
    const a = m[i];
    const b = m[j];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.3) continue;
    const ix = -(b[1] - a[1]) / len * W; // inward (exterior ring is CCW)
    const iy = (b[0] - a[0]) / len * W;
    const i0 = out.v(a[0], a[1], z, UP, 0, 0, COPING, info, z, z);
    const i1 = out.v(b[0], b[1], z, UP, 0, 0, COPING, info, z, z);
    const i2 = out.v(b[0] + ix, b[1] + iy, z, UP, 0, 0, COPING, info, z, z);
    const i3 = out.v(a[0] + ix, a[1] + iy, z, UP, 0, 0, COPING, info, z, z);
    out.idx.push(i0, i1, i2, i0, i2, i3);
  }
}

function pointInRing(x, y, m) {
  let inside = false;
  for (let i = 0, j = m.length - 1; i < m.length; j = i++) {
    const [xi, yi] = m[i];
    const [xj, yj] = m[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Axis-aligned-to-the-building box from (l, w) center in box coords.
function addBox(out, box, l, w, hl, hw, z0, z1, color, c) {
  const { ax, bx } = box;
  const at = (dl, dw, z) => [
    box.cx + ax[0] * (l + dl) + bx[0] * (w + dw),
    box.cy + ax[1] * (l + dl) + bx[1] * (w + dw),
    z,
  ];
  const info = [c.style, c.seed, KIND.ROOF, FLAG_PLAIN];
  const face = (p0, p1, p2, p3, n) => {
    const i = [p0, p1, p2, p3].map((p) => out.v(p[0], p[1], p[2], n, 0, 0, color, info, z0, z1));
    out.idx.push(i[0], i[1], i[2], i[0], i[2], i[3]);
  };
  const A = [ax[0], ax[1], 0];
  const B = [bx[0], bx[1], 0];
  const nA = [-ax[0], -ax[1], 0];
  const nB = [-bx[0], -bx[1], 0];
  face(at(-hl, -hw, z1), at(hl, -hw, z1), at(hl, hw, z1), at(-hl, hw, z1), UP);
  face(at(hl, -hw, z0), at(hl, hw, z0), at(hl, hw, z1), at(hl, -hw, z1), A);
  face(at(-hl, hw, z0), at(-hl, -hw, z0), at(-hl, -hw, z1), at(-hl, hw, z1), nA);
  face(at(hl, hw, z0), at(-hl, hw, z0), at(-hl, hw, z1), at(hl, hw, z1), B);
  face(at(-hl, -hw, z0), at(hl, -hw, z0), at(hl, -hw, z1), at(-hl, -hw, z1), nB);
}

// Chimneys on homes, mechanical boxes on big commercial roofs.
function addRooftopStuff(out, ring, box, c, roofZ, top, pitched) {
  const r = (salt) => ((c.seed * 131 + salt * 71) % 255) / 255;
  const fits = (l, w, hl, hw) =>
    [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].every(([dl, dw]) =>
      pointInRing(
        box.cx + box.ax[0] * (l + dl) + box.bx[0] * (w + dw),
        box.cy + box.ax[1] * (l + dl) + box.bx[1] * (w + dw),
        ring,
      ),
    );

  const home = c.style === STYLE.ROW || c.style === STYLE.TRIPLE || c.style === STYLE.HOUSE;
  if (home && top > 5 && r(1) < (c.style === STYLE.ROW ? 0.8 : 0.5)) {
    const l = (r(2) < 0.5 ? -1 : 1) * Math.max(box.hl - 1.3, 0);
    const w = pitched ? box.hw * 0.35 : (r(3) - 0.5) * box.hw;
    if (fits(l, w, 0.45, 0.45)) addBox(out, box, l, w, 0.45, 0.45, roofZ - 0.2, top + 1.1, CHIMNEY, c);
  }

  const big = c.style === STYLE.SHOP || c.style === STYLE.INDUSTRIAL || c.style === STYLE.OFFICE || c.style === STYLE.GLASS;
  if (big && !pitched && box.hl > 6 && box.hw > 4) {
    const n = 1 + Math.floor(r(4) * 3);
    for (let k = 0; k < n; k++) {
      const hl = 1 + r(5 + k) * 1.6;
      const hw = 0.8 + r(9 + k) * 1.2;
      const l = (r(13 + k) - 0.5) * (box.hl - hl) * 1.4;
      const w = (r(17 + k) - 0.5) * (box.hw - hw) * 1.4;
      if (fits(l, w, hl + 0.6, hw + 0.6)) addBox(out, box, l, w, hl, hw, top, top + 1.2 + r(21 + k), HVAC, c);
    }
  }
}

function addFlatRoof(out, rings, c, top) {
  const contour = rings[0].m.map(([px, py]) => new Vector2(px, py));
  const holes = rings.slice(1).map((r) => r.m.map(([px, py]) => new Vector2(px, py)));
  let tris;
  try {
    tris = ShapeUtils.triangulateShape(contour, holes);
  } catch {
    return;
  }
  const all = contour.concat(...holes);
  const info = [c.style, c.seed, KIND.ROOF, 0];
  const first = out.count;
  for (const p of all) out.v(p.x, p.y, top, UP, 0, 0, c.roofColor, info, top, top);
  for (const [a, b, d] of tris) {
    const pa = all[a], pb = all[b], pd = all[d];
    const cross = (pb.x - pa.x) * (pd.y - pa.y) - (pb.y - pa.y) * (pd.x - pa.x);
    if (cross >= 0) out.idx.push(first + a, first + b, first + d);
    else out.idx.push(first + a, first + d, first + b);
  }
}

// Gable or hip roof over the footprint's bounding rectangle (only used for near-rectangular houses).
function addPitchedRoof(out, box, c, eave, top) {
  const { ax, bx, hl, hw } = box;
  const OV = 0.35; // eave overhang
  const at = (l, w, zz) => [box.cx + ax[0] * l + bx[0] * w, box.cy + ax[1] * l + bx[1] * w, zz];
  const L = hl + (c.roof === ROOF.GABLE ? 0.15 : OV);
  const W = hw + OV;
  const ridge = c.roof === ROOF.HIP ? Math.max(hl - hw, hl * 0.25) : L;

  const slope = [c.style, c.seed, KIND.SLOPE, 0];
  const quad = (p0, p1, p2, p3) => {
    const n = normalOf(p0, p1, p2);
    const i = [p0, p1, p2, p3].map((p) => out.v(p[0], p[1], p[2], n, 0, 0, c.roofColor, slope, eave, top));
    out.idx.push(i[0], i[1], i[2], i[0], i[2], i[3]);
  };
  const tri = (p0, p1, p2, color, info, uvs, span) => {
    const n = normalOf(p0, p1, p2);
    const i = [p0, p1, p2].map((p, q) =>
      out.v(p[0], p[1], p[2], n, uvs ? uvs[q] : 0, uvs ? uvs[3] : 0, color, info, span[0], span[1]),
    );
    out.idx.push(i[0], i[1], i[2]);
  };

  // Two long slopes (counter-clockwise seen from outside).
  quad(at(-L, -W, eave), at(L, -W, eave), at(ridge, 0, top), at(-ridge, 0, top));
  quad(at(L, W, eave), at(-L, W, eave), at(-ridge, 0, top), at(ridge, 0, top));

  if (c.roof === ROOF.HIP) {
    tri(at(L, -W, eave), at(L, W, eave), at(ridge, 0, top), c.roofColor, slope, null, [eave, top]);
    tri(at(-L, W, eave), at(-L, -W, eave), at(-ridge, 0, top), c.roofColor, slope, null, [eave, top]);
  } else {
    // Gable ends are wall: siding and an attic window. u runs across the gable's width.
    const g = [c.style, c.seed, KIND.GABLE, 0];
    const w2 = hw * 2;
    tri(at(hl, -hw, eave), at(hl, hw, eave), at(hl, 0, top), c.wall, g, [0, w2, hw, w2], [eave, top]);
    tri(at(-hl, hw, eave), at(-hl, -hw, eave), at(-hl, 0, top), c.wall, g, [0, w2, hw, w2], [eave, top]);
  }
}

function normalOf(a, b, c) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;
  return [nx, ny, nz];
}
