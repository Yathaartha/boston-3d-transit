// The MBTA API, always through a proxy that adds the API key on the server, so the key never
// ships to the browser: in dev and `vite preview`, Vite's /mbta proxy (vite.config.js, key from
// MBTA_API_KEY in .env); in a deployed build, the Cloudflare Worker in proxy/ (build with
// VITE_MBTA_API_BASE=https://<your-worker>.workers.dev).
export const MBTA_API = import.meta.env.VITE_MBTA_API_BASE || '/mbta';

// Chips in the UI. Green is one chip covering all four branches.
// mode: 'subway' lines have real OSM tracks once zoomed in (light rail or heavy rail);
// 'bus' (Silver Line BRT) and 'commuter' (Commuter Rail) keep their route lines at every zoom.
export const GROUPS = [
  { id: 'Red', name: 'Red', color: '#ff3b3b', mode: 'subway', routes: ['Red', 'Mattapan'] },
  { id: 'Orange', name: 'Orange', color: '#ff9a1f', mode: 'subway', routes: ['Orange'] },
  { id: 'Blue', name: 'Blue', color: '#2f8bff', mode: 'subway', routes: ['Blue'] },
  { id: 'Green', name: 'Green', color: '#22c56e', mode: 'subway', routes: ['Green-B', 'Green-C', 'Green-D', 'Green-E'] },
  // SL1 (Airport), SL2, SL3 (Chelsea), SLW from South Station through the Transitway tunnel;
  // SL4 / SL5 on Washington Street to Nubian.
  { id: 'Silver', name: 'Silver', color: '#8d98a3', mode: 'bus', routes: ['741', '742', '743', '746', '751', '749'] },
  // Every line out of South Station and North Station (Foxboro is event service only).
  {
    id: 'CR',
    name: 'Commuter Rail',
    color: '#9b3d8f',
    mode: 'commuter',
    routes: [
      'CR-Fairmount', 'CR-NewBedford', 'CR-Worcester', 'CR-Franklin', 'CR-Foxboro', 'CR-Greenbush',
      'CR-Kingston', 'CR-Needham', 'CR-Providence',
      'CR-Fitchburg', 'CR-Haverhill', 'CR-Lowell', 'CR-Newburyport',
    ],
  },
  // MBTA ferries (live boat positions, named boats) across the harbor: Charlestown, East
  // Boston, Hingham/Hull, Winthrop, Quincy, Lynn and the harbor loop.
  {
    id: 'Ferry',
    name: 'Ferry',
    color: '#008eaa',
    mode: 'ferry',
    routes: ['Boat-F4', 'Boat-EastBoston', 'Boat-F1', 'Boat-F2H', 'Boat-F6', 'Boat-F7', 'Boat-Lynn', 'Boat-F10'],
  },
  // Every other MBTA bus route (about 150): filled in at startup by registerBusRoutes() from
  // /routes?filter[type]=3. Their vehicles come from a second stream (filter[route_type]=3).
  { id: 'Bus', name: 'Bus', color: '#f2b705', mode: 'localbus', routes: [] },
];

// The rail and Silver Line routes (static). Bus routes are not in it: they are asked for by
// route type instead.
export const ALL_ROUTES = GROUPS.flatMap((g) => g.routes);
export const GROUP_BY_ID = Object.fromEntries(GROUPS.map((g) => [g.id, g]));
export const ROUTE_TO_GROUP = Object.fromEntries(
  GROUPS.flatMap((g) => g.routes.map((r) => [r, g.id])),
);
export const SUBWAY_GROUPS = GROUPS.filter((g) => g.mode === 'subway').map((g) => g.id);

export const SILVER = { 741: 'SL1', 742: 'SL2', 743: 'SL3', 746: 'SLW', 751: 'SL4', 749: 'SL5' };

