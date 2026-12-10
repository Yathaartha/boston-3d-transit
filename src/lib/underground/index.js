// The underground: subway, light rail, commuter rail, busway and road tunnels with their real
// OSM routes and estimated depths, station platforms and rooms, mezzanines and stairs, entrance
// shafts, abandoned tunnels. One Three.js group in the shared scene (scene3d.js).
//
// Depth is a uniform: every vertex stores its real depth below the street and its offset from
// the track (or road) it belongs to; the shader puts it at z = -depth * uD + offset * uEx. uD
// (vertical exaggeration x how far the ground is faded) lets the whole network sink out of the
// street as the ground slider goes down, and uEx widens tunnels with the trains when zoomed out.
import * as THREE from 'three';
import { FOG_VERTEX, LIGHT_FRAGMENT, withLook } from '../look';
import { DATA } from './data';
import { GROUPS } from '../../config';

const LINE_COLOR = Object.fromEntries(GROUPS.map((g) => [g.id, g.color]));
LINE_COLOR.Bus = '#f2b705';
LINE_COLOR.CR = '#9b3d8f';

// Surface parts (aPart).
const P = {
  BED: 0, WALL: 1, CEIL: 2, PLAT: 3, PLAT_SIDE: 4, ROOM: 5, INDOOR: 6, SHAFT: 7, ROAD: 8, EDGE: 9, STAIRS: 10,
};

// Cross-sections: [lateral, up] corners of the shell, from the left foot over the top to the
// right foot (meters from the track center / top of rail), and the half width of the bed.
const box = (hw, h, chamfer = 0.6) => [[-hw, -0.4], [-hw, h - chamfer], [-hw + chamfer, h], [hw - chamfer, h], [hw, h - chamfer], [hw, -0.4]];
const tube = (r, cy) => {
  const out = [];
  for (let a = 215; a >= -35; a -= 25) out.push([Math.cos((a * Math.PI) / 180) * r, cy + Math.sin((a * Math.PI) / 180) * r]);
  return out;
};
function section(t) {
  if (t.kind === 'road' || t.kind === 'busway') {
    const hw = t.kind === 'busway' ? (t.line === 'Bus' ? 3.2 : 3.8)
      : /link/.test(t.cls) ? 4.2 : t.cls === 'motorway' ? 6.6 : 5.2;
    return { shell: box(hw + 0.6, t.kind === 'busway' ? 4.8 : 5.6, 0.3), bed: hw + 0.6, part: P.ROAD, lanes: hw * 2 };
  }
  if (t.cut) return { shell: [[-2.5, -0.4], [-2.5, 2.6]], shell2: [[2.5, 2.6], [2.5, -0.4]], bed: 2.5, part: P.BED };
  if (t.kind === 'rail') return { shell: box(2.7, 6.2), bed: 2.7, part: P.BED };
  // Bored running tunnels: the Red Line's Northwest Extension north of Harvard (deep rock
  // tunnels to Porter, Davis and Alewife) and the Blue Line's tubes under the harbor.
  const bored = (t.line === 'Red' && t.coords.some((c) => c[1] > 42.3765)) || (t.line === 'Blue' && t.coords.some((c) => c[2] > 17));
  if (bored) return { shell: tube(2.75, 1.9), bed: 2.1, part: P.BED };
  const light = t.line === 'Green' || t.kind === 'old';
  return { shell: box(light ? 2.2 : 2.3, light ? 5.2 : 4.8), bed: light ? 2.2 : 2.3, part: P.BED };
}

class Builder {
  constructor() {
    this.a = { position: [], aSide: [], aOff: [], aN: [], aDepth: [], aColor: [], aPart: [], aUv: [] };
    this.index = [];
    this.n = 0;
  }

