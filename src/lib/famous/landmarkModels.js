// Hand-built models of landmark buildings and monuments, replacing the plain OSM blocks (see
// REPLACED_AREAS in ../landmarks.js), and a few things in the Common and the Public Garden.
//
// Each model takes the builders it draws into: `B` plain vertex colors, `G` gilded (shiny), and
// `tex(key, canvas)` for a builder textured with a canvas (facades).
import { BPL, OLD_NORTH, FROG_POND, BANDSTAND } from './osmData';
import { frame } from './mesh';

// ---------------------------------------------------------------------------------------------
// Boston Public Library, McKim building (1895): a granite Renaissance palazzo on Copley Square.
// Pink Milford granite, a row of tall arched windows over a plain ground floor, the three arched
// doors on Dartmouth Street, inscriptions in the frieze, a red tile hipped roof with copper
// cresting around a courtyard.

const PX = 24; // texture pixels per meter
const BPL_H = 21; // cornice top

function bplFacade(lengthM, bays, { doors = false, text = '' } = {}) {
  const W = Math.min(4096, Math.round(lengthM * PX));
  const H = Math.round(BPL_H * PX);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const sx = W / lengthM; // px per meter along
  const Y = (z) => H - z * PX; // meters above ground -> canvas y
  // pink Milford granite with faint courses
  g.fillStyle = '#e4d0c0';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(120,100,85,0.18)';
  g.lineWidth = 1;
  for (let z = 0.6; z < BPL_H; z += 0.6) {
    g.beginPath();
    g.moveTo(0, Y(z));
    g.lineTo(W, Y(z));
    g.stroke();
  }
  g.fillStyle = '#c9bcab'; // base course
  g.fillRect(0, Y(1.1), W, 1.1 * PX);
  g.fillStyle = '#d2c5b4'; // belt course under the arcade
  g.fillRect(0, Y(9.3), W, 0.7 * PX);
  const bay = lengthM / bays;
  const glass = (x, y, w, h) => {
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#3b4652');
    gr.addColorStop(1, '#5d6b78');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
  };
  for (let i = 0; i < bays; i++) {
    const cx = (i + 0.5) * bay * sx;
    const mid = Math.floor(bays / 2);
    const door = doors && Math.abs(i - mid) <= 1;
    if (door) {
      // arched entrance: dark bronze doors under a round arch
      const w = 2.4 * sx;
      const top = 7.4;
      g.fillStyle = '#2d2a27';
      g.beginPath();
      g.moveTo(cx - w / 2, Y(0.4));
      g.lineTo(cx - w / 2, Y(top - 1.2));
      g.arc(cx, Y(top - 1.2), w / 2, Math.PI, 0);
      g.lineTo(cx + w / 2, Y(0.4));
      g.fill();
      g.strokeStyle = '#bba78f';
      g.lineWidth = 0.25 * PX;
      g.stroke();
      g.fillStyle = '#6b5a40';
      g.fillRect(cx - w * 0.42, Y(4.4), w * 0.84, 4.0 * PX);
    } else {
      // small ground-floor window
      const w = 1.3 * sx;
      glass(cx - w / 2, Y(6.4), w, 2.6 * PX);
      g.strokeStyle = '#efe7dc';
      g.lineWidth = 3;
      g.strokeRect(cx - w / 2, Y(6.4), w, 2.6 * PX);
    }
    // the arcade: tall round-arched window, with a carved name panel under it
    const w = Math.min(3.6, bay * 0.68) * sx;
    const r = w / 2;
    const zTop = 18.2;
    const yArc = Y(zTop) + r;
    g.fillStyle = '#c8b9a5';
    g.beginPath();
    g.moveTo(cx - r - 6, Y(10.2));
    g.lineTo(cx - r - 6, yArc);
    g.arc(cx, yArc, r + 6, Math.PI, 0);
    g.lineTo(cx + r + 6, Y(10.2));
    g.fill();
    const gr = g.createLinearGradient(0, Y(zTop), 0, Y(12));
    gr.addColorStop(0, '#2f3a46');
    gr.addColorStop(1, '#55636f');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(cx - r, Y(12.3));
    g.lineTo(cx - r, yArc);
    g.arc(cx, yArc, r, Math.PI, 0);
    g.lineTo(cx + r, Y(12.3));
    g.fill();
    g.strokeStyle = 'rgba(235,228,215,0.85)'; // mullions and transom
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(cx, Y(12.3));
    g.lineTo(cx, yArc - r);
    g.moveTo(cx - r, Y(15.6));
    g.lineTo(cx + r, Y(15.6));
    g.stroke();
    g.fillStyle = '#e4dbcf'; // name panel
    g.fillRect(cx - r, Y(12.1), w, 1.7 * PX);
    g.fillStyle = 'rgba(110,95,80,0.55)';
    for (let k = 0; k < 3; k++) g.fillRect(cx - r * 0.8, Y(11.8) + k * 0.45 * PX, r * 1.6 * (0.6 + 0.4 * ((i * 7 + k * 3) % 5) / 4), 2);
  }
  // frieze and cornice
  g.fillStyle = '#e3d9cc';
  g.fillRect(0, Y(20.0), W, 1.4 * PX);
  if (text) {
    g.fillStyle = '#7a6a58';
    g.font = `600 ${Math.round(0.75 * PX)}px "Times New Roman", Georgia, serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if ('letterSpacing' in g) g.letterSpacing = `${0.12 * PX}px`;
    const m = g.measureText(text).width;
    g.save();
    g.translate(W / 2, Y(19.3));
    g.scale(Math.min(1, (W * 0.94) / m), 1);
    g.fillText(text, 0, 0);
    g.restore();
  }
  g.fillStyle = '#cbbfae';
  g.fillRect(0, 0, W, Y(20.0));
  g.fillStyle = 'rgba(90,75,60,0.35)'; // dentils
  for (let x = 0; x < W; x += 0.5 * PX) g.fillRect(x, Y(20.35), 0.25 * PX, 0.25 * PX);
  return c;
}

function bpl(scene3d, B, tex) {
  const F = frame(scene3d, BPL.center, BPL.bearing);
  const ha = BPL.len / 2;
  const hb = BPL.width / 2;
  // Courtyard, in the building's frame.
  const [cx, cy] = scene3d.toScene(...BPL.court.center);
  const [ox, oy] = scene3d.toScene(...BPL.center);
  const ca = (cx - ox) * F.ux + (cy - oy) * F.uy;
  const cb = -(cx - ox) * F.uy + (cy - oy) * F.ux;
  const ia0 = ca - BPL.court.len / 2;
  const ia1 = ca + BPL.court.len / 2;
  const ib0 = cb - BPL.court.width / 2;
  const ib1 = cb + BPL.court.width / 2;

  // Outer walls: Dartmouth St (+a, 13 bays, the doors), Boylston St (-b), Blagden St (+b),
  // and the side joined to the Johnson building (-a).
  const walls = [
    ['bpl-dartmouth', [ha, -hb], [ha, hb], 13, { doors: true, text: 'THE PUBLIC LIBRARY OF THE CITY OF BOSTON · BUILT BY THE PEOPLE AND DEDICATED TO THE ADVANCEMENT OF LEARNING · A.D. MDCCCLXXXVIII' }],
    ['bpl-blagden', [ha, hb], [-ha, hb], 11, {}],
    ['bpl-johnson', [-ha, hb], [-ha, -hb], 11, {}],
    ['bpl-boylston', [-ha, -hb], [ha, -hb], 11, { text: 'THE COMMONWEALTH REQUIRES THE EDUCATION OF THE PEOPLE AS THE SAFEGUARD OF ORDER AND LIBERTY' }],
  ];
  const center = F(0, 0, BPL_H / 2);
  for (const [key, [a0, b0], [a1, b1], bays, opt] of walls) {
    const len = Math.hypot(a1 - a0, b1 - b0);
    const T = tex(key, bplFacade(len, bays, opt));
    T.quad(F(a0, b0, 0), F(a1, b1, 0), F(a1, b1, BPL_H), F(a0, b0, BPL_H), '#ffffff', center, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  // Courtyard walls: the arcade, plainer.
  const courtWalls = [[[ia0, ib0], [ia1, ib0]], [[ia1, ib0], [ia1, ib1]], [[ia1, ib1], [ia0, ib1]], [[ia0, ib1], [ia0, ib0]]];
  const cc = F(ca, cb, BPL_H / 2);
  for (const [[a0, b0], [a1, b1]] of courtWalls) {
    const len = Math.hypot(a1 - a0, b1 - b0);
    const T = tex(`bpl-court-${Math.round(len)}`, bplFacade(len, Math.max(4, Math.round(len / 5.3))));
    // normals face into the courtyard: center hint outside it (beyond the wall)
    const far = F(ca + (((a0 + a1) / 2 - ca) * 3), cb + (((b0 + b1) / 2 - cb) * 3), BPL_H / 2);
    T.quad(F(a0, b0, 0), F(a1, b1, 0), F(a1, b1, BPL_H - 2.5), F(a0, b0, BPL_H - 2.5), '#ffffff', far,
      [[0, 0], [1, 0], [1, (BPL_H - 2.5) / BPL_H], [0, (BPL_H - 2.5) / BPL_H]]);
  }
  // Courtyard floor, garden and fountain.
  B.box(F, ia0, ia1, ib0, ib1, 0, 0.15, '#cfc6b6');
  B.box(F, ia0 + 3.5, ia1 - 3.5, ib0 + 3.5, ib1 - 3.5, 0.15, 0.3, '#8fcf7a');
  B.frustum(F, ca, cb, 0.3, 0.9, 2.2, 2.2, 16, '#d8d0c2', { smooth: true });
  B.frustum(F, ca, cb, 0.9, 0.95, 1.9, 1.9, 16, '#5aa7d8', { smooth: true });

  // Projecting cornice.
  const corniceRing = (z0, z1, out) => {
    B.box(F, -ha - out, ha + out, -hb - out, -hb + 0.4, z0, z1, '#d6cab9');
    B.box(F, -ha - out, ha + out, hb - 0.4, hb + out, z0, z1, '#d6cab9');
    B.box(F, -ha - out, -ha + 0.4, -hb, hb, z0, z1, '#d6cab9');
    B.box(F, ha - 0.4, ha + out, -hb, hb, z0, z1, '#d6cab9');
  };
  corniceRing(BPL_H - 0.9, BPL_H, 1.0);
  corniceRing(BPL_H, BPL_H + 0.35, 1.3);

  // Hipped red tile roof around the courtyard: outer eaves up to a ridge ring halfway to the
  // courtyard, then down to the courtyard eaves.
  const RED = '#b5563c';
  const z0 = BPL_H + 0.35;
  const zr = z0 + 6.2;
  const o = [[-ha - 1.1, -hb - 1.1], [ha + 1.1, -hb - 1.1], [ha + 1.1, hb + 1.1], [-ha - 1.1, hb + 1.1]];
  const i = [[ia0, ib0], [ia1, ib0], [ia1, ib1], [ia0, ib1]];
  const r = o.map((p, k) => [(p[0] + i[k][0]) / 2, (p[1] + i[k][1]) / 2]);
  const under = F(0, 0, 0);
  for (let k = 0; k < 4; k++) {
    const j = (k + 1) % 4;
    B.quad(F(...o[k], z0), F(...o[j], z0), F(...r[j], zr), F(...r[k], zr), RED, under);
    B.quad(F(...i[k], z0 - 1.5), F(...i[j], z0 - 1.5), F(...r[j], zr), F(...r[k], zr), '#a94e36', under);
    // copper cresting along the ridge
    B.beam(F(...r[k], zr), F(...r[j], zr), 0.5, 0.9, '#6fa894');
  }
  // Entrance platform and steps on Dartmouth Street, with the bronze lanterns and the seated
  // figures of Art and Science.
  B.box(F, ha, ha + 3.2, -13, 13, 0, 0.5, '#d9cfc1');
  B.box(F, ha, ha + 1.8, -13, 13, 0.5, 1.0, '#d9cfc1');
  for (const b of [-11, 11]) {
    B.box(F, ha + 0.6, ha + 2.6, b - 1.2, b + 1.2, 1.0, 2.2, '#cfc4b4');
    B.box(F, ha + 1.0, ha + 2.2, b - 0.6, b + 0.6, 2.2, 3.8, '#5f5a49');
    B.frustum(F, ha + 1.6, b, 3.8, 4.4, 0.35, 0.3, 8, '#5f5a49', { smooth: true });
  }
  for (const b of [-6.5, 6.5]) {
    B.frustum(F, ha + 1.2, b, 1.0, 5.2, 0.16, 0.16, 8, '#2f302c', { smooth: true });
    B.frustum(F, ha + 1.2, b, 5.2, 6.2, 0.45, 0.3, 8, '#2f302c');
  }
}

// ---------------------------------------------------------------------------------------------
// Massachusetts State House: the gilded dome on its drum, the lantern and the gilded pine cone.
function stateHouse(scene3d, B, G) {
  const F = frame(scene3d, [-71.063688, 42.358172], 0);
  B.frustum(F, 0, 0, 17.5, 23.2, 7.7, 7.6, 32, '#eeebe3', { smooth: true }); // drum
  B.frustum(F, 0, 0, 23.2, 23.8, 8.0, 8.0, 32, '#f6f3ec', { smooth: true }); // drum cornice
  G.dome(F, 0, 0, 23.8, 7.4, 7.6, '#e6b43c', { n: 32, m: 10 });
  B.frustum(F, 0, 0, 30.6, 31.0, 2.4, 2.4, 16, '#f6f3ec', { smooth: true });
  // lantern: white columns, dark openings
  for (let k = 0; k < 8; k++) {
    const t = (k * Math.PI) / 4;
    B.box(F, Math.cos(t) * 1.75 - 0.22, Math.cos(t) * 1.75 + 0.22, Math.sin(t) * 1.75 - 0.22, Math.sin(t) * 1.75 + 0.22, 31.0, 34.2, '#f6f3ec');
  }
  B.frustum(F, 0, 0, 31.0, 34.2, 1.45, 1.45, 16, '#3d4148', { smooth: true });
  B.frustum(F, 0, 0, 34.2, 34.8, 2.1, 2.1, 16, '#f6f3ec', { smooth: true });
  G.dome(F, 0, 0, 34.8, 1.9, 1.5, '#e6b43c', { n: 16, m: 5 });
  G.frustum(F, 0, 0, 36.2, 37.0, 0.18, 0.18, 8, '#e6b43c', { smooth: true });
  G.frustum(F, 0, 0, 37.0, 38.6, 0.42, 0.0, 10, '#e6b43c', { smooth: true }); // pine cone
}

// ---------------------------------------------------------------------------------------------
// Old North Church (1723): brick, with the white steeple of the "one if by land" lanterns.
function brickWall(lengthM, heightM, { rows = 2, gable = false } = {}) {
  const W = Math.max(64, Math.round(lengthM * PX));
  const H = Math.round(heightM * PX);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#a9563d';
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(70,30,20,0.18)';
  for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 1);
  if (!gable) {
    const n = Math.max(1, Math.round(lengthM / 3.6));
    const bay = W / n;
    for (let r = 0; r < rows; r++) {
      const zb = 1.6 + r * 5.0;
      for (let k = 0; k < n; k++) {
        const cx = (k + 0.5) * bay;
        const w = 1.3 * PX;
        const y0 = H - (zb + 3.0) * PX;
        g.fillStyle = '#f2efe8';
        g.beginPath();
        g.moveTo(cx - w / 2 - 3, H - zb * PX + 3);
        g.lineTo(cx - w / 2 - 3, y0 + w / 2);
        g.arc(cx, y0 + w / 2, w / 2 + 3, Math.PI, 0);
        g.lineTo(cx + w / 2 + 3, H - zb * PX + 3);
        g.fill();
        g.fillStyle = '#46505b';
        g.beginPath();
        g.moveTo(cx - w / 2, H - zb * PX);
        g.lineTo(cx - w / 2, y0 + w / 2);
        g.arc(cx, y0 + w / 2, w / 2, Math.PI, 0);
        g.lineTo(cx + w / 2, H - zb * PX);
        g.fill();
        g.fillStyle = 'rgba(240,236,228,0.8)';
        g.fillRect(cx - 1, y0, 2, 3.0 * PX);
      }
    }
  }
  return c;
}

function oldNorth(scene3d, B, tex) {
  // Long axis of the outline (bearing 120.4), tower at its north-west end.
  const cx = OLD_NORTH.reduce((s, p) => s + p[0], 0) / OLD_NORTH.length;
  const cy = OLD_NORTH.reduce((s, p) => s + p[1], 0) / OLD_NORTH.length;
  const F = frame(scene3d, [cx, cy], 120.4);
  const a0 = -14.5;
  const a1 = 14.5;
  const hb = 7.6;
  const ta1 = a0 + 8.6; // tower ends here
  const eave = 12.2;
  const ridge = 18.2;
  const c = F((ta1 + a1) / 2, 0, eave / 2);
  const side = (key, p, q, len) => tex(key, brickWall(len, eave)).quad(F(...p, 0), F(...q, 0), F(...q, eave), F(...p, eave), '#ffffff', c);
  side('on-s', [ta1, -hb], [a1, -hb], a1 - ta1);
  side('on-n', [a1, hb], [ta1, hb], a1 - ta1);
  side('on-e', [a1, -hb], [a1, hb], 2 * hb);
  // gable ends and the slate roof
  const ROOF = '#5d6168';
  const BRICK = '#a9563d';
  B.tri(F(a1, -hb, eave), F(a1, hb, eave), F(a1, 0, ridge), BRICK, c);
  B.quad(F(ta1, -hb - 0.4, eave - 0.2), F(a1 + 0.4, -hb - 0.4, eave - 0.2), F(a1 + 0.4, 0, ridge), F(ta1, 0, ridge), ROOF, c);
  B.quad(F(ta1, hb + 0.4, eave - 0.2), F(a1 + 0.4, hb + 0.4, eave - 0.2), F(a1 + 0.4, 0, ridge), F(ta1, 0, ridge), ROOF, c);
  B.box(F, a0 + 0.2, a1, -hb, hb, eave - 0.6, eave, '#f0ece4'); // white cornice
  // the brick tower
  const th = 4.3;
  const tc = (a0 + ta1) / 2;
  const T = tex('on-tower', brickWall(2 * th, 26.5, { rows: 4 }));
  const tcen = F(tc, 0, 13);
  const tw = [[tc - th, -th], [tc + th, -th], [tc + th, th], [tc - th, th]];
  for (let k = 0; k < 4; k++) {
    const p = tw[k];
    const q = tw[(k + 1) % 4];
    T.quad(F(...p, 0), F(...q, 0), F(...q, 26.5), F(...p, 26.5), '#ffffff', tcen);
  }
  B.box(F, tc - th - 0.3, tc + th + 0.3, -th - 0.3, th + 0.3, 26.5, 27.3, '#f0ece4');
  // the white wooden steeple: arched belfry, two octagonal stages, the spire and its vane
  const WHITE = '#f3f0e8';
  B.box(F, tc - 3.1, tc + 3.1, -3.1, 3.1, 27.3, 33.6, WHITE);
  for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    // dark arched openings on each face
    B.box(F, tc + da * 3.12 - (db ? 0.9 : 0.02), tc + da * 3.12 + (db ? 0.9 : 0.02), db * 3.12 - (da ? 0.9 : 0.02), db * 3.12 + (da ? 0.9 : 0.02), 28.6, 32.4, '#3a3f45');
  }
  B.box(F, tc - 3.5, tc + 3.5, -3.5, 3.5, 33.6, 34.2, WHITE);
  B.frustum(F, tc, 0, 34.2, 38.8, 2.6, 2.5, 8, WHITE, { rot: Math.PI / 8 });
  B.frustum(F, tc, 0, 38.8, 39.3, 2.9, 2.9, 8, WHITE, { rot: Math.PI / 8 });
  B.frustum(F, tc, 0, 39.3, 42.6, 1.9, 1.8, 8, WHITE, { rot: Math.PI / 8 });
  B.frustum(F, tc, 0, 42.6, 56.0, 1.6, 0.05, 8, WHITE, { rot: Math.PI / 8 });
  B.frustum(F, tc, 0, 56.0, 58.2, 0.06, 0.06, 4, '#c9a043');
  B.box(F, tc - 0.9, tc + 0.9, -0.05, 0.05, 57.2, 57.6, '#c9a043');
}

// ---------------------------------------------------------------------------------------------
// Monuments.
function bunkerHill(scene3d, B) {
  // 221ft granite obelisk: 30ft square at the base tapering to 15ft, then a pyramidion.
  const F = frame(scene3d, [-71.060783, 42.376348], 46.5);
  const GR = '#d2cdc1';
  B.box(F, -6.4, 6.4, -6.4, 6.4, 0, 0.8, '#c4beb1');
  const sq = (z, h) => [F(-h, -h, z), F(h, -h, z), F(h, h, z), F(-h, h, z)];
  B.hexa([...sq(0.8, 4.7), ...sq(64.6, 2.35)], GR);
  const top = sq(64.6, 2.35);
  const apex = F(0, 0, 67.0);
  const c = F(0, 0, 65.5);
  for (let k = 0; k < 4; k++) B.tri(top[k], top[(k + 1) % 4], apex, GR, c);
}

function soldiersSailors(scene3d, B) {
  // On Flagstaff Hill: granite base with four bronze figures, a Doric column and "America".
  const F = frame(scene3d, [-71.0664122, 42.3554667], 0);
  const GR = '#d8d3c8';
  const BRONZE = '#4e5649';
  B.box(F, -6, 6, -6, 6, 0, 1.0, '#cfc9bd');
  B.box(F, -4.2, 4.2, -4.2, 4.2, 1.0, 6.2, GR);
  for (const [a, b] of [[-3.6, -3.6], [3.6, -3.6], [3.6, 3.6], [-3.6, 3.6]]) {
    B.box(F, a - 0.8, a + 0.8, b - 0.8, b + 0.8, 1.0, 2.4, GR);
    B.frustum(F, a, b, 2.4, 4.4, 0.45, 0.35, 8, BRONZE, { smooth: true });
    B.dome(F, a, b, 4.4, 0.28, 0.4, BRONZE, { n: 8, m: 3 });
  }
  B.frustum(F, 0, 0, 6.2, 7.6, 1.9, 1.6, 16, GR, { smooth: true });
  B.frustum(F, 0, 0, 7.6, 32.6, 1.2, 1.0, 16, GR, { smooth: true });
  B.box(F, -1.5, 1.5, -1.5, 1.5, 32.6, 33.6, GR);
  B.frustum(F, 0, 0, 33.6, 36.6, 0.55, 0.4, 8, BRONZE, { smooth: true });
  B.dome(F, 0, 0, 36.6, 0.35, 0.5, BRONZE, { n: 8, m: 3 });
}

function bandstand(scene3d, B) {
  // Parkman Bandstand (1912): a round white temple with a copper-roofed dome.
  const F = frame(scene3d, BANDSTAND.center, 0);
  const R = Math.max(4.6, BANDSTAND.radius);
  const WHITE = '#f4f2ec';
  B.frustum(F, 0, 0, 0, 1.2, R + 0.3, R + 0.3, 24, '#e3ded3', { smooth: true });
  for (let k = 0; k < 10; k++) {
    const t = (2 * Math.PI * k) / 10;
    B.frustum(F, Math.cos(t) * (R - 0.4), Math.sin(t) * (R - 0.4), 1.2, 5.4, 0.24, 0.2, 8, WHITE, { smooth: true });
  }
  B.frustum(F, 0, 0, 5.4, 6.3, R + 0.1, R + 0.2, 24, WHITE, { smooth: true });
  B.dome(F, 0, 0, 6.3, R, 2.3, '#86b6a2', { n: 24, m: 6 });
  B.frustum(F, 0, 0, 8.5, 9.6, 0.25, 0.05, 8, '#86b6a2');
}

function brewerFountain(scene3d, B, winter) {
  // Bronze fountain (1868) near Park Street: tiered basins over a round granite pool.
  const F = frame(scene3d, [-71.063103, 42.356202], 0);
  const BRONZE = '#6a6a52';
  B.frustum(F, 0, 0, 0, 0.6, 6.8, 6.8, 32, '#d6d0c4', { smooth: true });
  B.frustum(F, 0, 0, 0.45, 0.5, 6.4, 6.4, 32, winter ? '#b9b4a8' : '#4fa3dc', { smooth: true });
  B.frustum(F, 0, 0, 0.5, 2.4, 1.4, 1.0, 12, BRONZE, { smooth: true });
  B.frustum(F, 0, 0, 2.4, 3.0, 1.0, 3.2, 20, BRONZE, { smooth: true });
  B.frustum(F, 0, 0, 3.0, 4.8, 0.5, 0.45, 12, BRONZE, { smooth: true });
  B.frustum(F, 0, 0, 4.8, 5.2, 0.5, 1.6, 16, BRONZE, { smooth: true });
  B.frustum(F, 0, 0, 5.2, 6.8, 0.35, 0.15, 8, BRONZE, { smooth: true });
  for (let k = 0; k < 4; k++) {
    const t = (k * Math.PI) / 2 + Math.PI / 4;
    B.frustum(F, Math.cos(t) * 1.7, Math.sin(t) * 1.7, 0.5, 2.0, 0.35, 0.3, 8, BRONZE, { smooth: true });
  }
}

function washington(scene3d, B) {
  // Equestrian George Washington (1869) at the Public Garden's Arlington Street gate, facing
  // west down the Commonwealth Avenue mall.
  const F = frame(scene3d, [-71.070949, 42.353848], 250);
  const GR = '#d9d4c9';
  const BRONZE = '#3e4a40';
  B.box(F, -3.4, 3.4, -2.2, 2.2, 0, 0.8, '#cfc9bd');
  B.box(F, -2.8, 2.8, -1.6, 1.6, 0.8, 6.4, GR);
  B.box(F, -3.0, 3.0, -1.8, 1.8, 6.4, 6.8, GR);
  const z = 6.8;
  B.box(F, -1.3, 1.3, -0.5, 0.5, z + 1.6, z + 2.7, BRONZE); // body
  for (const [a, b] of [[-1.0, -0.32], [-1.0, 0.32], [1.0, -0.32], [1.0, 0.32]]) B.box(F, a - 0.14, a + 0.14, b - 0.14, b + 0.14, z, z + 1.7, BRONZE);
  B.beam(F(1.1, 0, z + 2.4), F(1.8, 0, z + 3.5), 0.45, 0.55, BRONZE); // neck
  B.beam(F(1.7, 0, z + 3.5), F(2.4, 0, z + 3.1), 0.35, 0.5, BRONZE); // head
  B.beam(F(-1.3, 0, z + 2.4), F(-1.8, 0, z + 1.2), 0.2, 0.25, BRONZE); // tail
  B.box(F, -0.35, 0.35, -0.3, 0.3, z + 2.7, z + 3.9, BRONZE); // rider
  B.dome(F, 0, 0, z + 3.9, 0.22, 0.35, BRONZE, { n: 8, m: 3 });
  B.box(F, -0.45, 0.45, -0.45, 0.45, z + 4.2, z + 4.32, BRONZE); // tricorn, roughly
}

// ---------------------------------------------------------------------------------------------
// Seasonal: the Frog Pond is a skating rink from mid-November to mid-March, and the Common's
// Christmas tree (a gift from Nova Scotia each year) stands lit through the holidays.
function inSeason(date, [m0, d0], [m1, d1]) {
  const v = (date.getMonth() + 1) * 100 + date.getDate();
  const a = m0 * 100 + d0;
  const b = m1 * 100 + d1;
  return a <= b ? v >= a && v <= b : v >= a || v <= b;
}

function seeded(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function frogPondRink(scene3d, B) {
  const ring = FROG_POND.map(([lng, lat]) => scene3d.toScene(lng, lat));
  B.prism(ring, 0.05, 0.22, '#e8f3f9', { wall: false });
  // dasher boards: white, with a blue cap
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    B.quad([p[0], p[1], 0.2], [q[0], q[1], 0.2], [q[0], q[1], 1.15], [p[0], p[1], 1.15], '#fbfbfb');
    B.beam([p[0], p[1], 1.15], [q[0], q[1], 1.15], 0.18, 0.12, '#2f6fb3');
  }
  // skaters
  const rnd = seeded(20261206);
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const inside = (x, y) => {
    let ins = false;
    for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
      const a = ring[k];
      const b = ring[i];
      if ((a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) ins = !ins;
    }
    return ins;
  };
  const coats = ['#d64541', '#2e6cb5', '#f2b134', '#3a9d5d', '#7d4fb3', '#222831', '#e46aa0', '#f4f4f4'];
  let placed = 0;
  for (let tries = 0; placed < 46 && tries < 2000; tries++) {
    const x = Math.min(...xs) + rnd() * (Math.max(...xs) - Math.min(...xs));
    const y = Math.min(...ys) + rnd() * (Math.max(...ys) - Math.min(...ys));
    if (!inside(x, y)) continue;
    const P = (dx, dy, z) => [x + dx, y + dy, z];
    const coat = coats[Math.floor(rnd() * coats.length)];
    const h = 1.45 + rnd() * 0.35;
    B.beam(P(0, 0, 0.25), P(0, 0, 0.25 + h * 0.5), 0.28, 0.2, '#2a2f3a'); // legs
    B.beam(P(0, 0, 0.25 + h * 0.5), P(0, 0, 0.25 + h * 0.85), 0.42, 0.26, coat); // coat
    B.beam(P(0, 0, 0.25 + h * 0.85), P(0, 0, 0.25 + h), 0.2, 0.2, '#e8c4a0'); // head
    B.beam(P(0, 0, 0.25 + h), P(0, 0, 0.25 + h + 0.08), 0.22, 0.22, coats[(placed * 3) % coats.length]); // hat
    placed++;
  }
}

function christmasTree(scene3d, B, G) {
  const F = frame(scene3d, [-71.0636, 42.3558], 0);
  B.frustum(F, 0, 0, 0, 1.2, 0.35, 0.3, 8, '#5b4030', { smooth: true });
  const tiers = [[1.0, 4.4, 4.2, 2.2], [3.6, 7.6, 3.5, 1.6], [6.6, 10.6, 2.7, 1.0], [9.8, 14.2, 1.8, 0.0]];
  for (const [z0, z1, r0, r1] of tiers) B.frustum(F, 0, 0, z0, z1, r0, r1, 14, '#2c6b3c', { smooth: true });
  // strings of lights spiralling up
  const lights = ['#ff4a4a', '#ffd54a', '#4ab8ff', '#7dff6a', '#ff7ae0', '#ffffff'];
  for (let k = 0; k < 120; k++) {
    const t = k / 120;
    const z = 1.2 + t * 12.8;
    const r = 4.3 * (1 - t) + 0.15;
    const ang = t * Math.PI * 2 * 7;
    const a = Math.cos(ang) * r;
    const b = Math.sin(ang) * r;
    G.box(F, a - 0.13, a + 0.13, b - 0.13, b + 0.13, z - 0.13, z + 0.13, lights[k % lights.length]);
  }
  G.frustum(F, 0, 0, 14.1, 14.9, 0.5, 0.0, 5, '#ffd54a');
  G.frustum(F, 0, 0, 14.1, 13.6, 0.5, 0.0, 5, '#ffd54a');
}

export function buildLandmarkModels(scene3d, { B, G, tex }, date = new Date()) {
  bpl(scene3d, B, tex);
  stateHouse(scene3d, B, G);
  oldNorth(scene3d, B, tex);
  bunkerHill(scene3d, B);
  soldiersSailors(scene3d, B);
  bandstand(scene3d, B);
  const winter = inSeason(date, [11, 1], [4, 15]);
  brewerFountain(scene3d, B, winter);
  washington(scene3d, B);
  if (inSeason(date, [11, 15], [3, 15])) frogPondRink(scene3d, B);
  if (inSeason(date, [11, 28], [1, 7])) christmasTree(scene3d, B, G);
}