// Bus routes: id -> { short: '39', long: 'Forest Hills Station - Back Bay Station' }.
export const BUS_ROUTES = new Map();
export function registerBusRoutes(list) {
  const bus = GROUP_BY_ID.Bus;
  for (const r of list) {
    if (SILVER[r.id] || BUS_ROUTES.has(r.id)) continue;
    BUS_ROUTES.set(r.id, { short: r.short || r.id, long: r.long || '' });
    bus.routes.push(r.id);
    ROUTE_TO_GROUP[r.id] = 'Bus';
  }
}
// A vehicle or prediction on a bus route we may not have registered yet (shuttles, new routes).
export const groupOfRoute = (routeId, fallback = null) => ROUTE_TO_GROUP[routeId] || fallback;
export const isBusRoute = (routeId) => !!SILVER[routeId] || ROUTE_TO_GROUP[routeId] === 'Bus';
const CR_NAMES = {
  'CR-Fairmount': 'Fairmount', 'CR-NewBedford': 'Fall River/New Bedford', 'CR-Worcester': 'Framingham/Worcester',
  'CR-Franklin': 'Franklin/Foxboro', 'CR-Foxboro': 'Foxboro Event', 'CR-Greenbush': 'Greenbush',
  'CR-Kingston': 'Kingston', 'CR-Needham': 'Needham', 'CR-Providence': 'Providence/Stoughton',
  'CR-Fitchburg': 'Fitchburg', 'CR-Haverhill': 'Haverhill', 'CR-Lowell': 'Lowell', 'CR-Newburyport': 'Newburyport/Rockport',
};

const FERRY_NAMES = {
  'Boat-F4': 'Charlestown Ferry', 'Boat-EastBoston': 'East Boston Ferry', 'Boat-F1': 'Hingham Ferry',
  'Boat-F2H': 'Hingham/Hull Ferry', 'Boat-F6': 'Winthrop Ferry', 'Boat-F7': 'Quincy Ferry',
  'Boat-Lynn': 'Lynn Ferry', 'Boat-F10': 'Harbor Loop Ferry',
};
export const isFerryRoute = (routeId) => !!routeId?.startsWith('Boat-');

export const routeName = (id) =>
  id === 'Mattapan' ? 'Mattapan Trolley'
    : FERRY_NAMES[id] ? FERRY_NAMES[id]
    : isFerryRoute(id) ? 'Ferry'
    : id?.startsWith('Green-') ? `Green Line ${id.slice(6)} branch`
    : SILVER[id] ? `Silver Line ${SILVER[id]}`
    : CR_NAMES[id] ? `${CR_NAMES[id]} Line`
    : BUS_ROUTES.has(id) ? `Route ${BUS_ROUTES.get(id).short}`
    : id?.startsWith('Shuttle') ? shuttleName(id)
    : `${id} Line`;

// Replacement buses during a closure: "Shuttle-Generic-Green" -> "Green Line shuttle".
const shuttleName = (id) => {
  const line = ['Red', 'Orange', 'Blue', 'Green', 'Mattapan'].find((l) => id.includes(l));
  return line ? `${line === 'Mattapan' ? 'Mattapan' : `${line} Line`} shuttle` : 'Shuttle bus';
};

// What one vehicle is called: "Bus 1343", "Train 1706", "Boat Rookie".
export const vehicleNoun = (routeId) => (isBusRoute(routeId) || routeId?.startsWith('Shuttle') ? 'Bus'
  : isFerryRoute(routeId) ? 'Boat' : 'Train');
// A line group's name in running text: "Red Line", "Silver Line", "Commuter Rail", "Bus".
export const groupLabel = (id) => (id === 'CR' ? 'Commuter Rail' : id === 'Bus' ? 'Bus' : id === 'Ferry' ? 'Ferry'
  : `${GROUP_BY_ID[id]?.name} Line`);

export const BOSTON_VIEW = {
  center: [-71.0589, 42.3601],
  zoom: 13.2,
  pitch: 62,
  bearing: -24,
};
