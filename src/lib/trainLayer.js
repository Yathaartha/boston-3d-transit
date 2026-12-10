// Every train car, drawn with Three.js in one instanced draw call inside the shared 3D scene
// (see scene3d.js), so cars and buildings hide each other correctly. The shader paints each car
// as its real fleet: stainless body and line stripe, doors and windows, cab ends with
// windshield/headlights/sign, roof equipment, articulation joint and pantograph on Green Line
// cars, cream paint on the Mattapan PCCs. Which look a car gets comes from fleet.js.
import * as THREE from 'three';
import { FOG_VERTEX, LIGHT_FRAGMENT, withLook } from './look';

const MAX_CARS = 4096;

// aLook.y flag bits
const F_FRONT = 1; // cab ends painted line color
const F_BAND = 2; // dark band around the windows
const F_RIBBED = 4; // fluted stainless sides
const F_ARTIC = 8; // articulated light rail vehicle
// aLook.x body kinds (fleet.js look.body)
const BODY = { steel: 0, pcc: 1, bus: 2, loco: 3, bilevel: 4, hull: 5, cabin: 6, wake: 7 };

const vertexShader = /* glsl */ `
  attribute vec3 aColor;  // line paint
  attribute vec3 aSize;   // car length, width, height in meters (after exaggeration)
  attribute vec2 aMisc;   // x: opacity, y: cab ends (1 = front at +x, 2 = rear at -x, 3 = both)
  attribute vec4 aLook;   // x: body (0 steel, 1 painted PCC), y: flags, z: door sets per side
  varying vec3 vLocal;
  varying vec3 vColor;
  varying vec3 vSize;
  varying vec2 vMisc;
  varying vec4 vLook;
  varying vec3 vN;
  varying float vUnder;
  ${FOG_VERTEX}
  void main() {
    vLocal = position;
    vec3 pos = position;
    if (aLook.x > 6.5) {
      // Wake: a flat V of foam, narrow at the stern (front, +x) and spreading out behind.
      pos.y *= mix(1.0, 0.18, pos.x + 0.5);
    } else if (aLook.x > 4.5) {
      // Boats: the front quarter narrows to the bow (a point for the hull, rounded for the cabin).
      float tip = aLook.x < 5.5 ? 0.12 : 0.62;
      pos.y *= mix(1.0, tip, clamp((pos.x - 0.25) / 0.25, 0.0, 1.0));
    }
    vUnder = 1.0 - smoothstep(-3.0, -1.0, (instanceMatrix * vec4(pos, 1.0)).z); // in a tunnel
    mat3 m = mat3(instanceMatrix);
    vec3 s2 = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
    vN = normalize(m * (normal / s2));
    vColor = aColor;
    vSize = aSize;
    vMisc = aMisc;
    vLook = aLook;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(pos, 1.0);
    setFog();
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vLocal;  // unit box: x along the car, y across, z up in [0, 1]
  varying vec3 vColor;
  varying vec3 vSize;
  varying vec2 vMisc;
  varying vec4 vLook;
  varying vec3 vN;
  varying float vUnder;
  ${LIGHT_FRAGMENT}

  float rect(vec2 p, vec2 lo, vec2 hi, vec2 aa) {
    aa = max(aa, vec2(1e-4));
    vec2 a = smoothstep(lo - aa, lo + aa, p) - smoothstep(hi - aa, hi + aa, p);
    return clamp(a.x, 0.0, 1.0) * clamp(a.y, 0.0, 1.0);
  }
  bool flag(float flags, float bit) { return mod(floor(flags / bit), 2.0) > 0.5; }

  const vec3 GLASS = vec3(0.15, 0.19, 0.25);
  const vec3 DARK = vec3(0.13, 0.13, 0.15);

  // Bus side: line-color skirt, a long window band with pillars, doors, wheels. Articulated
  // (60 ft): three doors, three axles and the accordion joint; standard (40 ft): front and
  // middle doors, two axles.
  vec3 busSide(float xm, float z, float L, float H, float pxm, float pz, vec3 body, vec3 lc, bool artic) {
    vec3 col = mix(body, lc * 0.7, rect(vec2(0.5, z), vec2(-1.0, -1.0), vec2(2.0, 0.3), vec2(1.0, pz)));
    float win = rect(vec2(xm, z), vec2(0.7, 0.46), vec2(L - 0.4, 0.86), vec2(pxm, pz));
    float pillar = rect(vec2(fract(xm / 1.55) * 1.55, z), vec2(-1.0, 0.0), vec2(0.14, 1.0), vec2(pxm, pz));
    col = mix(col, GLASS, win * (1.0 - pillar));
    float door = 0.0;
    for (int k = 0; k < 3; k++) {
      if (!artic && k == 2) break;
      float cx = k == 0 ? L - 1.5 : artic ? (k == 1 ? L * 0.52 : L * 0.2) : L * 0.45;
      door = max(door, rect(vec2(abs(xm - cx), z), vec2(-1.0, 0.07), vec2(0.6, 0.88), vec2(pxm, pz)));
    }
    col = mix(col, mix(GLASS, body, 0.25), door);
    float zm = z * H;
    float wheel = 0.0;
    float arch = 0.0;
    float hub = 0.0;
    for (int k = 0; k < 3; k++) {
      if (!artic && k == 1) continue;
      float ax = k == 0 ? L - 2.6 : k == 1 ? L - 8.4 : artic ? 3.0 : 3.4;
      float r = length(vec2(xm - ax, zm - 0.5));
      arch = max(arch, (1.0 - smoothstep(0.62, 0.62 + pxm, r)) * step(0.5, zm));
      wheel = max(wheel, 1.0 - smoothstep(0.48, 0.48 + pxm, r));
      hub = max(hub, 1.0 - smoothstep(0.18, 0.18 + pxm, r));
    }
    col = mix(col, DARK * 0.6, arch);
    col = mix(col, mix(DARK, vec3(0.62), hub), wheel);
    if (artic) col = mix(col, DARK, rect(vec2(abs(xm - L * 0.38), z), vec2(-1.0, 0.04), vec2(0.4, 0.97), vec2(pxm, pz)));
    col = mix(DARK, col, step(0.04, z));
    return col;
  }

  // Locomotive side: grey with a line-color lower body and yellow stripe, engine louvers, a cab
  // window at the cab end (cabAt: +1 front, -1 rear).
  vec3 locoSide(float xm, float z, float L, float pxm, float pz, vec3 lc, float cabAt) {
    vec3 col = mix(vec3(0.5, 0.51, 0.55), lc, step(z, 0.43));
    col = mix(col, vec3(0.96, 0.78, 0.16), rect(vec2(0.5, z), vec2(-1.0, 0.43), vec2(2.0, 0.47), vec2(1.0, pz)));
    float louver = rect(vec2(xm, z), vec2(L * 0.18, 0.55), vec2(L * 0.7, 0.86), vec2(pxm, pz));
    float slat = step(0.5, fract(z / 0.028));
    col = mix(col, mix(col * 0.6, col * 0.85, slat), louver);
    float cx = cabAt > 0.0 ? L - 2.2 : 2.2;
    col = mix(col, GLASS, rect(vec2(abs(xm - cx), z), vec2(-1.0, 0.63), vec2(0.7, 0.84), vec2(pxm, pz)));
    col = mix(DARK, col, step(0.17, z));
    return col;
  }

  // Bi-level coach side: stainless, line-color stripes, two rows of windows, two door sets at
  // the quarter points (low-platform doors to the lower deck).
  vec3 bilevelSide(float xm, float z, float L, float pxm, float pz, vec3 body, vec3 lc) {
    vec3 col = body;
    col = mix(col, lc, rect(vec2(0.5, z), vec2(-1.0, 0.18), vec2(2.0, 0.25), vec2(1.0, pz)));
    col = mix(col, lc, rect(vec2(0.5, z), vec2(-1.0, 0.88), vec2(2.0, 0.91), vec2(1.0, pz)));
    float nearest = min(abs(xm - L * 0.25), abs(xm - L * 0.75));
    float away = step(1.3, nearest) * step(1.0, min(xm, L - xm));
    float wf = fract(xm / 2.1);
    float rows = rect(vec2(wf, z), vec2(0.1, 0.29), vec2(0.9, 0.43), vec2(pxm / 2.1, pz))
               + rect(vec2(wf, z), vec2(0.1, 0.57), vec2(0.9, 0.75), vec2(pxm / 2.1, pz));
    col = mix(col, GLASS, away * clamp(rows, 0.0, 1.0));
    float door = rect(vec2(nearest, z), vec2(-1.0, 0.1), vec2(0.75, 0.56), vec2(pxm, pz));
    vec3 dcol = mix(body * 0.85, GLASS, rect(vec2(nearest, z), vec2(-1.0, 0.3), vec2(0.45, 0.5), vec2(pxm, pz)));
    col = mix(col, dcol, door);
    col = mix(DARK, col, step(0.1, z));
    return col * 0.94;
  }

  // Ferries. Hull: white topsides with a line-color stripe and a dark waterline, a grey deck
  // with white rails at its edges. Cabin: white, a long window band with mullions, a line-color
  // trim at the roof, a windshield at the front, a grey roof with the wheelhouse box.
  vec3 boat(bool hull, vec3 p, float xm, float z, float L, float W, float pxm, float pz, bool sideF, bool roofF, vec3 lc) {
    vec3 white = vec3(0.93, 0.94, 0.95);
    if (hull) {
      if (roofF) {
        vec3 col = vec3(0.52, 0.56, 0.6);
        return mix(col, white, smoothstep(0.4, 0.44, abs(p.y)));
      }
      vec3 col = white;
      col = mix(col, lc, rect(vec2(0.5, z), vec2(-1.0, 0.36), vec2(2.0, 0.56), vec2(1.0, pz)));
      return mix(vec3(0.12, 0.14, 0.2), col, step(0.22, z));
    }
    if (roofF) {
      vec3 col = vec3(0.7, 0.73, 0.76);
      return mix(col, vec3(0.86, 0.88, 0.9), rect(vec2(xm, p.y * W), vec2(L * 0.62, -1.4), vec2(L * 0.86, 1.4), vec2(pxm)));
    }
    vec3 col = white;
    if (sideF) {
      float band = rect(vec2(xm, z), vec2(0.8, 0.34), vec2(L - 1.6, 0.8), vec2(pxm, pz));
      float mullion = rect(vec2(fract(xm / 1.6) * 1.6, z), vec2(-1.0, 0.0), vec2(0.12, 1.0), vec2(pxm, pz));
      col = mix(col, GLASS, band * (1.0 - mullion * 0.8));
    } else if (p.x > 0.0) {
      col = mix(col, GLASS, rect(vec2(p.y * W, z), vec2(-W * 0.4, 0.4), vec2(W * 0.4, 0.82), vec2(pxm, pz)));
    }
    return mix(col, lc, rect(vec2(0.5, z), vec2(-1.0, 0.88), vec2(2.0, 0.96), vec2(1.0, pz)));
  }

  // Ends of the new vehicles. isCab: this end has a driving cab.
  vec3 newEnd(float kind, bool isCab, bool atFront, vec2 q, float W, vec2 aa, vec3 body, vec3 lc) {
    float z = q.y;
    vec3 col = body;
    if (kind < 2.5) {                               // bus
      if (atFront) {
        col = mix(col, GLASS, rect(q, vec2(-W * 0.46, 0.33), vec2(W * 0.46, 0.88), aa));
        col = mix(col, vec3(1.0, 0.62, 0.1), rect(q, vec2(-W * 0.35, 0.9), vec2(W * 0.35, 0.97), aa));
        col = mix(col, vec3(1.0, 0.98, 0.85), rect(vec2(abs(q.x), z), vec2(W * 0.3, 0.13), vec2(W * 0.42, 0.2), aa));
      } else {
        col = mix(col, GLASS, rect(q, vec2(-W * 0.4, 0.62), vec2(W * 0.4, 0.86), aa));
        col = mix(col, vec3(0.85, 0.1, 0.1), rect(vec2(abs(q.x), z), vec2(W * 0.32, 0.16), vec2(W * 0.44, 0.26), aa));
      }
      return mix(col, lc * 0.7, step(z, 0.12));
    }
    if (kind < 3.5) {                               // locomotive
      col = mix(vec3(0.5, 0.51, 0.55), lc, step(z, 0.43));
      if (isCab) {
        float pane = rect(vec2(abs(q.x), z), vec2(W * 0.06, 0.64), vec2(W * 0.42, 0.8), aa);
        col = mix(col, GLASS, pane);
        col = mix(col, vec3(1.0, 0.98, 0.85), rect(q, vec2(-W * 0.08, 0.52), vec2(W * 0.08, 0.58), aa));
        col = mix(col, vec3(1.0, 0.98, 0.85), rect(vec2(abs(q.x), z), vec2(W * 0.3, 0.24), vec2(W * 0.4, 0.29), aa));
      } else {
        col = mix(col, DARK, rect(q, vec2(-W * 0.18, 0.2), vec2(W * 0.18, 0.75), aa));
      }
      col = mix(col, vec3(0.96, 0.78, 0.16), rect(vec2(0.5, z), vec2(-1.0, 0.43), vec2(2.0, 0.47), aa));
      return mix(DARK, col, step(0.17, z));
    }
    // bi-level coach / cab car
    if (isCab) {
      col = mix(col, lc, step(z, 0.5));
      col = mix(col, GLASS, rect(vec2(abs(q.x), z), vec2(W * 0.05, 0.6), vec2(W * 0.4, 0.76), aa));
      col = mix(col, vec3(1.0, 0.98, 0.85), rect(vec2(abs(q.x), z), vec2(W * 0.28, 0.34), vec2(W * 0.4, 0.39), aa));
    } else {
      col = mix(col * 0.85, DARK, rect(q, vec2(-W * 0.22, 0.32), vec2(W * 0.22, 0.75), aa));
    }
    return mix(DARK, col, step(0.1, z));
  }

  void main() {
    vec3 p = vLocal;
    float L = vSize.x;
    float W = vSize.y;
    vec3 d = vec3(0.5 - abs(p.x), 0.5 - abs(p.y), 0.5 - abs(p.z - 0.5)) * vSize;
    float kind = vLook.x; // 0 steel, 1 PCC, 2 bus, 3 locomotive, 4 bi-level coach
    bool pcc = abs(kind - 1.0) < 0.5;
    bool newKind = kind > 1.5;
    bool front = flag(vLook.y, 1.0);
    bool band = flag(vLook.y, 2.0);
    bool ribbed = flag(vLook.y, 4.0);
    bool artic = flag(vLook.y, 8.0);
    float doors = vLook.z;

    float xm = (p.x + 0.5) * L;          // meters from the rear end
    float z = p.z;                         // 0 rail .. 1 roof
    float pxm = max(fwidth(xm), 1e-4);
    float pz = max(fwidth(z), 1e-4);

    vec3 steel = vec3(0.79, 0.81, 0.84);
    vec3 cream = vec3(0.94, 0.89, 0.75);
    vec3 glass = vec3(0.16, 0.2, 0.26);
    vec3 dark = vec3(0.17, 0.18, 0.2);
    vec3 body = pcc ? cream : abs(kind - 2.0) < 0.5 ? vec3(0.83, 0.85, 0.88) : steel;
    vec3 col;

    bool sideF = d.y < 0.02;
    bool roofF = d.z < 0.02 && p.z > 0.5;
    bool endF = d.x < 0.02 && !sideF && !roofF;

    float alphaK = 1.0;
    if (kind > 6.5) {
      // Foam: brightest at the stern and along the two arms, streaky, fading out behind.
      float along = p.x + 0.5;                           // 0 far behind .. 1 at the stern
      float arms = smoothstep(0.15, 0.5, abs(p.y));
      float streak = 0.75 + 0.25 * sin(xm * 1.7 + abs(p.y) * W * 2.3);
      col = vec3(0.93, 0.97, 1.0);
      alphaK = along * along * (0.35 + 0.65 * arms) * streak * 0.8;
      gl_FragColor = vec4(haze(col * mix(1.0, 0.45, uNight)), vMisc.x * alphaK);
      return;
    }
    if (kind > 4.5) {
      col = boat(kind < 5.5, p, xm, z, L, W, pxm, pz, sideF, roofF, vColor);
    } else if (roofF) {
      col = pcc ? vec3(0.45, 0.42, 0.38) : vec3(0.6, 0.62, 0.65);
      // Line-color edge strip so trains seen from above still show their line.
      float edgeY = smoothstep(0.32, 0.36, abs(p.y));
      col = mix(col, vColor, edgeY * 0.8);
      // Air-conditioning units (heavy rail), resistor boxes / pantograph (light rail).
      vec2 q = vec2(xm, p.y * W);
      float ac = rect(q, vec2(L * 0.18, -0.55), vec2(L * 0.36, 0.55), vec2(pxm, pxm))
               + rect(q, vec2(L * 0.64, -0.55), vec2(L * 0.82, 0.55), vec2(pxm, pxm));
      col = mix(col, vec3(0.74, 0.76, 0.78), clamp(ac, 0.0, 1.0));
      if (artic && !newKind) {
        float c = xm - L * 0.5;
        float panto = 1.0 - smoothstep(0.04, 0.04 + pxm * 1.5, abs(abs(c) - abs(p.y * W) * 1.3));
        panto *= step(abs(c), 1.2);
        col = mix(col, dark, panto);
      }
    } else if (endF) {
      bool atFront = p.x > 0.0;
      float cab = vMisc.y;
      bool isCab = (atFront && mod(cab, 2.0) > 0.5) || (!atFront && cab > 1.5);
      vec2 q = vec2(p.y * W, z);
      vec2 aa = vec2(pxm, pz);
      if (newKind) {
        col = newEnd(kind, isCab, atFront, q, W, aa, body, vColor);
      } else if (isCab) {
        col = front ? vColor : body;
        if (pcc) col = mix(vColor, cream, step(0.45, z));
        float shield = rect(q, vec2(-W * 0.42, 0.5), vec2(W * 0.42, 0.82), aa);
        col = mix(col, glass, shield);
        float sign = rect(q, vec2(-W * 0.3, 0.845), vec2(W * 0.3, 0.92), aa);
        col = mix(col, vec3(1.0, 0.62, 0.1), sign);
        float lights = rect(vec2(abs(q.x), z), vec2(W * 0.3, 0.27), vec2(W * 0.41, 0.33), aa);
        col = mix(col, vec3(1.0, 0.98, 0.85), lights);
      } else {
        col = body * 0.85;
        float gangway = rect(q, vec2(-W * 0.25, 0.16), vec2(W * 0.25, 0.88), aa);
        col = mix(col, dark, gangway);
      }
      if (!newKind) col = mix(dark, col, step(0.16, z));
    } else if (newKind) {
      float cab = vMisc.y;
      float cabAt = cab > 1.5 && mod(cab, 2.0) < 0.5 ? -1.0 : 1.0;
      col = kind < 2.5 ? busSide(xm, z, L, vSize.z, pxm, pz, body, vColor, artic)
          : kind < 3.5 ? locoSide(xm, z, L, pxm, pz, vColor, cabAt)
          : bilevelSide(xm, z, L, pxm, pz, body, vColor);
    } else {
      // Side.
      col = body;
      if (ribbed) {
        float rib = 1.0 - smoothstep(0.25, 0.5, abs(fract(z / 0.035) - 0.5) * 2.0);
        col *= 1.0 - 0.1 * rib * step(z, 0.47) * (1.0 - smoothstep(0.006, 0.015, pz));
      }
      if (pcc) {
        col = mix(vColor * 0.95, cream, step(0.45, z));               // two-tone paint
      } else {
        // Line-color stripe below the windows (the new cars carry a wide one plus a thin
        // one above the window band).
        float lo = band ? 0.25 : 0.29;
        col = mix(col, vColor, rect(vec2(0.5, z), vec2(0.0, lo), vec2(1.0, 0.45), vec2(1.0, pz)));
        if (band) col = mix(col, vColor, rect(vec2(0.5, z), vec2(0.0, 0.87), vec2(1.0, 0.93), vec2(1.0, pz)));
      }
      if (band) col = mix(col, vec3(0.1, 0.11, 0.13), rect(vec2(0.5, z), vec2(0.0, 0.47), vec2(1.0, 0.84), vec2(1.0, pz)));

      // Door sets, evenly spread; windows between them.
      float dw = 1.3;
      float doorCov = 0.0;
      float nearest = 1e9;
      for (int k = 0; k < 4; k++) {
        if (float(k) >= doors) break;
        float cx = L * (float(k) + 0.5) / doors;
        nearest = min(nearest, abs(xm - cx));
      }
      doorCov = rect(vec2(nearest, z), vec2(-1.0, 0.16), vec2(dw * 0.5, 0.86), vec2(pxm, pz));
      float inWinZone = step(dw * 0.5 + 0.35, nearest) * step(1.2, min(xm, L - xm));
      float wf = fract(xm / 1.7);
      float win = inWinZone * rect(vec2(wf, z), vec2(0.12, 0.5), vec2(0.88, 0.8), vec2(pxm / 1.7, pz));
      col = mix(col, band ? vec3(0.2, 0.25, 0.32) : glass, win);

      vec3 doorC = band ? vColor * 0.9 : body * 0.9;
      if (pcc) doorC = vec3(0.55, 0.45, 0.3);
      float doorWin = rect(vec2(nearest, z), vec2(-1.0, 0.5), vec2(dw * 0.5 - 0.12, 0.8), vec2(pxm, pz));
      float seam = 1.0 - smoothstep(0.02, 0.02 + pxm, nearest);
      vec3 dcol = mix(doorC, glass, doorWin);
      dcol = mix(dcol, dark, seam * 0.8);
      col = mix(col, dcol, doorCov);

      if (artic) {
        float joint = rect(vec2(abs(xm - L * 0.5), z), vec2(-1.0, 0.16), vec2(0.35, 0.92), vec2(pxm, pz));
        col = mix(col, dark, joint);
      }
      col = mix(dark, col, smoothstep(0.155 - pz, 0.165 + pz, z));    // trucks and underframe
      col *= 0.92;
    }

    // Window glass and lamps (by their colors), for the lights on at night and in tunnels.
    float glassy = (1.0 - smoothstep(0.07, 0.12, distance(col, vec3(0.17, 0.21, 0.28)))) * (roofF ? 0.0 : 1.0);
    float lamp = 1.0 - smoothstep(0.04, 0.1, distance(col, vec3(1.0, 0.98, 0.85)));

    // Far away the details turn to noise: fade toward the line color so each train still reads
    // as its line. pxm is meters of car per pixel.
    float far = smoothstep(0.35, 1.2, pxm);
    col = mix(col, mix(vColor, body, 0.25), far * (roofF ? 0.55 : 0.75));

    // Outline so cars read clearly when small.
    float mn = min(d.x, min(d.y, d.z));
    float mx = max(d.x, max(d.y, d.z));
    float mid = d.x + d.y + d.z - mn - mx;
    float w = fwidth(mid);
    float edge = 1.0 - smoothstep(w * 0.8, w * 2.2, mid);
    col = mix(col, col * 0.45, edge * 0.8);
    if (roofF) col *= 1.08;
    // Lit by the same sun as the city (in a tunnel, by its lamps), softened so the line colors
    // stay bright.
    vec3 n = normalize(vN);
    col = mix(col, mix(shadeLit(col, n), shadeFixed(col, n), vUnder), 0.65);
    // Night (or a tunnel): warm cabin lights behind the windows, headlights glow.
    float lightsOn = max(uNight, vUnder * 0.7) * (1.0 - far * 0.6);
    col = mix(col, vec3(1.0, 0.93, 0.72), glassy * lightsOn * 0.85);
    col += vec3(1.0, 0.95, 0.75) * lamp * uNight * 0.8;
    gl_FragColor = vec4(haze(col), vMisc.x);
  }
`;

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function createTrains(scene3d) {
  // Four segments along the car: the boats' bows narrow over the front quarter (vertex shader).
  const geometry = new THREE.BoxGeometry(1, 1, 1, 4, 1, 1);
  geometry.translate(0, 0, 0.5); // sit on the rails: z from 0 to 1
  const color = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS * 3), 3);
  const size = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS * 3), 3);
  const misc = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS * 2), 2);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS * 4), 4);
  for (const a of [color, size, misc, look]) a.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aColor', color);
  geometry.setAttribute('aSize', size);
  geometry.setAttribute('aMisc', misc);
  geometry.setAttribute('aLook', look);

  const material = withLook(new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {},
    transparent: true,
    depthWrite: true,
  }));
  const mesh = new THREE.InstancedMesh(geometry, material, MAX_CARS);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; // instances move; the base box's bounds mean nothing
  mesh.count = 0;
  mesh.renderOrder = 1; // after the (opaque) buildings
  scene3d.scene.add(mesh);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const qPitch = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const colorCache = new Map();

  // cars: [{ lng, lat, alt, pitch, heading, length, width, height, paint: '#rrggbb', alpha,
  //          cab: 0-3 (see aMisc), look: { body, front, band, ribbed, articulated, doors } }]
  function setCars(cars) {
    const n = Math.min(cars.length, MAX_CARS);
    for (let i = 0; i < n; i++) {
      const c = cars[i];
      const [sx, sy] = scene3d.toScene(c.lng, c.lat);
      pos.set(sx, sy, c.alt || 0);
      q.setFromAxisAngle(zAxis, c.heading);
      if (c.pitch) q.multiply(qPitch.setFromAxisAngle(yAxis, -c.pitch)); // nose up on ramps
      scl.set(c.length, c.width, c.height);
      mesh.setMatrixAt(i, m.compose(pos, q, scl));

      let rgb = colorCache.get(c.paint);
      if (!rgb) colorCache.set(c.paint, (rgb = hexToRgb(c.paint)));
      color.setXYZ(i, rgb[0], rgb[1], rgb[2]);
      size.setXYZ(i, c.length, c.width, c.height);
      misc.setXY(i, c.alpha ?? 1, c.cab || 0);
      const lk = c.look;
      const flags =
        (lk.front ? F_FRONT : 0) | (lk.band ? F_BAND : 0) | (lk.ribbed ? F_RIBBED : 0) | (lk.articulated ? F_ARTIC : 0);
      look.setXYZW(i, BODY[lk.body] || 0, flags, lk.doors || 3, 0);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    color.needsUpdate = true;
    size.needsUpdate = true;
    misc.needsUpdate = true;
    look.needsUpdate = true;
    scene3d.repaint();
  }

  return { setCars };
}
