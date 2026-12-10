// Hand-built structure for Boston's famous bridges. The road and rail decks themselves come from
// OSM (src/lib/buildings/bridges.js) at the heights in bridgeSpecs.js; these models add what
// makes each bridge itself, plus a deck slab so the bridge reads from afar (below the detail
// zoom, where the OSM decks aren't drawn).
//
// - Zakim: two inverted-Y towers (82m, tipped like the Bunker Hill Monument obelisk), the main
//   span's cables in two planes at the edges of the eight-lane girder, the back spans' cables in
//   one plane down the median, and the two lanes cantilevered off the east side.
// - Longfellow: eleven steel arches on granite piers, rising from 31m spans at the ends to 57m in
//   the middle, and the four "salt and pepper shaker" towers on the two central piers.
// - Tobin: the green cantilever truss over the Mystic (244m main span, 77m at the piers), the
//   smaller truss over the Little Mystic Channel, and the double-deck viaduct's steel bents.
// - Public Garden footbridge: the little ornamental suspension bridge over the Lagoon.
import { BRIDGE_SPECS, profileAt, axisCoords } from './bridgeSpecs';
import { LONGFELLOW, ZAKIM } from './osmData';
import { frame } from './mesh';

const spec = (id) => BRIDGE_SPECS.find((s) => s.id === id);
const specFrame = (scene3d, s) => frame(scene3d, s.a, (Math.atan2(s.ux, s.uy) * 180) / Math.PI);

const WHITE = '#f1f3f4';
const CABLE = '#f7f8f9';
const CONCRETE = '#dde0e2';
const DECK_UNDER = '#9ea3a8';

// A deck slab following a spec's profile from s0 to s1, b0..b1 wide, its top `drop` below the
// profile (the OSM decks lie on it).
function slab(B, F, sp, s0, s1, b0, b1, thick, color, { drop = 0.25, lift = 0, step = 10 } = {}) {
  const n = Math.max(1, Math.ceil((s1 - s0) / step));
  for (let i = 0; i < n; i++) {
    const sa = s0 + ((s1 - s0) * i) / n;
    const sb = s0 + ((s1 - s0) * (i + 1)) / n;
    const ha = profileAt(sp, sa) + lift - drop;
    const hb = profileAt(sp, sb) + lift - drop;
    B.hexa([
      F(sa, b0, ha - thick), F(sb, b0, hb - thick), F(sb, b1, hb - thick), F(sa, b1, ha - thick),
      F(sa, b0, ha), F(sb, b0, hb), F(sb, b1, hb), F(sa, b1, ha),
    ], color);
  }
}

