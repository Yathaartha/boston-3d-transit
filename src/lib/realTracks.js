// The real tracks (from OSM, via the building tile worker) for the zoomed-in view: every track,
// not one pair per line. Each track is colored by the line that runs on it, found by voting:
// sample the track every few meters and look for the nearest MBTA route shape. Tracks no route
// runs along (yards, non-revenue connections) stay uncolored.
//
// Also snaps train cars onto the nearest real track of their line (`snap`), so a train at Park
// Street stands on one of its four tracks rather than beside a schematic centerline.

const ROUTE_CELL = 40; // m, grid for route shape lookups
const SNAP_CELL = 25; // m, grid for track lookups
const MATCH_DIST = 22; // m: a track sample this close to a route shape counts as a vote
const SAMPLE = 8; // m between samples along a track
const TOUCH = 1.5; // m: a track end this close to another track is joined to it
const JOIN_RAY = 14; // m: a loose end is extended this far ahead to meet another track
const JOIN_NEAR = 8; // m: ...or to the nearest track this close
const BUMPER = 3.2; // m, bar across a real dead end
const MIN_SERVICE = 20; // m: shorter crossovers / spurs are collapsed by the tiles, dropped
// Grid cells as numbers (no string built per lookup; meters around Boston stay far inside +-32768 cells).
const ck = (i, j) => (i + 32768) * 65536 + (j + 32768);

