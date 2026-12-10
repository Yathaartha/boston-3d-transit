// Procedural facades: every window, door, porch and cornice is drawn by this shader from the
// wall's position (meters along the wall, meters above ground), so there are no textures to load
// and detail stays sharp at any zoom. Details smaller than a pixel fade into the wall color.
import * as THREE from 'three';
import { FOG_VERTEX, LIGHT_FRAGMENT, withLook } from '../look';

const vertexShader = /* glsl */ `
  attribute vec2 aWall;   // meters along this wall edge, edge length
  attribute vec3 aColor;  // wall color (roof color on roofs)
  attribute vec4 aInfo;   // style, seed 0-255, kind, flags
  attribute vec2 aSpan;   // wall base and top height in meters
  varying vec3 vPos;
  varying vec3 vNormal;
  varying vec2 vWall;
  varying vec3 vColor;
  varying vec4 vInfo;
  varying vec2 vSpan;
  ${FOG_VERTEX}
  void main() {
    vPos = position;
    vNormal = normal;
    vWall = aWall;
    vColor = aColor;
    vInfo = aInfo;
    vSpan = aSpan;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    setFog();
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;
  varying vec3 vPos;
  varying vec3 vNormal;
  varying vec2 vWall;
  varying vec3 vColor;
  varying vec4 vInfo;
  varying vec2 vSpan;
  uniform float uOpacity;
  ${LIGHT_FRAGMENT}

  #define GLASS 0
  #define OFFICE 1
  #define BRICK 2
  #define ROW 3
  #define TRIPLE 4
  #define HOUSE 5
  #define SHOP 6
  #define INDUSTRIAL 7

  #define K_WALL 0
  #define K_ROOF 1
  #define K_SLOPE 2
  #define K_GABLE 3

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  // Anti-aliased coverage of p inside the box [lo, hi]; aa = blur width in p's units.
  float rect(vec2 p, vec2 lo, vec2 hi, vec2 aa) {
    aa = max(aa, vec2(1e-4));
    vec2 a = smoothstep(lo - aa, lo + aa, p) - smoothstep(hi - aa, hi + aa, p);
    return clamp(a.x, 0.0, 1.0) * clamp(a.y, 0.0, 1.0);
  }

  // Thin lines every "period" meters, faded out once they get too small to see.
  float lines(float x, float period, float width, float px) {
    float d = abs(fract(x / period + 0.5) - 0.5) * period;
    float l = 1.0 - smoothstep(width * 0.5 - px, width * 0.5 + px, d);
    return l * (1.0 - smoothstep(period * 0.2, period * 0.5, px));
  }

  vec3 vivid(float h) {
    if (h < 0.17) return vec3(0.86, 0.22, 0.2);
    if (h < 0.34) return vec3(0.1, 0.55, 0.55);
    if (h < 0.5) return vec3(0.95, 0.72, 0.15);
    if (h < 0.67) return vec3(0.18, 0.36, 0.7);
    if (h < 0.84) return vec3(0.2, 0.55, 0.28);
    return vec3(0.55, 0.2, 0.45);
  }

  // Window glass: sky reflection fading down the pane, with some variety
  // (blinds pulled, curtains, a dark room).
  vec3 windowGlass(float fz, float h) {
    vec3 g = mix(vec3(0.33, 0.47, 0.62), vec3(0.72, 0.84, 0.95), smoothstep(0.0, 1.0, fz));
    if (h > 0.86) g = mix(g, vec3(0.93, 0.88, 0.76), 0.65);
    else if (h > 0.74) g = mix(g, vec3(0.86, 0.82, 0.8), 0.5 * step(0.55, fz) + 0.15);
    else if (h < 0.12) g *= 0.6;
    return g;
  }

  // Night: how much of this pixel is a lit window, and its light color (set by facade()).
  float gLit = 0.0;
  vec3 gLitCol = vec3(1.0, 0.8, 0.5);
  void litWindow(float cover, float h) {
    float on = step(fract(h * 7.31), 0.36);                 // about a third of the rooms
    gLitCol = fract(h * 3.7) < 0.75 ? vec3(1.0, 0.78, 0.46) : vec3(0.78, 0.86, 1.0);
    gLit = max(gLit, cover * on);
  }

  vec3 facade(int style, float seed, bool front, bool gable, float u, float len, float z, float base, float top) {
    float pu = max(fwidth(u), 1e-4);
    float pz = max(fwidth(z), 1e-4);
    float px = max(pu, pz);
    vec3 wall = vColor;

    // Layout per style: floor height, ground floor height, bay width, window box in the bay.
    float fh = 3.2; float gh = 3.2; float bw = 2.6;
    vec2 wlo = vec2(0.24, 0.26); vec2 whi = vec2(0.76, 0.82);
    vec3 trim = vec3(0.93, 0.92, 0.88);
    float cornice = 0.0;
    float coverage = 0.25;
    if (style == GLASS) { fh = 3.9; gh = 5.0; bw = 1.5; coverage = 0.8; }
    else if (style == OFFICE) { fh = 3.8; gh = 5.0; bw = 2.4; wlo = vec2(0.2, 0.22); whi = vec2(0.8, 0.85); trim = min(wall * 1.18, vec3(1.0)); cornice = 1.0; coverage = 0.4; }
    else if (style == BRICK) { fh = 3.2; gh = 3.8; bw = 2.5; wlo = vec2(0.26, 0.25); whi = vec2(0.74, 0.8); trim = vec3(0.86, 0.83, 0.76); cornice = 0.8; }
    else if (style == ROW) { fh = 3.5; gh = 3.0; bw = 1.9; wlo = vec2(0.25, 0.2); whi = vec2(0.75, 0.86); trim = vec3(0.88, 0.84, 0.76); cornice = 0.7; coverage = 0.3; }
    else if (style == TRIPLE) { fh = 3.1; gh = 3.3; bw = 2.1; wlo = vec2(0.27, 0.27); whi = vec2(0.73, 0.8); trim = vec3(0.97); cornice = 0.6; coverage = 0.2; }
    else if (style == HOUSE) { fh = 2.9; gh = 3.0; bw = 2.4; wlo = vec2(0.3, 0.3); whi = vec2(0.7, 0.8); trim = vec3(0.97); coverage = 0.18; }
    else if (style == SHOP) { fh = 3.4; gh = 4.2; bw = 2.8; trim = vec3(0.9, 0.88, 0.84); cornice = 0.5; }
    else { fh = 5.0; gh = 5.0; bw = 6.0; coverage = 0.08; }

    // Wall material.
    if (style == TRIPLE || style == HOUSE || gable) {
      wall *= 1.0 - 0.13 * lines(z, 0.2, 0.035, pz);              // clapboard
    } else if (style == BRICK || style == ROW) {
      float row = floor(z / 0.075);
      float fine = 1.0 - smoothstep(0.012, 0.03, px);
      float mortar = max(lines(z, 0.075, 0.012, pz), lines(u + mod(row, 2.0) * 0.1, 0.2, 0.012, pu));
      wall = mix(wall, vec3(0.82, 0.78, 0.72), 0.35 * mortar * fine);
      wall *= 0.93 + 0.14 * hash(vec2(floor(u / 0.2), row)) * fine;
    } else if (style == INDUSTRIAL) {
      wall *= 1.0 - 0.14 * lines(u, 0.3, 0.09, pu);               // ribbed metal
    } else if (style == OFFICE) {
      wall *= 1.0 - 0.06 * lines(u, 1.2, 0.03, pu);               // stone panel joints
    }
    vec3 plain = wall;
    vec3 col = wall;

    // Gable end: siding and an attic window.
    if (gable) {
      float g = rect(vec2(u - len * 0.5, z - base), vec2(-0.42, 0.45), vec2(0.42, 1.35), vec2(pu, pz));
      float gf = rect(vec2(u - len * 0.5, z - base), vec2(-0.52, 0.37), vec2(0.52, 1.45), vec2(pu, pz)) - g;
      col = mix(col, trim, clamp(gf, 0.0, 1.0));
      col = mix(col, windowGlass((z - base - 0.45) / 0.9, seed), g);
      litWindow(g, seed);
      gLit *= 1.0 - smoothstep(0.3, 0.8, px);
      return mix(col, plain, smoothstep(0.3, 0.8, px));
    }

    // Bays across this wall, centered.
    float n = floor(len / bw);
    float bu = (u - (len - n * bw) * 0.5) / bw;
    float cell = floor(bu);
    float fu = bu - cell;
    bool inBay = n >= 1.0 && bu >= 0.0 && bu < n;

    float upper = z - gh;
    float floors = floor((top - gh) / fh + 0.05);
    float fl = floor(upper / fh);
    float fz = upper / fh - fl;
    bool porchDone = false;

    // Triple-decker: stacked porches across part of the front, one per floor.
    if (style == TRIPLE && front && z < top - 0.4) {
      float porchW = min(len * 0.48, 3.4);
      float p0 = seed < 0.5 ? len - porchW : 0.0;
      float pl = (u - p0) / porchW;
      if (pl >= 0.0 && pl <= 1.0) {
        porchDone = true;
        float lz = mod(z, fh);
        vec2 aa = vec2(pu / porchW, pz);
        vec3 p = vColor * 0.42;                                     // shadowed back wall
        float door = rect(vec2(pl, lz), vec2(0.52, 0.25), vec2(0.82, 2.3), aa);
        p = mix(p, vec3(0.42, 0.27, 0.18), door);
        float post = max(rect(vec2(pl, lz), vec2(-0.1, -1.0), vec2(0.06, 9.0), aa),
                         rect(vec2(pl, lz), vec2(0.94, -1.0), vec2(1.1, 9.0), aa));
        float rail = rect(vec2(pl, lz), vec2(0.0, 0.95), vec2(1.0, 1.06), aa);
        float slab = rect(vec2(pl, lz), vec2(0.0, -0.05), vec2(1.0, 0.24), aa);
        float bal = lines(u, 0.14, 0.04, pu) * step(0.24, lz) * step(lz, 0.95);
        p = mix(p, trim, max(max(post, rail), max(slab, bal * 0.9)));
        col = p;
      }
    }

    if (!porchDone) {
      vec2 aa = vec2(pu / bw, pz / fh) * 1.2;
      if (style == GLASS && z >= gh) {
        // Curtain wall: glass reflecting the sky, mullions, spandrel bands at each floor.
        float t = clamp(z / max(top, 1.0), 0.0, 1.0);
        vec3 sky = mix(vec3(0.8, 0.89, 0.97), vec3(0.36, 0.52, 0.7), t * 0.7 + 0.15);
        vec3 glass = mix(sky, vColor, 0.5) * (0.92 + 0.12 * hash(vec2(floor(u / 1.5), fl + seed)));
        float spandrel = rect(vec2(0.5, fz), vec2(-1.0, -0.01), vec2(2.0, 0.22), vec2(1.0, pz / fh));
        spandrel *= 1.0 - smoothstep(0.4, 0.9, pz);
        col = mix(glass, vColor * 0.62, spandrel * 0.85);
        col = mix(col, vec3(0.86, 0.89, 0.92), lines(u, 1.5, 0.09, pu) * 0.85);
        // Office floors at night: whole runs of panels lit.
        litWindow((1.0 - spandrel) * 0.9, hash(vec2(floor(u / 4.5), fl + seed * 31.0)));
      } else if (z >= gh) {
        bool roofBand = fl >= floors;
        bool mansard = style == ROW && seed < 0.45 && fl >= floors - 1.0 && !roofBand;
        if (mansard) {
          // Slate mansard top floor with dormer windows.
          col = vec3(0.34, 0.37, 0.43) * (1.0 - 0.15 * lines(z, 0.18, 0.03, pz));
          wlo.x += 0.1; whi.x -= 0.1; whi.y -= 0.12;
        }
        if (!roofBand && inBay) {
          vec2 q = vec2(fu, fz);
          float h = hash(vec2(cell + 17.0 * seed, fl + 3.1 * seed));
          float win = rect(q, wlo, whi, aa);
          float frame = clamp(rect(q, wlo - vec2(0.05, 0.04), whi + vec2(0.05, 0.03), aa) - win, 0.0, 1.0);
          col = mix(col, trim, frame);
          col = mix(col, windowGlass((fz - wlo.y) / (whi.y - wlo.y), h), win);
          litWindow(win, h);
          if (style == TRIPLE || style == HOUSE || style == ROW) {
            float m = (wlo.y + whi.y) * 0.5;
            float sash = rect(q, vec2(wlo.x, m - 0.012), vec2(whi.x, m + 0.012), aa);
            col = mix(col, trim, sash * win * (1.0 - smoothstep(0.03, 0.08, pz)));
          }
          if (style == BRICK || style == ROW || style == OFFICE) {
            float lintel = rect(q, vec2(wlo.x - 0.06, whi.y + 0.03), vec2(whi.x + 0.06, whi.y + 0.09), aa);
            float sill = rect(q, vec2(wlo.x - 0.05, wlo.y - 0.07), vec2(whi.x + 0.05, wlo.y - 0.03), aa);
            col = mix(col, trim, max(lintel, sill));
          }
          if (style == HOUSE && seed > 0.45) {
            vec3 sh = seed > 0.7 ? vec3(0.13, 0.3, 0.2) : vec3(0.12, 0.16, 0.32);
            float s1 = rect(q, vec2(wlo.x - 0.17, wlo.y), vec2(wlo.x - 0.05, whi.y), aa);
            float s2 = rect(q, vec2(whi.x + 0.05, wlo.y), vec2(whi.x + 0.17, whi.y), aa);
            col = mix(col, sh, max(s1, s2));
          }
        }
        if (style == INDUSTRIAL) {
          // Ribbon of clerestory windows near the top.
          float rib = rect(vec2(fract(u / 3.0), z), vec2(0.06, top - 2.4), vec2(0.94, top - 1.4), vec2(pu / 3.0, pz));
          col = mix(col, windowGlass(0.6, 0.3), rib);
        }
      } else {
        // Ground floor.
        if (style == SHOP || style == OFFICE || style == GLASS || (style == BRICK && seed > 0.55)) {
          float sbw = 3.0;
          float sn = max(floor(len / sbw), 1.0);
          float su = (u - (len - sn * sbw) * 0.5) / sbw;
          float sc = floor(su);
          float sf = su - sc;
          if (su >= 0.0 && su < sn && len > 2.0) {
            vec2 a2 = vec2(pu / sbw, pz);
            float pane = rect(vec2(sf, z), vec2(0.07, 0.35), vec2(0.93, gh - 1.05), a2);
            float sign = rect(vec2(sf, z), vec2(-0.01, gh - 0.95), vec2(1.01, gh - 0.3), a2);
            float door = step(0.72, hash(vec2(sc, seed * 13.0)));
            vec3 store = mix(vec3(0.5, 0.64, 0.75), vec3(0.98, 0.88, 0.62), 0.3 * hash(vec2(sc, seed)));
            store = mix(store, vec3(0.3, 0.22, 0.16), door * rect(vec2(sf, z), vec2(0.35, 0.0), vec2(0.65, 2.4), a2));
            col = mix(col, store, pane);
            gLit = max(gLit, pane * 0.9);                       // shop windows stay lit
            gLitCol = vec3(1.0, 0.88, 0.66);
            vec3 signC = (style == SHOP || style == BRICK) ? vivid(hash(vec2(seed * 91.0, sc))) : trim * 0.92;
            col = mix(col, signC, sign);
          }
        } else if (style == INDUSTRIAL) {
          float lu = fract(u / 12.0);
          float dock = rect(vec2(lu, z), vec2(0.28, 0.0), vec2(0.72, 4.2), vec2(pu / 12.0, pz));
          vec3 door = vec3(0.72, 0.74, 0.76) * (1.0 - 0.18 * lines(z, 0.3, 0.05, pz));
          col = mix(col, door, dock * step(8.0, len));
        } else if (inBay) {
          // Houses and rowhouses: front door in one bay, windows in the others.
          float doorCell = style == ROW ? (seed < 0.5 ? 0.0 : n - 1.0) : floor(n * 0.5);
          vec2 q = vec2(fu, z);
          vec2 a2 = vec2(pu / bw, pz);
          if (front && cell == doorCell) {
            float dTop = style == ROW ? 2.85 : 2.3;
            float dBot = style == ROW ? 0.75 : 0.3;
            float door = rect(q, vec2(0.26, dBot), vec2(0.74, dTop), a2);
            float surround = clamp(rect(q, vec2(0.18, dBot), vec2(0.82, dTop + 0.15), a2) - door, 0.0, 1.0);
            vec3 dc = seed > 0.6 ? vec3(0.1, 0.25, 0.18) : seed > 0.3 ? vec3(0.45, 0.12, 0.1) : vec3(0.1, 0.12, 0.2);
            col = mix(col, trim, surround);
            col = mix(col, dc, door);
            float stoop = rect(q, vec2(0.2, -0.1), vec2(0.8, dBot), a2);
            col = mix(col, vec3(0.62, 0.6, 0.57) * (1.0 - 0.25 * lines(z, 0.19, 0.03, pz)), stoop);
          } else {
            float gfz = z / gh;
            float lo = style == ROW ? 0.38 : 0.3;
            float win = rect(vec2(fu, gfz), vec2(wlo.x, lo), vec2(whi.x, 0.82), aa * vec2(1.0, fh / gh));
            float frame = clamp(rect(vec2(fu, gfz), vec2(wlo.x - 0.05, lo - 0.04), vec2(whi.x + 0.05, 0.85), aa) - win, 0.0, 1.0);
            col = mix(col, trim, frame);
            col = mix(col, windowGlass((gfz - lo) / (0.82 - lo), hash(vec2(cell, seed))), win);
            litWindow(win, hash(vec2(cell, seed)));
          }
        }
      }
    }

    // Cornice along the top, with dentils.
    if (cornice > 0.0 && z > top - cornice && top > 5.0) {
      float dent = lines(u, 0.32, 0.14, pu) * step(z, top - cornice * 0.55);
      col = mix(trim * 0.97, trim * 0.72, dent);
    }

    // Too small to see: blend toward the facade's average look (and average window light).
    gLit = mix(gLit, coverage * 0.36, smoothstep(0.35, 0.9, px));
    vec3 avg = mix(plain, vec3(0.45, 0.58, 0.72), coverage);
    if (style == GLASS) avg = mix(vColor, vec3(0.6, 0.74, 0.88), 0.4);
    return mix(col, avg, smoothstep(0.35, 0.9, px) * (style == GLASS ? 0.5 : 1.0));
  }

  void main() {
    int style = int(vInfo.x + 0.5);
    float seed = vInfo.y / 255.0;
    int kind = int(vInfo.z + 0.5);
    bool front = mod(vInfo.w, 2.0) > 0.5;
    float z = vPos.z;
    vec3 col;

    bool plain = mod(floor(vInfo.w / 2.0), 2.0) > 0.5;
    if (kind == K_ROOF && plain) {
      col = vColor; // coping, chimney, rooftop equipment
    } else if (kind == K_ROOF) {
      // Flat roof: speckled membrane, seams, and the odd vent or skylight.
      float pxy = max(fwidth(vPos.x), fwidth(vPos.y));
      float fine = 1.0 - smoothstep(0.08, 0.3, pxy);
      col = vColor * (0.95 + 0.08 * hash(floor(vPos.xy / 0.6)) * fine);
      col *= 1.0 - 0.07 * lines(vPos.x + vPos.y * 0.3, 1.0, 0.04, pxy);
      vec2 cell = floor(vPos.xy / 3.5);
      vec2 f = fract(vPos.xy / 3.5);
      float hv = hash(cell + seed * 7.0);
      if (hv < 0.06) {
        float vent = rect(f, vec2(0.35), vec2(0.6), vec2(pxy / 3.5));
        col = mix(col, hv < 0.025 ? vec3(0.55, 0.68, 0.8) : vec3(0.35, 0.36, 0.38), vent);
      }
    } else if (kind == K_SLOPE) {
      float pz = max(fwidth(z), 1e-4);
      col = vColor * (1.0 - 0.2 * lines(z, 0.22, 0.04, pz));
      col *= 0.94 + 0.1 * hash(floor(vPos.xy / 0.45)) * (1.0 - smoothstep(0.05, 0.2, pz));
    } else {
      col = facade(style, seed, front, kind == K_GABLE, vWall.x, vWall.y, z, vSpan.x, vSpan.y);
    }

    // Warm sun from the south-southwest, cool sky fill; contact shadow at street level and a
    // touch of extra light up high.
    vec3 nrm = normalize(vNormal);
    col = shade(col, nrm);
    if (kind != K_ROOF) col *= mix(0.74, 1.0, smoothstep(0.0, 3.5, z - vSpan.x)) * mix(0.97, 1.04, smoothstep(10.0, 80.0, z));
    // Night: lit windows glow (they ignore the sun), more of them in the evening than late.
    col = mix(col, gLitCol * 1.3, clamp(gLit * 1.2, 0.0, 1.0) * uNight);
    col = haze(col);
    gl_FragColor = vec4(col, uOpacity);
  }
`;

export function createBuildingMaterial() {
  return withLook(new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { uOpacity: { value: 1 } } }));
}
