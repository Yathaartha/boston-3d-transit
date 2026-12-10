# Boston Transit 3D

Live MBTA subway trains gliding through a colorful 3D Boston. React + Vite + MapLibre GL + Three.js.

## Run it

```bash
npm install
cp .env.example .env     # then paste a free key from https://api-v3.mbta.com
npm run dev
```

The key is required: the live vehicle stream refuses keyless requests.

## What's here (step 1)

- Bright daytime map built from OpenFreeMap vector tiles, with extruded 3D buildings (zoom in past
  ~13) colored from OpenStreetMap's building colors, plus hand-picked colors for a few landmarks.
- Route lines for Red, Orange, Blue and Green (B/C/D/E) from MBTA route patterns.
- Live vehicles via the MBTA streaming API (server-sent events), snapped to the track and gliding
  along it between updates.
- 3D trains (Three.js custom layer) with the real number of cars, bending around curves.
- Click a train for its status. Toggle lines with the chips.

## Layout

```
src/
  config.js              line colors, route ids, camera start
  lib/mapStyle.js        the dark map style
  lib/mbta.js            API calls + vehicle normalizing
  lib/polyline.js        encoded polyline decoder
  hooks/useVehicles.js   SSE subscription -> React state
  components/TransitMap.jsx   map, layers, glide animation
  components/Hud.jsx          status + line toggles
```

## Next

- Underground: tunnel geometry, ground-opacity slider, vertical exaggeration.

## Notes

- Anything `VITE_`-prefixed is shipped to the browser. Before deploying publicly, put a small proxy
  (Cloudflare Worker or similar) in front of the MBTA API.
- Attribution: OpenStreetMap contributors, OpenFreeMap, OpenMapTiles, MBTA data (see their terms).