export function createRealTracks(proj) {
  const tiles = new Map(); // tile key -> [{ coords, kind, service }]
  let routeGrid = new Map(); // cell -> [{ ax, ay, bx, by, group }]
  let snapGrid = new Map(); // cell -> [{ ax, ay, bx, by, group }]
  let features = [];
  let version = 0;

  const putSeg = (grid, size, seg) => {
    const x0 = Math.floor(Math.min(seg.ax, seg.bx) / size);
    const x1 = Math.floor(Math.max(seg.ax, seg.bx) / size);
    const y0 = Math.floor(Math.min(seg.ay, seg.by) / size);
    const y1 = Math.floor(Math.max(seg.ay, seg.by) / size);
    for (let i = x0; i <= x1; i++) {
      for (let j = y0; j <= y1; j++) {
        const k = ck(i, j);
        const list = grid.get(k);
        if (list) list.push(seg);
        else grid.set(k, [seg]);
      }
    }
  };
  const segDist = (s, x, y) => {
    const dx = s.bx - s.ax;
    const dy = s.by - s.ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / l2)) : 0;
    const px = s.ax + dx * t;
    const py = s.ay + dy * t;
    return { d: Math.hypot(px - x, py - y), px, py };
  };

  // Which line a track belongs to (or null): the group most of its samples sit next to. Light
  // rail tracks only match light rail routes (Green, Mattapan), subway tracks only subway
  // routes: at Park Street the Red Line passes right under the Green Line loop.
  function classify(xy, lightRail, debug = false) {
    const votes = {};
    let samples = 0;
    const vote = (x, y) => {
      samples++;
      let best = MATCH_DIST;
      let group = null;
      const cx = Math.floor(x / ROUTE_CELL);
      const cy = Math.floor(y / ROUTE_CELL);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const s of routeGrid.get(ck(cx + i, cy + j)) || []) {
            if (s.lightRail !== lightRail) continue;
            const { d } = segDist(s, x, y);
            if (d < best) {
              best = d;
              group = s.group;
            }
          }
        }
      }
      if (group) votes[group] = (votes[group] || 0) + 1;
    };
    for (let i = 1; i < xy.length; i++) {
      const [ax, ay] = xy[i - 1];
      const [bx, by] = xy[i];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / SAMPLE));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) vote(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
    }
    let group = null;
    let most = 0;
    for (const [g, c] of Object.entries(votes)) {
      if (c > most) {
        most = c;
        group = g;
      }
    }
    if (debug) return { votes, samples };
    // The route shapes are coarse: on straight stretches they can run 20-30m off the real track
    // (Red Line south of Downtown Crossing), so a quarter of the samples is enough as long as
    // they clearly agree on one line.
    const total = Object.values(votes).reduce((a, b) => a + b, 0);
    return most >= samples * 0.25 && most >= total * 0.7 ? group : null;
  }

  // Every loaded track's segments, by grid cell, to find what a track end touches.
  function allSegs(tracks) {
    const grid = new Map();
    tracks.forEach((t, ti) => {
      for (let i = 1; i < t.xy.length; i++) {
        putSeg(grid, SNAP_CELL, { ax: t.xy[i - 1][0], ay: t.xy[i - 1][1], bx: t.xy[i][0], by: t.xy[i][1], ti, lightRail: t.lightRail });
      }
    });
    return grid;
  }
  const near = (grid, x, y, r, fn) => {
    const c0 = Math.floor((x - r) / SNAP_CELL);
    const c1 = Math.floor((x + r) / SNAP_CELL);
    const r0 = Math.floor((y - r) / SNAP_CELL);
    const r1 = Math.floor((y + r) / SNAP_CELL);
    const seen = new Set();
    for (let i = c0; i <= c1; i++) {
      for (let j = r0; j <= r1; j++) {
        for (const s of grid.get(ck(i, j)) || []) {
          if (!seen.has(s)) {
            seen.add(s);
            fn(s);
          }
        }
      }
    }
  };

  // A track end that stops in the open: OSM (or the tile simplification) often leaves a spur a
  // few meters short of the track it joins, which reads as a broken line. Extend such an end
  // along its direction until it meets another track (or to the nearest one if close); a real
  // dead end (pocket track) gets a bumper instead. Ends cut by the tile edge are left alone.
  function fixEnd(t, ti, atStart, grid) {
    const n = t.xy.length;
    const [ex, ey] = atStart ? t.xy[0] : t.xy[n - 1];
    const [px, py] = atStart ? t.xy[1] : t.xy[n - 2];
    let nearest = { d: Infinity };
    near(grid, ex, ey, JOIN_NEAR, (s) => {
      if (s.ti === ti || s.lightRail !== t.lightRail) return;
      const r = segDist(s, ex, ey);
      if (r.d < nearest.d) nearest = { ...r, ti: s.ti };
    });
    if (nearest.d < TOUCH) return null;
    const len = Math.hypot(ex - px, ey - py) || 1;
    const ux = (ex - px) / len;
    const uy = (ey - py) / len;
    // ray (ex, ey) + u * s, s in (0, JOIN_RAY], against every other track segment
    let hit = null;
    near(grid, ex + ux * JOIN_RAY * 0.5, ey + uy * JOIN_RAY * 0.5, JOIN_RAY * 0.5 + 1, (s) => {
      if (s.ti === ti || s.lightRail !== t.lightRail) return;
      const dx = s.bx - s.ax;
      const dy = s.by - s.ay;
      const den = ux * dy - uy * dx;
      if (Math.abs(den) < 1e-9) return;
      const sa = ((s.ax - ex) * dy - (s.ay - ey) * dx) / den; // along the ray
      const sb = ((s.ax - ex) * uy - (s.ay - ey) * ux) / den; // along the segment
      if (sa > 0 && sa <= JOIN_RAY && sb >= 0 && sb <= 1 && (!hit || sa < hit.s)) hit = { s: sa, x: ex + ux * sa, y: ey + uy * sa };
    });
    if (hit) return { join: [hit.x, hit.y] };
    if (nearest.d < JOIN_NEAR) {
      // A track ending beside a parallel one is a switch (four tracks merging into three):
      // join it a few lengths ahead, at a shallow angle, not straight across.
      const ahead = Math.max(10, nearest.d * 4);
      const qx = ex + ux * ahead;
      const qy = ey + uy * ahead;
      let best = { d: Infinity, px: nearest.px, py: nearest.py };
      near(grid, qx, qy, ahead, (s) => {
        if (s.ti !== nearest.ti) return;
        const r = segDist(s, qx, qy);
        if (r.d < best.d) best = r;
      });
      return { join: [best.px, best.py] };
    }
    // bumper: a short bar across the track end
    const h = BUMPER / 2;
    return { bumper: [[ex - uy * h, ey + ux * h], [ex + uy * h, ey - ux * h]] };
  }

  function rebuild() {
    features = [];
    snapGrid = new Map();
    const tracks = [];
    for (const lines of tiles.values()) {
      for (const l of lines) {
        if (l.coords.length < 2) continue;
        const lightRail = l.kind === 'light_rail';
        const xy = l.coords.map(([lng, lat]) => proj.toXY(lng, lat));
        // A whole crossover only a few meters long is one the tile simplification collapsed: it
        // lies along the main tracks as a stray tick, so leave it out.
        let len = 0;
        for (let i = 1; i < xy.length; i++) len += Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
        if (l.service && !l.cutA && !l.cutB && len < MIN_SERVICE) continue;
        tracks.push({ ...l, lightRail, xy, coords: l.coords.slice(), group: routeGrid.size ? classify(xy, lightRail) : null });
      }
    }
    const grid = allSegs(tracks);

    // Loops, crossovers and spurs no route shape runs along take the line of the track they
    // join (the Park Street loop is Green Line track).
    for (let pass = 0; pass < 3; pass++) {
      tracks.forEach((t, ti) => {
        if (t.group || !t.service) return;
        for (const [x, y] of [t.xy[0], t.xy[t.xy.length - 1]]) {
          near(grid, x, y, TOUCH, (s) => {
            const o = tracks[s.ti];
            if (!t.group && s.ti !== ti && o.group && o.lightRail === t.lightRail && segDist(s, x, y).d < TOUCH) t.group = o.group;
          });
        }
      });
    }

    const bumpers = [];
    tracks.forEach((t, ti) => {
      for (const atStart of [true, false]) {
        if (atStart ? t.cutA : t.cutB) continue;
        const fix = fixEnd(t, ti, atStart, grid);
        if (!fix) continue;
        if (fix.join) {
          const ll = proj.toLngLat(fix.join[0], fix.join[1]);
          if (atStart) {
            t.coords.unshift(ll);
            t.xy.unshift(fix.join);
          } else {
            t.coords.push(ll);
            t.xy.push(fix.join);
          }
        } else {
          bumpers.push({ t, line: fix.bumper });
        }
      }
    });

    for (const t of tracks) {
      features.push({
        type: 'Feature',
        properties: { group: t.group || 'none', service: !!t.service },
        geometry: { type: 'LineString', coordinates: t.coords },
      });
      if (!t.group) continue;
      for (let i = 1; i < t.xy.length; i++) {
        putSeg(snapGrid, SNAP_CELL, { ax: t.xy[i - 1][0], ay: t.xy[i - 1][1], bx: t.xy[i][0], by: t.xy[i][1], group: t.group });
      }
    }
    for (const { t, line } of bumpers) {
      features.push({
        type: 'Feature',
        properties: { group: t.group || 'none', service: true, bumper: true },
        geometry: { type: 'LineString', coordinates: line.map(([x, y]) => proj.toLngLat(x, y)) },
      });
    }
    version++;
  }

  // Tiles arrive in bursts and every rebuild looks at all loaded tracks: rebuild once, when the
  // result is next needed, not once per tile (which grew quadratically with the tiles loaded).
  let stale = false;
  const fresh = () => {
    if (stale) {
      stale = false;
      rebuild();
    }
  };

  return {
    // A tile's tracks arrived.
    add(key, lines) {
      tiles.set(key, lines);
      stale = true;
    },
    // routes: Map routeId -> [{ coords }], routeToGroup: routeId -> line group id.
    setRoutes(routes, routeToGroup) {
      routeGrid = new Map();
      for (const [routeId, shapes] of routes) {
        const group = routeToGroup[routeId];
        const lightRail = routeId.startsWith('Green') || routeId === 'Mattapan';
        for (const sh of shapes) {
          for (let i = 1; i < sh.coords.length; i++) {
            const [ax, ay] = proj.toXY(sh.coords[i - 1][0], sh.coords[i - 1][1]);
            const [bx, by] = proj.toXY(sh.coords[i][0], sh.coords[i][1]);
            putSeg(routeGrid, ROUTE_CELL, { ax, ay, bx, by, group, lightRail });
          }
        }
      }
      stale = true;
    },
    geojson: () => {
      fresh();
      return { type: 'FeatureCollection', features };
    },
    // Dev: the votes for a [lng, lat] line.
    votes: (coords, lightRail) => classify(coords.map(([lng, lat]) => proj.toXY(lng, lat)), lightRail, true),
    version: () => {
      fresh();
      return version;
    },
    // The nearest point on a real track of `group`, running roughly along `heading` (radians
    // from east), within `tol` meters of (lng, lat): { lng, lat, heading } or null.
    snap(lng, lat, heading, group, tol) {
      fresh();
      const [x, y] = proj.toXY(lng, lat);
      const ux = Math.cos(heading);
      const uy = Math.sin(heading);
      const cx = Math.floor(x / SNAP_CELL);
      const cy = Math.floor(y / SNAP_CELL);
      let best = tol;
      let hit = null;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const s of snapGrid.get(ck(cx + i, cy + j)) || []) {
            if (s.group !== group) continue;
            const dx = s.bx - s.ax;
            const dy = s.by - s.ay;
            const len = Math.hypot(dx, dy);
            if (len < 1e-6) continue;
            const along = (dx * ux + dy * uy) / len;
            if (Math.abs(along) < 0.9) continue; // a crossing or crossover, not this track
            const r = segDist(s, x, y);
            if (r.d < best) {
              best = r.d;
              const h = Math.atan2(dy, dx);
              hit = { px: r.px, py: r.py, heading: along > 0 ? h : h + Math.PI };
            }
          }
        }
      }
      if (!hit) return null;
      const [slng, slat] = proj.toLngLat(hit.px, hit.py);
      return { lng: slng, lat: slat, heading: hit.heading };
    },
  };
}
