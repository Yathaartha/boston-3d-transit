// Builds src/data/underground.json from the OSM dumps (fetch-all.mjs) and a hand-made depth table.
// Depths are meters below street level to the top of rail (roads: to the road surface).
//
// 1. Every tunnel way (subway, light rail, commuter rail, busway, road, abandoned) becomes part of
//    a graph joined at shared OSM nodes.
// 2. Fixed depths: portals (where a tunnel meets a surface way: 0), stations (track beside each
//    underground platform, at that station's depth for the platform's line and level), stations
//    without mapped platforms (by MBTA station point), and a few low points under water.
// 3. Every other node: a weighted average of its neighbours plus a weak pull toward a depth for its
//    OSM layer (screened harmonic interpolation), so depth ramps smoothly along the track.
import { readFileSync, writeFileSync } from 'node:fs';
import { STATION_DEPTHS, LOW_POINTS, PLATFORM_ABOVE_RAIL } from './depths.mjs';

const D = new URL('./cache/', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'); // fetched inputs (see README)
const OUT = new URL('../../src/data/underground.json', import.meta.url);
const load = (f) => JSON.parse(readFileSync(D + f, 'utf8')).elements;
const VERBOSE = process.argv.includes('-v');

const O = [-71.0589, 42.3601];
const KX = 111320 * Math.cos((O[1] * Math.PI) / 180);
const KY = 110574;
const xy = (lng, lat) => [(lng - O[0]) * KX, (lat - O[1]) * KY];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const segDist = (p, a, b) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
};
const num = (v) => (v == null || v === '' ? null : Number(String(v).split(';')[0]));

// ---- MBTA stations -------------------------------------------------------------------------
const mbta = [];
for (const f of ['mbta-stations.json', 'mbta-silver.json']) {
  for (const s of JSON.parse(readFileSync(D + f, 'utf8')).data) {
    const a = s.attributes;
    if (f === 'mbta-stations.json' && a.location_type !== 1) continue;
    if (f === 'mbta-silver.json' && !STATION_DEPTHS[a.name]) continue; // Transitway stations only
    if (mbta.some((m) => m.name === a.name)) continue;
    mbta.push({ name: a.name, p: xy(a.longitude, a.latitude), lng: a.longitude, lat: a.latitude });
  }
}

// ---- Classify ways -------------------------------------------------------------------------
const railEls = load('rail.json');
const roadEls = load('roads.json');
const stationEls = load('stations.json');

const lineOfName = (name = '', railway) => {
  if (/Red Line|Alewife Yard/.test(name)) return 'Red';
  if (/Orange/.test(name)) return 'Orange';
  if (/Blue|Bowdoin/.test(name)) return 'Blue';
  if (/Green|Brattle|Kenmore|Turnback|Arlington|Prudential|Wigglesworth/.test(name) || railway === 'light_rail') return 'Green';
  return null;
};

const ways = []; // { id, kind, line, cls, name, cut, layer, nodes: [id], pts: [[x, y]], ll: [[lng, lat]] }
const surfaceRailNodes = new Set(); // nodes of surface subway / light rail ways (portal test)
for (const e of railEls) {
  if (e.type !== 'way') continue;
  const t = e.tags || {};
  if (t.tunnel === 'building_passage' || t.tunnel === 'no') {
    if (t.railway === 'subway' || t.railway === 'light_rail') for (const n of e.nodes) surfaceRailNodes.add(n);
    continue;
  }
  const layer = num(t.layer) ?? 0;
  const tunnel = !!t.tunnel;
  const metro = t.railway === 'subway' || t.railway === 'light_rail';
  if (!tunnel && !(metro && layer < 0)) {
    if (metro) for (const n of e.nodes) surfaceRailNodes.add(n);
    continue;
  }
  const kind = metro ? 'metro' : t.railway === 'rail' ? 'rail' : 'old';
  ways.push({
    id: e.id, kind, line: kind === 'metro' ? lineOfName(t.name, t.railway) : kind === 'rail' ? 'CR' : null,
    cls: t.railway, name: t.name || null, cut: !tunnel, layer, service: t.service || null,
    nodes: e.nodes, ll: e.geometry.map((g) => [g.lon, g.lat]), pts: e.geometry.map((g) => xy(g.lon, g.lat)),
  });
}
for (const e of roadEls) {
  if (e.type !== 'way') continue;
  const t = e.tags || {};
  if (t.tunnel !== 'yes') continue;
  const layer = num(t.layer) ?? -1;
  const bus = t.highway === 'busway';
  if (t.highway === 'abandoned') continue;
  ways.push({
    id: e.id, kind: bus ? 'busway' : 'road', line: bus ? (/Harvard/.test(t.name) ? 'Bus' : 'Silver') : null,
    cls: t.highway, name: t.name || t.ref || null, cut: false, layer, oneway: t.oneway === 'yes' || /motorway/.test(t.highway),
    nodes: e.nodes, ll: e.geometry.map((g) => [g.lon, g.lat]), pts: e.geometry.map((g) => xy(g.lon, g.lat)),
  });
}

