import { describe, expect, it } from 'vitest';
import { liftAt, liftShape } from '../elevation';

describe('elevation', () => {
  it('lifts the Red Line onto the Longfellow and the Charles/MGH viaduct', () => {
    expect(liftAt(-71.0755, 42.3615, 'Red')).toBeGreaterThan(10); // mid-span
    expect(liftAt(-71.0705, 42.3608, 'Red')).toBeGreaterThan(6); // Charles/MGH
    expect(liftAt(-71.0650, 42.3586, 'Red')).toBe(0); // in the Beacon Hill tunnel
    expect(liftAt(-71.0810, 42.3620, 'Red')).toBe(0); // Kendall portal
    expect(liftAt(-71.0755, 42.3615, 'Bus')).toBe(0); // only lines that ride the bridge
  });

  it('keeps tunnel depths and only adds heights', () => {
    const out = liftShape([[-71.0650, 42.3586, -9], [-71.0755, 42.3615, 0]], 'Red');
    expect(out[0][2]).toBe(-9);
    expect(out[1][2]).toBeGreaterThan(10);
  });
});