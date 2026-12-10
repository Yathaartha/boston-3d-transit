// Deck heights of the famous bridges, shared by the tile worker (bridges.js sets the OSM decks
// to them and leaves out its generic piers) and the hand-built models (towers, cables, arches and
// trusses meet the decks). OSM only gives a `layer`, so the generic deck heights (6.5m a layer)
// are far off for these: the Tobin's lower deck is ~43m over the Mystic, not 13m.
//
// Each spec runs along an axis from `a` to `b` ([lng, lat]); `prof` is [s, height] pairs, s in
// meters along the axis (may run past either end, for approach viaducts). Decks within `half`
// meters of the axis take the profile height, blended back to their own height over BLEND meters
// past the profile ends and past `half`. `lvl` shifts decks by OSM layer (the Tobin is
// double-decked: layer 3 is the upper deck).
import { LONGFELLOW, ZAKIM, TOBIN, FOOTBRIDGE } from './osmData';

const KX = 111320 * Math.cos((42.36 * Math.PI) / 180);
const KY = 111320;
const BLEND = 40;

// Longfellow: deck cambered from ~7.5m at the abutments to ~11m over the central span
// (26ft headroom under the central arch).
const lfLen = Math.hypot((LONGFELLOW.east[0] - LONGFELLOW.west[0]) * KX, (LONGFELLOW.east[1] - LONGFELLOW.west[1]) * KY);
const camber = [];
for (let i = 0; i <= 10; i++) {
  const t = i / 10;
  camber.push([t * lfLen, 7.5 + 3.5 * (1 - (2 * t - 1) ** 2)]);
}

export const BRIDGE_SPECS = [
  {
    id: 'zakim',
    a: ZAKIM.nw, b: ZAKIM.se, half: 40,
    // flat deck between the abutments, ~12m clearance over the river locks
    prof: [[-30, 17], [0, 18], [410, 18], [440, 17]],
    // The bridge is OSM layers 2-3; layer-1 ramps and the North Bank footbridge pass under it.
    minLvl: 2,
  },
  {
    id: 'longfellow',
    a: LONGFELLOW.west, b: LONGFELLOW.east, half: 24,
    prof: camber,
    blend: 15, // Storrow / Memorial Drive ramps pass close to the ends
  },
  {
    id: 'tobin',
    a: TOBIN.sw, b: TOBIN.ne, half: 18,
    // Lower deck. Approach viaducts climb from City Square (Charlestown) and Chelsea; the
    // Little Mystic span clears ~30m, the main span ~41m.
    prof: [[-725, 7], [-400, 17], [0, 32], [140, 33], [497, 43], [963, 43], [1250, 27], [1645, 9]],
    lvl: { 3: 8.5 }, // the upper deck (OSM layer 3) rides 8.5m above the lower one
    minLvl: 2, // streets and paths crossing under it are layer 1
  },
  {
    id: 'footbridge',
    a: FOOTBRIDGE.w, b: FOOTBRIDGE.e, half: 6,
    prof: [[-2, 0.6], [0, 1.0], [8, 2.2], [20, 2.7], [32, 2.2], [40, 1.0], [42, 0.6]],
    noBlend: true,
  },
];

for (const s of BRIDGE_SPECS) {
  const dx = (s.b[0] - s.a[0]) * KX;
  const dy = (s.b[1] - s.a[1]) * KY;
  s.length = Math.hypot(dx, dy);
  s.ux = dx / s.length;
  s.uy = dy / s.length;
}

// Profile height at s meters along the spec's axis.
export function profileAt(spec, s) {
  const p = spec.prof;
  if (s <= p[0][0]) return p[0][1];
  for (let i = 1; i < p.length; i++) {
    if (s <= p[i][0]) {
      const t = (s - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
      return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t;
    }
  }
  return p[p.length - 1][1];
}

// (lng, lat) -> { s, b } in meters along / left of the spec's axis.
export function axisCoords(spec, lng, lat) {
  const x = (lng - spec.a[0]) * KX;
  const y = (lat - spec.a[1]) * KY;
  return { s: x * spec.ux + y * spec.uy, b: -x * spec.uy + y * spec.ux };
}

// (s, b) along a spec's axis -> [lng, lat].
export function axisPoint(spec, s, b = 0) {
  return [spec.a[0] + (s * spec.ux - b * spec.uy) / KX, spec.a[1] + (s * spec.uy + b * spec.ux) / KY];
}

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// The famous-bridge deck height for a deck point, or null when no spec covers it.
// Returns { h, w } with w the blend weight (1 inside the spec).
export function deckOverride(lng, lat, lvl) {
  let best = null;
  for (const spec of BRIDGE_SPECS) {
    if (spec.minLvl && lvl < spec.minLvl) continue;
    const { s, b } = axisCoords(spec, lng, lat);
    const p0 = spec.prof[0][0];
    const p1 = spec.prof[spec.prof.length - 1][0];
    const blend = spec.noBlend ? 0.01 : spec.blend ?? BLEND;
    const out = Math.max(p0 - s, s - p1, Math.abs(b) - spec.half, 0);
    if (out >= blend) continue;
    const w = 1 - smooth(out / blend);
    const h = profileAt(spec, Math.min(p1, Math.max(p0, s))) + (spec.lvl?.[lvl] ?? 0);
    if (!best || w > best.w) best = { h, w, id: spec.id };
  }
  return best;
}