// ---- Graph ---------------------------------------------------------------------------------
// One graph per family (metro, rail, busway, road, old): they never share depths.
const family = (w) => (w.kind === 'busway' ? 'road' : w.kind);
const nodes = new Map(); // `${family}:${osmId}` -> { p, ll, nbrs: [[key, len]], ways: Set, fixed, depth, target }
const keyOf = (w, n) => `${family(w)}:${n}`;
// Extra points every STEP meters along long segments (OSM draws a straight tunnel as two nodes),
// so depth can change along it. Their ids are negative and unique per way.
const STEP = 15;
let fakeId = -1;
for (const w of ways) {
  const nodesOut = [w.nodes[0]];
  const ptsOut = [w.pts[0]];
  const llOut = [w.ll[0]];
  for (let i = 1; i < w.pts.length; i++) {
    const a = w.pts[i - 1];
    const b = w.pts[i];
    const n = Math.floor(dist(a, b) / STEP);
    for (let j = 1; j <= n; j++) {
      const t = j / (n + 1);
      nodesOut.push(fakeId--);
      ptsOut.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      llOut.push([w.ll[i - 1][0] + (w.ll[i][0] - w.ll[i - 1][0]) * t, w.ll[i - 1][1] + (w.ll[i][1] - w.ll[i - 1][1]) * t]);
    }
    nodesOut.push(w.nodes[i]);
    ptsOut.push(b);
    llOut.push(w.ll[i]);
  }
  w.nodes = nodesOut;
  w.pts = ptsOut;
  w.ll = llOut;
}
for (const w of ways) {
  w.keys = w.nodes.map((n) => keyOf(w, n));
  w.keys.forEach((k, i) => {
    let n = nodes.get(k);
    if (!n) nodes.set(k, (n = { k, osm: w.nodes[i], p: w.pts[i], ll: w.ll[i], nbrs: [], ways: new Set(), fixed: null, target: 0, tw: 0 }));
    n.ways.add(w);
    if (i > 0) {
      const a = nodes.get(w.keys[i - 1]);
      const L = Math.max(0.5, dist(a.p, n.p));
      a.nbrs.push([k, L]);
      n.nbrs.push([w.keys[i - 1], L]);
    }
  });
}

// Unnamed metro ways (yard leads, crossovers): the line of the nearest named way through the graph.
for (let pass = 0; pass < 20; pass++) {
  let changed = false;
  for (const w of ways) {
    if (w.kind !== 'metro' || w.line) continue;
    for (const k of w.keys) {
      for (const o of nodes.get(k).ways) {
        if (o.line && o !== w) {
          w.line = o.line;
          changed = true;
          break;
        }
      }
      if (w.line) break;
    }
  }
  if (!changed) break;
}

