// Keeps detailed building meshes loaded for the z14 tiles around the camera.
import * as THREE from 'three';
import { createBuildingMaterial } from './material';
import { createPlants } from './plants';
import { freeAfterUpload } from './gpu';
import { FOG_VERTEX, LIGHT_FRAGMENT, withLook } from '../look';
import { TILEJSON_URL } from '../mapStyle';

const Z = 14; // the tiles' max zoom: full detail
const MAX_TILES = 24; // kept in memory (a dense tile is ~11MB of geometry, on the GPU only)
const MAX_WANTED = 20; // tiles requested for one view
const WORKERS = 3;
// Trees only on tiles this close to the view center (in tiles): they are many triangles.
const TREE_DIST = 1.6;

const lon2x = (lng) => ((lng + 180) / 360) * 2 ** Z;
const lat2y = (lat) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z;
};

const CELL = 25; // meters, grid for transit deck lookups
// Numeric cell keys: deck lookups run twice per car per update, no string per lookup.
const ck = (i, j) => (i + 32768) * 65536 + (j + 32768);
const cellKey = (x, y) => ck(Math.floor(x / CELL), Math.floor(y / CELL));

// Plain lit vertex colors for bridges (same sun as the buildings).
function createBridgeMaterial() {
  return withLook(new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      varying vec3 vColor;
      varying vec3 vNormal;
      ${FOG_VERTEX}
      void main() {
        vColor = aColor;
        vNormal = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        setFog();
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying vec3 vNormal;
      uniform float uOpacity;
      ${LIGHT_FRAGMENT}
      void main() {
        gl_FragColor = vec4(haze(shade(vColor, normalize(vNormal))), uOpacity);
      }
    `,
    uniforms: { uOpacity: { value: 1 } },
    side: THREE.DoubleSide,
  }));
}

// onChange: called when a tile's meshes arrive (trains may now sit on a new bridge deck).
// onTracks(key, lines): the tile's real subway / light rail tracks ([lng, lat] lines).
export function createBuildingTiles(scene3d, { minZoom, onChange, onTracks }) {
  const group = new THREE.Group();
  group.visible = false;
  scene3d.scene.add(group);
  const material = createBuildingMaterial();
  const bridgeMaterial = createBridgeMaterial();
  const plants = createPlants(group);
  const tiles = new Map(); // key -> { state, mesh, used }
  let tick = 0;
  let inFlight = 0;
  const queue = [];

  const workers = Array.from({ length: WORKERS }, () => {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.postMessage({ type: 'init', origin: scene3d.origin, tilejson: TILEJSON_URL });
    w.onmessage = (e) => onTile(e.data);
    return w;
  });
  let nextWorker = 0;

  function onTile({ key, g, b, p, tr, error }) {
    inFlight--;
    if (tr) onTracks?.(key, tr); // kept even if the tile was evicted meanwhile: they're small
    const t = tiles.get(key);
    if (!t) return pump();
    t.state = 'done';
    if (error) {
      console.warn('buildings:', error);
      return pump();
    }
    if (b && b.index.length) addBridges(t, b);
    if (g && g.index.length) addBuildings(t, g);
    if (p) {
      t.plants = plants.add(p);
      t.plants.trees.visible = (t.d ?? 0) <= TREE_DIST;
    }
    scene3d.repaint();
    onChange?.();
    pump();
  }

  function addBridges(t, b) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(b.normal, 3, true));
    geo.setAttribute('aColor', new THREE.BufferAttribute(b.color, 3, true));
    geo.setIndex(new THREE.BufferAttribute(b.index, 1));
    geo.computeBoundingSphere();
    freeAfterUpload(geo);
    const mesh = new THREE.Mesh(geo, bridgeMaterial);
    mesh.position.set(b.corner[0], b.corner[1], 0);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    t.bridges = mesh;
    group.add(mesh);
    // Transit and road deck segments in scene meters, bucketed by grid cell for car lookups.
    memo = { x: NaN, y: NaN, t: null };
    t.rail = bucket(b.rail, 6, b.corner);
    t.road = bucket(b.road, 8, b.corner);
  }

  // Deck segments [ax, ay, ha, bx, by, hb, ...extra] (tile-local) -> Map cell -> segments, or null.
  function bucket(r, n, corner) {
    if (!r?.length) return null;
    const m = new Map();
    for (let i = 0; i < r.length; i += n) {
      const seg = Array.from(r.subarray(i, i + n));
      seg[0] += corner[0];
      seg[1] += corner[1];
      seg[3] += corner[0];
      seg[4] += corner[1];
      for (const c of new Set([cellKey(seg[0], seg[1]), cellKey(seg[3], seg[4])])) {
        const list = m.get(c);
        if (list) list.push(seg);
        else m.set(c, [seg]);
      }
    }
    return m;
  }

  function addBuildings(t, g) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3, true));
    geo.setAttribute('aWall', new THREE.BufferAttribute(g.wall, 2));
    geo.setAttribute('aColor', new THREE.BufferAttribute(g.color, 3, true));
    geo.setAttribute('aInfo', new THREE.BufferAttribute(g.info, 4));
    geo.setAttribute('aSpan', new THREE.BufferAttribute(g.span, 2));
    geo.setIndex(new THREE.BufferAttribute(g.index, 1));
    geo.computeBoundingSphere();
    freeAfterUpload(geo);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(g.corner[0], g.corner[1], 0);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    t.mesh = mesh;
    group.add(mesh);
  }

  function pump() {
    while (inFlight < WORKERS * 2 && queue.length) {
      const key = queue.shift();
      const t = tiles.get(key);
      if (!t || t.state !== 'queued') continue;
      t.state = 'loading';
      inFlight++;
      const [x, y] = key.split('/').map(Number);
      workers[nextWorker++ % WORKERS].postMessage({ type: 'tile', key, z: Z, x, y });
    }
  }

  // Call on map move: works out which tiles the view needs.
  // Ground opacity (0-1). See-through buildings stop writing depth, so trains behind them show.
  let opacity = 1;
  let lastZoom = 0;
  function setOpacity(o) {
    opacity = o;
    for (const m of [material, bridgeMaterial]) {
      m.uniforms.uOpacity.value = o;
      m.transparent = o < 0.999;
      m.depthWrite = o >= 0.999;
    }
    plants.setOpacity(o);
    const show = lastZoom >= minZoom && opacity > 0.02;
    group.visible = show;
    scene3d.repaint();
  }

  function update(map) {
    const zoom = map.getZoom();
    lastZoom = zoom;
    const show = zoom >= minZoom && opacity > 0.02;
    if (group.visible !== show) {
      group.visible = show;
      scene3d.repaint();
    }
    if (zoom < minZoom - 0.4) return;

    tick++;
    const c = map.getCenter();
    const b = map.getBounds();
    const R = Math.min(5000, Math.max(1500, 2200 * 2 ** (16 - zoom))); // meters around center
    const dLat = R / 111320;
    const dLng = R / (111320 * Math.cos((c.lat * Math.PI) / 180));
    const west = Math.max(b.getWest(), c.lng - dLng);
    const east = Math.min(b.getEast(), c.lng + dLng);
    const south = Math.max(b.getSouth(), c.lat - dLat);
    const north = Math.min(b.getNorth(), c.lat + dLat);
    const cx = lon2x(c.lng);
    const cy = lat2y(c.lat);

    const wanted = [];
    for (let x = Math.floor(lon2x(west)); x <= Math.floor(lon2x(east)); x++) {
      for (let y = Math.floor(lat2y(north)); y <= Math.floor(lat2y(south)); y++) {
        wanted.push({ x, y, d: Math.hypot(x + 0.5 - cx, y + 0.5 - cy) });
      }
    }
    wanted.sort((a, b2) => a.d - b2.d);
    for (const [key, t] of tiles) {
      const [tx, ty] = key.split('/').map(Number);
      t.d = Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy);
      if (t.plants) t.plants.trees.visible = t.d <= TREE_DIST;
    }

    queue.length = 0;
    for (const { x, y } of wanted.slice(0, MAX_WANTED)) {
      const key = `${x}/${y}`;
      let t = tiles.get(key);
      if (!t) {
        t = { state: 'queued', mesh: null, used: tick, d: Math.hypot(x + 0.5 - cx, y + 0.5 - cy) };
        tiles.set(key, t);
      }
      t.used = tick;
      if (t.state === 'queued') queue.push(key);
    }
    evict();
    pump();
  }

  function evict() {
    if (tiles.size <= MAX_TILES) return;
    const old = [...tiles.entries()]
      .filter(([, t]) => t.used < tick && t.state !== 'loading')
      .sort((a, b) => a[1].used - b[1].used);
    for (const [key, t] of old.slice(0, tiles.size - MAX_TILES)) {
      for (const m of [t.mesh, t.bridges]) {
        if (!m) continue;
        group.remove(m);
        m.geometry.dispose();
      }
      plants.remove(t.plants);
      tiles.delete(key);
      memo = { x: NaN, y: NaN, t: null };
    }
  }

  // The tile of the last deck lookup (cars come in runs along a line): skips a string key and a
  // map lookup for most cars. Reset whenever tiles change.
  let memo = { x: NaN, y: NaN, t: null };

  // Where a train car sits: on a transit bridge deck if one runs under it (roughly parallel,
  // within `tol` meters), else on the ground. Returns { alt, pitch } for a car centered at
  // scene meters (sx, sy) heading `heading` (radians from east), `length` meters long.
  // Road decks (bus: true): within the deck's half width (plus tol), and never against a one-way
  // deck's direction (the Tobin's two decks, the ramps).
  function deckAt(sx, sy, ux, uy, tol, bus) {
    const mx = sx * scene3d.origin.s + scene3d.origin.x;
    const my = scene3d.origin.y - sy * scene3d.origin.s;
    const tx = Math.floor(mx * 2 ** Z);
    const ty = Math.floor(my * 2 ** Z);
    if (tx !== memo.x || ty !== memo.y) memo = { x: tx, y: ty, t: tiles.get(`${tx}/${ty}`) };
    const t = memo.t;
    const grid = bus ? t?.road : t?.rail;
    if (!grid) return 0;
    const cx = Math.floor(sx / CELL);
    const cy = Math.floor(sy / CELL);
    let best = Infinity;
    let h = 0;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const segs = grid.get(ck(cx + i, cy + j));
        if (!segs) continue;
        for (const [ax, ay, ha, bx, by, hb, hw, dir] of segs) {
          const dx = bx - ax;
          const dy = by - ay;
          const len2 = dx * dx + dy * dy;
          if (len2 < 1e-6) continue;
          const along = dx * ux + dy * uy;
          if (Math.abs(along) < 0.8 * Math.sqrt(len2)) continue; // crossing, not along
          if (bus && dir && along * dir < 0) continue; // the other way's deck
          const s = Math.max(0, Math.min(1, ((sx - ax) * dx + (sy - ay) * dy) / len2));
          const d = Math.hypot(ax + dx * s - sx, ay + dy * s - sy);
          if (d < (bus ? hw + tol : tol) && d < best) {
            best = d;
            h = ha + (hb - ha) * s;
          }
        }
      }
    }
    return h;
  }

  function carPose(lng, lat, heading, length, tol, bus = false) {
    if (!group.visible) return null;
    const [sx, sy] = scene3d.toScene(lng, lat);
    const ux = Math.cos(heading);
    const uy = Math.sin(heading);
    const half = length / 2;
    const hf = deckAt(sx + ux * half, sy + uy * half, ux, uy, tol, bus);
    const hr = deckAt(sx - ux * half, sy - uy * half, ux, uy, tol, bus);
    if (!hf && !hr) return null;
    return { alt: (hf + hr) / 2, pitch: Math.atan2(hf - hr, length) };
  }

  function dispose() {
    for (const w of workers) w.terminate();
    for (const t of tiles.values()) {
      t.mesh?.geometry.dispose();
      t.bridges?.geometry.dispose();
      plants.remove(t.plants);
    }
    plants.dispose();
    material.dispose();
    bridgeMaterial.dispose();
    scene3d.scene.remove(group);
  }

  function stats() {
    const byState = {};
    for (const t of tiles.values()) byState[t.state] = (byState[t.state] || 0) + 1;
    const bridges = [...tiles.values()].filter((t) => t.bridges).length;
    const railTiles = [...tiles.values()].filter((t) => t.rail).length;
    let plantCount = 0;
    for (const t of tiles.values()) if (t.plants?.trees.visible) plantCount += t.plants.count;
    return { visible: group.visible, meshes: group.children.length, bridges, railTiles, plants: plantCount, inFlight, queued: queue.length, byState };
  }

  return { update, dispose, stats, carPose, setOpacity };
}
