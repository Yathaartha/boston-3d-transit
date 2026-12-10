// Subway stations at street level: Park Street's two granite headhouses (1897, copper hipped
// roofs) on Tremont Street, Government Center's glass headhouse (2016) on City Hall Plaza, and a
// marker at every subway entrance in underground.json: a stair opening with dark green railings
// and an MBTA "T" sign on a post, or a glass elevator box. They tie the street to the tunnels
// below (the entrance shafts in underground/ start at the same points).
import { frame } from './mesh';
import underground from '../../data/underground.json';

const GRANITE = '#cfc6b6';
const GRANITE_DARK = '#a79f91';
const COPPER = '#6fa58f';
const DOOR = '#2a2c2e';
const RAIL = '#24382c'; // MBTA dark green
const HOLE = '#1b1f1d';
const GLASS = '#9cc3d3';
const STEEL = '#3a4046';

// Park Street headhouse: granite walls with arched doorways, cornice, copper hipped roof with a
// small lantern. Long side `len` along the bearing.
function kiosk(B, F, len, wid) {
  const a = len / 2;
  const b = wid / 2;
  B.box(F, -a - 0.2, a + 0.2, -b - 0.2, b + 0.2, 0, 0.35, GRANITE_DARK); // plinth
  B.box(F, -a, a, -b, b, 0.35, 3.3, GRANITE);
  // Doorways on both ends and two on each long side (dark panels just proud of the wall).
  for (const s of [-1, 1]) {
    B.box(F, s * a - 0.06, s * a + 0.06, -0.8, 0.8, 0.35, 2.6, DOOR);
    for (const t of [-0.25, 0.25]) B.box(F, t * len - 0.7, t * len + 0.7, s * b - 0.06, s * b + 0.06, 0.35, 2.5, DOOR);
  }
  B.box(F, -a - 0.25, a + 0.25, -b - 0.25, b + 0.25, 3.3, 3.65, GRANITE_DARK); // cornice
  // Hipped roof: a ridge along the long side.
  const z0 = 3.65;
  const z1 = z0 + Math.min(2.6, wid * 0.55);
  const r = Math.max(0.2, a - b);
  const e = 0.3;
  const p = [F(-a - e, -b - e, z0), F(a + e, -b - e, z0), F(a + e, b + e, z0), F(-a - e, b + e, z0)];
  const ra = F(-r, 0, z1);
  const rb = F(r, 0, z1);
  const c = F(0, 0, z0 + 0.3);
  B.quad(p[0], p[1], rb, ra, COPPER, c);
  B.quad(p[2], p[3], ra, rb, COPPER, c);
  B.tri(p[1], p[2], rb, COPPER, c);
  B.tri(p[3], p[0], ra, COPPER, c);
  B.frustum(F, 0, 0, z1 - 0.2, z1 + 0.9, 0.45, 0.35, 8, COPPER); // lantern
  B.frustum(F, 0, 0, z1 + 0.9, z1 + 1.5, 0.5, 0.0, 8, COPPER);
}

function parkStreet(scene3d, B) {
  // Main headhouse: OSM way 246776640 (an 11.6 x 5.4 m rectangle at 37 degrees).
  kiosk(B, frame(scene3d, [-71.062564, 42.356449], 37), 11.6, 5.4);
  // The smaller one by the Common entrance, same orientation.
  kiosk(B, frame(scene3d, [-71.062705, 42.356318], 37), 6.6, 4.4);
}