// Layer -> resting depth (where nothing else decides).
const restDepth = (w) => {
  const L = Math.max(1, -w.layer || 1);
  if (w.cut) return 4;
  if (w.kind === 'road') return [0, 8, 16, 25, 30][Math.min(4, L)];
  // Harvard's bus tunnel: two stacked levels the whole way (northbound on top).
  if (w.kind === 'busway') return /Upper Busway/.test(w.name) ? 4.5 : /Lower Busway/.test(w.name) ? 8.5 : 6;
  if (w.kind === 'old') return 5;
  if (w.kind === 'rail') return 5;
  return [0, 7, 10, 13, 16][Math.min(4, L)];
};
for (const w of ways) {
  for (const k of w.keys) {
    const n = nodes.get(k);
    n.target += restDepth(w);
    n.tw += 1;
  }
}
for (const n of nodes.values()) n.target /= n.tw;

const fix = (n, depth, why) => {
  if (n.fixed && n.fixed.why === 'portal') return;
  n.fixed = { depth, why };
};

// Portals: a metro tunnel node shared with a surface metro way; for other families, open ends.
let portals = 0;
for (const n of nodes.values()) {
  const fam = n.k.split(':')[0];
  if (fam === 'metro') {
    if (surfaceRailNodes.has(n.osm)) {
      n.fixed = { depth: 0, why: 'portal' };
      portals++;
    }
  } else if (fam !== 'old' && n.nbrs.length === 1) {
    n.fixed = { depth: 0, why: 'portal' };
    portals++;
  }
}

// ---- Stations and platforms ----------------------------------------------------------------
const nearestStation = (p, maxD = 350) => {
  let best = null;
  let bd = maxD;
  for (const s of mbta) {
    const d = dist(s.p, p);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
};
const centroid = (pts) => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
const distToPoly = (p, pts) => {
  let d = Infinity;
  for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i - 1], pts[i]));
  return d;
};

const platforms = [];
for (const e of stationEls) {
  const t = e.tags || {};
  if (e.type !== 'way' || !(t.railway === 'platform' || t.public_transport === 'platform')) continue;
  const level = num(t.level);
  const layer = num(t.layer);
  if (!(level < 0 || layer < 0 || t.location === 'underground' || t.tunnel)) continue;
  const pts = e.geometry.map((g) => xy(g.lon, g.lat));
  platforms.push({ id: e.id, name: t.name || null, level, layer, area: t.area === 'yes' || e.nodes[0] === e.nodes[e.nodes.length - 1], pts, ll: e.geometry.map((g) => [g.lon, g.lat]), c: centroid(pts) });
}

const busNamed = (name) => ways.filter((w) => w.kind === 'busway' && name && name.replace(/ - /, ' ') === w.name);
for (const pf of platforms) {
  // The station: named at the start of the platform's name ("State", "Harvard (Alewife)"), else
  // the nearest.
  const byName = pf.name && mbta.filter((s) => pf.name.startsWith(s.name)).sort((a, b) => b.name.length - a.name.length)[0];
  pf.station = (byName && dist(byName.p, pf.c) < 600 ? byName : nearestStation(pf.c))?.name || null;
  // The family of tracks beside it: the nearest, preferring ways on the platform's OSM layer.
  const busways = pf.name && /Busway/.test(pf.name) ? busNamed(pf.name) : [];
  const cands = busways.length ? busways : ways.filter((w) => (w.kind === 'metro' || w.kind === 'rail' || w.kind === 'busway') && !w.cut);
  let best = null;
  for (const w of cands) {
    const layerPenalty = pf.layer != null && w.layer && pf.layer <= -2 ? 6 * Math.abs(pf.layer - w.layer) : 0;
    for (let i = 1; i < w.pts.length; i++) {
      const d = Math.min(distToPoly(w.pts[i], pf.pts), segDist(pf.c, w.pts[i - 1], w.pts[i]) - 1) + layerPenalty;
      if (!best || d < best.d) best = { w, d };
    }
  }
  pf.line = best && best.d < 25 ? best.w.line : null;
  pf.kind = best?.w.kind;
}

// Depth of a platform's track: the station table, by line; [upper, lower] for stacked platforms
// (ranked by OSM level, then layer).
for (const pf of platforms) {
  const row = STATION_DEPTHS[pf.station]?.[pf.line];
  if (Array.isArray(row)) {
    const same = platforms.filter((o) => o.station === pf.station && o.line === pf.line);
    const rank = (o) => (o.level ?? o.layer ?? -1) * 10 + (o.layer ?? 0);
    const levels = [...new Set(same.map(rank))].sort((a, b) => b - a);
    pf.depth = row[Math.min(row.length - 1, levels.indexOf(rank(pf)))];
  } else if (row != null) {
    pf.depth = row;
  } else {
    pf.depth = null;
  }
}

