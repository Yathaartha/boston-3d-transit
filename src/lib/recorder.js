// Records the live vehicle feed (the last hour) so it can be played back faster: rush hour
// building up, the evening thinning out.
//
// Memory: ~1000 vehicles reporting every few seconds would be hundreds of MB as objects. Rows
// are kept in typed arrays instead (~20 bytes: time, vehicle, lng, lat, bearing, meta), and the
// rest of a vehicle (route, trip, status, stop, cars...) as one object per change of those
// fields, shared by every row until the next change. A vehicle is recorded at most every
// ROW_GAP_MS (the glide fills the gaps on playback). Keyframes every KEY_MS make seeking cheap:
// start from the last keyframe and apply the rows after it.

const KEEP_MS = 60 * 60 * 1000;
const ROW_GAP_MS = 8000;
const KEY_MS = 2 * 60 * 1000;
const GONE = -1; // meta index of a "vehicle left the feed" row

const metaKey = (v) => `${v.routeId}|${v.tripId}|${v.status}|${v.stopId}|${v.stopSeq}|${v.direction}|${v.occupancy}|${v.label}|${v.carLabels.length}`;

export class Recorder {
  constructor() {
    this.cap = 1 << 16;
    this.n = 0; // rows stored
    this.base = 0; // rows before this were dropped (older than KEEP_MS)
    this.t = new Float64Array(this.cap);
    this.veh = new Int32Array(this.cap);
    this.lng = new Float64Array(this.cap);
    this.lat = new Float64Array(this.cap);
    this.brg = new Int16Array(this.cap);
    this.meta = new Int32Array(this.cap);
    this.ids = []; // vehicle index -> id
    this.index = new Map(); // id -> vehicle index
    this.metas = []; // meta index -> vehicle object (positions in it are not used)
    this.last = []; // vehicle index -> { t, lng, lat, key, meta, present }
    this.keys = []; // [{ t, row, rows: Int32Array (vehicle index -> row, -1 none) }]
    this.epoch = 0; // bumped when rows move (compaction): cursors re-seek
  }

  get start() {
    return this.n > this.base ? this.t[this.base] : null;
  }

  get end() {
    return this.n > this.base ? this.t[this.n - 1] : null;
  }

  grow() {
    const cap = this.cap * 2;
    for (const k of ['t', 'veh', 'lng', 'lat', 'brg', 'meta']) {
      const a = new this[k].constructor(cap);
      a.set(this[k]);
      this[k] = a;
    }
    this.cap = cap;
  }

  push(t, vi, lng, lat, brg, meta) {
    if (this.n === this.cap) this.compact(t) || this.grow();
    const i = this.n++;
    this.t[i] = t;
    this.veh[i] = vi;
    this.lng[i] = lng;
    this.lat[i] = lat;
    this.brg[i] = brg;
    this.meta[i] = meta;
  }

  // Drop rows older than KEEP_MS by moving the rest to the front. Returns true if room was made.
  compact(now) {
    const cutoff = now - KEEP_MS;
    while (this.keys.length > 1 && this.keys[1].t < cutoff) this.keys.shift();
    const from = this.keys.length ? this.keys[0].row : 0;
    if (from < this.cap / 4) return false;
    for (const k of ['t', 'veh', 'lng', 'lat', 'brg', 'meta']) this[k].copyWithin(0, from, this.n);
    this.n -= from;
    for (const key of this.keys) {
      key.row -= from;
      for (let v = 0; v < key.rows.length; v++) if (key.rows[v] >= 0) key.rows[v] = Math.max(-1, key.rows[v] - from);
    }
    this.base = 0;
    this.epoch++;
    // Keep only the meta objects still referenced (rows, and each vehicle's latest).
    const remap = new Map();
    const metas = [];
    const keep = (m) => {
      if (m === GONE || m == null) return m;
      let r = remap.get(m);
      if (r == null) {
        r = metas.length;
        metas.push(this.metas[m]);
        remap.set(m, r);
      }
      return r;
    };
    for (let i = 0; i < this.n; i++) this.meta[i] = keep(this.meta[i]);
    for (const l of this.last) if (l) l.meta = keep(l.meta);
    this.metas = metas;
    return true;
  }

