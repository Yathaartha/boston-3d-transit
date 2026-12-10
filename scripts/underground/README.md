# Underground data generator

Builds `src/data/underground.json`: every subway, light rail, commuter rail, busway and road
tunnel in the city with a depth at each point, plus underground platforms, indoor station spaces
(lobbies, mezzanines, stairs) and entrances. The app loads it statically. Don't edit the JSON by
hand; change `depths.mjs` or `gen.mjs` and run the generator again.

## Inputs (`cache/`, not committed)

```sh
node scripts/underground/fetch-all.mjs rail     scripts/underground/cache/rail.json
node scripts/underground/fetch-all.mjs stations scripts/underground/cache/stations.json
node scripts/underground/fetch-all.mjs roads    scripts/underground/cache/roads.json
```

These call Overpass (the maps.mail.ru mirror; others refused or timed out). The two MBTA files
come from the v3 API (send your key as the `x-api-key` header):

- `cache/mbta-stations.json`: `https://api-v3.mbta.com/stops?filter[location_type]=1`
- `cache/mbta-silver.json`: `https://api-v3.mbta.com/stops?filter[route]=741,742,743`

## Run

```sh
node scripts/underground/gen.mjs            # -v for a log, --probe=lng,lat,r to dump nodes
```

## How depths are chosen

OSM has no depths, only `layer` and `level`. So:

1. Tunnel ways are joined into a graph at shared nodes and densified every 15 m.
2. Fixed depths:
   - Portals are 0. A metro portal is where a tunnel meets a surface track; for other tunnels it is an open end.
   - Tracks beside mapped platforms take the station depth from `depths.mjs`. Stacked platforms (Harvard, Porter) are ranked by OSM level, and the destination in the platform name picks the right track.
   - Lines without mapped platforms are fixed at the MBTA station point.
   - A few low points under water (the harbor, the Charles, Fort Point Channel, the Ted Williams, Sumner and Callahan tunnels) are fixed too.
3. Everything else comes from a relaxation solve between the fixed points, with a weak pull toward a resting depth per OSM layer.
4. Short road underpasses get a 10% ramp floor from their portals.

The known depths are in the comments of `depths.mjs`:

- Porter at 105 ft is the deepest station.
- Aquarium at 50 ft is second.
- Harvard has stacked platforms and a two-level busway.

The rest are educated guesses.