// Fix the track beside each platform: nodes of the nearest way(s) of its line within reach of the
// platform outline (stacked tracks: only the nearer one).
const fixedBy = new Map();
for (const pf of platforms) {
  if (pf.depth == null || !pf.line) continue;
  const fam = pf.kind === 'busway' ? 'road' : pf.kind;
  const near = [];
  for (const w of ways) {
    if (w.line !== pf.line || family(w) !== fam || w.cut) continue;
    if (pf.name && /Busway/.test(pf.name) && !busNamed(pf.name).includes(w)) continue;
    w.pts.forEach((p, i) => {
      const d = pf.area ? (insidePoly(p, pf.pts) ? 0 : distToPoly(p, pf.pts)) : distToPoly(p, pf.pts);
      near.push({ k: w.keys[i], d, w });
    });
  }
  // Along the platform: project onto its long axis and keep nodes within its length (+10m).
  const axis = longAxis(pf.pts);
  const alongOk = (p) => {
    const s = (p[0] - axis.c[0]) * axis.u[0] + (p[1] - axis.c[1]) * axis.u[1];
    return Math.abs(s) <= axis.half + 10;
  };
  const inReach = near.filter((n) => n.d < 9 && alongOk(nodes.get(n.k).p));
  if (!inReach.length) continue;
  // Per way: its mean distance; keep ways within 1.5m of the nearest (island platforms: both).
  const per = new Map();
  for (const n of inReach) {
    const a = per.get(n.w) || { s: 0, c: 0 };
    a.s += n.d;
    a.c++;
    per.set(n.w, a);
  }
  const mean = [...per].map(([w, a]) => [w, a.s / a.c]).sort((a, b) => a[1] - b[1]);
  let keep = new Set(mean.filter(([, m]) => m <= mean[0][1] + 1.5).map(([w]) => w));
  // "Harvard (Alewife)": the track toward Alewife. Stacked platforms are drawn on top of each
  // other in OSM, so distance can't tell their tracks apart; the direction of travel can (OSM
  // draws each one-direction track in its direction of travel).
  const dest = pf.name?.match(/\(([^)]+)\)/)?.[1].split('/')[0].trim();
  const destSt = dest && mbta.find((s) => s.name === dest);
  if (destSt) {
    const toward = [...per.keys()].filter((w) => {
      const ks = inReach.filter((n) => n.w === w).map((n) => nodes.get(n.k).p);
      const i0 = w.pts.indexOf(w.pts.find((p) => ks.includes(p)));
      const a = w.pts[Math.max(0, i0 - 1)];
      const b = w.pts[Math.min(w.pts.length - 1, i0 + ks.length)];
      return (b[0] - a[0]) * (destSt.p[0] - pf.c[0]) + (b[1] - a[1]) * (destSt.p[1] - pf.c[1]) > 0;
    });
    if (toward.length && toward.length < per.size) keep = new Set(toward);
  }
  let count = 0;
  for (const n of inReach) {
    if (!keep.has(n.w)) continue;
    fix(nodes.get(n.k), pf.depth, `platform ${pf.station} ${pf.line}`);
    count++;
  }
  fixedBy.set(pf, { ways: [...keep].map((w) => w.id), count, mean: mean.map(([w, m]) => `${w.id}:${m.toFixed(1)}`) });
}

function insidePoly(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function longAxis(pts) {
  const c = centroid(pts);
  let best = { half: 0, u: [1, 0] };
  for (let a = 0; a < 180; a += 2) {
    const u = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      const s = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1];
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    if ((hi - lo) / 2 > best.half) best = { half: (hi - lo) / 2, u, c: [c[0] + u[0] * (hi + lo) / 2, c[1] + u[1] * (hi + lo) / 2] };
  }
  best.c ||= c;
  return best;
}

