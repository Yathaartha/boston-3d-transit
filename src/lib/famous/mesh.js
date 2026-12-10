// A small geometry builder for the hand-built landmark models: vertex-colored, flat or smooth
// shaded solids in scene meters (x east, y north, z up).
//
// Models are written in a local frame per landmark: `frame(scene3d, [lng, lat], bearing)` maps
// (a, b, z) with a along the bearing (degrees clockwise from north), b to its left, to scene
// meters. Normals point away from a center hint, so closed solids shade right whatever the winding
// (the scene's Mercator transform flips y, and with it every winding).
import * as THREE from 'three';

const hex = (c) => {
  if (Array.isArray(c)) return c;
  const v = parseInt(c.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};

export function frame(scene3d, lngLat, bearing = 0) {
  const [ox, oy] = scene3d.toScene(lngLat[0], lngLat[1]);
  const th = ((90 - bearing) * Math.PI) / 180;
  const ux = Math.cos(th);
  const uy = Math.sin(th);
  const P = (a, b, z = 0) => [ox + a * ux - b * uy, oy + a * uy + b * ux, z];
  P.ux = ux;
  P.uy = uy;
  // Direction (da, db, dz) in the frame -> scene direction.
  P.dir = (da, db, dz = 0) => [da * ux - db * uy, da * uy + db * ux, dz];
  return P;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const vec = { sub, add, mul, dot, cross, norm };

export class Builder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.col = [];
    this.uv = [];
    this.idx = [];
    this.n = 0;
  }

  vert(p, n, color, uv = [0, 0]) {
    const c = hex(color);
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    this.uv.push(uv[0], uv[1]);
    return this.n++;
  }

  // Flat quad a-b-c-d (in order around it). `center`: a point behind it (inside the solid).
  quad(a, b, c, d, color, center = null, uvs = null) {
    let n = norm(cross(sub(b, a), sub(d, a)));
    if (Math.hypot(...n) < 0.5) n = norm(cross(sub(c, b), sub(a, b)));
    if (center) {
      const mid = mul(add(add(a, b), add(c, d)), 0.25);
      if (dot(n, sub(mid, center)) < 0) n = mul(n, -1);
    }
    const u = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    const i = this.vert(a, n, color, u[0]);
    this.vert(b, n, color, u[1]);
    this.vert(c, n, color, u[2]);
    this.vert(d, n, color, u[3]);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  tri(a, b, c, color, center = null) {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (center) {
      const mid = mul(add(add(a, b), c), 1 / 3);
      if (dot(n, sub(mid, center)) < 0) n = mul(n, -1);
    }
    const i = this.vert(a, n, color);
    this.vert(b, n, color);
    this.vert(c, n, color);
    this.idx.push(i, i + 1, i + 2);
  }

  // Hexahedron from 8 corners: bottom 0-3 and top 4-7, both in the same order around.
  hexa(c, color, caps = true) {
    const center = mul(c.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / 8);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(c[i], c[j], c[4 + j], c[4 + i], color, center);
    }
    if (caps) {
      this.quad(c[4], c[5], c[6], c[7], color, center);
      this.quad(c[0], c[1], c[2], c[3], color, center);
    }
  }

  // Box in a frame: a0..a1 along, b0..b1 across, z0..z1.
  box(F, a0, a1, b0, b1, z0, z1, color) {
    this.hexa([
      F(a0, b0, z0), F(a1, b0, z0), F(a1, b1, z0), F(a0, b1, z0),
      F(a0, b0, z1), F(a1, b0, z1), F(a1, b1, z1), F(a0, b1, z1),
    ], color);
  }

  // A beam from p to q (scene points) with a w x d cross-section; `side` is a scene direction
  // the width runs along (default: horizontal, square to the beam).
  beam(p, q, w, d, color, side = null) {
    const dir = norm(sub(q, p));
    let s = side ? norm(side) : cross(dir, [0, 0, 1]);
    if (Math.hypot(...s) < 1e-3) s = [1, 0, 0];
    s = norm(sub(s, mul(dir, dot(s, dir))));
    const t = norm(cross(dir, s));
    const corner = (o, i) => {
      const sx = i === 0 || i === 3 ? -1 : 1;
      const ty = i < 2 ? -1 : 1;
      return add(add(o, mul(s, (sx * w) / 2)), mul(t, (ty * d) / 2));
    };
    this.hexa([0, 1, 2, 3].map((i) => corner(p, i)).concat([0, 1, 2, 3].map((i) => corner(q, i))), color);
  }

  // A thin cable: a beam with only its four sides (no end caps).
  cable(p, q, r, color) {
    const dir = norm(sub(q, p));
    let s = cross(dir, [0, 0, 1]);
    if (Math.hypot(...s) < 1e-3) s = [1, 0, 0];
    s = norm(s);
    const t = norm(cross(dir, s));
    const c = (o, i) => add(add(o, mul(s, (i === 0 || i === 3 ? -r : r))), mul(t, i < 2 ? -r : r));
    this.hexa([0, 1, 2, 3].map((i) => c(p, i)).concat([0, 1, 2, 3].map((i) => c(q, i))), color, false);
  }

  // n-sided frustum around (a, b) in a frame, radius r0 at z0 to r1 at z1 (r1 = 0: a cone or
  // pyramid). smooth: round normals (cylinders), else flat faces (obelisks). rot: radians.
  frustum(F, a, b, z0, z1, r0, r1, n, color, { smooth = false, rot = 0, caps = true, rb0 = null, rb1 = null } = {}) {
    // rb0/rb1: radius across (b), for oval or oblong sections
    const ring = (r, rb, z) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const t = rot + (2 * Math.PI * i) / n;
        out.push(F(a + Math.cos(t) * r, b + Math.sin(t) * (rb ?? r), z));
      }
      return out;
    };
    const lo = ring(r0, rb0, z0);
    const hi = ring(r1, rb1, z1);
    const axis0 = F(a, b, z0);
    const axis1 = F(a, b, z1);
    const center = mul(add(axis0, axis1), 0.5);
    const slope = (r0 - r1) / Math.max(1e-6, z1 - z0);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (smooth) {
        const nrm = (k, z) => {
          const p = (z === 0 ? lo : hi)[k];
          const axisP = z === 0 ? axis0 : axis1;
          const radial = norm([p[0] - axisP[0], p[1] - axisP[1], 0]);
          return norm([radial[0], radial[1], slope]);
        };
        const i0 = this.vert(lo[i], nrm(i, 0), color);
        this.vert(lo[j], nrm(j, 0), color);
        this.vert(hi[j], nrm(j, 1), color);
        this.vert(hi[i], nrm(i, 1), color);
        this.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
      } else if (r1 === 0 && (rb1 ?? 0) === 0) {
        this.tri(lo[i], lo[j], axis1, color, center);
      } else {
        this.quad(lo[i], lo[j], hi[j], hi[i], color, center);
      }
    }
    if (caps) {
      if (r1 > 0) for (let i = 1; i < n - 1; i++) this.tri(hi[0], hi[i], hi[i + 1], color, axis0);
      for (let i = 1; i < n - 1; i++) this.tri(lo[0], lo[i], lo[i + 1], color, axis1);
    }
  }

  // Dome (half spheroid, or a cap of one) of radius r and height h from z0, smooth shaded.
  dome(F, a, b, z0, r, h, color, { n = 24, m = 8, from = 0 } = {}) {
    // from: start angle (0 = equator); m rings to the top.
    const rows = [];
    for (let k = 0; k <= m; k++) {
      const phi = from + ((Math.PI / 2 - from) * k) / m;
      const row = [];
      for (let i = 0; i <= n; i++) {
        const t = (2 * Math.PI * i) / n;
        const rr = r * Math.cos(phi);
        const p = F(a + Math.cos(t) * rr, b + Math.sin(t) * rr, z0 + h * (Math.sin(phi) - Math.sin(from)) / (1 - Math.sin(from) || 1));
        // normal of a spheroid: (x / r^2, z / h^2)
        const c = F(a, b, z0);
        const radial = norm([p[0] - c[0], p[1] - c[1], 0]);
        const nn = norm([radial[0] * Math.cos(phi) / r, radial[1] * Math.cos(phi) / r, Math.sin(phi) / Math.max(h, 1e-3)]);
        row.push(this.vert(p, nn, color));
      }
      rows.push(row);
    }
    for (let k = 0; k < m; k++) {
      for (let i = 0; i < n; i++) {
        const v0 = rows[k][i];
        const v1 = rows[k][i + 1];
        const v2 = rows[k + 1][i + 1];
        const v3 = rows[k + 1][i];
        this.idx.push(v0, v1, v2, v0, v2, v3);
      }
    }
  }

  // Extrude a polygon (scene [x, y] points) from z0 to z1, with a top cap.
  prism(ring, z0, z1, color, { top = true, wall = true, bottom = false } = {}) {
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const center = [cx, cy, (z0 + z1) / 2];
    if (wall) {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i];
        const q = ring[(i + 1) % ring.length];
        // outward: to the right of travel on a CCW ring
        const area2 = ring.reduce((s, r, k) => s + r[0] * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * r[1], 0);
        const sgn = area2 > 0 ? 1 : -1;
        const nx = (q[1] - p[1]) * sgn;
        const ny = -(q[0] - p[0]) * sgn;
        const l = Math.hypot(nx, ny) || 1;
        const n = [nx / l, ny / l, 0];
        const i0 = this.vert([p[0], p[1], z0], n, color);
        this.vert([q[0], q[1], z0], n, color);
        this.vert([q[0], q[1], z1], n, color);
        this.vert([p[0], p[1], z1], n, color);
        this.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
      }
    }
    const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, y]) => new THREE.Vector2(x, y)), []);
    for (const [z, nz, on] of [[z1, 1, top], [z0, -1, bottom]]) {
      if (!on) continue;
      const base = this.n;
      for (const p of ring) this.vert([p[0], p[1], z], [0, 0, nz], color);
      for (const t of tris) this.idx.push(base + t[0], base + t[1], base + t[2]);
    }
    return center;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}