  // One vertex: center / anchor (x, y), lateral unit (sx, sy), offset (lateral m, up m),
  // normal (lateral, up) in the section plane, depth (m), color, part, uv.
  v(x, y, sx, sy, ol, ou, nl, nu, depth, c, part, u, w) {
    const a = this.a;
    a.position.push(x, y, 0);
    a.aSide.push(sx, sy);
    a.aOff.push(ol, ou);
    a.aN.push(nl, nu);
    a.aDepth.push(depth);
    a.aColor.push(c.r, c.g, c.b);
    a.aPart.push(part);
    a.aUv.push(u, w);
    return this.n++;
  }

  quad(i0, i1, i2, i3) {
    this.index.push(i0, i1, i2, i0, i2, i3);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    const sizes = { position: 3, aSide: 2, aOff: 2, aN: 2, aDepth: 1, aColor: 3, aPart: 1, aUv: 2 };
    for (const [k, n] of Object.entries(sizes)) g.setAttribute(k, new THREE.Float32BufferAttribute(this.a[k], n));
    g.setIndex(this.index);
    return g;
  }
}

// A tunnel: rings of its cross-section along its points (the lateral axis is the bisector at
// each bend), the bed as a separate strip in the solid builder.
function addTunnel(glass, solid, t, toScene) {
  const pts = t.coords.map(([lng, lat, d]) => [...toScene(lng, lat), d]);
  if (pts.length < 2) return;
  const sec = section(t);
  const color = new THREE.Color(t.kind === 'old' ? '#8a6a4a' : t.kind === 'road' ? '#c9cdd2' : LINE_COLOR[t.line] || '#9aa0aa');
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const side = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0];
    let ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l;
    ty /= l;
    return [-ty, tx]; // left of travel
  });
  const old = t.kind === 'old' ? 1 : 0;
  // Shell (walls and ceiling).
  for (const shell of [sec.shell, sec.shell2].filter(Boolean)) {
    const rings = pts.map((p, i) => shell.map(([l, u], k) => {
      // Normal of the shell at this corner: perpendicular to the neighbouring edge(s).
      const a = shell[Math.max(0, k - 1)];
      const b = shell[Math.min(shell.length - 1, k + 1)];
      let nl = b[1] - a[1];
      let nu = -(b[0] - a[0]);
      const nlen = Math.hypot(nl, nu) || 1;
      nl /= nlen;
      nu /= nlen;
      const part = u > 2.5 && Math.abs(nu) > 0.5 ? P.CEIL : P.WALL;
      return glass.v(p[0], p[1], side[i][0], side[i][1], l, u, -nl, -nu, p[2], color, part + old * 20, along[i], u);
    }));
    for (let i = 1; i < rings.length; i++) {
      for (let k = 1; k < shell.length; k++) glass.quad(rings[i - 1][k - 1], rings[i][k - 1], rings[i][k], rings[i - 1][k]);
    }
  }
  // Bed: track bed with rails, or the road with its lane lines.
  if (old) return;
  const hw = sec.bed;
  // Roads carry their carriageway half width in the part's fraction (8.0xx), for the lane paint.
  const part = sec.part === P.ROAD ? P.ROAD + sec.lanes / 200 : sec.part;
  const bed = pts.map((p, i) => [
    solid.v(p[0], p[1], side[i][0], side[i][1], -hw, -0.35, 0, 1, p[2], color, part, along[i], -hw),
    solid.v(p[0], p[1], side[i][0], side[i][1], hw, -0.35, 0, 1, p[2], color, part, along[i], hw),
  ]);
  for (let i = 1; i < bed.length; i++) solid.quad(bed[i - 1][0], bed[i][0], bed[i][1], bed[i - 1][1]);
}