// Stations in the table whose line has no mapped platform: fix that line's tunnel nodes near the
// station point (within 70m of the nearest one).
const stationFixes = [];
for (const [name, row] of Object.entries(STATION_DEPTHS)) {
  const st = mbta.find((s) => s.name === name);
  if (!st) {
    console.warn('no MBTA station named', name);
    continue;
  }
  for (const [line, v] of Object.entries(row)) {
    if (platforms.some((pf) => pf.station === name && pf.line === line && fixedBy.has(pf))) continue;
    const depth = Array.isArray(v) ? (v[0] + v[1]) / 2 : v;
    const cand = [...nodes.values()].filter((n) => [...n.ways].some((w) => w.line === line && !w.cut && w.kind !== 'old'));
    let nearest = Infinity;
    for (const n of cand) nearest = Math.min(nearest, dist(n.p, st.p));
    if (nearest > 220) {
      stationFixes.push(`${name} ${line}: no tunnel within 220m (${nearest.toFixed(0)})`);
      continue;
    }
    const near = cand.filter((n) => dist(n.p, st.p) < nearest + 70);
    for (const n of near) fix(n, depth, `station ${name} ${line}`);
    stationFixes.push(`${name} ${line}: ${near.length} nodes @${depth} (nearest ${nearest.toFixed(0)}m)`);
  }
}

// Low points under water.
for (const lp of LOW_POINTS) {
  const p = xy(lp.lng, lp.lat);
  let hit = 0;
  for (const n of nodes.values()) {
    if (n.fixed?.why === 'portal') continue;
    if (![...n.ways].some((w) => lp.match(w))) continue;
    if (dist(n.p, p) < lp.r) {
      fix(n, lp.depth, `low ${lp.name}`);
      hit++;
    }
  }
  if (!hit) console.warn('low point matched nothing:', lp.name);
  else if (VERBOSE) console.log('low', lp.name, hit);
}

// ---- Solve ---------------------------------------------------------------------------------
// Pull per meter of track toward the resting depth: ramps reach it within ~150-250m of a portal.
const PULL = { metro: 0.00012, rail: 0.0004, road: 0.0006, old: 0.01 };
for (const n of nodes.values()) n.depth = n.fixed ? n.fixed.depth : n.target;
for (let it = 0; it < 6000; it++) {
  let delta = 0;
  for (const n of nodes.values()) {
    if (n.fixed) continue;
    const lam = PULL[n.k.split(':')[0]];
    let s = lam * n.target;
    let wsum = lam;
    for (const [k, L] of n.nbrs) {
      const w = 1 / L;
      s += w * nodes.get(k).depth;
      wsum += w;
    }
    const d = s / wsum;
    delta = Math.max(delta, Math.abs(d - n.depth));
    n.depth = d;
  }
  if (delta < 1e-4) break;
}

// Short road tunnels (underpasses) have a portal at each end and nothing in between, so the
// solve leaves them at street level. OSM tags only the covered part, whose ends already sit a
// ramp down: floor the depth at a 10% ramp from the nearest portal, up to the resting depth.
{
  const far = new Map();
  const queue = [];
  for (const n of nodes.values()) {
    if (n.fixed?.why === 'portal' && n.k.startsWith('road')) {
      far.set(n.k, 0);
      queue.push(n);
    }
  }
  while (queue.length) {
    queue.sort((a, b) => far.get(b.k) - far.get(a.k));
    const n = queue.pop();
    for (const [k, L] of n.nbrs) {
      const d = far.get(n.k) + L;
      if (d < (far.get(k) ?? Infinity)) {
        far.set(k, d);
        queue.push(nodes.get(k));
      }
    }
  }
  let floored = 0;
  for (const n of nodes.values()) {
    if (n.fixed || !n.k.startsWith('road') || !far.has(n.k)) continue;
    const floor = Math.min(n.target, 0.5 + 0.1 * far.get(n.k));
    if (floor > n.depth) {
      n.depth = floor;
      floored++;
    }
  }
  if (VERBOSE) console.log('road ramp floors', floored);
}

