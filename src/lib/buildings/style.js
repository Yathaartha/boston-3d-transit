// Decide what kind of Boston building a footprint is, how tall it is, and its colors.
//
// The tiles only carry height, min height and (sometimes) an OSM color: no building type. About
// 95% of houses have no height in OSM and arrive with a placeholder 5m. So the type is inferred
// from footprint size and shape, height and neighborhood, and untagged buildings get a typical
// height for their type (a triple-decker is ~10.5m, a Back Bay rowhouse ~15m).

export const STYLE = {
  GLASS: 0, // curtain-wall tower
  OFFICE: 1, // stone/precast office or tower, punched windows
  BRICK: 2, // brick mid-rise: apartments, warehouses, mill buildings
  ROW: 3, // brick/brownstone rowhouse (Back Bay, Beacon Hill, South End, ...)
  TRIPLE: 4, // triple-decker: clapboard, stacked front porches, flat roof
  HOUSE: 5, // wood-frame house with gable or hip roof
  SHOP: 6, // low commercial block with storefronts
  INDUSTRIAL: 7, // big low box: warehouse, depot, big-box store
};

export const ROOF = { FLAT: 0, GABLE: 1, HIP: 2 };

const DEFAULT_HEIGHT = 5; // what the tiles use when OSM has no height

// Rowhouse districts, as rough [west, south, east, north] boxes.
const ROW_DISTRICTS = [
  [-71.0915, 42.3455, -71.0695, 42.3565], // Back Bay
  [-71.0725, 42.3545, -71.0615, 42.3625], // Beacon Hill
  [-71.0840, 42.3325, -71.0640, 42.3475], // South End
  [-71.0720, 42.3475, -71.0660, 42.3505], // Bay Village
  [-71.0720, 42.3705, -71.0560, 42.3820], // Charlestown
  [-71.0590, 42.3610, -71.0500, 42.3685], // North End
  [-71.1270, 42.3480, -71.1060, 42.3560], // Brookline/Allston brick rows near Comm Ave
];
const DOWNTOWN = [-71.0589, 42.3601];

const inBox = (lng, lat, [w, s, e, n]) => lng >= w && lng <= e && lat >= s && lat <= n;

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const pal = (...cs) => cs.map(hex);

const PALETTE = {
  [STYLE.GLASS]: pal('#7fb0d8', '#8fc1d0', '#6f95b8', '#a6c6dd', '#5f86a8', '#9ab8c9'),
  [STYLE.OFFICE]: pal('#d9d2c3', '#c9bba5', '#b8b2a8', '#e2dccd', '#cfc6b8', '#a9a39a'),
  [STYLE.BRICK]: pal('#b5523b', '#a4472f', '#c0644a', '#9a3f2c', '#c98a5a', '#b86b4b'),
  [STYLE.ROW]: pal('#a64b36', '#7a4a35', '#b35a3f', '#8c3f2e', '#c57a5c', '#9b5a43'),
  [STYLE.TRIPLE]: pal('#7fb7e6', '#f5d36b', '#9fd49a', '#f2a6a0', '#c7a6e6', '#f0ede4', '#8fd1c8', '#f7b97a', '#a9b8c6'),
  [STYLE.HOUSE]: pal('#f0ede4', '#f5d36b', '#9fc6e6', '#b9d99a', '#e8c39e', '#d8d2c4', '#f2b8a8', '#8f9fb0'),
  [STYLE.SHOP]: pal('#e8dcc4', '#d4a373', '#c9d6df', '#f1c6a8', '#b8c9a8', '#e6b8b0', '#c2b280'),
  [STYLE.INDUSTRIAL]: pal('#c4c8cc', '#b9a58f', '#9fb3c2', '#d2c8b8', '#a8b5a2'),
};
const SHINGLES = pal('#5b5f66', '#6e4f3f', '#4a4e57', '#7a6a5a', '#56604f', '#7b4a3c');
const TAR = pal('#6f7175', '#85878b', '#5f5c59', '#8f8c86', '#76706a', '#9a9b9d');
const MEMBRANE = pal('#e2e2dc', '#d6d8d4', '#eceae2', '#c9cdd0');
const STONE_ROOF = pal('#9aa0a6', '#a9a49a', '#8d949b');

