// Draws what greenery.js plants: instanced low-poly trees (round deciduous, layered conifers),
// shrubs and flowers, and the grass ground with its procedural texture.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { freeAfterUpload, freeInstancesAfterUpload } from './gpu';
import { FOG_VERTEX, LIGHT_FRAGMENT, withLook } from '../look';

const NOISE = /* glsl */ `
  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
`;

// Shapes in a unit box: radius 1 across, height 1, base at z = 0. aPart: 0 trunk, 1 leaves.
function part(geo, value) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(value), 1));
  return g;
}

// Push vertices in or out by a smooth function of their direction: a lumpy, leafy blob.
function lumpy(geo, amount, seed) {
  const p = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 5.1 + seed) * Math.sin(v.y * 4.3 - seed) * Math.sin(v.z * 4.7 + 2 * seed);
    v.multiplyScalar(1 + amount * n);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

const zUp = (g) => g.rotateX(Math.PI / 2);

function trunk(r0, r1, h) {
  return part(zUp(new THREE.CylinderGeometry(r1, r0, h, 6, 1, true)).translate(0, 0, h / 2), 0);
}

// Smooth-shaded: weld the parts' shared vertices before computing normals (the lumps are a
// function of position, so duplicated vertices still coincide).
function finish(parts) {
  const g = mergeVertices(mergeGeometries(parts), 1e-4);
  g.computeVertexNormals();
  return g;
}

function deciduousGeometry() {
  const crown = lumpy(new THREE.IcosahedronGeometry(1, 1), 0.16, 1.3).scale(1, 1, 0.42).translate(0, 0, 0.6);
  const top = lumpy(new THREE.IcosahedronGeometry(0.62, 1), 0.18, 4.1).scale(1, 1, 0.5).translate(0.22, -0.15, 0.8);
  return finish([trunk(0.09, 0.06, 0.55), part(crown, 1), part(top, 1)]);
}

function coniferGeometry() {
  const tier = (r, z0, h) => part(zUp(new THREE.ConeGeometry(r, h, 8, 1)).translate(0, 0, z0 + h / 2), 1);
  return finish([trunk(0.11, 0.08, 0.3), tier(1, 0.18, 0.46), tier(0.76, 0.4, 0.4), tier(0.5, 0.62, 0.38)]);
}

function shrubGeometry() {
  const blob = lumpy(new THREE.IcosahedronGeometry(1, 1), 0.14, 2.7).scale(1, 1, 0.55).translate(0, 0, 0.45);
  return finish([part(blob, 1)]);
}

function createPlantMaterial() {
  return withLook(new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aPart;
      varying vec3 vColor;
      varying vec3 vN;
      varying float vPart;
      varying float vZ;
      varying vec3 vP;
      ${FOG_VERTEX}
      void main() {
        // Normals through the instance's non-uniform scale: M * S^-2 = R * S^-1.
        mat3 m = mat3(instanceMatrix);
        vec3 s2 = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
        vN = normalize(m * (normal / s2));
        vColor = instanceColor;
        vPart = aPart;
        vZ = position.z;
        // Per-instance offset so neighbouring crowns don't share a leaf pattern.
        vP = position * 6.0 + instanceMatrix[3].xyz * 0.37;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        setFog();
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying vec3 vN;
      varying float vPart;
      varying float vZ;
      varying vec3 vP;
      ${LIGHT_FRAGMENT}
      ${NOISE}
      void main() {
        vec3 n = normalize(vN);
        vec3 col;
        if (vPart < 0.5) {
          col = vec3(0.36, 0.27, 0.2);  // bark
        } else {
          // Leaf clusters: two scales of noise, fading out when smaller than a pixel; darker
          // toward the bottom of the crown, a little brighter at the sunlit top.
          float fine = 1.0 - smoothstep(0.4, 1.2, max(fwidth(vP.x), fwidth(vP.y)));
          float leaf = vnoise(vP.xy + vP.z * 1.7) * 0.6 + vnoise(vP.yz * 2.3) * 0.4;
          col = vColor * (1.0 + (leaf - 0.5) * 0.45 * fine);
          col *= mix(0.68, 1.06, smoothstep(0.1, 1.0, vZ));
        }
        gl_FragColor = vec4(haze(shade(col, n)), uOpacity);
      }
    `,
  }));
}

// Grass ground. uMask (per tile): R path, G tree shadow, B road/track (cut out), A water (cut out).
function createGrassMaterial() {
  return withLook(new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 1 }, uMask: { value: null }, uSize: { value: 1 } },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aKind;
      varying float vKind;
      varying vec2 vLocal;
      varying vec2 vWorld;
      ${FOG_VERTEX}
      void main() {
        vKind = aKind;
        vLocal = position.xy;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xy;
        gl_Position = projectionMatrix * viewMatrix * w;
        setFog();
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMask;
      uniform float uSize;
      uniform float uOpacity;
      varying float vKind;
      varying vec2 vLocal;
      varying vec2 vWorld;
      ${NOISE}
      ${LIGHT_FRAGMENT}
      void main() {
        vec4 m = texture2D(uMask, vec2(vLocal.x / uSize, -vLocal.y / uSize));
        if (m.b > 0.5 || m.a > 0.5) discard; // roads, tracks and water show through
        int kind = int(vKind + 0.5);
        vec3 base = vec3(0.47, 0.76, 0.33);                 // lawn
        if (kind == 2) base = vec3(0.44, 0.72, 0.31);       // garden
        else if (kind == 3) base = vec3(0.34, 0.55, 0.25);  // woodland floor
        else if (kind == 4) base = vec3(0.55, 0.66, 0.34);  // scrub
        else if (kind == 5) base = vec3(0.47, 0.36, 0.25);  // flowerbed soil
        else if (kind == 6) base = vec3(0.38, 0.72, 0.33);  // sports pitch
        else if (kind == 7) base = vec3(0.45, 0.7, 0.35);   // cemetery

        vec2 w = vWorld;
        float px = max(fwidth(w.x), fwidth(w.y));
        float mott = vnoise(w / 11.0) * 0.6 + vnoise(w / 3.1) * 0.4;
        vec3 col = base * (0.86 + 0.26 * mott);
        // Drier, yellower patches on open grass.
        if (kind != 3 && kind != 5) col = mix(col, vec3(0.66, 0.7, 0.38), smoothstep(0.62, 0.85, vnoise(w / 23.0 + 7.0)) * 0.35);
        // Mowing stripes.
        if (kind == 1 || kind == 6 || kind == 7) {
          float period = kind == 6 ? 6.0 : 9.0;
          float s = step(0.5, fract(dot(w, vec2(0.8, 0.6)) / period));
          col *= 1.0 + (s - 0.5) * 0.06 * (1.0 - smoothstep(0.5, 2.0, px));
        }
        // Individual blades, while they are big enough to see.
        col *= 1.0 + (hash(floor(w / 0.18)) - 0.5) * 0.22 * (1.0 - smoothstep(0.05, 0.3, px));
        // Blooms in flowerbeds (and a few in gardens).
        if (kind == 5 || kind == 2) {
          vec2 c = floor(w / 0.5);
          float h = hash(c + 3.3);
          float on = step(kind == 5 ? 0.4 : 0.9, h);
          vec3 fc = h > 0.93 ? vec3(0.95, 0.35, 0.5) : h > 0.8 ? vec3(0.98, 0.85, 0.25) : h > 0.65 ? vec3(0.65, 0.4, 0.85) : vec3(0.96, 0.6, 0.72);
          float d = length(fract(w / 0.5) - 0.5);
          float far = smoothstep(0.08, 0.25, px);
          col = mix(col, fc, on * (1.0 - smoothstep(0.16, 0.24, d)) * (1.0 - far));
          col = mix(col, vec3(0.86, 0.52, 0.58), far * (kind == 5 ? 0.4 : 0.05));
        }
        col = mix(col, vec3(0.85, 0.8, 0.69), m.r * 0.85);  // gravel paths
        col *= 1.0 - 0.4 * m.g;                      // under the trees
        gl_FragColor = vec4(haze(groundLight(col)), uOpacity);
      }
    `,
  }));
}

