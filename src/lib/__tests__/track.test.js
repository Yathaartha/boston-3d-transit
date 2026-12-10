import { describe, expect, it } from 'vitest';
import { buildTrack, makeProjector, pointAt, snapToTrack } from '../track';

const proj = makeProjector([-71.06, 42.36]);

// A wiggly 8 km line of ~400 points, deterministic.
function wiggly() {
  const coords = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let x = 0;
  let y = 0;
  let a = 0.3;
  for (let i = 0; i < 400; i++) {
    a += (rnd() - 0.5) * 0.4;
    x += Math.cos(a) * 20;
    y += Math.sin(a) * 20;
    coords.push(proj.toLngLat(x, y));
  }
  return buildTrack(coords, proj);
}

function brute(track, x, y) {
  const { xs, ys, cum } = track;
  let best = Infinity;
  let dist = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const dx = xs[i + 1] - xs[i];
    const dy = ys[i + 1] - ys[i];
    const l2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, l2 ? ((x - xs[i]) * dx + (y - ys[i]) * dy) / l2 : 0));
    const d = Math.hypot(xs[i] + dx * t - x, ys[i] + dy * t - y);
    if (d < best) {
      best = d;
      dist = cum[i] + (cum[i + 1] - cum[i]) * t;
    }
  }
  return { dist, offset: best };
}

describe('snapToTrack', () => {
  const track = wiggly();

  it('matches a brute-force scan near and far from the line', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let k = 0; k < 500; k++) {
      const p = pointAt(track, rnd() * track.length);
      const [px, py] = proj.toXY(p.lng, p.lat);
      const spread = k < 400 ? 200 : 2000; // some points far off the line (plain-scan path)
      const x = px + (rnd() - 0.5) * spread;
      const y = py + (rnd() - 0.5) * spread;
      const a = snapToTrack(track, x, y);
      const b = brute(track, x, y);
      expect(a.offset).toBeCloseTo(b.offset, 6);
      // Equal offsets can sit at different places on a self-approaching line; compare points.
      const pa = proj.toXY(pointAt(track, a.dist).lng, pointAt(track, a.dist).lat);
      expect(Math.hypot(pa[0] - x, pa[1] - y)).toBeCloseTo(b.offset, 3);
    }
  });

  it('gives up past maxOffset', () => {
    const p = pointAt(track, 1000);
    const [x, y] = proj.toXY(p.lng, p.lat);
    expect(snapToTrack(track, x + 5000, y + 5000, 100).offset).toBe(Infinity);
    expect(snapToTrack(track, x, y, 100).offset).toBeLessThan(1e-6);
  });

  it('round-trips pointAt', () => {
    for (const d of [0, 123.4, 2500, track.length]) {
      const p = pointAt(track, d);
      const [x, y] = proj.toXY(p.lng, p.lat);
      expect(snapToTrack(track, x, y).dist).toBeCloseTo(d, 3);
    }
  });
});