function zakim(scene3d, B) {
  const sp = spec('zakim');
  const F = specFrame(scene3d, sp);
  const H = profileAt(sp, 200);
  // Main girder b -20.3..20.7 (eight lanes), cantilevered lanes out to 35.7 on the east side.
  const gb0 = ZAKIM.main[0] - 3.75;
  const gb1 = ZAKIM.main[1] - 3.75;
  const cb1 = ZAKIM.cantilever[1] - 3.75;
  slab(B, F, sp, -2, 412, gb0, gb1, 2.6, DECK_UNDER);
  slab(B, F, sp, -2, 412, gb1, cb1, 1.6, DECK_UNDER);
  // White fascia along both outer edges and between girder and cantilever.
  for (const [b, w] of [[gb0, 0.6], [cb1, 0.6], [gb1, 0.8]]) {
    slab(B, F, sp, -2, 412, b - w / 2, b + w / 2, 3.0, WHITE, { drop: -0.9 });
  }
  // Brackets under the cantilever.
  for (let s = 6; s < 410; s += 12) {
    B.beam(F(s, gb1, H - 2.6), F(s, cb1 - 1, H - 1.0), 0.6, 0.6, CONCRETE);
  }

  for (const [st, dirMain] of [[ZAKIM.towers[0], 1], [ZAKIM.towers[1], -1]]) {
    const legB = 22.6;
    const join = 56;
    // Legs: straight down from the deck to the river bank, then leaning in to meet at `join`.
    for (const side of [-1, 1]) {
      const foot = F(st, side * (legB + 1.2), 0);
      const atDeck = F(st, side * legB, H);
      const top = F(st, side * 1.6, join + 2);
      B.beam(foot, atDeck, 3.6, 4.2, CONCRETE, F.dir(1, 0, 0));
      B.beam(atDeck, top, 3.2, 3.8, CONCRETE, F.dir(1, 0, 0));
    }
    // Strut under the deck.
    B.box(F, st - 2, st + 2, -legB, legB, H - 4.6, H - 2.4, CONCRETE);
    // Shaft holding the cable anchors, then the obelisk tip.
    const shaft = (z, ha, hb) => [F(st - ha, -hb, z), F(st + ha, -hb, z), F(st + ha, hb, z), F(st - ha, hb, z)];
    B.hexa([...shaft(join, 2.9, 2.4), ...shaft(74, 2.2, 1.8)], CONCRETE);
    const tipBase = shaft(74, 2.2, 1.8);
    const apex = F(st, 0, 82.5);
    const c = F(st, 0, 76);
    for (let i = 0; i < 4; i++) B.tri(tipBase[i], tipBase[(i + 1) % 4], apex, WHITE, c);

    // Main span: two fans, at the girder edges, toward mid-span.
    const N = 13;
    for (let i = 0; i < N; i++) {
      const d = 10 + i * 7.6;
      const z = 58 + i * 1.2;
      for (const [bDeck, bTower] of [[gb0 + 0.6, -1.9], [gb1 - 0.6, 1.9]]) {
        B.cable(F(st + dirMain * 0.8, bTower, z), F(st + dirMain * d, bDeck, H + 0.6), 0.16, CABLE);
      }
      // Back span: one plane down the median (two rows of cables).
      const db = 8 + i * 6.4;
      for (const bm of [-0.5, 0.5]) {
        B.cable(F(st - dirMain * 0.8, bm, z), F(st - dirMain * db, bm, H + 0.6), 0.16, CABLE);
      }
    }
  }
  // Back-span piers (the back spans are short concrete spans on piers).
  for (const s of [30, 60, 350, 380]) {
    for (const b of [-14, 0, 14]) B.box(F, s - 1.5, s + 1.5, b - 1.5, b + 1.5, 0, H - 2.6, CONCRETE);
  }
}

