import { describe, expect, it } from 'vitest';
import { buildTrack, makeProjector } from '../track';
import { VehicleMotion } from '../motion';

const proj = makeProjector([-71.06, 42.36]);
// A straight 5 km line running east.
const line = buildTrack([proj.toLngLat(0, 0), proj.toLngLat(5000, 0)], proj, { routeId: 'Red', directionId: 0 });
const at = (x) => proj.toLngLat(x, 0);

function vehicle(x, extra = {}) {
  const [lng, lat] = at(x);
  return { id: 'v1', routeId: 'Red', group: 'Red', direction: 0, status: 'IN_TRANSIT_TO', lng, lat, ...extra };
}

function setup(stops = new Map()) {
  const m = new VehicleMotion(proj);
  m.setTracks('Red', [line]);
  m.setStops(stops);
  return m;
}
const distAt = (m, t) => m.sample(t, t).items[0].dist;

describe('VehicleMotion', () => {
  it('glides forward and never backtracks on jitter', () => {
    const m = setup();
    m.update([vehicle(1000)], 0);
    m.update([vehicle(1200)], 10000);
    const mid = distAt(m, 11000);
    expect(mid).toBeGreaterThan(1000);
    m.update([vehicle(1150)], 20000); // a fix 50 m behind: hold, don't go back
    expect(distAt(m, 25000)).toBeGreaterThanOrEqual(distAt(m, 20000) - 1e-6);
  });

  it('coasts toward the next stop and comes to rest there', () => {
    const stops = new Map([['stop-a', at(1600)]]);
    const m = setup(stops);
    // Leaving a station (a stopped train doesn't coast), then a fix 100 m on.
    m.update([vehicle(1000, { stopId: 'stop-a', status: 'STOPPED_AT', updatedMs: 1 })], 0);
    m.update([vehicle(1100, { stopId: 'stop-a', updatedMs: 10001 })], 10000);
    expect(m.states.get('v1').speed).toBeCloseTo(10, 3);
    const glideEnd = 10000 + m.states.get('v1').dur;
    const later = distAt(m, glideEnd + 30000);
    expect(later).toBeGreaterThan(1100); // still moving after the fix ran out
    const much = distAt(m, glideEnd + 600000);
    expect(much).toBeLessThanOrEqual(1600 + 1e-6); // never past the platform
    expect(much).toBeGreaterThan(1500);
  });

  it('freezes when it arrives at a station', () => {
    const m = setup(new Map([['stop-a', at(1600)]]));
    m.update([vehicle(1000, { stopId: 'stop-a' })], 0);
    m.update([vehicle(1100, { stopId: 'stop-a' })], 10000);
    m.update([vehicle(1100, { stopId: 'stop-a', status: 'STOPPED_AT' })], 40000);
    const a = distAt(m, 40000);
    expect(distAt(m, 100000)).toBeCloseTo(a, 6);
  });

  it('noCoast holds at the last fix', () => {
    const m = setup();
    m.noCoast = true;
    m.update([vehicle(1000)], 0);
    m.update([vehicle(1100)], 10000);
    expect(distAt(m, 200000)).toBeCloseTo(1100, 3);
  });
});

describe('VehicleMotion: staying on the route', () => {
  it('holds a rail vehicle on its track when a fix lands off it', () => {
    const m = setup();
    m.update([vehicle(1000)], 0);
    m.update([vehicle(1100)], 10000);
    const [lng, lat] = proj.toLngLat(1200, 300); // 300 m off the line
    m.update([{ ...vehicle(0), lng, lat }], 20000);
    const s = m.states.get('v1');
    expect(s.mode).toBe('track');
    expect(distAt(m, 30000)).toBeCloseTo(distAt(m, 20000), 6);
  });

  it('lets a bus leave its route after repeated off-route fixes (a detour)', () => {
    const m = setup();
    const bus = (x, y) => { const [lng, lat] = proj.toLngLat(x, y); return { ...vehicle(0), group: 'Bus', lng, lat }; };
    m.update([bus(1000, 0)], 0);
    m.update([bus(1100, 0)], 10000);
    m.update([bus(1150, 200)], 20000);
    m.update([bus(1200, 210)], 30000);
    expect(m.states.get('v1').mode).toBe('track');
    m.update([bus(1250, 220)], 40000);
    expect(m.states.get('v1').mode).toBe('free');
  });

  it('a free vehicle faces the way it moves, not a stale bearing', () => {
    const m = new VehicleMotion(proj); // no tracks at all (a shuttle)
    const v = (x, y, bearing) => { const [lng, lat] = proj.toLngLat(x, y); return { id: 's', routeId: 'Shuttle-Generic', group: 'Bus', lng, lat, bearing }; };
    m.update([v(0, 0, 90)], 0);
    m.update([v(0, 100, 90)], 10000); // moving north, bearing still says east
    const h = m.sample(10500, 10500).items[0].heading;
    expect(Math.abs(h - Math.PI / 2)).toBeLessThan(1e-6);
  });

  it("uses the vehicle's own trip shape when it runs off the route shapes", () => {
    const m = setup();
    const detour = buildTrack([proj.toLngLat(0, 500), proj.toLngLat(5000, 500)], proj, { routeId: 'Red', directionId: 0 });
    const v = (x) => { const [lng, lat] = proj.toLngLat(x, 500); return { ...vehicle(0), group: 'Bus', tripId: 'trip-1', lng, lat }; };
    m.update([v(1000)], 0);
    expect(m.states.get('v1').mode).toBe('free');
    expect(m.offRouteTrips()).toEqual(['trip-1']);
    m.setTripTrack('trip-1', detour);
    m.update([v(1000)], 1000);
    expect(m.states.get('v1').track).toBe(detour);
  });

  it('never glides faster than the vehicle could go', () => {
    const m = setup();
    m.update([vehicle(1000)], 0);
    m.update([vehicle(1600)], 2000); // 600 m in 2 s
    const s = m.states.get('v1');
    expect(s.toDist - s.fromDist).toBeGreaterThan(400);
    expect((s.toDist - s.fromDist) / (s.dur / 1000)).toBeLessThanOrEqual(35 + 1e-6);
  });
});

describe('VehicleMotion: shuttles follow streets', () => {
  it('rides a bus route shape along its street, in its direction of travel', () => {
    const m = new VehicleMotion(proj);
    // A bus route running north along x = 0 (drawn south to north).
    const street = buildTrack([proj.toLngLat(0, 0), proj.toLngLat(0, 3000)], proj, { routeId: '39', directionId: 0, street: true });
    const cross = buildTrack([proj.toLngLat(-1500, 1000), proj.toLngLat(1500, 1000)], proj, { routeId: '47', directionId: 0, street: true });
    m.setTracks('39', [street]);
    m.setTracks('47', [cross]);
    const v = (y, bearing) => { const [lng, lat] = proj.toLngLat(8, y); return { id: 's', routeId: 'Shuttle-Generic', group: 'Bus', lng, lat, bearing }; };
    m.update([v(1010, 180)], 0); // at the crossing, heading south
    let s = m.states.get('s');
    expect(s.mode).toBe('track');
    expect(s.track).toBe(street); // not the cross street
    expect(s.sign).toBe(-1); // against the shape's drawing direction
    m.update([v(900, 180)], 10000);
    s = m.states.get('s');
    expect(s.track).toBe(street);
    expect(m.sample(12000, 12000).items[0].dist).toBeLessThan(1010);
  });
});