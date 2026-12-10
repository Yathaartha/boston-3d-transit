// Lettering on landmark towers, as on the real buildings: the red PRUDENTIAL letters across all
// four faces at the top of the Prudential Tower's shaft. Each face gets a plane just off the
// wall with the word drawn on a canvas texture, facing out and reading left to right from
// outside. Depth-tested, so the tower hides the faces turned away from the camera.
import * as THREE from 'three';

// Footprint corners [lng, lat] from the tower's OSM outline (OpenMapTiles feature 2402593922,
// the shaft, 214m; the narrower crown above it rises to 228m).
const SIGNS = [
  {
    text: 'PRUDENTIAL',
    color: '#e3262e',
    corners: [[-71.082916, 42.347325], [-71.082332, 42.347483], [-71.082101, 42.347016], [-71.08268, 42.346861]],
    z: 203, // letter baseline, meters (the band just under the top of the shaft)
    height: 5.2, // letter height, meters
    fill: 0.74, // share of each face the word spans
    offset: 0.5, // meters off the wall
  },
];

function wordTexture(text, color) {
  const W = 2048;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.font = `700 ${H * 0.8}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${H * 0.12}px`;
  // Fit the word to the canvas width.
  const m = ctx.measureText(text).width;
  const sx = Math.min(1, (W * 0.98) / m);
  ctx.translate(W / 2, H / 2);
  ctx.scale(sx, 1);
  ctx.shadowColor = color; // a soft glow, like the lit letters
  ctx.shadowBlur = H * 0.06;
  ctx.fillStyle = color;
  ctx.fillText(text, 0, H * 0.04);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, aspect: (Math.min(m, W * 0.98) / H) * 1.0 };
}

export function createSigns(scene3d) {
  const group = new THREE.Group();
  const materials = [];
  for (const s of SIGNS) {
    const { tex } = wordTexture(s.text, s.color);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide, // the scene's Mercator transform flips y (and so the winding)
    });
    materials.push(mat);
    const pts = s.corners.map(([lng, lat]) => scene3d.toScene(lng, lat));
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let ex = (b[0] - a[0]) / len;
      let ey = (b[1] - a[1]) / len;
      let nx = ey;
      let ny = -ex;
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      if ((mx - cx) * nx + (my - cy) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      // Reading direction for someone outside facing the wall: (-n) x up.
      ex = -ny;
      ey = nx;
      const w = len * s.fill;
      const h = s.height * 1.25; // canvas has a little room around the letters
      const ox = mx + nx * s.offset;
      const oy = my + ny * s.offset;
      const z0 = s.z - (h - s.height) / 2;
      const geo = new THREE.BufferGeometry();
      const L = [ox - (ex * w) / 2, oy - (ey * w) / 2];
      const R = [ox + (ex * w) / 2, oy + (ey * w) / 2];
      geo.setAttribute('position', new THREE.Float32BufferAttribute([
        L[0], L[1], z0, R[0], R[1], z0, R[0], R[1], z0 + h, L[0], L[1], z0 + h,
      ], 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      geo.setIndex([0, 1, 2, 0, 2, 3]);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 2;
      group.add(mesh);
    }
  }
  scene3d.scene.add(group);
  return {
    // Fade with the ground slider, like the buildings they are painted on.
    setOpacity(g) {
      for (const m of materials) m.opacity = Math.max(0, Math.min(1, g));
      group.visible = g > 0.02;
      scene3d.repaint();
    },
    dispose() {
      scene3d.scene.remove(group);
      group.traverse((o) => o.geometry?.dispose());
      for (const m of materials) {
        m.map?.dispose();
        m.dispose();
      }
    },
  };
}