function longfellow(scene3d, B) {
  const sp = spec('longfellow');
  const F = specFrame(scene3d, sp);
  const L = sp.length;
  const GRANITE = '#d3ccbf';
  const GRANITE_DARK = '#b8b0a2';
  const STEEL = '#6c7a76';
  const half = LONGFELLOW.deckWidth / 2;
  const H = (s) => profileAt(sp, s);
  const piers = LONGFELLOW.piers.map(([lng, lat]) => axisCoords(sp, lng, lat).s);
  const big = new Set(LONGFELLOW.towerPiers);
  const pierHalf = (i) => (big.has(i) ? 6 : 2.8);

  slab(B, F, sp, -4, L + 4, -half, half, 1.0, STEEL, { drop: 0.2 });
  // Ornamental fascia along both edges.
  for (const b of [-half, half]) slab(B, F, sp, -4, L + 4, b - 0.35, b + 0.35, 1.8, STEEL, { drop: -0.4 });

  // Abutments.
  for (const [s0, s1] of [[-10, 0], [L, L + 10]]) B.box(F, s0, s1, -half - 1, half + 1, -1, H(s0 < 0 ? 0 : L) - 1.1, GRANITE);

  // Piers: granite with pointed cutwaters; the two central ones widen out to carry the towers.
  piers.forEach((s, i) => {
    const ph = pierHalf(i);
    const top = H(s) - 1.1;
    const reach = big.has(i) ? half + 7.5 : half + 1.5;
    B.box(F, s - ph, s + ph, -reach, reach, -1, top, GRANITE);
    for (const side of [-1, 1]) {
      // cutwater nose
      const n0 = side * reach;
      const n1 = side * (reach + ph * 1.1);
      const pts = [F(s - ph, n0, -1), F(s + ph, n0, -1), F(s, n1, -1)];
      const up = [F(s - ph, n0, top - 3), F(s + ph, n0, top - 3), F(s, n1, top - 3)];
      const c = F(s, n0, top / 2);
      for (let k = 0; k < 3; k++) B.quad(pts[k], pts[(k + 1) % 3], up[(k + 1) % 3], up[k], GRANITE, c);
      B.tri(up[0], up[1], up[2], GRANITE, c);
    }
    // a cap course
    B.box(F, s - ph - 0.3, s + ph + 0.3, -reach - 0.3, reach + 0.3, top - 0.6, top, GRANITE_DARK);
  });

  // Arches: each span springs from the pier faces, rising more toward the middle.
  const ends = [0, ...piers, L];
  for (let k = 0; k + 1 < ends.length; k++) {
    const s0 = k === 0 ? 0 : ends[k] + pierHalf(k - 1);
    const s1 = k + 2 === ends.length ? L : ends[k + 1] - pierHalf(k);
    const rise = 2.6 + 5.5 * (1 - Math.abs(k - 5) / 5);
    const crown = H((s0 + s1) / 2) - 1.9;
    const spring = crown - rise;
    const z = (t) => spring + rise * (1 - (2 * t - 1) ** 2);
    const SEG = 14;
    for (const b of [-half + 0.5, -6, 6, half - 0.5]) {
      const outer = Math.abs(b) > 10;
      for (let j = 0; j < SEG; j++) {
        const ta = j / SEG;
        const tb = (j + 1) / SEG;
        B.beam(F(s0 + (s1 - s0) * ta, b, z(ta)), F(s0 + (s1 - s0) * tb, b, z(tb)), outer ? 0.8 : 0.6, outer ? 1.4 : 1.0, STEEL, F.dir(0, 1, 0));
      }
      if (!outer) continue;
      // Spandrel posts between the arch and the deck.
      for (let s = s0 + 3; s < s1 - 2; s += 3.2) {
        const t = (s - s0) / (s1 - s0);
        const zb = z(t) + 0.6;
        const zt = H(s) - 1.1;
        if (zt - zb > 0.4) B.box(F, s - 0.18, s + 0.18, b - 0.18, b + 0.18, zb, zt, STEEL);
      }
    }
  }

  // The four towers, at the ends of the two central piers.
  for (const i of LONGFELLOW.towerPiers) {
    const s = piers[i];
    const top = H(s);
    for (const side of [-1, 1]) {
      const b = side * (half + 4.2);
      B.frustum(F, s, b, -1, top + 1.4, 3.6, 3.4, 20, GRANITE, { smooth: true });
      B.frustum(F, s, b, top + 1.4, top + 2.2, 3.9, 3.9, 20, GRANITE_DARK, { smooth: true }); // balcony course
      B.frustum(F, s, b, top + 2.2, top + 10.5, 2.9, 2.6, 20, GRANITE, { smooth: true });
      B.frustum(F, s, b, top + 10.5, top + 11.4, 3.2, 3.2, 20, GRANITE_DARK, { smooth: true }); // cornice
      B.frustum(F, s, b, top + 11.4, top + 15.8, 3.0, 0.25, 20, GRANITE, { smooth: true }); // the "shaker" cap
      B.frustum(F, s, b, top + 15.8, top + 16.8, 0.35, 0.1, 8, GRANITE_DARK, { smooth: true });
    }
  }
}

