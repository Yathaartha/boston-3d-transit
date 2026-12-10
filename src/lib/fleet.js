// MBTA subway fleets, identified by car number (the API's carriage labels). Car numbers repeat
// across lines (Red 1514 and Orange 1514 are different cars), so lookups are per line.
//
// look: how the 3D car is drawn (see trainLayer.js)
//   body: 'steel' (stainless) or 'pcc' (painted cream streetcar)
//   front: cab end painted in the line color
//   band: dark band around the windows (the new CRRC cars)
//   ribbed: fluted stainless sides
//   articulated: two-section light rail vehicle with a center joint and pantograph
//   doors: door sets per side
import { BUS_ROUTES, ROUTE_TO_GROUP, SILVER } from '../config';

const NEW_FROM = 2015;
const MID_FROM = 1990;

export const GENERATION = {
  new: { label: 'New', color: '#12924c' },
  mid: { label: 'Mid-age', color: '#c98a00' },
  old: { label: 'Old', color: '#c0392b' },
  mixed: { label: 'Mixed', color: '#7b4bb7' },
};

const genOf = (year) => (year >= NEW_FROM ? 'new' : year >= MID_FROM ? 'mid' : 'old');

const F = (from, to, name, builder, year, size, look) => ({
  from, to, name, builder, year, gen: genOf(year), ...size, look,
});

const HEAVY = { width: 3.1, height: 3.7 };
const BUS = { length: 18.3, width: 2.6, height: 3.3 }; // 60 ft articulated
const BUS40 = { length: 12.5, width: 2.6, height: 3.2 };
const ARTIC = { body: 'bus', doors: 3, articulated: true };
const RIGID = { body: 'bus', doors: 2 };
// MBTA bus fleet by fleet number (Wikipedia, "MBTA bus", fleet roster, as of late 2026).
// 60 ft buses mostly run the Silver Line and the busiest routes.
const SIXTY = [
  F(1200, 1224, 'DE60LFR hybrid (60 ft articulated)', 'New Flyer', 2010, BUS, ARTIC),
  F(1250, 1294, 'Xcelsior XDE60 hybrid (60 ft articulated)', 'New Flyer', 2016, BUS, ARTIC),
  F(1295, 1299, 'Xcelsior XE60 battery-electric (60 ft articulated)', 'New Flyer', 2019, BUS, ARTIC),
  F(1300, 1344, 'Xcelsior XDE60 hybrid (60 ft articulated)', 'New Flyer', 2022, BUS, ARTIC),
];
const LOCO = { length: 21.3, width: 3.2, height: 4.6 };
const BILEVEL = { length: 25.9, width: 3.2, height: 4.7 };
const FLEETS = {
  Red: [
    F(1500, 1523, '1500 series', 'Pullman-Standard', 1969, { length: 21.2, ...HEAVY }, { body: 'steel', ribbed: true, doors: 3 }),
    F(1600, 1651, '1600 series', 'Pullman-Standard', 1970, { length: 21.2, ...HEAVY }, { body: 'steel', ribbed: true, doors: 3 }),
    F(1700, 1757, '1700 series', 'UTDC', 1988, { length: 21.3, ...HEAVY }, { body: 'steel', doors: 3 }),
    F(1800, 1885, '1800 series', 'Bombardier', 1994, { length: 21.3, ...HEAVY }, { body: 'steel', doors: 3 }),
    F(1900, 2151, '1900 series', 'CRRC', 2019, { length: 21.3, ...HEAVY }, { body: 'steel', front: true, band: true, doors: 3 }),
  ],
  Orange: [
    F(1200, 1319, '1200 series', 'Hawker Siddeley', 1981, { length: 19.8, width: 2.8, height: 3.6 }, { body: 'steel', ribbed: true, doors: 3 }),
    F(1400, 1551, '1400 series', 'CRRC', 2018, { length: 19.8, width: 2.9, height: 3.6 }, { body: 'steel', front: true, band: true, doors: 3 }),
  ],
  Blue: [
    F(700, 793, '0700 series', 'Siemens', 2008, { length: 14.8, width: 2.85, height: 3.6 }, { body: 'steel', front: true, doors: 2 }),
  ],
  Green: [
    F(3600, 3699, 'Type 7', 'Kinki Sharyo', 1986, { length: 21.9, width: 2.65, height: 3.6 }, { body: 'steel', articulated: true, doors: 4 }),
    F(3700, 3719, 'Type 7', 'Kinki Sharyo', 1997, { length: 21.9, width: 2.65, height: 3.6 }, { body: 'steel', articulated: true, doors: 4 }),
    F(3800, 3894, 'Type 8', 'AnsaldoBreda', 2000, { length: 22.6, width: 2.65, height: 3.6 }, { body: 'steel', articulated: true, doors: 4 }),
    F(3900, 3923, 'Type 9', 'CAF', 2018, { length: 22.6, width: 2.65, height: 3.6 }, { body: 'steel', articulated: true, front: true, doors: 4 }),
  ],
  Mattapan: [
    F(3000, 3299, 'PCC streetcar', 'Pullman-Standard', 1945, { length: 14.2, width: 2.55, height: 3.3 }, { body: 'pcc', doors: 2 }),
  ],
  // Silver Line: 60-foot articulated buses.
  Silver: SIXTY,
  // Every other bus route: mostly 40-foot buses.
  Bus: [
    F(756, 910, 'D40LF diesel (40 ft)', 'New Flyer', 2008, BUS40, RIGID),
    ...SIXTY,
    F(1400, 1459, 'Xcelsior XDE40 hybrid (40 ft)', 'New Flyer', 2014, BUS40, RIGID),
    F(1600, 1774, 'Xcelsior XN40 CNG (40 ft)', 'New Flyer', 2016, BUS40, RIGID),
    F(1775, 1924, 'Xcelsior XDE40 hybrid (40 ft)', 'New Flyer', 2016, BUS40, RIGID),
    F(1925, 2118, 'Xcelsior XDE40 hybrid (40 ft)', 'New Flyer', 2019, BUS40, RIGID),
    F(3000, 3005, 'Xcelsior XDE40 hybrid (40 ft)', 'New Flyer', 2016, BUS40, RIGID),
    F(3100, 3159, '3100 series (40 ft)', '', 2020, BUS40, RIGID),
    F(3200, 3359, 'Xcelsior XDE40 hybrid (40 ft)', 'New Flyer', 2023, BUS40, RIGID),
    F(4200, 4231, 'Xcelsior XE40 battery-electric (40 ft)', 'New Flyer', 2024, BUS40, RIGID),
    F(4300, 4304, 'Battery-electric pilot bus (40 ft)', '', 2025, BUS40, RIGID),
  ],
  // Commuter Rail: the API's label is one vehicle of the consist, the cab car or locomotive at
  // the end it is tracked by; the rest of the train is filled in as typical coaches.
  CR: [
    F(10, 39, 'MP36PH-3C locomotive', 'MotivePower', 2013, LOCO, { body: 'loco' }),
    F(1000, 1037, 'F40PH-3C locomotive', 'EMD', 1987, LOCO, { body: 'loco' }),
    F(1050, 1075, 'F40PH-2C locomotive', 'EMD', 1987, LOCO, { body: 'loco' }),
    F(1115, 1139, 'GP40MC locomotive', 'EMD', 1997, LOCO, { body: 'loco' }),
    F(2000, 2039, 'HSP46 locomotive', 'MotivePower', 2014, LOCO, { body: 'loco' }),
    F(1700, 1733, 'Bi-level cab car', 'Kawasaki', 1991, BILEVEL, { body: 'bilevel', doors: 2 }),
    F(1800, 1899, 'Bi-level cab car', 'Hyundai Rotem', 2013, BILEVEL, { body: 'bilevel', doors: 2 }),
  ],
};

