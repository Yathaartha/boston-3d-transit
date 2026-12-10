// Lit vertex-color material for the landmark models (same sun and haze as the buildings), with
// an optional texture multiplied in (facades) and an emissive share (gilding catches more light).
import * as THREE from 'three';
import { FOG_VERTEX, LIGHT_FRAGMENT, withLook } from '../look';

export function createLandmarkMaterial({ map = null, shine = 0 } = {}) {
  return withLook(new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec2 vUv;
      ${FOG_VERTEX}
      void main() {
        vColor = aColor;
        vNormal = normal;
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        setFog();
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying vec3 vNormal;
      varying vec2 vUv;
      uniform float uOpacity;
      uniform float uShine;
      uniform sampler2D uMap;
      uniform bool uHasMap;
      ${LIGHT_FRAGMENT}
      void main() {
        vec3 col = vColor;
        if (uHasMap) col *= texture2D(uMap, vUv).rgb;
        vec3 n = normalize(vNormal);
        vec3 lit = shade(col, n);
        // a glint toward the sun for gilded / metal parts
        float glint = pow(max(dot(n, normalize(vec3(-0.323, -0.646, 0.692) + vec3(0.0, 0.0, 0.6))), 0.0), 6.0);
        lit = mix(lit, col * 1.25 + vec3(0.25, 0.2, 0.08) * glint, uShine);
        gl_FragColor = vec4(haze(lit), uOpacity);
      }
    `,
    uniforms: {
      uOpacity: { value: 1 },
      uShine: { value: shine },
      uMap: { value: map },
      uHasMap: { value: !!map },
    },
    side: THREE.DoubleSide,
  }));
}
