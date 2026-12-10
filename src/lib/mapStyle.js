// A bright, colorful daytime style on top of OpenFreeMap's free vector tiles
// (OpenMapTiles schema). The base map has no labels; the glyphs are only for station names.
import { LANDMARK_COLORS, REPLACED_IDS, REPLACED_BRIDGE_IDS } from './landmarks';
import FREEDOM_TRAIL from '../data/freedomTrail.json';

export const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
export const GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
// From this zoom the detailed Three.js buildings (src/lib/buildings) replace the simple
// extrusions below.
export const DETAIL_ZOOM = 14.5;

const roadClass = (...classes) => ['in', ['get', 'class'], ['literal', classes]];
const notTunnel = ['!=', ['get', 'brunnel'], 'tunnel'];
// A width of w real meters, in screen pixels (512px tiles, at Boston's latitude), at least min.
const M_PER_PX_Z0 = 57830;
const meters = (w, min = 0) => [
  'interpolate', ['exponential', 2], ['zoom'],
  8, Math.max(min, (w * 2 ** 8) / M_PER_PX_Z0),
  ...(min > 0 && Math.log2((min * M_PER_PX_Z0) / w) > 8.01 && Math.log2((min * M_PER_PX_Z0) / w) < 21.99
    ? [Math.log2((min * M_PER_PX_Z0) / w), min] : []),
  22, (w * 2 ** 22) / M_PER_PX_Z0,
];
// From DETAIL_ZOOM, bridges are 3D decks (src/lib/buildings/bridges.js): hide their flat lines.
// g = ground opacity.
const roadOpacity = (g = 1) => ['step', ['zoom'], g, DETAIL_ZOOM, ['case', ['==', ['get', 'brunnel'], 'bridge'], 0, g]];

// Roads as they are: asphalt at real curb-to-curb widths, concrete sidewalks, lane paint.
// The tiles have no lane counts or widths, so widths are typical Boston values per class, and
// narrower for one-way ways (each carriageway of a divided road is its own one-way line).
const ONEWAY = ['in', ['get', 'oneway'], ['literal', [1, -1]]];
const RAMP = ['==', ['get', 'ramp'], 1];
const SMALL_SERVICE = ['in', ['get', 'service'], ['literal', ['driveway', 'parking_aisle', 'alley', 'drive-through']]];
const ROAD_M = [ // curb-to-curb width, meters
  'match', ['get', 'class'],
  'motorway', ['case', RAMP, 6.5, ONEWAY, 14, 24],
  'trunk', ['case', RAMP, 6.5, ONEWAY, 10.5, 17],
  'primary', ['case', ONEWAY, 10.5, 15],
  'secondary', ['case', ONEWAY, 9.5, 13],
  'tertiary', ['case', ONEWAY, 8.5, 11],
  'minor', ['case', ONEWAY, 7, 9],
  'service', ['case', SMALL_SERVICE, 3.5, 5],
  'path', 7, // pedestrian streets (filtered below)
  5,
];
// Narrowest drawn width, pixels, so the network still reads zoomed out.
const ROAD_MIN_PX = [
  'match', ['get', 'class'],
  'motorway', 2.4, 'trunk', 2.1, 'primary', 1.9, 'secondary', 1.6, 'tertiary', 1.3, 'minor', 0.9, 0.6,
];
const ROAD_RANK = ['match', ['get', 'class'], 'motorway', 7, 'trunk', 6, 'primary', 5, 'secondary', 4, 'tertiary', 3, 'minor', 2, 1];
const ASPHALT = [
  'match', ['get', 'class'],
  ['motorway', 'trunk'], '#62666d',
  ['primary', 'secondary'], '#6c7077',
  ['tertiary', 'minor'], '#777b81',
  '#888b90',
];
const SIDEWALK_M = 2.6; // each side
// Data-driven width: wM meters (an expression) plus extra px, never under minPx (taper below z13).
const pxPerM = (z) => 2 ** z / M_PER_PX_Z0;
const widthM = (wM, minPx = 0, extraPx = 0) => [
  'interpolate', ['exponential', 2], ['zoom'],
  ...[8, 11, 13, 15, 22].flatMap((z) => [z, [
    '+', extraPx, ['max', ['*', minPx, z <= 8 ? 0.45 : z <= 11 ? 0.75 : 1], ['*', wM, pxPerM(z)]],
  ]]),
];
// A lateral offset of oM meters (an expression).
const offsetM = (oM) => ['interpolate', ['exponential', 2], ['zoom'], 15, ['*', oM, pxPerM(15)], 22, ['*', oM, pxPerM(22)]];
const STREETS = roadClass('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service');
const HIGHWAY_CLASSES = roadClass('motorway', 'trunk');
const STREET_CLASSES = roadClass('primary', 'secondary', 'tertiary', 'minor', 'service');
const PEDESTRIAN = ['all', ['==', ['get', 'class'], 'path'], ['==', ['get', 'subclass'], 'pedestrian']];
// Lane paint: 4 in (0.1 m) lines, 10 ft dashes with 30 ft gaps. Dash lengths are counted in line
// widths, and the width has a pixel floor, so the pattern changes once with zoom.
const PAINT_W = meters(0.12, 0.55);
const DASHES = ['step', ['zoom'], ['literal', [9, 27]], 18, ['literal', [25, 75]]];
// Lane lines either side of the middle: three-lane one-way highways (two lines), four-lane
// two-way main streets and highways (one line in each direction's half).
const LANE_PAIR = [
  'case',
  ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk']]], ONEWAY, ['!', RAMP]],
  ['match', ['get', 'class'], 'motorway', 1.9, 0],
  ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary']]], ['!', ONEWAY]],
  ['match', ['get', 'class'], 'motorway', 6, 'trunk', 4.2, 3.6],
  0,
];
const MARKED = ['all', STREETS, notTunnel, ['!=', ['get', 'class'], 'service']];