// Polygon slab from [lng, lat] ring: flat top at `top` (offset up from `depth`), optional sides
// down to `bottom` offset. depthAt(x, y) gives the depth for sloped slabs (stairs).
function addSlab(b, ring, toScene, { depth, depthAt, uvAt, top = 0, bottom = null, color, part, sidePart = part }) {
  let pts = ring.map(([lng, lat]) => toScene(lng, lat));
  if (pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts = pts.slice(0, -1);
  if (pts.length < 3) return;
  const contour = pts.map(([x, y]) => new THREE.Vector2(x, y));
  if (THREE.ShapeUtils.isClockWise(contour)) {
    contour.reverse();
    pts = pts.slice().reverse();
  }
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const d = (x, y) => (depthAt ? depthAt(x, y) : depth);
  const ids = pts.map(([x, y]) => b.v(x, y, 0, 0, 0, top, 0, 1, d(x, y), color, part, uvAt ? uvAt(x, y) : x, y));
  for (const [i, j, k] of tris) b.index.push(ids[i], ids[j], ids[k]);
  if (bottom == null) return;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (by - ay) / l;
    const ny = -(bx - ax) / l; // outward for a counter-clockwise ring
    const v = (x, y, up) => b.v(x, y, nx, ny, 0, up, 1, 0, d(x, y), color, sidePart, i === 0 ? 0 : x + y, up);
    b.quad(v(ax, ay, bottom), v(bx, by, bottom), v(bx, by, top), v(ax, ay, top));
  }
}

// A ribbon along a line (linear platforms, platform edges): half width hw.
function lineToRing(line, hw, toScene, back) {
  const pts = line.map(([lng, lat]) => toScene(lng, lat));
  const left = [];
  const right = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const c = pts[Math.min(pts.length - 1, i + 1)];
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    const nx = -(c[1] - a[1]) / l;
    const ny = (c[0] - a[0]) / l;
    left.push(back(p[0] + nx * hw, p[1] + ny * hw));
    right.push(back(p[0] - nx * hw, p[1] - ny * hw));
  });
  return [...left, ...right.reverse()];
}

// Oriented rectangle around a set of points: center, unit axis, half length and width.
function orientedBox(pts) {
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let best = null;
  for (let deg = 0; deg < 180; deg += 3) {
    const ux = Math.cos((deg * Math.PI) / 180);
    const uy = Math.sin((deg * Math.PI) / 180);
    let s0 = Infinity;
    let s1 = -Infinity;
    let t0 = Infinity;
    let t1 = -Infinity;
    for (const [x, y] of pts) {
      const s = (x - cx) * ux + (y - cy) * uy;
      const t = -(x - cx) * uy + (y - cy) * ux;
      s0 = Math.min(s0, s);
      s1 = Math.max(s1, s);
      t0 = Math.min(t0, t);
      t1 = Math.max(t1, t);
    }
    if (!best || (s1 - s0) * (t1 - t0) < best.area) {
      best = {
        area: (s1 - s0) * (t1 - t0), ux, uy, hl: (s1 - s0) / 2, hw: (t1 - t0) / 2,
        cx: cx + ux * (s0 + s1) / 2 - uy * (t0 + t1) / 2, cy: cy + uy * (s0 + s1) / 2 + ux * (t0 + t1) / 2,
      };
    }
  }
  return best;
}

const ABOVE_RAIL = { Red: 1.1, Orange: 1.1, Blue: 1.1, Green: 0.35, Silver: 0.2, Bus: 0.2, CR: 1.2 };