const UNKNOWN = {
  Red: F(0, 0, 'Unknown model', '', 0, { length: 21.2, ...HEAVY }, { body: 'steel', doors: 3 }),
  Orange: F(0, 0, 'Unknown model', '', 0, { length: 19.8, width: 2.9, height: 3.6 }, { body: 'steel', doors: 3 }),
  Blue: F(0, 0, 'Unknown model', '', 0, { length: 14.8, width: 2.85, height: 3.6 }, { body: 'steel', doors: 2 }),
  Green: F(0, 0, 'Unknown model', '', 0, { length: 22.6, width: 2.65, height: 3.6 }, { body: 'steel', articulated: true, doors: 4 }),
  Mattapan: F(0, 0, 'Unknown model', '', 0, { length: 14.2, width: 2.55, height: 3.3 }, { body: 'pcc', doors: 2 }),
  Silver: F(0, 0, 'Articulated bus', '', 0, BUS, ARTIC),
  Bus: F(0, 0, 'Bus (40 ft)', '', 0, BUS40, RIGID),
  CR: F(0, 0, 'Bi-level coach', '', 0, BILEVEL, { body: 'bilevel', doors: 2 }),
};
const CR_LOCO = F(0, 0, 'Locomotive', '', 0, LOCO, { body: 'loco' });
// Ferries: MBTA boats are named, not numbered (the API label is the boat's name), and are
// mostly fast catamarans around 30 m long. Drawn as a hull and a cabin on top.
const FERRY = F(0, 0, 'Passenger ferry (catamaran)', '', 0, { length: 30, width: 9, height: 2.4 }, { body: 'hull' });
const FERRY_CABIN = { length: 19, width: 7.4, height: 2.7, look: { body: 'cabin' } };
for (const u of [...Object.values(UNKNOWN), CR_LOCO, FERRY]) u.gen = null;