// Ground opacity ("x-ray"): every base-map layer fades by g, and the background shifts from
// daylight cream to a dark earth tone, so the route lines and trains stand out over it.
const GROUND_BG = [246, 240, 223];
const UNDER_BG = [38, 36, 40];
const ROADS = [
  'roads-sidewalk', 'roads-pedestrian', 'roads-casing', 'roads', 'roads-casing-highway', 'roads-highway',
  'roads-center', 'roads-lane',
  'roads-lane-left', 'roads-lane-right', 'roads-edge',
];
const AERO_LINES = ['aeroway-taxiway', 'aeroway-taxiway-center', 'aeroway-runway', 'aeroway-runway-edge', 'aeroway-runway-center'];
export function groundPaint(g) {
  const bg = GROUND_BG.map((c, i) => Math.round(UNDER_BG[i] + (c - UNDER_BG[i]) * g));
  return [
    ['background', 'background-color', `rgb(${bg.join(',')})`],
    ['landuse', 'fill-opacity', 0.85 * g],
    ['landcover', 'fill-opacity', 0.9 * g],
    ['park', 'fill-opacity', g],
    ['water', 'fill-opacity', g],
    ...ROADS.map((id) => [id, 'line-opacity', roadOpacity(g)]),
    ['aeroway-area', 'fill-opacity', 0.6 * g],
    ['aeroway-apron', 'fill-opacity', g],
    ...AERO_LINES.map((id) => [id, 'line-opacity', g]),
    ['aeroway-runway-number', 'text-opacity', 0.92 * g],
    ['freedom-trail-casing', 'line-opacity', 0.9 * g],
    ['freedom-trail', 'line-opacity', g],
    ['freedom-trail-seam', 'line-opacity', 0.8 * g],
    ['bridges', 'fill-extrusion-opacity', 0.95 * g],
    ['buildings', 'fill-extrusion-opacity', 0.95 * g],
  ];
}
const BRIDGE_HEIGHT = ['*', 6.5, ['max', 1, ['to-number', ['coalesce', ['get', 'layer'], 1], 1]]];

// Most houses have no height in OSM and arrive as a placeholder 5m. Draw them at a typical
// Boston house height (the detailed buildings pick a height per house type).
const RAW_HEIGHT = ['coalesce', ['get', 'render_height'], ['get', 'height'], 8];
const HEIGHT = [
  'case',
  ['all', ['==', RAW_HEIGHT, 5], ['==', ['coalesce', ['get', 'render_min_height'], 0], 0]],
  9.5,
  RAW_HEIGHT,
];

// Buildings without a mapped color get a cheerful color by height.
const HEIGHT_COLOR = [
  'interpolate',
  ['linear'],
  HEIGHT,
  0, '#ffd8b5',
  20, '#ffb8a8',
  60, '#dcb6ff',
  120, '#9cc6ff',
  200, '#86e3dc',
];

const BUILDING_COLOR = [
  'match',
  ['id'],
  ...LANDMARK_COLORS.flatMap(([ids, color]) => [ids, color]),
  [
    'case',
    ['has', 'colour'],
    ['to-color', ['get', 'colour'], '#ffd8b5'], // fallback for unparseable values
    HEIGHT_COLOR,
  ],
];

// The low-zoom extrusion colors under a light of color `light` ([r, g, b] multipliers 0-1.5),
// for dusk and night (MapLibre's own extrusion light only shades the sides).
export function buildingColorLit(light) {
  const ch = (i) => ['min', 255, ['*', light[i], ['at', i, ['to-rgba', BUILDING_COLOR]]]];
  return ['rgba', ch(0), ch(1), ch(2), 1];
}
export function bridgeColorLit(light) {
  const base = [0xd6, 0xd0, 0xc4];
  return `rgb(${base.map((v, i) => Math.round(Math.min(255, v * light[i]))).join(',')})`;
}

