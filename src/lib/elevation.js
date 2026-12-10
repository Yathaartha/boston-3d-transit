// Above-ground structures a route rides on, baked into its shape's altitude (meters, positive
// up) so the app always knows a train is up on a bridge, whatever map tiles are loaded. The
// tunnels (negative altitude) come from underground/data.js; bridge decks from the detailed tiles
// (buildings/bridges.js carPose) only exist near the camera from zoom 14.5, and the hand-built
// Longfellow model draws at every zoom: without this a zoomed-out Red Line train ran through it
// at street level.
import { BRIDGE_SPECS, axisCoords, profileAt } from './famous/bridgeSpecs';

const LONGFELLOW = BRIDGE_SPECS.find((s) => s.id === 'longfellow');

// The Red Line along the Longfellow's axis (s: meters from its Cambridge abutment): up the
// embankment from the Kendall portal, the cambered bridge, then the Charles/MGH viaduct and
// station (~7m up) and down the ramp to the Beacon Hill tunnel portal by Charles Street.
const RED_PROFILE = {
  spec: LONGFELLOW,
  half: 70, // the track curves ~50m off the bridge axis toward Charles/MGH
  from: -50,
  to: 805,
  height: (s) => {
    if (s < 0) return 7.5 * Math.max(0, (s + 50) / 50);
    if (s <= LONGFELLOW.length) return profileAt(LONGFELLOW, s);
    if (s <= 750) return 7.5 - 0.5 * Math.min(1, (s - LONGFELLOW.length) / 70);
    return Math.max(0, 7 * (1 - (s - 750) / 55));
  },
};

const LIFTS = { Red: [RED_PROFILE] };

// Height above the street at (lng, lat) for a route of `group`, or 0.
export function liftAt(lng, lat, group) {
  const lifts = LIFTS[group];
  if (!lifts) return 0;
  for (const l of lifts) {
    const { s, b } = axisCoords(l.spec, lng, lat);
    if (s >= l.from && s <= l.to && Math.abs(b) <= l.half) return l.height(s);
  }
  return 0;
}

// coords: [lng, lat, alt?][] with tunnel depths (alt <= 0). Returns them with the lifts added.
export function liftShape(coords, group) {
  if (!LIFTS[group]) return coords;
  return coords.map((c) => {
    const h = liftAt(c[0], c[1], group);
    return h > 0.05 ? [c[0], c[1], h] : c;
  });
}