function tobin(scene3d, B) {
  const sp = spec('tobin');
  const F = specFrame(scene3d, sp);
  const GREEN = '#4f8a63';
  const GREEN_DARK = '#3f7352';
  const H = (s) => profileAt(sp, s);
  const UP = sp.lvl[3];
  const bc = -1; // deck centerline, from the outline
  const planes = [bc - 8.6, bc + 8.6];

  // Decks (both levels) over the length of the OSM bridge outline.
  slab(B, F, sp, 0, sp.length, bc - 8, bc + 8, 1.4, GREEN_DARK);
  slab(B, F, sp, 0, sp.length, bc - 8, bc + 8, 1.2, GREEN_DARK, { lift: UP });

  // A truss between s0 and s1 with top chord height top(s), panel length ~panel.
  const truss = (s0, s1, top, panel) => {
    const n = Math.max(2, Math.round((s1 - s0) / panel));
    const bot = (s) => H(s) - 1.6;
    const P = (i, b, upper) => {
      const s = s0 + ((s1 - s0) * i) / n;
      return F(s, b, upper ? top(s) : bot(s));
    };
    for (const b of planes) {
      for (let i = 0; i < n; i++) {
        B.beam(P(i, b, true), P(i + 1, b, true), 1.0, 1.4, GREEN, F.dir(0, 1, 0)); // top chord
        B.beam(P(i, b, false), P(i + 1, b, false), 1.0, 1.6, GREEN, F.dir(0, 1, 0)); // bottom chord
        // diagonals, sloping down toward mid-span on each half (like the real Tobin's panels)
        const toMid = (i + 0.5) / n < 0.5;
        if (toMid) B.beam(P(i, b, true), P(i + 1, b, false), 0.6, 0.7, GREEN, F.dir(0, 1, 0));
        else B.beam(P(i, b, false), P(i + 1, b, true), 0.6, 0.7, GREEN, F.dir(0, 1, 0));
      }
      for (let i = 0; i <= n; i++) B.beam(P(i, b, false), P(i, b, true), 0.7, 0.7, GREEN, F.dir(0, 1, 0)); // verticals
    }
    // Top lateral bracing and floor beams for the upper deck.
    for (let i = 0; i <= n; i++) {
      const s = s0 + ((s1 - s0) * i) / n;
      B.beam(F(s, planes[0], top(s)), F(s, planes[1], top(s)), 0.5, 0.6, GREEN);
      B.beam(F(s, planes[0], H(s) + UP - 1.4), F(s, planes[1], H(s) + UP - 1.4), 0.5, 0.9, GREEN_DARK);
      if (i < n) {
        const s2 = s0 + ((s1 - s0) * (i + 1)) / n;
        B.beam(F(s, planes[0], top(s)), F(s2, planes[1], top(s2)), 0.35, 0.35, GREEN);
        B.beam(F(s, planes[1], top(s)), F(s2, planes[0], top(s2)), 0.35, 0.35, GREEN);
      }
    }
  };

  // Main cantilever: anchor arms 497-608 and 852-963, the 244m main span between.
  const pierA = 608;
  const pierB = 852;
  const mid = (pierA + pierB) / 2;
  const bottom = (s) => H(s) - 1.6;
  const mainTop = (s) => {
    if (s <= pierA) return bottom(s) + 13 + ((77 - bottom(pierA) - 13) * (s - 497)) / (pierA - 497);
    if (s >= pierB) return bottom(s) + 13 + ((77 - bottom(pierB) - 13) * (963 - s)) / (963 - pierB);
    const t = (s - mid) / (pierB - mid);
    return bottom(s) + 21 + (77 - bottom(s) - 21) * t * t;
  };
  truss(497, 963, mainTop, 15.5);
  // Little Mystic Channel: a camelback truss.
  truss(5, 140, (s) => bottom(s) + 9 + 7 * Math.sin((Math.PI * (s - 5)) / 135), 13.5);

  // Piers: concrete columns under each truss plane, with a cap beam.
  for (const s of [5, 140, 497, pierA, pierB, 963]) {
    const main = s === pierA || s === pierB;
    const w = main ? 3.2 : 2.0;
    for (const b of planes) B.box(F, s - w, s + w, b - w, b + w, -1, bottom(s) - 0.8, CONCRETE);
    B.box(F, s - w, s + w, planes[0] - w, planes[1] + w, bottom(s) - 2.6, bottom(s) - 0.8, CONCRETE);
  }

  // Viaduct bents: two steel columns carrying both decks, every ~36m along the approaches.
  for (let s = -240; s <= 1240; s += 36) {
    if ((s > 0 && s < 145) || (s > 490 && s < 970)) continue;
    const top = H(s) + UP - 1.4;
    for (const b of [bc - 7.2, bc + 7.2]) B.box(F, s - 0.8, s + 0.8, b - 0.8, b + 0.8, 0, top, GREEN);
    B.box(F, s - 0.9, s + 0.9, bc - 8.2, bc + 8.2, H(s) - 2.6, H(s) - 1.2, GREEN_DARK);
    B.box(F, s - 0.9, s + 0.9, bc - 8.2, bc + 8.2, top - 0.6, top + 0.2, GREEN_DARK);
  }
  // Deck slabs on the approaches too (the OSM outline only covers the trusses).
  for (const [s0, s1] of [[-250, 0], [978, 1250]]) {
    slab(B, F, sp, s0, s1, bc - 8, bc + 8, 1.4, GREEN_DARK);
    slab(B, F, sp, s0, s1, bc - 8, bc + 8, 1.2, GREEN_DARK, { lift: UP });
  }
}