export const mapStyle = {
  version: 8,
  name: 'bright-city',
  light: { anchor: 'map', color: '#ffffff', intensity: 0.4, position: [1.3, 215, 35] },
  glyphs: GLYPHS_URL,
  sources: {
    openmaptiles: { type: 'vector', url: TILEJSON_URL },
    'freedom-trail': { type: 'geojson', data: FREEDOM_TRAIL },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#f6f0df' } },
    {
      id: 'landuse',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      paint: {
        'fill-color': [
          'match',
          ['get', 'class'],
          'residential', '#fbe7d0',
          ['commercial', 'retail'], '#ffdfe6',
          'industrial', '#e9e1f7',
          ['university', 'college', 'school', 'hospital'], '#fff1b8',
          ['stadium', 'pitch', 'playground'], '#b9efb0',
          'cemetery', '#c9e8bc',
          'railway', '#e8e2da',
          '#f6f0df',
        ],
        'fill-opacity': 0.85,
      },
    },
    {
      id: 'landcover',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      paint: {
        'fill-color': [
          'match',
          ['get', 'class'],
          'wood', '#8fd57c',
          'grass', '#b8e9a0',
          'wetland', '#a6dfca',
          'sand', '#f7e3a4',
          '#c6ecb2',
        ],
        'fill-opacity': 0.9,
      },
    },
    {
      id: 'park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'park',
      paint: { 'fill-color': '#9fe08b', 'fill-outline-color': '#6fc95c' },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': '#3fa9f5' },
    },
    // Logan Airport: the aerodrome, aprons, then taxiways and runways (OSM lines, widened to
    // their real width in meters) with their paint: white runway edges, dashed centerline and
    // runway numbers, yellow taxiway centerlines.
    {
      id: 'aeroway-area',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'class'], 'aerodrome']],
      paint: { 'fill-color': '#ebeee4', 'fill-opacity': 0.6 },
    },
    {
      id: 'aeroway-apron',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['in', ['get', 'class'], ['literal', ['apron', 'runway', 'taxiway']]]],
      paint: { 'fill-color': '#cdd0d5', 'fill-opacity': 1 },
    },
    {
      id: 'aeroway-taxiway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'taxiway']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#b7bbc2', 'line-width': meters(23, 0.5), 'line-opacity': 1 },
    },
    {
      id: 'aeroway-taxiway-center',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      minzoom: 14,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'taxiway']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#f3c22f', 'line-width': meters(0.45, 0.8), 'line-opacity': 1 },
    },
    {
      id: 'aeroway-runway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway']],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#7f848c', 'line-width': meters(46, 0.8), 'line-opacity': 1 },
    },
    {
      id: 'aeroway-runway-edge',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      minzoom: 13,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway']],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': meters(1, 0.6), 'line-gap-width': meters(43), 'line-opacity': 1 },
    },
    {
      id: 'aeroway-runway-center',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      minzoom: 13,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway']],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      // 36m stripes, 24m gaps (dash lengths are in line widths)
      paint: { 'line-color': '#ffffff', 'line-width': meters(0.9, 0.6), 'line-dasharray': [40, 27], 'line-opacity': 1 },
    },
    {
      id: 'aeroway-runway-number',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      minzoom: 14.5,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'class'], 'runway'], ['has', 'ref']],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 900,
        'text-field': ['get', 'ref'],
        'text-font': ['Noto Sans Bold'],
        'text-size': meters(14),
        'text-rotation-alignment': 'map',
        'text-pitch-alignment': 'map',
        'text-keep-upright': true,
        'text-letter-spacing': 0.15,
      },
      paint: { 'text-color': '#ffffff', 'text-opacity': 0.92 },
    },
    // Sidewalks along city streets (not highways, ramps or driveways), then pedestrian streets.
    {
      id: 'roads-sidewalk',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 15,
      filter: ['all', roadClass('primary', 'secondary', 'tertiary', 'minor'), notTunnel, ['!', RAMP]],
      layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ROAD_RANK },
      paint: { 'line-color': '#d9d5cc', 'line-width': widthM(['+', ROAD_M, 2 * SIDEWALK_M]), 'line-opacity': roadOpacity() },
    },
    {
      id: 'roads-pedestrian',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 14,
      filter: ['all', PEDESTRIAN, notTunnel],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#e4ddd0', 'line-width': widthM(ROAD_M, 1), 'line-opacity': roadOpacity() },
    },
    // Curb / road edge, then the asphalt. Bigger roads draw over smaller ones at junctions.
    // Streets get round ends (they meet at intersections); highways square ones (round ends on
    // a 14m carriageway are blobs at every portal and bridge).
    ...[['', STREET_CLASSES, 'round'], ['-highway', HIGHWAY_CLASSES, 'butt']].flatMap(([suffix, classes, cap]) => [
      {
        id: `roads-casing${suffix}`,
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['all', classes, notTunnel],
        layout: { 'line-cap': cap, 'line-join': 'round', 'line-sort-key': ROAD_RANK },
        paint: { 'line-color': '#50545a', 'line-width': widthM(['+', ROAD_M, 0.5], ROAD_MIN_PX, 0.8), 'line-opacity': roadOpacity() },
      },
      {
        id: `roads${suffix}`,
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['all', classes, notTunnel],
        layout: { 'line-cap': cap, 'line-join': 'round', 'line-sort-key': ROAD_RANK },
        paint: { 'line-color': ASPHALT, 'line-width': widthM(ROAD_M, ROAD_MIN_PX), 'line-opacity': roadOpacity() },
      },
    ]),
    // Lane paint once zoomed in: double yellow center line on two-way main streets, dashed
    // white lane lines, solid white edge lines on highways.
    {
      id: 'roads-center',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 16,
      filter: ['all', MARKED, ['!', ONEWAY], ['!', RAMP], roadClass('motorway', 'trunk', 'primary', 'secondary', 'tertiary')],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#f0c419', 'line-width': PAINT_W, 'line-gap-width': meters(0.2, 0.8), 'line-opacity': roadOpacity() },
    },
    {
      // Two-lane one-way streets: a dashed line down the middle.
      id: 'roads-lane',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 16,
      filter: ['all', MARKED, ONEWAY, ['!', RAMP], roadClass('trunk', 'primary', 'secondary')],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#f4f4f0', 'line-width': PAINT_W, 'line-dasharray': DASHES, 'line-opacity': roadOpacity() },
    },
    ...['left', 'right'].map((side) => ({
      id: `roads-lane-${side}`,
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 16,
      filter: ['all', MARKED, ['>', LANE_PAIR, 0]],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': '#f4f4f0',
        'line-width': PAINT_W,
        'line-dasharray': DASHES,
        'line-offset': offsetM(side === 'left' ? ['-', 0, LANE_PAIR] : LANE_PAIR),
        'line-opacity': roadOpacity(),
      },
    })),
    {
      id: 'roads-edge',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 16,
      filter: ['all', MARKED, roadClass('motorway', 'trunk')],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#f4f4f0', 'line-width': PAINT_W, 'line-gap-width': widthM(['-', ROAD_M, 1.2]), 'line-opacity': roadOpacity() },
    },
    // The Freedom Trail: the red brick line set in the sidewalks from the Common to Bunker Hill
    // (OSM route relation). Two rows of bricks with a mortar seam once zoomed in.
    {
      id: 'freedom-trail-casing',
      type: 'line',
      source: 'freedom-trail',
      filter: ['==', ['get', 'kind'], 'trail'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#7b241b', 'line-width': meters(1.1, 2.4), 'line-opacity': 0.9 },
    },
    {
      id: 'freedom-trail',
      type: 'line',
      source: 'freedom-trail',
      filter: ['==', ['get', 'kind'], 'trail'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#c4472f', 'line-width': meters(0.8, 1.4), 'line-opacity': 1 },
    },
    {
      id: 'freedom-trail-seam',
      type: 'line',
      source: 'freedom-trail',
      minzoom: 17,
      filter: ['==', ['get', 'kind'], 'trail'],
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#e7a58f', 'line-width': meters(0.05, 0.6), 'line-opacity': 0.8 },
    },
    {
      // Bridge outlines (OSM man_made=bridge) as floating slabs until the 3D decks take over.
      id: 'bridges',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      minzoom: 13,
      maxzoom: DETAIL_ZOOM,
      // (the famous bridges' models bring their own decks)
      filter: ['all', ['==', ['get', 'class'], 'bridge'], ['!', ['in', ['id'], ['literal', REPLACED_BRIDGE_IDS]]]],
      paint: {
        'fill-extrusion-height': BRIDGE_HEIGHT,
        'fill-extrusion-base': ['-', BRIDGE_HEIGHT, 1.2],
        'fill-extrusion-color': '#d6d0c4',
        'fill-extrusion-opacity': 0.95,
      },
    },
    {
      id: 'buildings',
      type: 'fill-extrusion',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13,
      maxzoom: DETAIL_ZOOM,
      filter: ['all', ['!=', ['get', 'hide_3d'], true], ['!', ['in', ['id'], ['literal', REPLACED_IDS]]]],
      paint: {
        'fill-extrusion-height': HEIGHT,
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-color': BUILDING_COLOR,
        'fill-extrusion-opacity': 0.95,
      },
    },
  ],
};
