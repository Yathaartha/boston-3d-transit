// Station depths, meters below the street to the top of rail (busways: road surface), by MBTA
// station name and line. [upper, lower] where a station's two tracks are stacked (ranked by the
// OSM `level` / `layer` of its platforms).
//
// What is known: Porter's outbound (lower) platform is 105 ft (32 m) down, the deepest in the
// system, its inbound (upper) platform ~85 ft; Aquarium is 50 ft (15 m), the second deepest, so
// every other station is shallower than that. Harvard has two stacked side platforms under Mass
// Ave north of the square (outbound above, inbound below) and a two-level bus tunnel just west of
// them (northbound above). Relative order from OSM levels: Red below Green at Park Street, Red
// below Orange at Downtown Crossing, Orange below Blue at State (1908 tunnel under the 1904 one),
// Blue below Green at Government Center. The rest are educated guesses: the 1897-1915 tunnels
// are shallow cut-and-cover (5-8 m), the 1980s Northwest Extension deeper.
export const STATION_DEPTHS = {
  Alewife: { Red: 7 },
  Davis: { Red: 13.5 },
  Porter: { Red: [26, 32] },
  Harvard: { Red: [8, 13], Bus: [4.5, 8.5] },
  Central: { Red: 7 },
  'Kendall/MIT': { Red: 7 },
  'Park Street': { Red: 12, Green: 5 },
  'Downtown Crossing': { Red: 12.5, Orange: 6.5 },
  'South Station': { Red: 11, Silver: 15 },
  Broadway: { Red: 12 },
  Andrew: { Red: 8 },
  'North Station': { Orange: 9, Green: 9 },
  Haymarket: { Orange: 7.5, Green: 8 },
  State: { Orange: 12, Blue: 8 },
  Chinatown: { Orange: 7.5 },
  'Tufts Medical Center': { Orange: 8 },
  'Back Bay': { Orange: 6, CR: 6 },
  'Massachusetts Avenue': { Orange: 6 },
  Ruggles: { Orange: 5, CR: 5 },
  'Roxbury Crossing': { Orange: 5 },
  'Jackson Square': { Orange: 5 },
  'Stony Brook': { Orange: 4.5 },
  'Green Street': { Orange: 4.5 },
  Bowdoin: { Blue: 6.5 },
  'Government Center': { Blue: 10.5, Green: 6 },
  Aquarium: { Blue: 15 },
  Maverick: { Blue: 9 },
  Boylston: { Green: 5 },
  Arlington: { Green: 7 },
  Copley: { Green: 6.5 },
  'Hynes Convention Center': { Green: 7 },
  Kenmore: { Green: 6 },
  Prudential: { Green: 8 },
  Symphony: { Green: 6 },
  Courthouse: { Silver: 12 },
  'World Trade Center': { Silver: 7 },
};

// Platform floor above the top of rail: high platforms on heavy rail, low ones on the Green Line,
// curbs on the busways.
export const PLATFORM_ABOVE_RAIL = { Red: 1.1, Orange: 1.1, Blue: 1.1, Green: 0.35, Silver: 0.2, Bus: 0.2, CR: 1.2 };

// Low points where a tunnel passes under water (not stations, so nothing else would push it down).
const named = (re) => (w) => re.test(w.name || '');
export const LOW_POINTS = [
  { name: 'Blue Line under Boston Harbor', lng: -71.0455, lat: 42.3645, r: 260, depth: 26, match: (w) => w.line === 'Blue' && w.kind === 'metro' },
  { name: 'Orange Line under the Charles', lng: -71.0625, lat: 42.3678, r: 120, depth: 18, match: (w) => w.line === 'Orange' && w.kind === 'metro' },
  { name: 'Transitway under Fort Point Channel', lng: -71.0510, lat: 42.3535, r: 110, depth: 17, match: (w) => w.line === 'Silver' },
  { name: 'Ted Williams Tunnel', lng: -71.0270, lat: 42.3540, r: 600, depth: 28, match: named(/Turnpike|I 90|I-90/) },
  { name: 'Sumner and Callahan tunnels', lng: -71.0475, lat: 42.3672, r: 330, depth: 20, match: named(/Sumner|Callahan/) },
];
