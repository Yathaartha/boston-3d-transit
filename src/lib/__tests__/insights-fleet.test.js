import { describe, expect, it } from 'vitest';
import { crowdLevel, delayClass, delayText } from '../insights';
import { badgeText, describeTrain, trainOf } from '../fleet';

describe('insights', () => {
  it('crowdLevel prefers the percentage, else the status', () => {
    expect(crowdLevel('MANY_SEATS_AVAILABLE')).toBe(0);
    expect(crowdLevel('FULL')).toBe(3);
    expect(crowdLevel(null, 10)).toBe(0);
    expect(crowdLevel('MANY_SEATS_AVAILABLE', 90)).toBe(3);
    expect(crowdLevel(undefined)).toBe(null);
  });

  it('delay classes and text', () => {
    expect(delayClass(-200).label).toBe('Early');
    expect(delayClass(30).label).toBe('On time');
    expect(delayClass(400).label).toBe('5–10 min late');
    expect(delayClass(5000).label).toBe('10+ min late');
    expect(delayText(null)).toBe(null);
    expect(delayText(45)).toBe('On time');
    expect(delayText(240)).toBe('4 min late');
    expect(delayText(-180)).toBe('3 min early');
  });
});

describe('fleet', () => {
  it('describes a ferry by its boat name', () => {
    const t = describeTrain({ routeId: 'Boat-F4', group: 'Ferry', label: 'Rookie' });
    expect(t.unit).toBe('boat');
    expect(t.cars).toBe(1);
    expect(t.cabin).toBeTruthy();
    expect(badgeText(t)).toBe('Rookie');
  });

  it('builds a Commuter Rail push-pull consist', () => {
    const t = describeTrain({ routeId: 'CR-Fairmount', group: 'CR', label: '1859' });
    expect(t.cars).toBeGreaterThan(5);
    expect(t.lengths).toHaveLength(t.cars);
  });

  it('caches per vehicle object', () => {
    const v = { routeId: 'Red', group: 'Red', label: '1900', carLabels: ['1900', '1901'] };
    expect(trainOf(v)).toBe(trainOf(v));
    expect(trainOf(v).cars).toBe(2);
  });
});
