// One-click camera tours: a few scripted flights, each ending (where a live vehicle is near) by
// riding along with a real train or boat. Any drag, scroll or touch on the map ends a tour.

export const TOURS = [
  {
    id: 'longfellow',
    label: 'Red Line over the Longfellow',
    steps: [
      { ground: 1, center: [-71.0705, 42.3612], zoom: 15.6, pitch: 62, bearing: -75, duration: 4000 },
      // Along the bridge toward Kendall, low over the river.
      { center: [-71.0788, 42.3620], zoom: 17, pitch: 70, bearing: -84, duration: 9000, ease: true },
      { follow: { group: 'Red', near: [-71.0745, 42.3614], within: 2500 } },
    ],
  },
  {
    id: 'harvard',
    label: 'Underground at Harvard',
    steps: [
      { ground: 1, center: [-71.1189, 42.3734], zoom: 15.8, pitch: 55, bearing: 20, duration: 4500 },
      { ground: 0.04, wait: 1600 }, // the street fades away, the tunnels show
      { center: [-71.1192, 42.3733], zoom: 17, pitch: 66, bearing: 70, duration: 6000, ease: true },
      { center: [-71.1189, 42.3736], zoom: 17.2, pitch: 66, bearing: 200, duration: 12000, ease: true },
    ],
  },
  {
    id: 'harbor',
    label: 'Ferry across the harbor',
    steps: [
      { ground: 1, center: [-71.0499, 42.3606], zoom: 15.4, pitch: 60, bearing: 70, duration: 4500 },
      { center: [-71.0440, 42.3640], zoom: 15.8, pitch: 66, bearing: 20, duration: 7000, ease: true },
      { follow: { group: 'Ferry', near: [-71.045, 42.36], within: 8000 } },
    ],
  },
  {
    id: 'downtown',
    label: 'Around downtown',
    steps: [
      { ground: 1, center: [-71.0589, 42.3570], zoom: 15, pitch: 62, bearing: -30, duration: 4500 },
      { center: [-71.0589, 42.3570], zoom: 15.3, pitch: 64, bearing: 90, duration: 14000, ease: true },
      { center: [-71.0589, 42.3570], zoom: 15.3, pitch: 64, bearing: 210, duration: 14000, ease: true },
    ],
  },
];

const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => {
    clearTimeout(t);
    reject(new DOMException('tour stopped', 'AbortError'));
  }, { once: true });
});

// Runs a tour. hooks: { setGround(g), follow({ group, near, within }) -> true if it found a
// vehicle to ride with }. Resolves when done; rejects with AbortError if stopped.
export async function runTour(map, tour, hooks, signal) {
  const box = map.getCanvasContainer();
  const stop = () => hooks.abort?.();
  for (const ev of ['mousedown', 'wheel', 'touchstart']) box.addEventListener(ev, stop, { once: true, passive: true });
  signal.addEventListener('abort', () => map.stop(), { once: true });
  try {
    for (const s of tour.steps) {
      if (signal.aborted) throw new DOMException('tour stopped', 'AbortError');
      if (s.ground != null) hooks.setGround(s.ground);
      if (s.wait) await wait(s.wait, signal);
      if (s.follow) {
        hooks.follow(s.follow);
        continue;
      }
      if (s.center) {
        const opts = { center: s.center, zoom: s.zoom, pitch: s.pitch, bearing: s.bearing, duration: s.duration, essential: true };
        if (s.ease) map.easeTo({ ...opts, easing: (t) => t });
        else map.flyTo(opts);
        await wait(s.duration + 50, signal);
      }
    }
  } finally {
    for (const ev of ['mousedown', 'wheel', 'touchstart']) box.removeEventListener(ev, stop);
  }
}
