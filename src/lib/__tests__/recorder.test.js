import { describe, expect, it } from 'vitest';
import { Recorder } from '../recorder';

const v = (id, lng, extra = {}) => ({ id, routeId: 'Red', tripId: 't', status: 'IN_TRANSIT_TO', stopId: 's', stopSeq: 1, direction: 0, occupancy: null, label: id, carLabels: [], lng, lat: 42.36, bearing: 90, ...extra });

describe('Recorder', () => {
  it('plays back positions, departures and status changes', () => {
    const r = new Recorder();
    const T = 1_000_000;
    for (let k = 0; k <= 30; k++) {
      const list = [v('a', -71 + k * 0.001)];
      if (k < 10) list.push(v('b', -72));
      if (k >= 20) list.push(v('c', -73, { status: k >= 25 ? 'STOPPED_AT' : 'IN_TRANSIT_TO' }));
      r.record(list, T + k * 10000);
    }
    const cur = r.cursor(T);
    const ids = (list) => list.map((x) => x.id).sort().join(',');
    expect(ids(cur.advance(T + 50000))).toBe('a,b');
    const mid = cur.advance(T + 150000);
    expect(ids(mid)).toBe('a');
    expect(mid[0].lng).toBeCloseTo(-71 + 0.015, 9);
    const end = cur.advance(T + 300000);
    expect(ids(end)).toBe('a,c');
    expect(end.find((x) => x.id === 'c').status).toBe('STOPPED_AT');
    // Seeking back works and matches a fresh cursor.
    expect(ids(cur.advance(T + 50000))).toBe('a,b');
    expect(ids(r.cursor(T + 50000).advance(T + 50000))).toBe('a,b');
    expect(r.stats().vehicles).toBe(3);
  });

  it('reuses vehicle objects while their row is unchanged', () => {
    const r = new Recorder();
    r.record([v('a', -71), v('b', -72)], 0);
    r.record([v('a', -71.5), v('b', -72)], 20000);
    const cur = r.cursor(0);
    const first = cur.advance(1000);
    const second = cur.advance(25000);
    const b1 = first.find((x) => x.id === 'b');
    expect(second.find((x) => x.id === 'b')).toBe(b1);
    expect(second.find((x) => x.id === 'a')).not.toBe(first.find((x) => x.id === 'a'));
  });

  it('skips rows closer than the row gap', () => {
    const r = new Recorder();
    r.record([v('a', -71)], 0);
    r.record([v('a', -71.0001)], 1000); // moved, but within 8 s and nothing else changed
    expect(r.stats().rows).toBe(1);
  });
});
