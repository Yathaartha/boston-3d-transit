// One MapLibre custom layer hosting a Three.js scene (trains and detailed buildings), so
// everything 3D shares a renderer and a depth buffer with the map.
//
// Scene units are meters around a fixed origin: x east, y north, z up. The camera uses
// MapLibre's projection matrix times a transform from those meters into Mercator.
import * as THREE from 'three';
import maplibregl from 'maplibre-gl';
import { LOOK_UNIFORMS } from './look';

export function createScene3D(id, originLngLat) {
  const o = maplibregl.MercatorCoordinate.fromLngLat(originLngLat, 0);
  const s = o.meterInMercatorCoordinateUnits();
  const sceneToMerc = new THREE.Matrix4()
    .makeTranslation(o.x, o.y, o.z)
    .scale(new THREE.Vector3(s, -s, s)); // Mercator y grows southward; scene y is north

  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  let renderer = null;
  let map = null;

  const layer = {
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, gl) {
      map = m;
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
    },
    onRemove() {
      renderer?.dispose();
      renderer = null;
      map = null;
    },
    render(gl, matrix) {
      if (!renderer) return;
      camera.projectionMatrix.fromArray(matrix).multiply(sceneToMerc);
      // Haze is measured against the distance to the map center (clip-space w there).
      const c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter(), 0);
      const w = matrix[3] * c.x + matrix[7] * c.y + matrix[11] * c.z + matrix[15];
      if (w > 0) LOOK_UNIFORMS.uCenterW.value = w;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      renderer.resetState();
      renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      renderer.render(scene, camera);
    },
  };

  return {
    layer,
    scene,
    origin: { x: o.x, y: o.y, s },
    // lng/lat -> scene meters
    toScene(lng, lat) {
      const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
      return [(m.x - o.x) / s, (o.y - m.y) / s];
    },
    repaint() {
      map?.triggerRepaint();
    },
  };
}