function build(toScene, fromScene) {
  const glass = new Builder(); // walls, ceilings, station rooms, shafts: see-through
  const solid = new Builder(); // track beds, roads, platforms, floors
  for (const t of DATA.tunnels) addTunnel(glass, solid, t, toScene);

  // Platforms: slab at platform height above the rail, yellow edge strip, and the station room
  // around each station's platforms on one line and level.
  const rooms = new Map();
  for (const pf of DATA.platforms) {
    if (!pf.line) continue;
    const ring = pf.area ? pf.ring : lineToRing(pf.ring, 1.6, toScene, fromScene);
    const h = ABOVE_RAIL[pf.line] ?? 1;
    const color = new THREE.Color('#d9d6cf');
    addSlab(solid, ring, toScene, { depth: pf.depth, top: h, bottom: -0.35, color, part: P.PLAT, sidePart: P.PLAT_SIDE });
    const key = `${pf.station}|${pf.line}|${pf.depth}`;
    if (!rooms.has(key)) rooms.set(key, { line: pf.line, depth: pf.depth, pts: [], h });
    rooms.get(key).pts.push(...ring.map(([lng, lat]) => toScene(lng, lat)));
  }
  for (const r of rooms.values()) {
    const o = orientedBox(r.pts);
    const hl = o.hl + 4;
    const hw = o.hw + 4.6; // the tracks beside the platforms
    const corners = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([s, t]) => fromScene(o.cx + o.ux * s - o.uy * t, o.cy + o.uy * s + o.ux * t));
    const busy = r.line === 'Bus' || r.line === 'Silver';
    addSlab(glass, corners, toScene, {
      depth: r.depth, top: r.h + (busy ? 4.2 : 4.6), bottom: -0.6, color: new THREE.Color(LINE_COLOR[r.line] || '#9aa0aa'), part: P.ROOM,
    });
  }

  // Lobbies, mezzanines, corridors: floor slabs at their level. Stairs and escalators: sloped from
  // their top level (at the end nearer an entrance) down to their bottom level.
  const entrancesBy = new Map();
  for (const e of DATA.entrances) {
    if (!entrancesBy.has(e.station)) entrancesBy.set(e.station, []);
    entrancesBy.get(e.station).push(toScene(e.lng, e.lat));
  }
  for (const s of DATA.indoor) {
    const color = new THREE.Color(s.kind === 'corridor' ? '#efe6d2' : '#f3ead8');
    if (s.bottom - s.top < 0.3) {
      addSlab(solid, s.ring, toScene, { depth: s.top, top: 0, bottom: -0.3, color, part: P.INDOOR });
      continue;
    }
    const pts = s.ring.map(([lng, lat]) => toScene(lng, lat));
    const o = orientedBox(pts);
    const ents = entrancesBy.get(s.station) || [];
    let sign = 1;
    if (ents.length) {
      const near = ents.reduce((a, e) => (Math.hypot(e[0] - o.cx, e[1] - o.cy) < Math.hypot(a[0] - o.cx, a[1] - o.cy) ? e : a));
      sign = (near[0] - o.cx) * o.ux + (near[1] - o.cy) * o.uy > 0 ? -1 : 1; // top end toward it
    }
    const depthAt = (x, y) => {
      const u = ((x - o.cx) * o.ux + (y - o.cy) * o.uy) / Math.max(1, o.hl);
      return s.top + (s.bottom - s.top) * (0.5 + 0.5 * Math.max(-1, Math.min(1, u * sign)));
    };
    const uvAt = (x, y) => (x - o.cx) * o.ux + (y - o.cy) * o.uy; // steps across the long axis
    addSlab(solid, s.ring, toScene, { depthAt, uvAt, top: 0, bottom: -0.3, color: new THREE.Color('#d8cdb6'), part: P.STAIRS });
  }

  // Entrances: a lit shaft from the street down to the lobby.
  for (const e of DATA.entrances) {
    const [x, y] = toScene(e.lng, e.lat);
    const r = e.lift ? 1.1 : 1.4;
    const ring = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, c]) => fromScene(x + a, y + c));
    const color = new THREE.Color(e.lift ? '#9fd3ff' : '#ffe08a');
    const pts = ring.map(([lng, lat]) => toScene(lng, lat));
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % 4];
      const l = Math.hypot(bx - ax, by - ay);
      const nx = (by - ay) / l;
      const ny = -(bx - ax) / l;
      const v = (px, py, depth) => glass.v(px, py, nx, ny, 0, 0, 1, 0, depth, color, P.SHAFT, i, depth);
      glass.quad(v(ax, ay, e.depth), v(bx, by, e.depth), v(bx, by, 0), v(ax, ay, 0));
    }
  }
  return { glass: glass.geometry(), solid: solid.geometry() };
}