  // One published list of live vehicles at time t (ms).
  record(vehicles, t = Date.now()) {
    const seen = new Set();
    for (const v of vehicles) {
      let vi = this.index.get(v.id);
      if (vi == null) {
        vi = this.ids.length;
        this.ids.push(v.id);
        this.index.set(v.id, vi);
        this.last.push(null);
      }
      seen.add(vi);
      const last = this.last[vi];
      const key = metaKey(v);
      const metaChanged = !last || !last.present || last.key !== key;
      const moved = !last || last.lng !== v.lng || last.lat !== v.lat;
      if (!metaChanged && (!moved || t - last.t < ROW_GAP_MS)) continue;
      let meta = last?.meta;
      if (metaChanged) {
        meta = this.metas.length;
        this.metas.push(v);
      }
      this.push(t, vi, v.lng, v.lat, Math.round(v.bearing ?? -1), meta);
      this.last[vi] = { t, lng: v.lng, lat: v.lat, key, meta, present: true };
    }
    for (let vi = 0; vi < this.last.length; vi++) {
      const last = this.last[vi];
      if (last?.present && !seen.has(vi)) {
        this.push(t, vi, 0, 0, -1, GONE);
        last.present = false;
      }
    }
    if (!this.keys.length || t - this.keys[this.keys.length - 1].t >= KEY_MS) this.keyframe(t);
  }

  // Remember, for every vehicle, its latest row so far.
  keyframe(t) {
    const rows = this.stateAt(t, true);
    this.keys.push({ t, row: this.n, rows });
  }

  // Vehicle index -> latest row at or before t (Int32Array, -1 none / gone).
  stateAt(t, upToEnd = false) {
    const rows = new Int32Array(this.ids.length).fill(-1);
    let k = null;
    for (const key of this.keys) if (key.t <= t) k = key;
    let i = this.base;
    if (k) {
      rows.set(k.rows.subarray(0, Math.min(k.rows.length, rows.length)));
      i = k.row;
    }
    for (; i < this.n && (upToEnd || this.t[i] <= t); i++) rows[this.veh[i]] = this.meta[i] === GONE ? -1 : i;
    return rows;
  }

  // A playback cursor: advance(t) returns the vehicle list at time t, reusing each vehicle's
  // object while its row is unchanged (so per-object caches downstream keep working).
  cursor(t0) {
    const rec = this;
    let rows = rec.stateAt(t0);
    let i = rec.base;
    while (i < rec.n && rec.t[i] <= t0) i++;
    let at = t0;
    let epoch = rec.epoch;
    const objs = new Map(); // row -> vehicle object
    const build = (row) => {
      let o = objs.get(row);
      if (!o) {
        const m = rec.metas[rec.meta[row]];
        const brg = rec.brg[row];
        o = { ...m, lng: rec.lng[row], lat: rec.lat[row], bearing: brg < 0 ? null : brg, updatedMs: rec.t[row], updatedAt: new Date(rec.t[row]).toISOString() };
        objs.set(row, o);
      }
      return o;
    };
    return {
      seek(t) {
        rows = rec.stateAt(t);
        i = rec.base;
        while (i < rec.n && rec.t[i] <= t) i++;
        at = t;
        epoch = rec.epoch;
        objs.clear();
      },
      advance(t) {
        if (t < at || epoch !== rec.epoch) this.seek(t);
        for (; i < rec.n && rec.t[i] <= t; i++) {
          const vi = rec.veh[i];
          if (rows[vi] >= 0) objs.delete(rows[vi]);
          rows[vi] = rec.meta[i] === GONE ? -1 : i;
        }
        at = t;
        const out = [];
        for (let vi = 0; vi < rows.length; vi++) if (rows[vi] >= 0) out.push(build(rows[vi]));
        return out;
      },
    };
  }

  stats() {
    return { rows: this.n - this.base, vehicles: this.ids.length, metas: this.metas.length, keyframes: this.keys.length, minutes: this.start ? (this.end - this.start) / 60000 : 0, bytes: this.cap * 38 };
  }
}