function footbridge(scene3d, B) {
  const sp = spec('footbridge');
  const F = specFrame(scene3d, sp);
  const L = sp.length;
  const H = (s) => profileAt(sp, s);
  const GRANITE = '#ddd6c8';
  const IRON = '#2f3b36';
  const hw = 2.4;
  slab(B, F, sp, -1, L + 1, -hw, hw, 0.6, '#cfc7b6', { drop: 0.05 });
  for (const [s0, s1] of [[-3, 0.5], [L - 0.5, L + 3]]) B.box(F, s0, s1, -hw - 0.6, hw + 0.6, -0.5, H(s0 < 0 ? 0 : L) - 0.1, GRANITE);
  // Two granite piers in the Lagoon, each with a pair of iron pylons and lamps.
  const pylons = [];
  for (const s of [12, L - 12]) {
    B.box(F, s - 0.9, s + 0.9, -hw - 0.5, hw + 0.5, -0.5, H(s) - 0.6, GRANITE);
    for (const side of [-1, 1]) {
      const b = side * (hw + 0.15);
      B.box(F, s - 0.35, s + 0.35, b - 0.35, b + 0.35, H(s) - 0.6, H(s) + 3.4, IRON);
      B.frustum(F, s, b, H(s) + 3.4, H(s) + 4.2, 0.45, 0.1, 6, IRON);
      pylons.push([s, b, H(s) + 3.2]);
    }
  }
  // Chains: a catenary between the pylons, and down to the abutments.
  for (const side of [-1, 1]) {
    const b = side * (hw + 0.15);
    const [pa, pb] = pylons.filter((p) => p[1] === b);
    // [s, z] ends of each run, and its sag at the middle
    const runs = [
      [[0, H(0) + 0.7], [pa[0], pa[2]], 0.4],
      [[pa[0], pa[2]], [pb[0], pb[2]], 2.4],
      [[pb[0], pb[2]], [L, H(L) + 0.7], 0.4],
    ];
    for (const [[sa, za], [sb, zb], sag] of runs) {
      const n = 10;
      let prev = null;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const p = F(sa + (sb - sa) * t, b, za + (zb - za) * t - sag * 4 * t * (1 - t));
        if (prev) B.cable(prev, p, 0.06, IRON);
        prev = p;
      }
    }
  }
}

export function buildBridgeModels(scene3d, B) {
  zakim(scene3d, B);
  longfellow(scene3d, B);
  tobin(scene3d, B);
  footbridge(scene3d, B);
}