// ---- Indoor spaces, entrances ---------------------------------------------------------------
// A station's depth by OSM level: platforms give (level -> floor depth), level 0 is the street.
// Busways and rail number their levels separately (Harvard's upper busway and outbound Red Line
// platform are both "level -1"), so each family has its own scale: `${station}|bus` / `|rail`.
const famOf = (pf) => (pf.line === 'Bus' || pf.line === 'Silver' ? 'bus' : 'rail');
const levelDepth = new Map(); // key -> [[level, depth]] sorted
for (const pf of platforms) {
  if (pf.depth == null || pf.level == null || !pf.station) continue;
  const key = `${pf.station}|${famOf(pf)}`;
  const arr = levelDepth.get(key) || [[0, 0]];
  const floor = pf.depth - (PLATFORM_ABOVE_RAIL[pf.line] ?? 1);
  const ex = arr.find((a) => a[0] === pf.level);
  if (ex) ex[1] = Math.min(ex[1], floor);
  else arr.push([pf.level, floor]);
  levelDepth.set(key, arr.sort((a, b) => b[0] - a[0]));
}
const depthOfLevel = (key, level) => {
  const arr = levelDepth.get(key) || levelDepth.get(key.replace('|bus', '|rail')) || levelDepth.get(key.replace('|rail', '|bus'));
  if (!arr || arr.length < 2) return level < 0 ? -level * 4.5 : 0; // ~4.5m per level
  for (let i = 1; i < arr.length; i++) {
    const [l0, d0] = arr[i - 1];
    const [l1, d1] = arr[i];
    if (level >= l1) return d0 + ((d1 - d0) * (l0 - level)) / (l0 - l1);
  }
  const [l0, d0] = arr[arr.length - 2];
  const [l1, d1] = arr[arr.length - 1];
  return d1 + ((d1 - d0) * (l1 - level)) / (l0 - l1);
};

const indoor = [];
for (const e of stationEls) {
  const t = e.tags || {};
  if (e.type !== 'way' || !t.indoor || t.indoor === 'level' || !t.level) continue;
  const levels = String(t.level).split(';').map(Number).filter((v) => !Number.isNaN(v));
  if (!levels.length || Math.max(...levels) > 0) continue;
  const pts = e.geometry.map((g) => xy(g.lon, g.lat));
  const c = centroid(pts);
  const st = nearestStation(c, 300);
  if (!st) continue;
  // Bus or rail space: the family of the station's nearest platform.
  let near = null;
  for (const pf of platforms) {
    if (pf.station !== st.name || pf.depth == null) continue;
    const d = pf.area && insidePoly(c, pf.pts) ? 0 : distToPoly(c, pf.pts);
    if (!near || d < near.d) near = { d, pf };
  }
  const key = `${st.name}|${near ? famOf(near.pf) : 'rail'}`;
  const depths = levels.map((l) => depthOfLevel(key, l));
  indoor.push({
    kind: t.indoor, stairs: t.stairs === 'yes' || levels.length > 1, station: st.name,
    top: Math.min(...depths), bottom: Math.max(...depths),
    ring: e.geometry.map((g) => [+g.lon.toFixed(6), +g.lat.toFixed(6)]),
  });
}

const entrances = [];
for (const e of stationEls) {
  const t = e.tags || {};
  if (e.type !== 'node' || t.railway !== 'subway_entrance') continue;
  const p = xy(e.lon, e.lat);
  const st = nearestStation(p, 260);
  if (!st) continue;
  // Down to the nearest underground floor of the station (its lobby or mezzanine if mapped,
  // else its shallowest platform).
  let floor = null;
  for (const s of indoor) {
    if (s.station !== st.name || s.top < 1) continue;
    const d = distToPoly(p, s.ring.map(([a, b]) => xy(a, b)));
    if (d < 60 && (!floor || d < floor.d - 5 || (d < floor.d + 5 && s.top < floor.top))) floor = { d, top: s.top };
  }
  const plat = platforms.filter((pf) => pf.station === st.name && pf.depth != null).map((pf) => pf.depth - (PLATFORM_ABOVE_RAIL[pf.line] ?? 1));
  const depth = floor ? floor.top : plat.length ? Math.max(3, Math.min(...plat) - 2.5) : STATION_DEPTHS[st.name] ? 4 : null;
  if (depth == null) continue;
  entrances.push({ lng: +e.lon.toFixed(6), lat: +e.lat.toFixed(6), name: t.name || null, station: st.name, depth: +depth.toFixed(1), lift: t.highway === 'elevator' || /Elevator/i.test(t.name || '') });
}

