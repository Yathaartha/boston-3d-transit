// Boston's famous landmarks as hand-built 3D models, all in one group in the shared scene:
// the Zakim, Longfellow and Tobin bridges and the Public Garden footbridge (bridgeModels.js),
// the Public Library, the State House dome, Old North Church, the monuments, the Frog Pond rink
// (landmarkModels.js), Park Street / Government Center headhouses and subway entrances
// (stationModels.js). Shown at every zoom; fade with the ground slider like the buildings.
import * as THREE from 'three';
import { Builder } from './mesh';
import { createLandmarkMaterial } from './material';
import { buildBridgeModels } from './bridgeModels';
import { buildLandmarkModels } from './landmarkModels';
import { buildStationModels } from './stationModels';

export function createFamous(scene3d) {
  const group = new THREE.Group();
  const plain = new Builder();
  const gold = new Builder();
  const textured = new Map(); // key -> { builder, canvas }
  const tex = (key, canvas) => {
    if (!textured.has(key)) textured.set(key, { builder: new Builder(), canvas });
    return textured.get(key).builder;
  };

  buildBridgeModels(scene3d, plain);
  buildLandmarkModels(scene3d, { B: plain, G: gold, tex });
  buildStationModels(scene3d, { B: plain, tex }); // headhouses, subway entrances

  const materials = [];
  const add = (builder, material) => {
    if (!builder.n) return;
    const mesh = new THREE.Mesh(builder.geometry(), material);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    materials.push(material);
  };
  add(plain, createLandmarkMaterial());
  add(gold, createLandmarkMaterial({ shine: 0.55 }));
  for (const { builder, canvas } of textured.values()) {
    const map = new THREE.CanvasTexture(canvas);
    map.anisotropy = 8;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    add(builder, createLandmarkMaterial({ map }));
  }
  scene3d.scene.add(group);

  return {
    // Ground opacity: see-through models stop writing depth, like the building tiles.
    setOpacity(o) {
      for (const m of materials) {
        m.uniforms.uOpacity.value = o;
        m.transparent = o < 0.999;
        m.depthWrite = o >= 0.999;
      }
      group.visible = o > 0.02;
      scene3d.repaint();
    },
    dispose() {
      scene3d.scene.remove(group);
      group.traverse((o) => o.geometry?.dispose());
      for (const m of materials) {
        m.uniforms.uMap.value?.dispose();
        m.dispose();
      }
    },
    stats() {
      let tris = 0;
      group.traverse((o) => { if (o.geometry) tris += o.geometry.index.count / 3; });
      return { meshes: group.children.length, tris };
    },
  };
}
