// Rain streaks and snowflakes falling through the 3D scene around the view center. Every drop is
// a fixed random seed; the shader moves it by time and wind and wraps it inside a box that follows
// the camera (drops stay put in the world as you pan). The box, streak length and flake size grow
// as you zoom out, so the effect looks the same on screen at any zoom.
import * as THREE from 'three';
import { LOOK_UNIFORMS } from './look';

const N = 9000;

const vertexShader = /* glsl */ `
  attribute vec3 aSeed;
  attribute float aEnd;   // rain: 0 head, 1 tail of the streak
  uniform vec3 uCenter;
  uniform float uBox;
  uniform float uTime;
  uniform vec2 uWind;     // m/s
  uniform float uFall;    // m/s
  uniform float uLen;     // streak length (m)
  uniform float uFlake;   // flake size (px)
  uniform float uSnow;
  uniform float uCenterW;
  varying float vA;
  void main() {
    float H = uBox * 0.55;
    float t = uTime;
    vec2 drift = uWind * t;
    // Snow wanders.
    if (uSnow > 0.5) drift += vec2(sin(t * 0.9 + aSeed.z * 40.0), cos(t * 0.7 + aSeed.x * 30.0)) * uBox * 0.004;
    vec2 xy = mod(aSeed.xy * uBox + drift - uCenter.xy, uBox) - uBox * 0.5 + uCenter.xy;
    float z = mod(aSeed.z * H - t * uFall * (0.8 + 0.4 * aSeed.x), H);
    vec3 p = vec3(xy, z);
    vec3 vel = normalize(vec3(uWind, -uFall));
    p -= vel * uLen * aEnd;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(uFlake * uCenterW / max(gl_Position.w, 1e-3), 1.2, 7.0);
    // Fade near the top and bottom of the box and with distance.
    float r = gl_Position.w / uCenterW;
    vA = smoothstep(0.0, 0.08, z / H) * (1.0 - smoothstep(0.75, 1.0, z / H)) * (1.0 - smoothstep(1.2, 2.6, r));
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uSnow;
  varying float vA;
  void main() {
    float a = vA * uOpacity;
    if (uSnow > 0.5) {
      vec2 c = gl_PointCoord - 0.5;
      a *= 1.0 - smoothstep(0.25, 0.5, length(c));
    }
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

export function createPrecip(scene3d) {
  const seeds = new Float32Array(N * 3);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const uniforms = {
    uCenter: { value: new THREE.Vector3() },
    uBox: { value: 1000 },
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uFall: { value: 9 },
    uLen: { value: 10 },
    uFlake: { value: 3 },
    uSnow: { value: 0 },
    uCenterW: { value: 1 },
    uColor: { value: new THREE.Color(0.8, 0.85, 0.92) },
    uOpacity: { value: 0.4 },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false,
  });

  // Rain: two vertices per drop (line segments). Snow: one point per flake.
  const rainGeo = new THREE.BufferGeometry();
  const rs = new Float32Array(N * 6);
  const re = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < 2; k++) {
      rs.set(seeds.subarray(i * 3, i * 3 + 3), (i * 2 + k) * 3);
      re[i * 2 + k] = k;
    }
  }
  rainGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(N * 6), 3));
  rainGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(rs, 3));
  rainGeo.setAttribute('aEnd', new THREE.Float32BufferAttribute(re, 1));
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(N * 3), 3));
  snowGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 3));
  snowGeo.setAttribute('aEnd', new THREE.Float32BufferAttribute(new Float32Array(N), 1));

  const rain = new THREE.LineSegments(rainGeo, mat);
  const snow = new THREE.Points(snowGeo, mat);
  for (const m of [rain, snow]) {
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.visible = false;
    m.renderOrder = 5;
    scene3d.scene.add(m);
  }
  let kind = null;
  let intensity = 0;

  // precip: null | { kind: 'rain' | 'snow', intensity, windMph, windDir (from, deg) }
  function set(precip, night = 0) {
    kind = precip?.kind || null;
    intensity = precip?.intensity || 0;
    rain.visible = kind === 'rain';
    snow.visible = kind === 'snow';
    if (!kind) return;
    const isSnow = kind === 'snow';
    uniforms.uSnow.value = isSnow ? 1 : 0;
    const ms = (precip.windMph || 0) * 0.447 * (isSnow ? 0.6 : 0.35);
    const to = ((precip.windDir || 0) + 180) * (Math.PI / 180);
    uniforms.uWind.value.set(Math.sin(to) * ms, Math.cos(to) * ms);
    uniforms.uColor.value.setRGB(...(isSnow ? [0.97, 0.98, 1] : night > 0.5 ? [0.62, 0.68, 0.78] : [0.78, 0.83, 0.9]));
    uniforms.uOpacity.value = isSnow ? 0.9 : 0.22 + 0.3 * intensity;
    const count = Math.round(N * (0.25 + 0.75 * intensity));
    rainGeo.setDrawRange(0, count * 2);
    snowGeo.setDrawRange(0, count);
  }

  // Per frame while active: follow the view (center in scene meters, meters per pixel there).
  function tick(now, center, metersPerPx) {
    if (!kind) return false;
    const box = Math.min(4000, Math.max(160, metersPerPx * 1300));
    uniforms.uCenter.value.set(center[0], center[1], 0);
    uniforms.uBox.value = box;
    uniforms.uTime.value = (now / 1000) % 3600;
    // Faster than life when zoomed out, so it still reads as falling.
    const scale = box / 600;
    uniforms.uFall.value = (kind === 'snow' ? 1.2 : 9) * Math.max(1, scale);
    uniforms.uLen.value = kind === 'snow' ? 0 : box * 0.014;
    uniforms.uFlake.value = 2.6;
    uniforms.uCenterW.value = LOOK_UNIFORMS.uCenterW.value;
    return true;
  }

  function dispose() {
    for (const m of [rain, snow]) scene3d.scene.remove(m);
    rainGeo.dispose();
    snowGeo.dispose();
    mat.dispose();
  }

  return { set, tick, dispose, get active() { return !!kind; } };
}