// Builds and tracks the per-tile greenery meshes inside `group`.
export function createPlants(group) {
  const geometry = {
    deciduous: deciduousGeometry(),
    conifer: coniferGeometry(),
    shrub: shrubGeometry(),
  };
  const plantMaterial = createPlantMaterial();
  const grassBase = createGrassMaterial();
  const grassMaterials = new Set();
  let opacity = 1;

  function place(obj, corner) {
    obj.position.set(corner[0], corner[1], 0);
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
  }

  // Returns { grass, trees: Group, count } for one tile.
  function add(data) {
    const out = { grass: null, trees: new THREE.Group(), count: 0 };
    place(out.trees, data.corner);
    for (const type of ['deciduous', 'conifer', 'shrub']) {
      const d = data[type];
      const n = d.matrix.length / 16;
      if (!n) continue;
      const mesh = new THREE.InstancedMesh(geometry[type], plantMaterial, n);
      mesh.instanceMatrix = new THREE.InstancedBufferAttribute(d.matrix, 16);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(d.color, 3);
      mesh.computeBoundingSphere();
      freeInstancesAfterUpload(mesh);
      mesh.matrixAutoUpdate = false;
      out.trees.add(mesh);
      out.count += n;
    }
    group.add(out.trees);

    const g = data.grass;
    if (g.index.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
      geo.setAttribute('aKind', new THREE.BufferAttribute(g.kind, 1));
      geo.setIndex(new THREE.BufferAttribute(g.index, 1));
      geo.computeBoundingSphere();
      freeAfterUpload(geo);
      const tex = new THREE.DataTexture(data.tex, data.texSize, data.texSize, THREE.RGBAFormat);
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      const mat = withLook(grassBase.clone()); // clone copies uniforms: re-share the look ones
      mat.uniforms.uMask.value = tex;
      mat.uniforms.uSize.value = data.size;
      applyOpacity(mat, opacity * opacity);
      grassMaterials.add(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = -1; // ground first
      place(mesh, data.corner);
      out.grass = mesh;
      group.add(mesh);
    }
    return out;
  }

  function remove(p) {
    if (!p) return;
    group.remove(p.trees);
    if (p.grass) {
      group.remove(p.grass);
      p.grass.geometry.dispose();
      p.grass.material.uniforms.uMask.value.dispose();
      p.grass.material.dispose();
      grassMaterials.delete(p.grass.material);
    }
  }

  // The grass lies over the map's own (also fading) park fill, so it fades faster to match.
  function applyOpacity(m, o) {
    m.uniforms.uOpacity.value = o;
    m.transparent = o < 0.999;
    m.depthWrite = o >= 0.999;
  }

  function setOpacity(o) {
    opacity = o;
    applyOpacity(plantMaterial, o);
    for (const m of grassMaterials) applyOpacity(m, o * o);
  }

  function dispose() {
    for (const g of Object.values(geometry)) g.dispose();
    plantMaterial.dispose();
    grassBase.dispose();
  }

  return { add, remove, setOpacity, dispose };
}