// Government Center's glass headhouse: a long glass hall whose roof rises toward its north end,
// cantilevered out over the entrance, on steel columns.
function governmentCenter(scene3d, B) {
  const F = frame(scene3d, [-71.059408, 42.359718], 29); // along the line of its three entrances
  const L = 30;
  const W = 13;
  const a = L / 2;
  const b = W / 2;
  const roofZ = (s) => 6 + (s + a) / L * 6.5; // 6 m at the south end to 12.5 m at the north
  B.box(F, -a, a, -b, b, 0, 0.25, '#d9d6cf'); // floor
  // Glass walls (both faces) and mullions every 3 m.
  const c = F(0, 0, 4);
  const wall = (p0, p1, z0a, z0b) => B.quad(F(...p0, 0.25), F(...p1, 0.25), F(...p1, z0b), F(...p0, z0a), GLASS, c);
  wall([-a, -b], [a, -b], roofZ(-a), roofZ(a));
  wall([a, b], [-a, b], roofZ(a), roofZ(-a));
  wall([-a, b], [-a, -b], roofZ(-a), roofZ(-a));
  wall([a, -b], [a, b], roofZ(a), roofZ(a));
  for (let s = -a; s <= a + 0.01; s += 3) {
    for (const t of [-b, b]) B.box(F, s - 0.12, s + 0.12, t - 0.12, t + 0.12, 0.25, roofZ(s), STEEL);
  }
  // Roof slab, overhanging 4 m at the north end and 1 m elsewhere.
  const o = 1;
  const n = a + 4;
  const z = (s) => roofZ(Math.min(s, a));
  B.hexa([
    F(-a - o, -b - o, z(-a) ), F(n, -b - o, z(a) + 0.9), F(n, b + o, z(a) + 0.9), F(-a - o, b + o, z(-a)),
    F(-a - o, -b - o, z(-a) + 0.7), F(n, -b - o, z(a) + 1.6), F(n, b + o, z(a) + 1.6), F(-a - o, b + o, z(-a) + 0.7),
  ], '#e8e8e4');
  B.box(F, n - 0.4, n, -b - o, b + o, 0, z(a) + 0.9, STEEL); // the prow's columns, as a frame
}

// The stations whose entrances are inside the models above.
const MODELED = (e) => (e.station === 'Park Street' && Math.hypot((e.lng + 71.06262) * 82000, (e.lat - 42.35641) * 111000) < 18)
  || (e.station === 'Government Center' && Math.hypot((e.lng + 71.05941) * 82000, (e.lat - 42.35972) * 111000) < 22);

// "T" sign: white disc with a black T on a dark square (drawn once into a canvas texture).
function tSignCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#1d2420';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(64, 64, 56, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#111111';
  g.fillRect(28, 30, 72, 16);
  g.fillRect(56, 30, 16, 68);
  return c;
}

function entrances(scene3d, B, tex) {
  const sign = tex('t-sign', tSignCanvas());
  // Each station's middle: stairs lead toward it.
  const mid = new Map();
  for (const e of underground.entrances) {
    const m = mid.get(e.station) || { lng: 0, lat: 0, n: 0 };
    m.lng += e.lng;
    m.lat += e.lat;
    m.n++;
    mid.set(e.station, m);
  }
  for (const e of underground.entrances) {
    if (MODELED(e)) continue;
    const m = mid.get(e.station);
    const dx = (m.lng / m.n - e.lng) * 82000;
    const dy = (m.lat / m.n - e.lat) * 111000;
    const bearing = Math.hypot(dx, dy) > 3 ? (Math.atan2(dx, dy) * 180) / Math.PI : 0;
    const F = frame(scene3d, [e.lng, e.lat], bearing);
    if (e.lift) {
      B.box(F, -1, 1, -1, 1, 0, 3, GLASS); // elevator: a glass box with a dark roof
      B.box(F, -1.1, 1.1, -1.1, 1.1, 3, 3.2, STEEL);
    } else {
      // Stair opening (dark) inside a low railing, open toward the station.
      B.box(F, -1.9, 1.9, -1.0, 1.0, 0, 0.04, HOLE);
      B.box(F, -1.9, 1.9, -1.08, -0.98, 0, 1.05, RAIL);
      B.box(F, -1.9, 1.9, 0.98, 1.08, 0, 1.05, RAIL);
      B.box(F, -2.0, -1.9, -1.08, 1.08, 0, 1.05, RAIL);
    }
    // Sign post at the street end, the T facing both ways along the stairs.
    const px = e.lift ? -1.4 : -2.4;
    B.box(F, px - 0.07, px + 0.07, -0.07, 0.07, 0, 3.0, RAIL);
    const s = 0.42;
    const z0 = 3.0;
    const z1 = 3.84;
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    sign.quad(F(px - 0.09, -s, z0), F(px - 0.09, s, z0), F(px - 0.09, s, z1), F(px - 0.09, -s, z1), '#ffffff', F(px + 1, 0, 3.4), uv);
    sign.quad(F(px + 0.09, s, z0), F(px + 0.09, -s, z0), F(px + 0.09, -s, z1), F(px + 0.09, s, z1), '#ffffff', F(px - 1, 0, 3.4), uv);
  }
}

export function buildStationModels(scene3d, { B, tex }) {
  parkStreet(scene3d, B);
  governmentCenter(scene3d, B);
  entrances(scene3d, B, tex);
}