// Official line colors, used for the stripes and cab ends painted on the 3D cars.
// (The Mattapan PCCs' two-tone paint is approximated with a warm red.)
export const LINE_PAINT = {
  Red: '#da291c',
  Orange: '#ed8b00',
  Blue: '#003da5',
  Green: '#00843d',
  Mattapan: '#b8432e',
  Silver: '#7c878e',
  CR: '#80276c',
  Bus: '#ffc72c',
  Ferry: '#008eaa',
};
export const paintFor = (routeId) => LINE_PAINT[lineOf(routeId)] || LINE_PAINT.Green;

const DEFAULT_CARS = { Red: 6, Orange: 6, Blue: 6, Green: 2, Mattapan: 1, Silver: 1, Bus: 1 };
const CR_COACHES = 6; // typical consist: a locomotive and six bi-level coaches

// group: the vehicle's line group, for bus routes not registered (yet).
const lineOf = (routeId, group) =>
  routeId.startsWith('Green') ? 'Green'
    : routeId.startsWith('CR-') ? 'CR'
    : routeId.startsWith('Boat-') ? 'Ferry'
    : SILVER[routeId] ? 'Silver'
    : ROUTE_TO_GROUP[routeId] === 'Bus' || group === 'Bus' ? 'Bus'
    : routeId;

export function carModel(routeId, label, group) {
  const line = lineOf(routeId, group);
  const n = parseInt(label, 10);
  return (FLEETS[line] || []).find((f) => n >= f.from && n <= f.to) || UNKNOWN[line] || UNKNOWN.Green;
}

// Commuter Rail push-pull consist from the one tracked vehicle: a cab car leads with the
// locomotive at the far end, or the locomotive leads.
function crConsist(label) {
  const lead = label ? carModel('CR-', label) : CR_LOCO;
  const coach = UNKNOWN.CR;
  if (lead.look.body === 'loco') return [lead, ...Array(CR_COACHES).fill(coach)];
  return [lead, ...Array(CR_COACHES - 1).fill(coach), CR_LOCO];
}

// Everything about one train's consist: per-car models (lead car first), counts, a summary.
// lengths: each car's length (for placing the cars along the track).
export function describeTrain(v) {
  const t = describe(v);
  t.lengths = t.models.map((m) => m.length);
  return t;
}

function describe(v) {
  const line = lineOf(v.routeId, v.group);
  const isBus = line === 'Silver' || line === 'Bus';
  const labels = v.carLabels?.length ? v.carLabels : null;
  const unit = isBus ? 'bus' : 'car';
  if (line === 'Ferry') {
    // tag: the boat's name ("Rookie") is its badge.
    return { models: [FERRY], cabin: FERRY_CABIN, groups: [{ model: FERRY, count: 1 }], gen: null, cars: 1, known: false, unit: 'boat', tag: v.label };
  }
  if (line === 'CR') {
    const models = crConsist(v.label);
    const m = models[0];
    return { models, groups: [{ model: m, count: 1 }], gen: m.gen, cars: models.length, known: m.gen != null, unit };
  }
  const models = labels
    ? labels.map((l) => carModel(v.routeId, l, v.group))
    : isBus
      ? [carModel(v.routeId, v.label, v.group)]
      : Array.from({ length: DEFAULT_CARS[line] || 2 }, () => UNKNOWN[line] || UNKNOWN.Green);

  const groups = [];
  for (const m of models) {
    const g = groups.find((x) => x.model === m);
    if (g) g.count++;
    else groups.push({ model: m, count: 1 });
  }
  const gens = new Set(models.map((m) => m.gen).filter(Boolean));
  const gen = gens.size === 0 ? null : gens.size === 1 ? [...gens][0] : 'mixed';
  // tag: what a local bus's badge says instead of "Bus" ("Route 39", "Shuttle").
  const tag = line !== 'Bus' ? null
    : v.routeId.startsWith('Shuttle') ? 'Shuttle'
    : `Route ${BUS_ROUTES.get(v.routeId)?.short || v.routeId}`;
  return { models, groups, gen, cars: models.length, known: !!labels || (isBus && gen != null), unit, tag };
}

// describeTrain, cached per vehicle object (the feed hands out a new object only when that
// vehicle changes, so a batch of 1000 vehicles re-describes just the few that moved on).
const trainCache = new WeakMap();
export function trainOf(v) {
  let t = trainCache.get(v);
  if (!t) trainCache.set(v, (t = describeTrain(v)));
  return t;
}

// "6 cars", "1 bus"
export const carsText = (t) =>
  t.unit === 'bus' ? 'Bus' : t.unit === 'boat' ? 'Ferry' : `${t.cars} car${t.cars === 1 ? '' : 's'}`;

// "6 cars · New", "Route 39 · New"
export function badgeText(t) {
  const cars = t.tag || carsText(t);
  return t.gen ? `${cars} · ${GENERATION[t.gen].label}` : cars;
}

// "4 × 1900 series (CRRC, 2019)"
export function groupText(g) {
  const m = g.model;
  const made = m.builder ? ` (${m.builder}, ${m.year})` : '';
  return `${g.count} × ${m.name}${made}`;
}