const vertexShader = /* glsl */ `
  attribute vec2 aSide;
  attribute vec2 aOff;
  attribute vec2 aN;
  attribute float aDepth;
  attribute vec3 aColor;
  attribute float aPart;
  attribute vec2 aUv;
  uniform float uD;
  uniform float uEx;
  varying vec3 vColor;
  varying vec3 vN;
  varying float vPart;
  varying vec2 vUv;
  varying float vUp;
  ${FOG_VERTEX}
  void main() {
    vec3 p = position;
    p.xy += aSide * aOff.x * uEx;
    p.z = -aDepth * uD + aOff.y * uEx;
    vN = normalize(vec3(aSide * aN.x, aN.y) + vec3(0.0, 0.0, 1e-4));
    vColor = aColor;
    vPart = aPart;
    vUv = aUv;
    vUp = aOff.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    setFog();
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uEx;
  varying vec3 vColor;
  varying vec3 vN;
  varying float vPart;
  varying vec2 vUv;
  varying float vUp;
  ${LIGHT_FRAGMENT}

  float line(float v, float w) {
    float fw = max(fwidth(v), 1e-4);
    return 1.0 - smoothstep(w - fw, w + fw, abs(v));
  }

  void main() {
    float part = mod(vPart, 20.0);
    bool old = vPart > 19.5;
    vec3 n = gl_FrontFacing ? vN : -vN;
    vec3 col;
    float a = 1.0;
    vec3 concrete = vec3(0.66, 0.64, 0.6);
    float along = vUv.x;
    float glow = 0.0;

    if (part < 0.5) {                       // track bed: ballast, two rails, third rail cover
      col = vec3(0.24, 0.23, 0.22);
      float lat = vUv.y;
      float rails = max(line(lat - 0.72, 0.05), line(lat + 0.72, 0.05));
      col = mix(col, vec3(0.78, 0.8, 0.84), rails);
      float ties = step(0.62, fract(along / 0.6)) * step(abs(lat), 1.25);
      col = mix(col, vec3(0.36, 0.33, 0.3), ties * (1.0 - rails) * 0.8);
      col = mix(col, vColor * 0.55, line(abs(lat) - 1.95, 0.1)); // line-color edge
    } else if (part < 1.5 || part > 1.5 && part < 2.5) { // walls and ceiling: see-through concrete
      col = concrete;
      a = part < 1.5 ? 0.34 : 0.16;
      // Ring joints every 3m, a line-color band at platform height, lights every 8m.
      float ring = line(fract(along / 3.0) - 0.5, 0.012 * 3.0) ;
      a += ring * 0.12;
      float band = step(0.9, vUp) * step(vUp, 1.4);
      col = mix(col, vColor, band * 0.85);
      a += band * 0.25;
      float lamp = (1.0 - smoothstep(0.18, 0.35, abs(fract(along / 8.0) - 0.5) * 8.0)) * step(2.8, vUp) * step(part, 1.5);
      glow = lamp;
      if (old) { col = vec3(0.55, 0.42, 0.3); a = part < 1.5 ? 0.16 : 0.07; glow = 0.0; }
    } else if (part < 3.5) {                // platform top: concrete, yellow tactile edge
      col = vec3(0.86, 0.85, 0.82);
    } else if (part < 4.5) {                // platform side
      col = vec3(0.55, 0.54, 0.52);
    } else if (part < 5.5) {                // station room: tinted glass box in the line color
      col = mix(concrete, vColor, 0.45);
      a = n.z > 0.5 ? 0.06 : 0.16;
    } else if (part < 6.5) {                // lobby / corridor floor
      col = vColor;
      a = 0.6;
    } else if (part < 7.5) {                // entrance shaft: lit
      col = vColor;
      a = 0.35;
      glow = 0.6;
    } else if (part < 8.5) {                // road: asphalt with lane lines and edge lines
      // vUv.y: meters from the center line; aUv.y at the edges = +-half width, so the lane
      // count follows the width: dashed lines between 3.6m lanes, solid white edge lines.
      col = vec3(0.3, 0.31, 0.33);
      float lat = vUv.y;
      float hw = (part - 8.0) * 100.0;
      float n = max(1.0, floor(2.0 * hw / 3.3 + 0.5));
      float k = (lat + hw) / (2.0 * hw / n);
      float dash = step(0.55, fract(along / 9.0));
      float lanes = line(fract(k + 0.5) - 0.5, 0.05 * n / hw) * dash * step(abs(lat), hw - 0.8);
      col = mix(col, vec3(0.88), lanes);
      col = mix(col, vec3(0.92), line(abs(lat) - hw, 0.07));
    } else if (part < 10.5) {               // stairs: steps
      col = vColor * (0.85 + 0.15 * step(0.5, fract(vUv.x * 2.5)));
      a = 0.6;
    } else {
      col = vColor;
    }

    vec3 lit = part < 0.5 || part > 2.5 && part < 4.5 || part > 7.5 && part < 8.5 ? shadeFixed(col, n) : col * (0.65 + 0.35 * abs(n.z));
    lit += vec3(1.0, 0.93, 0.75) * glow;
    gl_FragColor = vec4(haze(lit), clamp(a, 0.0, 1.0) * uOpacity);
  }
`;