// ---- Output ---------------------------------------------------------------------------------
const r1 = (v) => Math.round(v * 10) / 10;
const simplify = (coords, tol) => {
  // Douglas-Peucker on [x, y, d] (local meters), keeping depth changes too.
  if (coords.length < 3) return coords;
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = 0;
    let mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.max(segDist(coords[i], coords[a], coords[b]), Math.abs(coords[i][2] - (coords[a][2] + (coords[b][2] - coords[a][2]) * ((i - a) / (b - a)))) * 0.5);
      if (d > md) {
        md = d;
        mi = i;
      }
    }
    if (md > tol) {
      keep[mi] = 1;
      stack.push([a, mi], [mi, b]);
    }
  }
  return coords.filter((_, i) => keep[i]);
};
const tunnels = ways.map((w) => {
  const raw = w.keys.map((k, i) => [w.pts[i][0], w.pts[i][1], nodes.get(k).depth, i]);
  const kept = simplify(raw, 0.4);
  return {
    id: w.id, kind: w.kind, line: w.line, cls: w.cls, name: w.name, cut: w.cut || undefined, oneway: w.oneway || undefined,
    service: w.service || undefined,
    coords: kept.map(([, , d, i]) => [+w.ll[i][0].toFixed(6), +w.ll[i][1].toFixed(6), r1(d)]),
  };
});
const outPlatforms = platforms.filter((pf) => pf.depth != null || pf.line).map((pf) => ({
  station: pf.station, name: pf.name, line: pf.line, kind: pf.kind, level: pf.level, area: pf.area,
  depth: r1(pf.depth ?? nodes.get(nearestNodeKey(pf.c, pf.line))?.depth ?? 6),
  ring: pf.ll.map(([a, b]) => [+a.toFixed(6), +b.toFixed(6)]),
}));
function nearestNodeKey(p, line) {
  let best = null;
  let bd = 40;
  for (const n of nodes.values()) {
    if (![...n.ways].some((w) => w.line === line)) continue;
    const d = dist(n.p, p);
    if (d < bd) {
      bd = d;
      best = n.k;
    }
  }
  return best;
}
const out = { generated: new Date().toISOString().slice(0, 10), tunnels, platforms: outPlatforms, indoor, entrances };
writeFileSync(OUT, JSON.stringify(out));

// ---- Report --------------------------------------------------------------------------------
const byKind = {};
for (const w of ways) byKind[`${w.kind}/${w.line}`] = (byKind[`${w.kind}/${w.line}`] || 0) + 1;
console.log('ways', ways.length, JSON.stringify(byKind), 'portals', portals, 'platforms', platforms.length, 'indoor', indoor.length, 'entrances', entrances.length);
console.log('size', (JSON.stringify(out).length / 1024).toFixed(0) + 'KB', 'points', tunnels.reduce((a, t) => a + t.coords.length, 0));
if (VERBOSE) {
  for (const pf of platforms) console.log('pf', pf.station, '|', pf.name, 'L', pf.line, 'lvl', pf.level, 'lay', pf.layer, 'depth', pf.depth, JSON.stringify(fixedBy.get(pf) || null));
  for (const s of stationFixes) console.log('st', s);
}
const probe = process.argv.find((a) => a.startsWith('--probe='));
if (probe) {
  const [lng, lat, r] = probe.slice(8).split(',').map(Number);
  const p = xy(lng, lat);
  for (const w of ways) {
    const ds = w.keys.map((k) => nodes.get(k)).filter((n) => dist(n.p, p) < r);
    if (ds.length) console.log('probe', w.id, w.kind, w.line, w.name, w.layer, ds.map((n) => `${n.depth.toFixed(1)}${n.fixed ? '*' : ''}`).join(' '));
  }
}
