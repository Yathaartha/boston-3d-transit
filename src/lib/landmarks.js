// Landmarks whose tiles carry no color (or only on some of their parts), colored to match the
// real building. Keys are OpenMapTiles feature ids, which come from OSM ids. Everything else
// uses OSM's building:colour where mappers set it (Hancock, the Pru, One Dalton, Custom House...).
import { BPL_AREA, OLD_NORTH, LONGFELLOW } from './famous/osmData';

export const LANDMARK_COLORS = [
  [[1178530752, 12791424052], '#e4ebf1'], // Winthrop Center: white fins over silver glass
  [[950357612, 12812591982], '#86b9d8'], // Millennium Tower: pale blue glass
  [[12533158042], '#7c9db8'], // South Station Tower: blue-grey glass
  [[10081605932], '#6f9dca'], // One Congress: blue glass
  [[296146322, 2404448830], '#d9d8d1'], // One Financial Center: light grey
  [[2402593892, 2402593912], '#ffffdd'], // Prudential Tower parts, match the main tower
  [[2404461572], '#eeeedd'], // Federal Reserve parts
  [[2403714552], '#eeeecc'], // Custom House base
  [[2404780212], '#5a81a0'], // One Lincoln, match its other parts
  [[298620892], '#661111'], // 60 State Street: red granite
];

export const LANDMARK_BY_ID = new Map(
  LANDMARK_COLORS.flatMap(([ids, color]) => ids.map((id) => [id, color])),
);

// Buildings replaced by hand-built models (src/lib/famous): any building or building part whose
// center lies in one of these areas is left out, in both building paths.
const KX = 111320 * Math.cos((42.36 * Math.PI) / 180);
const KY = 111320;
const circle = ([lng, lat], r, n = 12) =>
  Array.from({ length: n }, (_, i) => [lng + (r * Math.cos((2 * Math.PI * i) / n)) / KX, lat + (r * Math.sin((2 * Math.PI * i) / n)) / KY]);
export const REPLACED_AREAS = [
  BPL_AREA, // Boston Public Library, McKim building (its outline and ~20 roof pieces)
  OLD_NORTH, // Old North Church and its steeple parts
  circle([-71.063688, 42.358172], 3), // State House dome and lantern (the brick front, 6m off, stays)
  circle([-71.060783, 42.376348], 8), // Bunker Hill Monument
  // Longfellow Bridge towers (OSM maps them as tall buildings): the two central piers
  ...LONGFELLOW.towerPiers.map((i) => circle(LONGFELLOW.piers[i], 30)),
];
const BOXES = REPLACED_AREAS.map((ring) => [
  Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])),
  Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1])),
]);

export function isReplaced(lng, lat) {
  for (let r = 0; r < REPLACED_AREAS.length; r++) {
    const [x0, y0, x1, y1] = BOXES[r];
    if (lng < x0 || lng > x1 || lat < y0 || lat > y1) continue;
    const ring = REPLACED_AREAS[r];
    let inside = false;
    for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
      const a = ring[k];
      const b = ring[i];
      if ((a[1] > lat) !== (b[1] > lat) && lng < a[0] + ((lat - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

// The same buildings by feature id, for the plain MapLibre extrusions below the detail zoom
// (style expressions can't test a polygon's center). Collected from the tiles.
export const REPLACED_IDS = [
  296506880, // the Library's roof pieces (one merged feature)
  299503770, 2403166202, 2403166230, // State House dome
  296505922, 2403829432, 2403829442, 2403829502, 2403829532, 2403829582, 2403955862, 2405452880, // Old North
  2121240932, 2406802140, 2408741840, // Bunker Hill Monument
  8174101230, // Longfellow Bridge towers
];
// Bridge outlines (OSM man_made=bridge) of the bridges with models: no floating slab for them.
export const REPLACED_BRIDGE_IDS = [5085578692, 13961147602, 1486467602, 6311097242, 8227071932];