export function createUnderground(scene3d) {
  const toScene = (lng, lat) => scene3d.toScene(lng, lat);
  // Scene meters -> lng/lat (inverse of toScene, near the origin).
  const o = scene3d.origin;
  const fromScene = (x, y) => {
    const mx = o.x + x * o.s;
    const my = o.y - y * o.s;
    const lng = mx * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180) / Math.PI;
    return [lng, lat];
  };
  const { glass, solid } = build(toScene, fromScene);
  const uniforms = { uD: { value: 0 }, uEx: { value: 1 }, uOpacity: { value: 0 } };
  const make = (opts) => withLook(new THREE.ShaderMaterial({
    vertexShader, fragmentShader, uniforms: { ...uniforms }, transparent: true, side: THREE.DoubleSide, ...opts,
  }));
  // Shared uniform objects (spread copies the references).
  const solidMat = make({ depthWrite: true });
  const glassMat = make({ depthWrite: false });
  const solidMesh = new THREE.Mesh(solid, solidMat);
  const glassMesh = new THREE.Mesh(glass, glassMat);
  solidMesh.renderOrder = 1;
  glassMesh.renderOrder = 2;
  const group = new THREE.Group();
  for (const m of [solidMesh, glassMesh]) {
    m.frustumCulled = false; // vertices move in the shader
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  group.visible = false;
  scene3d.scene.add(group);

  // reveal 0-1 (how far the ground is faded), exag: vertical exaggeration, ex: the trains'
  // zoomed-out size boost.
  function setView({ reveal, exag, ex }) {
    uniforms.uD.value = reveal * exag;
    uniforms.uEx.value = ex;
    uniforms.uOpacity.value = Math.min(1, reveal * 1.4);
    group.visible = reveal > 0.005;
  }

  function dispose() {
    scene3d.scene.remove(group);
    for (const m of [solidMesh, glassMesh]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }

  const stats = () => ({
    tunnels: DATA.tunnels.length, platforms: DATA.platforms.length, indoor: DATA.indoor.length, entrances: DATA.entrances.length,
    vertices: solid.attributes.position.count + glass.attributes.position.count, visible: group.visible, ...Object.fromEntries(Object.entries(uniforms).map(([k, v]) => [k, v.value])),
  });

  return { setView, dispose, stats };
}
