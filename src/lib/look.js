// Shared lighting and haze for every Three.js shader (buildings, bridges, trees, grass, trains,
// tunnels), so the whole 3D scene is lit by the same sun and fades into the same sky. The sun,
// sky, night and weather values are set by environment.js (real sun position, live weather).
import * as THREE from 'three';

const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

// One set of uniform objects, shared by reference by every material.
export const LOOK_UNIFORMS = {
  uCenterW: { value: 1 }, // clip-space w of the map center: distances are measured against it
  uFogColor: { value: lin(0xe4 / 255, 0xec / 255, 0xf1 / 255) },
  uFogDensity: { value: 1 }, // 1 normal haze, more in fog / heavy rain or snow
  uSunDir: { value: new THREE.Vector3(-0.323, -0.646, 0.692) }, // toward the sun (or moon)
  uSunColor: { value: lin(1.0 * 0.58, 0.95 * 0.58, 0.85 * 0.58) }, // direct light, intensity included
  uAmbLow: { value: lin(0.43, 0.46, 0.54) }, // fill on surfaces facing down / sideways
  uAmbHigh: { value: lin(0.6, 0.64, 0.72) }, // fill on surfaces facing the sky
  uNight: { value: 0 }, // 0 day .. 1 night: lit windows, headlights, street glow
  uSnow: { value: 0 }, // snow cover on upward faces
  uNightSeed: { value: 0 }, // which rooms are lit changes from one night to the next
  uLitShare: { value: 0.36 }, // share of rooms lit: most in the evening, few after midnight
};

// Attach the shared uniforms to a material (also after .clone(), which copies them by value).
export function withLook(material) {
  Object.assign(material.uniforms, LOOK_UNIFORMS);
  return material;
}

// Vertex side: how much haze this vertex sits in. Call after gl_Position is set.
export const FOG_VERTEX = /* glsl */ `
  uniform float uCenterW;
  uniform float uFogDensity;
  varying float vFog;
  void setFog() {
    float r = gl_Position.w / uCenterW * uFogDensity; // 1 = as far as the map center
    vFog = smoothstep(1.6, 5.5, r) * min(0.95, 0.7 * sqrt(uFogDensity));
  }
`;

// Fragment side:
// - shade(col, n): sun (from uSunDir), sky fill, snow on upward faces.
// - shadeLit(col, n): the same light without snow (vehicles).
// - shadeFixed(col, n): constant indoor light (tunnels, which have no sun or night).
// - haze(col): distance haze.
export const LIGHT_FRAGMENT = /* glsl */ `
  uniform vec3 uFogColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbLow;
  uniform vec3 uAmbHigh;
  uniform float uNight;
  uniform float uSnow;
  uniform float uNightSeed;
  uniform float uLitShare;
  varying float vFog;
  vec3 shadeLit(vec3 col, vec3 n) {
    float sun = max(dot(n, uSunDir), 0.0);
    vec3 ambient = mix(uAmbLow, uAmbHigh, 0.5 + 0.5 * n.z);
    return col * (ambient + uSunColor * sun) * 1.06;
  }
  vec3 snowy(vec3 col, vec3 n) {
    return mix(col, vec3(0.93, 0.95, 0.98), uSnow * smoothstep(0.55, 0.85, n.z));
  }
  vec3 shade(vec3 col, vec3 n) {
    return shadeLit(snowy(col, n), n);
  }
  // Flat ground tuned to look right unlit at midday: scale it by the light now relative to that.
  vec3 groundLight(vec3 col) {
    vec3 ref = vec3(0.6, 0.64, 0.72) + vec3(0.58, 0.551, 0.493) * 0.692;
    vec3 now = uAmbHigh + uSunColor * max(uSunDir.z, 0.0);
    return snowy(col, vec3(0.0, 0.0, 1.0)) * min(now / ref, vec3(1.15));
  }
  vec3 shadeFixed(vec3 col, vec3 n) {
    float sun = max(dot(n, vec3(-0.323, -0.646, 0.692)), 0.0);
    vec3 ambient = mix(vec3(0.43, 0.46, 0.54), vec3(0.6, 0.64, 0.72), 0.5 + 0.5 * n.z);
    return col * (ambient + vec3(1.0, 0.95, 0.85) * 0.58 * sun) * 1.06;
  }
  vec3 haze(vec3 col) {
    return mix(col, uFogColor, vFog);
  }
`;

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mixHex = (a, b, t) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t));

// MapLibre sky + fog matching the haze, darkened with the ground slider (g = ground opacity).
// sky: { sky, horizon } colors for the current sun and weather (environment.js), default day.
// Colors here are plain sRGB values: the shaders work without color management.
export function skyFor(g, sky = { sky: '#8ec3ee', horizon: '#e4ecf1', fogGround: 0.55 }) {
  const fog = mixHex('#2a2a30', sky.horizon, g);
  const c = rgb(fog);
  LOOK_UNIFORMS.uFogColor.value.setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.LinearSRGBColorSpace);
  return {
    'sky-color': mixHex('#1c1f2a', sky.sky, g),
    'horizon-color': fog,
    'fog-color': fog,
    'sky-horizon-blend': 0.6,
    'horizon-fog-blend': 0.7,
    'fog-ground-blend': sky.fogGround ?? 0.55,
    'atmosphere-blend': 0,
  };
}