const NAMED = {
  white: '#f4f4f2', grey: '#9a9a9a', gray: '#9a9a9a', brown: '#8a5a3c', red: '#b03a2e',
  yellow: '#e8cf5a', beige: '#d8c8a8', black: '#333333', blue: '#5a7fb0', green: '#6a9a5a',
  tan: '#c8a878', silver: '#c0c4c8', orange: '#e08a3c', pink: '#e8a8b0', cream: '#f2ead0',
};

export function parseColour(s) {
  if (!s || typeof s !== 'string') return null;
  let v = s.trim().toLowerCase();
  if (NAMED[v]) v = NAMED[v];
  if (/^#[0-9a-f]{6}$/.test(v)) return hex(v);
  if (/^#[0-9a-f]{3}$/.test(v)) return hex(`#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`);
  return null;
}

const isGlassy = ([r, g, b]) => b > r + 12 && b >= g - 10;

// Small deterministic hash -> [0, 1).
export function rand(a, b, salt = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(salt + 1, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// f: { h, minH, area, rect (area / bounding-rectangle area), lng, lat, colour (rgb or null), seedA, seedB }
export function classify(f) {
  const { minH, area, rect, lng, lat, colour } = f;
  const r1 = rand(f.seedA, f.seedB, 1);
  const r2 = rand(f.seedA, f.seedB, 2);
  const r3 = rand(f.seedA, f.seedB, 3);
  const untagged = f.h === DEFAULT_HEIGHT && minH === 0;
  const rowDistrict = ROW_DISTRICTS.some((b) => inBox(lng, lat, b));
  const kmFromDowntown =
    Math.hypot((lng - DOWNTOWN[0]) * 82, (lat - DOWNTOWN[1]) * 111.3);

  let style;
  let h = f.h;
  let roof = ROOF.FLAT;

  if (untagged) {
    if (area < 28) {
      style = STYLE.HOUSE; // shed or garage
      h = 3;
    } else if (area < 300) {
      if (rowDistrict) {
        style = STYLE.ROW;
        h = 13 + r2 * 4.5;
      } else {
        const pTriple = kmFromDowntown < 7 ? 0.6 : 0.2;
        style = area > 70 && r1 < pTriple ? STYLE.TRIPLE : STYLE.HOUSE;
        h = style === STYLE.TRIPLE ? 10.2 + r2 * 1.2 : 8.2 + r2 * 2;
      }
    } else if (area < 2500) {
      if (rowDistrict) {
        style = STYLE.BRICK;
        h = 14 + r2 * 8;
      } else {
        style = STYLE.SHOP;
        h = r2 < 0.55 ? 4.8 + r3 : 8 + r3 * 2;
      }
    } else {
      style = r1 < 0.6 ? STYLE.INDUSTRIAL : STYLE.SHOP;
      h = 7 + r2 * 4;
    }
  } else if (h >= 45) {
    style = colour ? (isGlassy(colour) ? STYLE.GLASS : STYLE.OFFICE) : r1 < 0.55 ? STYLE.GLASS : STYLE.OFFICE;
  } else if (h >= 18) {
    if (colour && isGlassy(colour)) style = STYLE.GLASS;
    else if (r1 < 0.15 && !rowDistrict) style = STYLE.GLASS;
    else if (rowDistrict || r1 < 0.6) style = STYLE.BRICK;
    else style = STYLE.OFFICE;
  } else if (area < 300) {
    style = rowDistrict ? STYLE.ROW : h >= 9 ? STYLE.TRIPLE : STYLE.HOUSE;
  } else if (area < 2500) {
    style = h >= 9 ? STYLE.BRICK : STYLE.SHOP;
  } else {
    style = h >= 14 ? STYLE.BRICK : STYLE.INDUSTRIAL;
  }

  if (style === STYLE.HOUSE && h > 4 && area >= 35 && area <= 450 && rect > 0.8) {
    roof = r3 < 0.68 ? ROOF.GABLE : ROOF.HIP;
  }

  const options = PALETTE[style];
  const wall = colour || options[Math.floor(r2 * options.length)];
  const roofs =
    roof !== ROOF.FLAT ? SHINGLES
      : style === STYLE.SHOP || style === STYLE.INDUSTRIAL ? MEMBRANE
        : style === STYLE.GLASS || style === STYLE.OFFICE ? STONE_ROOF
          : TAR;
  const roofColor = roofs[Math.floor(r3 * roofs.length)];

  const seed = Math.floor(rand(f.seedA, f.seedB, 4) * 255); // shader variation: porch side etc.
  return { style, height: Math.max(h, minH + 2.5), roof, wall, roofColor, seed };
}
