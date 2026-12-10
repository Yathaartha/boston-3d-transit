// Real subway / light rail tracks from the vector tile's transportation layer (runs in the tile
// worker). OSM maps every track: four at Park Street, crossovers, loops, pocket tracks. Lines
// are clipped to the tile (no duplicates from the buffer) and returned as [lng, lat] arrays.

const KINDS = new Set(['subway', 'light_rail']);

// Liang-Barsky: the part of segment a->b inside [0, E]^2 as [t0, t1], or null.
function clipSeg(a, b, E) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x], [dx, E - a.x], [-dy, a.y], [dy, E - a.y]]) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
  }
  return t0 < t1 ? [t0, t1] : null;
}

export function extractTracks(layer, z, x, y) {
  const E = layer.extent;
  const n = 2 ** z;
  const toLngLat = (px, py) => {
    const lng = ((x + px / E) / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / E)) / n))) * 180) / Math.PI;
    return [lng, lat];
  };
  const out = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties;
    if (f.type !== 2 || p.class !== 'transit' || !KINDS.has(p.subclass)) continue;
    for (const line of f.loadGeometry()) {
      let piece = null;
      for (let j = 1; j < line.length; j++) {
        const a = line[j - 1];
        const b = line[j];
        const span = clipSeg(a, b, E);
        if (!span) {
          piece = null;
          continue;
        }
        const at = (t) => toLngLat(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        if (!piece || span[0] > 0) {
          piece = [at(span[0])];
          // cutA/cutB: that end is the tile edge, not the track's real end
          out.push({ coords: piece, kind: p.subclass, service: p.service || null, cutA: span[0] > 0, cutB: false });
        }
        piece.push(at(span[1]));
        if (span[1] < 1) {
          out[out.length - 1].cutB = true;
          piece = null;
        }
      }
    }
  }
  return out;
}
