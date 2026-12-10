// Per-vehicle motion: snap each GPS fix to its route's track and glide along the track
// (by distance) between fixes, so trains follow curves instead of cutting corners.
// Vehicles that can't be matched to a track fall back to a straight-line glide.
//
// Between fixes a vehicle coasts on at its measured speed toward the platform it is heading to
// (the feed's stopId), easing to a stop there, and holds while the feed says it is stopped at a
// station. In tunnels (no GPS, reports come late and in jumps) trains so keep moving smoothly
// instead of stalling at the last fix and jumping when the next one arrives.
import { snapToTrack, pointAt } from './track';

const SNAP_MAX_M = 120; // farther than this from every track = "off track"
const SNAP_MAX_FERRY_M = 450;
const SNAP_MAX_BUS_M = 60; // bus shapes follow the street closely; farther off is a detour (pickStreet) // boats cut corners and detour around other boats
const COAST_FREE_M = 120; // coasting without a known next stop: at most this far
const COAST_GOAL_M = 3000; // a next stop farther ahead than this is not trusted
const COAST_MAX_MS = 120000; // and never for longer than this
const MIN_SPEED = 2; // m/s: slower than this between two fixes is waiting, not running
const MAX_SPEED = 35; // m/s (Commuter Rail tops out around 30)
// Until a vehicle's own speed is measured: a typical running speed (m/s) for its line. Buses get
// none: they stop at lights, and report often enough anyway.
const TYPICAL_SPEED = { Red: 11, Orange: 10, Blue: 10, Green: 6, CR: 16, Silver: 0, Ferry: 8, Bus: 0 };
const WRONG_DIRECTION_PENALTY_M = 60; // prefer the shape that runs the vehicle's direction
const KEEP_TRACK_SLACK_M = 25; // don't hop between overlapping shapes (e.g. Red trunk) on noise
const TRIP_BONUS_M = 15; // a trip's own shape wins over a route shape running alongside it
const BACKTRACK_HOLD_M = 250; // small backward jumps are GPS jitter: hold position instead
const TELEPORT_M = 3000; // bigger jumps than this snap instantly instead of gliding
const MIN_GLIDE_MS = 1500;
const MAX_GLIDE_MS = 15000;
// A rail vehicle whose fix lands off every track (GPS in a tunnel or a station shed) stays on the
// track it was on if the fix is within this; buses only for a couple of fixes (then it is a detour).
const HOLD_OFF_RAIL_M = 800;
const HOLD_OFF_BUS_M = 400;
const HOLD_OFF_BUS_FIXES = 2;
const RAIL = new Set(['Red', 'Orange', 'Blue', 'Green', 'CR']);
// Glides never run faster than this (m/s): a longer catch-up is a jump, drawn instantly.
const GLIDE_MAX_SPEED = { Bus: 22, Silver: 22, Ferry: 18 };
const GLIDE_MAX_SPEED_RAIL = 35;
// Streets: a bus off its own route (a shuttle, a detour) rides any bus route shape running along
// its street in its direction, within this, so it still follows streets.
const STREET_SNAP_M = 35;
const STREET_CELL_M = 200;
const STREET_MIN_COS = 0.75; // the street runs within ~40 degrees of the bus's heading
const STREET_GROUPS = new Set(['Bus', 'Silver']);
const STALE_MS = 90000; // no update for this long: draw faded (common in tunnels)
const CAR_GAP_M = 1;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class VehicleMotion {
  constructor(proj) {
    this.proj = proj;
    this.tracks = new Map(); // routeId -> track[]
    this.states = new Map(); // vehicle id -> state
    this.stops = new Map(); // stopId -> [lng, lat] (platforms, piers)
    this.tripTracks = new Map(); // tripId -> track: the exact shape a vehicle's trip runs
    this.streetGrid = null; // cell -> street tracks (built lazily from tracks marked street)
    this.timeScale = 1; // replay: feed seconds per real second
    this.clock = () => Date.now(); // the feed's "now" (replay: the replayed time)
  }

  // Platform positions, for coasting toward the next stop.
  setStops(stops) {
    this.stops = stops;
  }

  // The shape of one trip (a route variant, a shuttle), from fetchTripShapes. Re-matches the
  // vehicles running it on their next update.
  setTripTrack(tripId, track) {
    this.tripTracks.set(tripId, track);
    for (const s of this.states.values()) if (s.meta.tripId === tripId) s.rawKey = null;
  }

  // Vehicles drawn off every track that have a trip: their trip's shape may put them back on.
  offRouteTrips() {
    const out = [];
    for (const s of this.states.values()) {
      const v = s.meta;
      // Only once its route's shapes are in (before that every vehicle is off-route).
      const routeIn = this.tracks.has(v.routeId) || v.routeId?.startsWith('Shuttle');
      if (s.mode === 'free' && routeIn && v.tripId && !this.tripTracks.has(v.tripId) && v.group !== 'Ferry') out.push(v.tripId);
    }
    return out;
  }

  setTracks(routeId, tracks) {
    this.tracks.set(routeId, tracks);
    if (tracks.some((t) => t.street)) this.streetGrid = null;
    // Force every vehicle on this route to be re-matched on the next update.
    for (const s of this.states.values()) if (s.meta.routeId === routeId) s.rawKey = null;
  }

  update(vehicles, now) {
    const next = new Map();
    for (const v of vehicles) {
      const prev = this.states.get(v.id);
      const key = `${v.lng},${v.lat}`;

      if (prev) this.noteInterval(prev, v, now);
      if (prev && prev.rawKey === key) {
        // Arrived (same position, now stopped at a station): freeze where it is drawn.
        if (v.status === 'STOPPED_AT' && prev.meta.status !== 'STOPPED_AT' && prev.mode === 'track') {
          prev.fromDist = prev.toDist = trackDist(prev, now, this.timeScale);
          prev.dur = 0;
          prev.coast = null;
        }
        prev.meta = v;
        next.set(v.id, prev);
        continue;
      }
      next.set(v.id, this.newFix(prev, v, key, now));
    }
    this.states = next;
  }

  // How often this vehicle reports, from server timestamps. Sets how long each glide lasts,
  // so a train keeps moving at roughly constant speed instead of stop-start at every fix.
  noteInterval(s, v, now) {
    const ms = v.updatedMs;
    if (ms && s.updatedMs && ms > s.updatedMs) {
      const gap = ms - s.updatedMs;
      s.interval = s.interval ? s.interval * 0.6 + gap * 0.4 : gap;
    } else if (!ms && s.rawKey !== `${v.lng},${v.lat}`) {
      const gap = now - s.lastFixAt;
      s.interval = s.interval ? s.interval * 0.6 + gap * 0.4 : gap;
    }
    if (ms) s.updatedMs = ms;
  }

  newFix(prev, v, key, now) {
    const [x, y] = this.proj.toXY(v.lng, v.lat);
    const s = {
      meta: v,
      rawKey: key,
      lastFixAt: now,
      updatedMs: v.updatedMs || prev?.updatedMs || 0,
      interval: prev?.interval || 0,
      t0: now,
      dur: prev ? clamp(prev.interval || MIN_GLIDE_MS, MIN_GLIDE_MS, MAX_GLIDE_MS) / this.timeScale : 0,
      speed: prev?.speed || 0, // m/s along the track, from the last fixes
    };

    let pick = this.pickTrack(v, x, y, prev);
    s.offFixes = 0;
    if (!pick && prev?.mode === 'track') {
      // Off every track: a GPS glitch keeps it where it was on its track, holding still.
      const rail = RAIL.has(v.group);
      const sn = snapToTrack(prev.track, x, y, rail ? HOLD_OFF_RAIL_M : HOLD_OFF_BUS_M);
      const fixes = (prev.offFixes || 0) + 1;
      if (sn.offset <= (rail ? HOLD_OFF_RAIL_M : HOLD_OFF_BUS_M) && (rail || fixes <= HOLD_OFF_BUS_FIXES)) {
        const here = trackDist(prev, now, this.timeScale);
        Object.assign(s, { mode: 'track', track: prev.track, sign: prev.sign, fromDist: here, toDist: here, fixDist: prev.fixDist, coast: null, offFixes: fixes, dur: 0 });
        return s;
      }
    }
    if (pick) {
      s.mode = 'track';
      s.track = pick.track;
      s.sign = pick.sign; // +1: vehicle travels toward increasing distance
      let from = pick.dist;
      if (prev) {
        if (prev.mode === 'track' && prev.track === pick.track) {
          from = trackDist(prev, now, this.timeScale);
        } else {
          const here = this.sample1(prev, now);
          const [cx, cy] = this.proj.toXY(here.lng, here.lat);
          const sn = snapToTrack(pick.track, cx, cy);
          if (sn.offset < SNAP_MAX_M) from = sn.dist;
        }
      }
      let to = pick.dist;
      const forward = (to - from) * s.sign;
      let held = false;
      if (forward < 0 && forward > -BACKTRACK_HOLD_M) {
        to = from; // jitter, or the drawn train coasted past the real one: wait for it
        held = true;
      } else if (forward <= -BACKTRACK_HOLD_M || forward > TELEPORT_M) from = to; // jump
      s.fromDist = from;
      s.toDist = to;
      // Never faster than the vehicle could go: catching up further than that is a jump.
      const cap = GLIDE_MAX_SPEED[v.group] || GLIDE_MAX_SPEED_RAIL;
      const gap = Math.abs(to - from);
      if (prev && gap > 0) {
        const need = (gap / cap) * 1000;
        if (need > MAX_GLIDE_MS * 2) s.fromDist = from = to; // too far behind: jump
        else if (need > s.dur * this.timeScale) s.dur = need / this.timeScale;
      }
      // Speed: how far the reported position moved along the track since the last fix.
      if (prev?.mode === 'track' && prev.track === pick.track && prev.fixDist != null) {
        const ms = v.updatedMs && prev.updatedMs && v.updatedMs > prev.updatedMs ? v.updatedMs - prev.updatedMs : now - prev.lastFixAt;
        const moved = (pick.dist - prev.fixDist) * s.sign;
        const sp = ms > 0 ? (moved / ms) * 1000 : 0;
        if (sp >= MIN_SPEED && sp <= MAX_SPEED) s.speed = s.speed ? s.speed * 0.5 + sp * 0.5 : sp;
      }
      s.fixDist = pick.dist;
      s.coast = held ? null : this.coastFor(s, v, to);
    } else {
      s.mode = 'free';
      s.to = [v.lng, v.lat];
      if (prev) {
        const here = this.sample1(prev, now);
        s.from = [here.lng, here.lat];
        s.heading = here.heading;
      } else {
        s.from = s.to;
        s.heading = 0;
      }
      // Face the way it is moving (a heading from an old fix or a missing bearing looked like
      // driving sideways); standing still, its reported bearing.
      const [fx, fy] = this.proj.toXY(s.from[0], s.from[1]);
      if (Math.hypot(x - fx, y - fy) > 3) s.heading = Math.atan2(y - fy, x - fx);
      else if (v.bearing != null) s.heading = (90 - v.bearing) * (Math.PI / 180);
    }
    return s;
  }

  // How far a vehicle may coast past toDist once its glide ends: up to its next stop (eased in), or
  // a short way if the stop is unknown. null: hold still (stopped at a station, no speed yet).
  coastFor(s, v, to) {
    const speed = s.speed || TYPICAL_SPEED[v.group] || 0;
    if (this.noCoast || !speed || v.status === 'STOPPED_AT') return null; // noCoast: dev A/B
    let max = COAST_FREE_M;
    const p = v.stopId && this.stops.get(v.stopId);
    if (p) {
      const t = s.track;
      t.stopDist ||= new Map(); // stopId -> distance along this track (or null if off it)
      let d = t.stopDist.get(v.stopId);
      if (d === undefined) {
        const [x, y] = this.proj.toXY(p[0], p[1]);
        const sn = snapToTrack(t, x, y, 300);
        d = sn.offset <= 300 ? sn.dist : null;
        t.stopDist.set(v.stopId, d);
      }
      if (d != null) {
        const ahead = (d - to) * s.sign;
        if (ahead >= 0 && ahead < COAST_GOAL_M) max = ahead;
      }
    }
    return max > 0.5 ? { max, speed } : null;
  }

  pickTrack(v, x, y, prev) {
    const routeTracks = this.tracks.get(v.routeId) || [];
    const trip = v.tripId && this.tripTracks.get(v.tripId);
    // The trip's own shape first (it is exactly where this vehicle runs), then the route's.
    const tracks = trip ? [trip, ...routeTracks] : routeTracks;
    if (!tracks.length) return STREET_GROUPS.has(v.group) ? this.pickStreet(v, x, y, prev) : null;
    const snapMax = v.group === 'Ferry' ? SNAP_MAX_FERRY_M : STREET_GROUPS.has(v.group) ? SNAP_MAX_BUS_M : SNAP_MAX_M;

    // A track farther than this can't win against one within snapMax (even one running the
    // wrong way), so its search may stop early.
    const limit = snapMax + WRONG_DIRECTION_PENALTY_M;
    const score = (track) => {
      const sn = snapToTrack(track, x, y, limit);
      const known = v.direction != null && track.directionId != null;
      const sameDir = !known || track.directionId === v.direction;
      return {
        track,
        ...sn,
        sign: sameDir ? 1 : -1,
        score: sn.offset + (sameDir ? 0 : WRONG_DIRECTION_PENALTY_M) - (track === trip ? TRIP_BONUS_M : 0),
      };
    };

    let best = null;
    for (const t of tracks) {
      const c = score(t);
      if (!best || c.score < best.score) best = c;
    }
    if (prev?.mode === 'track' && prev.track !== best.track && tracks.includes(prev.track)) {
      const cur = score(prev.track);
      if (cur.offset <= snapMax && cur.score <= best.score + KEEP_TRACK_SLACK_M) best = cur;
    }
    if (best && best.offset <= snapMax) return best;
    return STREET_GROUPS.has(v.group) ? this.pickStreet(v, x, y, prev) : null;
  }

  // Street tracks (bus route shapes) in a coarse grid, for pickStreet.
  streets() {
    if (this.streetGrid) return this.streetGrid;
    const grid = new Map();
    for (const list of this.tracks.values()) {
      for (const t of list) {
        if (!t.street) continue;
        const seen = new Set();
        const add = (x, y) => {
          const k = (Math.floor(x / STREET_CELL_M) + 32768) * 65536 + Math.floor(y / STREET_CELL_M) + 32768;
          if (seen.has(k)) return;
          seen.add(k);
          const cell = grid.get(k);
          if (cell) cell.push(t);
          else grid.set(k, [t]);
        };
        for (let i = 0; i < t.xs.length; i++) {
          add(t.xs[i], t.ys[i]);
          if (i === 0) continue;
          // Long straight segments: every cell along them, not just their ends.
          const dx = t.xs[i] - t.xs[i - 1];
          const dy = t.ys[i] - t.ys[i - 1];
          const steps = Math.floor(Math.hypot(dx, dy) / (STREET_CELL_M / 2));
          for (let k = 1; k <= steps; k++) add(t.xs[i - 1] + (dx * k) / (steps + 1), t.ys[i - 1] + (dy * k) / (steps + 1));
        }
      }
    }
    this.streetGrid = grid;
    return grid;
  }

  // The bus route shape along this street, run in the bus's direction: { track, dist, offset,
  // sign, score } or null. Direction from its bearing, else from its last fix; a street crossing
  // its heading is skipped. The one it was on wins ties (no hopping between shapes).
  pickStreet(v, x, y, prev) {
    let h = v.bearing != null ? (90 - v.bearing) * (Math.PI / 180) : null;
    if (h == null && prev) {
      const [px, py] = this.proj.toXY(prev.meta.lng, prev.meta.lat);
      if (Math.hypot(x - px, y - py) > 5) h = Math.atan2(y - py, x - px);
    }
    const grid = this.streets();
    const ci = Math.floor(x / STREET_CELL_M);
    const cj = Math.floor(y / STREET_CELL_M);
    const seen = new Set();
    let best = null;
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        for (const t of grid.get((ci + a + 32768) * 65536 + cj + b + 32768) || []) {
          if (seen.has(t)) continue;
          seen.add(t);
          const sn = snapToTrack(t, x, y, STREET_SNAP_M);
          if (sn.offset > STREET_SNAP_M) continue;
          let sign = prev?.track === t ? prev.sign : 1;
          if (h != null) {
            const th = pointAt(t, sn.dist).heading;
            const cos = Math.cos(th - h);
            if (Math.abs(cos) < STREET_MIN_COS) continue;
            sign = cos > 0 ? 1 : -1;
          }
          const score = sn.offset - (prev?.track === t ? KEEP_TRACK_SLACK_M : 0);
          if (!best || score < best.score) best = { track: t, ...sn, sign, score };
        }
      }
    }
    return best;
  }

  // Where one vehicle is drawn right now.
  sample1(s, now) {
    if (s.mode === 'track') {
      const dist = trackDist(s, now, this.timeScale);
      const p = pointAt(s.track, dist); // a fresh object: fill it in rather than copy it
      p.dist = dist;
      if (s.sign < 0) p.heading += Math.PI;
      return p;
    }
    const t = glideT(s, now);
    return {
      lng: s.from[0] + (s.to[0] - s.from[0]) * t,
      lat: s.from[1] + (s.to[1] - s.from[1]) * t,
      alt: 0,
      heading: s.heading,
    };
  }

  // Every vehicle's drawn position. moving: true while any glide is still in progress.
  sample(now, wallNow = this.clock()) {
    const out = [];
    let moving = false;
    for (const s of this.states.values()) {
      if (glideT(s, now) < 1 || coasting(s, now, this.timeScale)) moving = true;
      const p = this.sample1(s, now);
      p.v = s.meta;
      p.state = s;
      p.stale = s.updatedMs ? wallNow - s.updatedMs > STALE_MS : false;
      out.push(p);
    }
    return { items: out, moving };
  }

  // A point moved `lateral` meters to the right of `heading` (right-hand running: each
  // direction has its own track to the right of the shared route centerline).
  shift(lng, lat, heading, lateral) {
    if (!lateral) return [lng, lat];
    const [x, y] = this.proj.toXY(lng, lat);
    return this.proj.toLngLat(x + Math.sin(heading) * lateral, y - Math.cos(heading) * lateral);
  }

  // Car centers + headings for one sampled vehicle. lengths: each car's length in meters, lead
  // car first. lateral: meters to the right of the direction of travel (which track it's on).
  // The vehicle's position is treated as the middle of the train.
  cars(item, lengths, lateral = 0) {
    return this.carsOnCenterline(item, lengths).map((c) => {
      const [lng, lat] = this.shift(c.lng, c.lat, c.heading, lateral);
      return { ...c, lng, lat };
    });
  }

  carsOnCenterline(item, lengths) {
    const count = lengths.length;
    const trainLen = lengths.reduce((a, b) => a + b, 0) + CAR_GAP_M * (count - 1);
    // Each car's center, in meters ahead of the train's middle.
    const ahead = [];
    let from = trainLen / 2;
    for (const len of lengths) {
      ahead.push(from - len / 2);
      from -= len + CAR_GAP_M;
    }
    const s = item.state;
    const out = [];

    if (s.mode === 'track') {
      const track = s.track;
      const half = Math.min(trainLen / 2, track.length / 2);
      const center = clamp(item.dist, half, track.length - half); // keep the train on the rails
      for (let i = 0; i < count; i++) {
        const off = ahead[i] * s.sign;
        const a = pointAt(track, center + off - lengths[i] / 2);
        const b = pointAt(track, center + off + lengths[i] / 2);
        const [ax, ay] = this.proj.toXY(a.lng, a.lat);
        const [bx, by] = this.proj.toXY(b.lng, b.lat);
        let heading = Math.atan2(by - ay, bx - ax); // chord, so cars sit right on curves
        if (s.sign < 0) heading += Math.PI;
        out.push({
          lng: (a.lng + b.lng) / 2,
          lat: (a.lat + b.lat) / 2,
          alt: (a.alt + b.alt) / 2,
          rise: (b.alt - a.alt) * s.sign, // front minus rear altitude (tunnel ramps)
          heading,
          index: i,
        });
      }
      return out;
    }

    const [cx, cy] = this.proj.toXY(item.lng, item.lat);
    const ux = Math.cos(item.heading);
    const uy = Math.sin(item.heading);
    for (let i = 0; i < count; i++) {
      const off = ahead[i];
      const [lng, lat] = this.proj.toLngLat(cx + ux * off, cy + uy * off);
      out.push({ lng, lat, alt: item.alt, rise: 0, heading: item.heading, index: i });
    }
    return out;
  }
}

function glideT(s, now) {
  return s.dur > 0 ? clamp((now - s.t0) / s.dur, 0, 1) : 1;
}

// Meters coasted past toDist: speed x time since the glide ended, eased so it comes to rest at
// coast.max (the next platform) instead of overshooting.
function coastM(s, now, timeScale = 1) {
  if (!s.coast) return 0;
  const ms = now - (s.t0 + s.dur);
  if (ms <= 0) return 0;
  const d = (s.coast.speed * Math.min(ms * timeScale, COAST_MAX_MS)) / 1000;
  const m = s.coast.max;
  return m * (1 - Math.exp(-d / m));
}

function coasting(s, now, timeScale) {
  return !!s.coast && s.coast.max - coastM(s, now, timeScale) > 0.3;
}

function trackDist(s, now, timeScale = 1) {
  return s.fromDist + (s.toDist - s.fromDist) * glideT(s, now) + coastM(s, now, timeScale) * s.sign;
}
