# Boston Transit 3D

Fun side project (not a product): a 3D model of Boston with live MBTA trains moving through it,
and eventually an underground layer showing subway tunnels. Stack: React + Vite + MapLibre GL
(JSX, no TypeScript). Later: a Three.js custom layer inside MapLibre for train models and tunnels.

## Status

Steps 1-3 run and render in Chrome (checked 2026-12-05 with headless Chrome + live data).
Run: `npm install`, `.env` with `MBTA_API_KEY` (no VITE_ prefix: it must not reach the browser),
`npm run dev`. In dev, `window.__map` is the map. Tests: `npm test` (vitest unit tests in
`src/lib/__tests__/`), `npm run e2e` (needs the dev server: `scripts/e2e/`, a small CDP driver for
headless Chrome, `CHROME` env to point at it; screenshots in `e2e-out/`).

API facts learned on first run:
- The vehicle stream **requires a key**: keyless SSE returns 406. Every vehicle has `carriages`.
- `/shapes?filter[route]=` returns an empty list now. Shapes come from
  `/route_patterns?filter[route]=X&filter[canonical]=true&include=representative_trip.shape`;
  each pattern's `direction_id` tells which way its shape runs.
- OpenFreeMap tiles have every layer/field `mapStyle.js` uses.

## Layout

- `src/config.js` line groups, route ids, colors, camera start. Each group has a `mode`:
  `subway` (Red/Orange/Blue/Green: real OSM tracks once zoomed in), `bus` (Silver Line: SL1-5,
  SLW = routes 741/742/743/751/749/746) and `commuter` (Commuter Rail: every CR- line out of
  South Station and North Station). Only subway route lines fade out for the real tracks (the
  `real` feature property in the route sources) and only subway shapes color real tracks (CR
  runs right beside the Orange Line). `routeName`, `vehicleNoun` ("Bus"/"Train"), `groupLabel`.
- Local buses (group `Bus`, mode `localbus`, ~150 routes): `routes` starts empty and is filled at
  startup by `registerBusRoutes()` (from `fetchBusRoutes`, `/routes?filter[type]=3`, Silver ids
  skipped; `BUS_ROUTES` id -> short/long name, routeName "Route 39"). `ALL_ROUTES` stays the
  static rail + Silver list. `useVehicles` opens two SSE streams: rail/Silver by route, and every
  bus by `filter[route_type]=3` (unknown routes fall back to group Bus; Silver is dropped from the
  bus stream). Shuttle buses during closures (`Shuttle-Generic-Green`...) arrive there too and
  are named "Green Line shuttle". `fetchBusShapes` loads all bus shapes in batches of 40 routes
  (lowest typicality per route+direction) as motion tracks and thin yellow `bus-routes` lines
  (in from z12-13, faint from 17.5). `fetchBusStops` (~6.9k stops, 2 MB, after the stations so
  Silver stop ids are skipped) merges same-name stops within 80m (both sides of a street, busway
  berths) into one `bus-stops` marker (yellow bus sign from z14.6, names from 16.8; click order:
  station, bus stop, car). A bus stop selection carries `bus: true`: predictions/alerts drop the
  route filter, and the highlighted routes are the ones predicted there. Bus glow is smaller and
  fainter; bus badges ("Route 39 · New") only from z16.3. `fleet.js` `Bus` fleet from the
  Wikipedia roster (40 ft D40LF/XDE40/XN40/XE40, 60 ft DE60LFR/XDE60/XE60); `busSide` draws
  40 ft buses without `articulated` (2 doors, 2 axles, no joint).
- Buses on bridges: `bridges.js` also returns road deck segments (half width, one-way direction);
  `carPose(..., bus=true)` puts a bus on the road deck it drives along (within the deck's half
  width, never against a one-way deck, so the Tobin's two decks and ramps work).
- Silver Line has no canonical route patterns: `fetchRouteShapes` falls back to typicality-1
  patterns, filtered by route (asking for 742 also returns 746's). Its stops are curbside stops
  (no parent): same-name stops within 150m merge into one marker whose id is the stop ids
  comma-joined (predictions/alerts accept lists); one beside a same-name station joins it.
  Station highlight only draws a group's routes whose shape passes within 200m of the station.
  Station alerts keep only alerts naming one of the station's stops (the API also returns
  line-wide alerts for every route asked about).
- Ferries (2026-12-08, at the user's request): group `Ferry`, mode `ferry`, 8 `Boat-*` routes in
  the rail stream (live named boats: label = boat name, e.g. "Rookie"; noun "Boat"). Shapes from
  typicality-1 patterns (F6/F7 have canonical ones), deduped by shape id, no depth. Drawn as
  dashed `ferry-routes` lines on the `routes` source (rail layers filter Ferry out), no lane
  offset (selected route: `LANE_OFFSET`, feature `lane`). Piers are `lt0` stops; "Long Wharf
  (North) - Gate 5A/5B/5C" merge into one marker (gate suffix stripped). `fleet.js` FERRY: one
  30m catamaran hull + `train.cabin`; the frame loop pushes both instances (cabin on the hull,
  set back), width boost capped at 2.2x. `trainLayer.js` bodies `hull`/`cabin`: the box has 4
  segments along x so the vertex shader narrows the bow.
- Commuter Rail and Silver Line carry no `carriages`: the label is one bus, or one CR cab car /
  locomotive. `fleet.js` builds a CR push-pull consist around it (6 bi-level coaches + the
  locomotive at the other end); `trainLayer.js` body kinds: steel, pcc, bus (articulated, wheels,
  window band), loco (louvers, yellow stripe), bilevel (two window rows, quarter-point doors).
- `src/lib/mapStyle.js` bright label-free map style, `TILEJSON_URL`; OpenFreeMap glyphs
  (`Noto Sans Bold`) are only used for station names. `groundPaint(g)` = the paint values for
  ground opacity g (layers fade, background shifts from cream to dark earth)
- Roads (`mapStyle.js`, changed 2026-12-06 at the user's request to look like real streets):
  asphalt greys at real curb-to-curb widths per class (`ROAD_M`; tiles have no lanes/width, so
  typical Boston widths, narrower for one-way ways = each carriageway of divided roads), with a
  pixel floor when zoomed out (`widthM`), dark curb casing, concrete sidewalks (z15+, city
  streets), pedestrian streets in paving; from z16 lane paint: double yellow center line on
  two-way main roads, dashed white lane lines (`LANE_PAIR` offsets / one-way center), white
  highway edge lines. Streets have round caps, highways square ones (separate layers). 3D bridge
  decks (`bridges.js` CLASS) use the same asphalt and widths, with a yellow center line on
  two-way decks. `greenery.js` ROAD_HW (grass cut-out, street tree offset) is the carriageway.
- Ground slider (HUD, `ground` state in App): fades the base map and both building paths; the
  Three.js building/bridge materials go transparent with depthWrite off (`setOpacity` in
  `buildings/tiles.js`) so trains behind them show; extrusions are hidden near 0 (they still
  write depth). Route lines, stations and trains stay solid. Groundwork for the x-ray step.
- Stations: `fetchStations()` in mbta.js (one `/stops?filter[route]=` per route, parent
  stations, merged into line groups), `src/lib/stationIcons.js` draws the T icon split into a
  wedge per line; `stations` symbol layer sits above the 3D layer, names from zoom 12.3,
  transfer stations win label collisions, filtered by the enabled lines
- `src/lib/mbta.js` API urls, shape fetch, vehicle normalizer
- `src/lib/polyline.js` polyline decoder
- `src/lib/track.js` shape -> measured track: snap point to distance, distance -> position/heading
  (coords may carry altitude as a 3rd value; the underground step will use it)
- `src/lib/motion.js` per-vehicle state: track matching (direction-aware, sticky), no-backtrack,
  constant-speed glide timed by each vehicle's report interval, off-track fallback, stale flag
- `src/lib/scene3d.js` the one MapLibre custom layer hosting the shared Three.js scene. The map
  is created with `antialias: true` (MSAA): the scene shares MapLibre's GL context, so that is
  the only way to antialias it
- `src/lib/look.js` shared lighting (`shade`: warm sun from SSW + cool sky fill) and distance
  haze (`haze`, measured against the map center's clip w, set per frame in scene3d) for every
  Three.js shader; `withLook(material)` shares the uniforms (re-apply after `.clone()`);
  `skyFor(g)` = MapLibre sky/fog in the same color, darkened by the ground slider
- `src/lib/fleet.js` car number -> real model (builder, year, length, look) per line, generation
  (new >= 2015, mid 1990-2014, old), `describeTrain(v)` for a whole consist. Mixed = old and new
  coupled (common on Green: Type 7 + Type 8). Ranges are best-effort from public fleet lists.
- `src/lib/trainLayer.js` `createTrains(scene3d)`: one InstancedMesh of all cars; the shader
  paints each fleet's look (stainless + stripe, CRRC window band, cream PCC, articulation) and
  fades toward line color when far away
- `src/lib/trainBadges.js` "6 cars · New" HTML labels over trains, zoom 15+, in view only
- `src/lib/buildings/` detailed buildings from zoom 14.5 (`DETAIL_ZOOM` in mapStyle.js; below it
  the plain MapLibre extrusions show). `tiles.js` picks z14 tiles near the camera and runs
  `worker.js` (fetch + decode + `geometry.js`); `style.js` infers the building type (glass
  tower, office, brick, rowhouse, triple-decker, house, shop, industrial) from height, footprint
  and neighborhood boxes, and gives untagged buildings (OSM placeholder 5m, ~95% of houses) a
  typical height; `material.js` draws windows/doors/porches/cornices procedurally in a shader.
- `src/lib/buildings/bridges.js` 3D bridge decks from transportation lines with
  brunnel=bridge (same z14 tiles/worker as buildings): deck, parapets, piers, rails on transit
  decks. Height = 6.5m x OSM `layer`. OSM splits bridges into many ways, so the bridge lines of
  a tile are joined into a graph at shared ends and decks only ramp down (24m, under the tile
  buffer so neighbours agree) near a free end: not shared, not cut by the tile edge, not merging
  into the side of another deck (slip ramps take that deck's height). Short same-class gaps
  between two bridges are bridged. Street-class bridges crossing a highway/railway on dry land
  (Mass Pike, SW Corridor cuts) stay at street level (`FLAT_H`), as do sidewalk paths beside
  them; bridges over water (water layer raster) or joined to higher decks keep their rise.
  Indoor `corridor` and `platform` paths get no deck. Transit deck segments go back to `tiles.js`, whose `carPose()` lifts and
  tilts train cars riding on them. Below DETAIL_ZOOM, `mapStyle.js` draws OSM bridge outline
  polygons as floating slabs instead, and from DETAIL_ZOOM the flat road lines on bridges hide.
- `src/lib/buildings/greenery.js` (worker) plants trees/shrubs/flowers procedurally (tiles have
  no tree points): per-area densities for landcover grass subclasses / wood / scrub / flowerbed and
  landuse cemetery, grouped into groves by noise, plus street trees at the sidewalk of minor to
  primary streets. A 2m raster mask (buildings, water, roads/tracks, paths) keeps them off
  hard surfaces; the mask plus tree shadows goes to the grass shader as an RGBA texture
  (R path, G shadow, B road = discard, A water = discard). `plants.js` (main) draws instanced
  low-poly trees (deciduous, conifer, shrub) and the grass ground. Trees only on tiles within
  `TREE_DIST` of the view center (triangle budget); grass fades as ground² on the slider.
- Real tracks: from zoom 15.3-15.9 (`TRACK_IN`/`TRACK_FULL` in TransitMap.jsx) the schematic
  route lines (two offset copies of each shape) fade out and the real OSM subway/light_rail
  tracks fade in: four at Park Street, Kenmore, Boylston, loops, crossovers, stubs.
  `buildings/tracks.js` (worker) clips them per z14 tile to [lng, lat]; `src/lib/realTracks.js`
  colors each track by voting for the nearest MBTA route shape (light rail only matches
  Green/Mattapan, subway only Red/Orange/Blue; ≥25% of samples near a route and ≥70% of votes,
  since route shapes run 20-30m off on straights; grey if no line runs there; loops/crossovers
  inherit the line they join). Loose ends (not cut by the tile edge, `cutA`/`cutB`) are joined
  to the track ahead (ray) or merged into a parallel neighbour at a shallow switch angle; real
  dead ends (yards) get a bumper bar; service stubs under 20m (collapsed by the tiles) are
  dropped. `snap()`s train
  cars onto the nearest parallel track of their line, blended in over the same zoom range (below
  it trains are drawn too wide for real track spacing). Tracks only exist for loaded building
  tiles (kept, not evicted); the route glow stays faintly as the fallback. Dev: `window.__tracks`.
- `src/lib/landmarks.js` hand-picked landmark colors by feature id (shared by both building paths)
- `src/lib/signs.js` lettering on landmarks: red PRUDENTIAL on all four faces at the top of the
  Prudential Tower's shaft (corners from OSM feature 2402593922), canvas-texture planes 0.5m off
  the walls, depth-tested, faded with the ground slider
- `src/lib/famous/` hand-built landmark models in one Three.js group (`createFamous`, all zooms,
  ground-slider fade; dev: `window.__famous.stats()`). `osmData.js` is generated from Overpass
  dumps (bridge axes, Longfellow piers from bumps in the OSM outline, Zakim towers from its
  notches, the Library's McKim half of its relation, Old North / Frog Pond outlines).
  `bridgeSpecs.js` (shared with the tile worker): deck-height profiles along each famous bridge's
  axis; `bridges.js` blends OSM decks to them (`deckOverride`, by OSM layer: Zakim/Tobin only
  layer 2+, Tobin layer 3 = upper deck) and skips its generic piers there. `bridgeModels.js`:
  Zakim (inverted-Y towers, two-plane main-span fans, median back-span fans, cantilevered lanes),
  Longfellow (11 arches, granite piers, 4 towers), Tobin (green cantilever + Little Mystic truss,
  double deck, bents), Public Garden footbridge. `landmarkModels.js`: BPL McKim building (canvas
  facades with the real frieze inscriptions, red tile ring roof, courtyard), State House gold
  dome, Old North Church, Bunker Hill obelisk, Soldiers and Sailors Monument, Parkman Bandstand,
  Brewer Fountain, Washington statue; seasonal by today's date: Frog Pond skating rink
  (Nov 15-Mar 15), Common Christmas tree (Nov 28-Jan 7), fountain dry in winter. Replaced OSM
  buildings: `REPLACED_AREAS` in `landmarks.js` (building centers inside are skipped by the
  detail path) and `REPLACED_IDS` / `REPLACED_BRIDGE_IDS` for the low-zoom MapLibre layers.
- Freedom Trail: `src/data/freedomTrail.json` (OSM route relation, simplified, plus the 16 sites)
  is a style source; red brick line layers under the 3D layer, numbered site medallions and names
  (`freedom-sites*`) above it, under the stations.
- Airport (Logan): `mapStyle.js` draws the `aeroway` layer: aerodrome tint, aprons, taxiways
  and runways widened to real meters (`meters()`), runway edge lines / dashed centerline /
  numbers, yellow taxiway centerlines. `greenery.js` stamps runways/taxiways/aprons into the
  road mask (the grass shader cuts them out) and plants nothing inside the aerodrome
- Underground (step 4, 2026-12-06): `src/data/underground.json` generated by
  `scripts/underground/` (README there: OSM tunnels via Overpass, MBTA stations; depths are
  facts where known, else guesses, solved along the tunnel graph between portals 0, stations
  from `depths.mjs`, and low points under water). Don't hand-edit the JSON.
  - `src/lib/underground/data.js`: `shapeWithDepth(coords, group, routeId)` gives each MBTA shape point
    the depth of the tunnel it runs along (per-family tunnels, direction-aware, so the stacked
    Harvard/Porter tracks and one-way road tubes match). Road runs must enter at a portal. Buses
    only use Harvard's busway on the routes in `HARVARD_TUNNEL_ROUTES`, so route 1 stays on Mass Ave.
  - `src/lib/underground/index.js` `createUnderground(scene3d)`: one shader for everything.
    - Each vertex stores its real depth and its offset from its track. The shader puts it at
      `z = -depth * uD + offset * uEx`.
    - Uniforms: `uD` = reveal × the Depth slider, `uEx` = the trains' zoomed-out width boost.
    - Solid mesh: track beds with rails, roads with lanes, platforms, lobby floors, sloped stairs.
    - Glass mesh (no depth write): tunnel shells with ring joints, a line-color band and lamps;
      bored tubes for the Red Line north of Harvard and Blue under the harbor; station rooms;
      lit entrance shafts. Abandoned tunnels (Harvard's 1912-1983 alignment) are brown shells.
  - TransitMap:
    - `revealFor(ground)` = 1 - smoothstep(0.3, 0.98, ground).
    - Car `alt = c.alt * D`. Pitch comes from `rise` (motion.js, front minus rear altitude).
      Bridge poses are skipped below ground.
    - `projectAt()` (MapLibre's transform with an elevation) handles click hit-testing;
      badges shift by marker offset.
    - Street-level route lines, glows and bus stops dim as it reveals.
  - HUD: "Go underground" (animates ground to 4%) and the Depth × slider (`depthEx` in App, 1-6,
    default 3).
  - Dev globals: `window.__underground.stats()` and `window.__cars()`.
- Sun, night and weather (2026-12-06):
  - `src/lib/sun.js`: sun azimuth/altitude (SunCalc formulas), `sunTimes`.
  - `src/lib/weather.js`: Open-Meteo current weather (keyless, Boston coordinates only, every
    10 min), turned into `{ cloud, precip, intensity, fog, snowCover, ... }`; `PRESETS` for the HUD
    override.
  - `src/lib/environment.js` `computeEnv(date, weather)`:
    - light: sun direction/color (golden when low, moon after dark), sky fill, `night` 0-1;
    - sky and haze: sky colors, fog density;
    - base map: night/overcast/golden tint, extrusion light.
  - `applyEnv` sets the shared uniforms in `look.js`: `uSunDir`, `uSunColor`, `uAmbLow/High`,
    `uNight`, `uSnow`, `uFogDensity`.
  - Shader helpers in `look.js`:
    - `shade` = sun light plus snow on upward faces;
    - `shadeLit` has no snow (trains);
    - `shadeFixed` is the old constant light (tunnels, trains underground);
    - `groundLight` scales the unlit grass relative to the reference midday.
  - At night:
    - buildings light about a third of their windows plus shop fronts (`gLit` in `buildings/material.js`);
    - trains light their windows and headlights (also in tunnels);
    - the map gets a `night-tint` background layer and a `street-glow` streetlight line layer
      (both under `bridges`), and `buildingColorLit` darkens the low-zoom extrusions.
  - `src/lib/precip.js`: rain streaks and snow points in a box around the view center that scales
    with zoom (drops wrap in world space). TransitMap ticks it each frame while active.
  - `useEnvironment(offsetH, mode)` (App).
  - `EnvControls.jsx` in the HUD: temp/label, sunrise/sunset, Live/Clear/Clouds/Rain/Snow/Fog,
    time slider ±12h.
  - Dev: `window.__env`.
- Follow camera (2026-12-06): "Follow this train" in TrainPanel (`following` in App ->
  TransitMap `follow` id).
  - The frame loop `jumpTo`s toward the middle car, bearing along its heading.
  - The first seconds ease the zoom to `FOLLOW_ZOOM` 18 (was 17.2; closer at the user's request,
    2026-12-08) and the pitch to 64 (by real time, so slow frames still get there).
  - While a mouse button / finger is down the camera holds still (`pressedRef`): a `jumpTo`
    resets MapLibre's gesture handlers, so on slow frames `dragstart` never fired.
  - Underground trains are aimed at through the street (back by depth × tan(pitch)).
  - A user drag or rotate ends it. `stopFollow` clears the ref at once: one more `jumpTo` would
    abort the drag and turn its mouseup into a map click that deselects.
- Attribution control lists MBTA and Open-Meteo (custom attribution).
- Performance (2026-12-08, at the user's request). Keep these when changing the frame loop:
  - `placeVehicles` (TransitMap frame loop): glow points for every vehicle, but 3D cars (track
    snap, deck pose, instances, hit targets, badges) only for vehicles inside the view bounds
    padded by 700m, plus the followed one. `window.__cars()` therefore lists in-view cars only.
  - Cars are re-placed only as often as needed for 0.4px steps at 25 m/s (every frame from
    z~16, ~10/s at z13, at least 4/s); data changes (`dirty`), zooming and following go at once.
  - The `vehicles` glow GeoJSON goes to MapLibre at most every 100ms (each setData re-indexes
    in its worker).
  - `track.js` `snapToTrack`: lazy 150m segment grid per track, ring search with an exact stop
    rule, optional `maxOffset` early-out (motion passes SNAP_MAX_M + the direction penalty).
  - `realTracks.js` rebuilds lazily (once per tile burst, not per tile: was quadratic); grid
    keys are numbers (`ck(i, j)`), as in `tiles.js` deck lookups (plus a last-tile memo).
  - `fleet.js` `trainOf(v)` caches `describeTrain` per vehicle object (App's age tally, panels,
    map); `train.lengths` is precomputed.
  - Dev: `window.__frameStats` = { frames, updates, still, ms, cars }. Measured headless
    (software GL, so fps is GPU-bound): JS 54 -> 26 ms/s at z11.5, 25 -> 16 ms/s downtown
    (1028 -> ~140 3D cars), heap 199 -> 122 MB downtown.
- Editing note: write files as UTF-8 with LF endings. PowerShell `Get-Content` without
  `-Encoding utf8` mangles `·`/`×`, and `WriteAllLines` writes CRLF.
- `src/hooks/useVehicles.js` SSE subscription -> React state (batched every 200ms)
- `src/components/TransitMap.jsx` map layers, glow halos (click target), per-frame car placement
- `src/components/Hud.jsx` status pill, train count, line toggles, trains by age
- Hover popup: route, car number, age tag, car count, models in the consist
- Click a train to select it (click empty map or Esc to let go): `src/hooks/useTripPlan.js`
  loads the trip's predictions (`/predictions?filter[trip]=&include=stop,trip`, every 20s and
  on each new stop) and shape (`/trips/{id}?include=shape`); `src/components/TrainPanel.jsx`
  shows next stop and every remaining stop with ETAs; the map highlights the trip's route,
  dims the other lines, dots the remaining stops and tags the next and last stop
- Click a station (T icon) to select it instead (a train and a station are never selected at
  once; the icon is drawn above trains so it wins, then a car body, then near cars, then glow):
  `src/hooks/useStationPredictions.js` polls `/predictions?filter[stop]=place-…&filter[route]=`
  (parent id covers all platforms; predictions without a departure = trains ending here, dropped)
  and `/alerts?filter[stop]=&filter[datetime]=NOW` (suspensions, closures, shuttles...) every
  20s; `src/components/StationPanel.jsx` lists the next 4 trains per line and direction with
  ETAs, the live train's number/age/cars, Boarding/Arriving, and "no trains" per idle line; a row
  click selects that train. The map highlights every route through the station (both
  directions), rings it and gives the trains due there the selected glow (`trainIds`)

- Improvements round (2026-12-08, at the user's request: "do all of these"):
  - Startup cache: `getJson(url, { maxAge })` in mbta.js keeps static API answers (shapes, stops,
    bus routes) a day in Cache Storage `mbta-static-v1`, falls back to a stale copy offline.
    Build splits vendor chunks (maplibre, three, react) in vite.config.js.
  - GPU memory: `buildings/gpu.js` `indexArray` (Uint16 indices when they fit) and
    `freeAfterUpload` / `freeInstancesAfterUpload` (drop CPU copies once on the GPU) for buildings,
    bridges, greenery. `tiles.js` MAX_TILES 24.
  - Coasting (motion.js): between fixes a vehicle keeps going at its measured speed (EMA from
    fixes; `TYPICAL_SPEED` per line before that) toward its next stop (`setStops`, platform
    positions from `fetchStopPoints`, snapped onto the track once and cached in
    `track.stopDist`), eased to rest there, at most 2 min; frozen when it reports STOPPED_AT; a
    fix behind the drawn train still holds it. Dev A/B: `window.__motion.noCoast = true`.
  - `lib/insights.js` + `usePolling`: HUD "Color by" Line / Crowding (per car where the train
    reports carriages, else per vehicle) / Delay (Commuter Rail and ferries vs. timetable, from
    predictions with `include=schedule`). Service alerts (suspension, shuttle, closures, ...):
    HUD list + red dashed `alert-lines` (route shape sliced between the named stops) and
    `alert-stops` rings, hover popup; "on map" checkbox. TrainPanel shows delay/crowding tags.
  - Replay: `lib/recorder.js` records the live feed (last hour) in typed arrays (meta objects
    only on change, keyframes every 2 min, compaction). `useReplay` (speeds 1/5/20/60x) swaps the
    vehicle list in App; TransitMap passes `timeScale`/`clock` to motion. `ReplayBar.jsx`.
    Panels' predictions stay live.
  - Station models (`famous/stationModels.js`): Park Street kiosks, Government Center glass
    headhouse, and every entrance from underground.json as stair railings or a lift box with a
    T-sign post.
  - Tours (`lib/tours.js`, HUD Explore): scripted camera flights with ground fades, ending by
    following the nearest live vehicle of a line; any mouse/wheel/touch aborts.
  - Sound (`lib/sound.js`, off by default): synthesized city hum, train rumble by nearest car
    distance, rain; Web Audio only, nothing downloaded.
  - Polish: lit windows vary per night (`uNightSeed`) and thin out late (`litShareAt` by Boston
    hour); ferries draw a foam wake (`BODY.wake`, length by speed); time slider ±72 h.
  - Mobile (<= 640px): HUD across the top, starts folded (fold button everywhere), panels are
    bottom sheets; attribution stays.

- Staying on the route and knowing the level (2026-12-08, at the user's request: vehicles drifted
  off their routes and some moved sideways; a Red Line train ran under the Longfellow):
  - motion.js track choice, in order: the vehicle's own trip shape (`setTripTrack`; TransitMap
    fetches `fetchTripShapes` every 10s for `offRouteTrips()`, once its route's shapes are in),
    its route's shapes (buses within 60m, rail 120m, ferries 450m), then for Bus/Silver any bus
    route shape along its street in its direction (`pickStreet`: tracks built with
    `street: true`, coarse grid, within 35m and ~40 degrees of its heading). Shuttles
    (`Shuttle-Generic*`, trips `BL-...`) have no route or trip shapes, so streets only.
  - A fix off every track keeps the vehicle on the track it was on, holding still: rail within
    800m always (GPS in tunnels/sheds), buses within 400m for 2 fixes (then it is a detour).
  - Free (no track) vehicles face their direction of travel, not a stale or missing bearing.
  - Glides are capped at a plausible speed (buses 22 m/s, ferries 18, rail 35); farther = jump.
  - Above ground: `src/lib/elevation.js` `liftShape` bakes known structures into a line's
    shape altitude (positive = meters up): the Red Line over the Longfellow and the Charles/MGH
    viaduct (from the Longfellow spec's axis). Before, heights only came from the detail-tile
    decks (zoom 14.5+, near the camera), so zoomed out the train ran through the bridge model at
    street level. `sceneAlt(alt, D)` in TransitMap: up in real meters, down times reveal x depth.
  - No trains run on the Zakim (a highway bridge): the Orange Line crosses the Charles in a
    tunnel and the Commuter Rail on the low drawbridges under it.
  - The selected vehicle's level goes to the train panel ("Underground · 7 m down", "Above the
    street · 7 m up", "Street level"): TransitMap `levelFor` / `onLevel`.

## Roadmap (agreed plan)

1. DONE: map, 3D buildings, route lines, live vehicles.
2. DONE: vehicles snapped to route shapes, glide by distance along the line.
3. DONE: 3D trains (procedural boxes, real car count, bend on curves) via Three.js custom layer.
   Width/height are exaggerated when zoomed out. Cars are depth-tested, so buildings over the
   tracks hide them (seen on the covered Orange Line); the underground step fixes that once the
   ground is faded (trains sink below the street).
4. DONE (2026-12-06): Underground. Real OSM tunnel routes with solved depths, platforms, lobbies,
   stairs, entrance shafts, busways and road tunnels. Trains sink with the ground slider. There
   is a Depth × slider. Harvard was done with extra care at the user's request: stacked Red Line
   platforms (outbound 8 m above inbound 13 m), the two-level bus tunnel, and the abandoned Eliot
   alignment tunnel. Possible next: a follow camera into tunnels, and depth labels.
5. DONE (2026-12-06): follow-a-train camera, real sun, night mode, live weather. Then other lines. (Buses: done 2026-12-06, ~330 more vehicles in the
   same instanced mesh.)

## Decisions and constraints

- Visual style (changed 2026-12-05 at the user's request, replacing the dark "neon blueprint"):
  bright and colorful daytime map. Buildings use OSM `colour` where mapped, a few hand-picked
  landmark colors by feature id (`LANDMARK_COLORS` in `mapStyle.js`), else a pastel height ramp.
  Trains are solid cars in line color with outline, windows and headlights. Exception (also
  2026-12-06, at the user's request): roads are realistic asphalt with lane paint, not the
  earlier white/yellow cartoon streets.
- Buildings get procedural detail, not real facades (no imagery). OpenFreeMap z14 tiles merge
  buildings into multipolygons and the building layer has no type field; each polygon is one
  building. Tiles have a 64-unit buffer: footprints inside it are built whole, once, in the tile
  holding their centroid; bigger ones are clipped to the tile.
- Two tracks per line, right-hand running: each direction's shape is drawn with `line-offset`
  to the right of travel, and trains are shifted the same distance right of their heading
  (`trackLateral` in TransitMap.jsx: 2.1m, widened with the zoomed-out train exaggeration; the
  line-offset expression is derived from the same function so lines and trains agree).
- Dev-only globals: `window.__map`, `window.__buildings.stats()`.
- Roads are grey asphalt (no orange/yellow road fills) so they never read as a transit line;
  the only yellow on streets is center-line paint and, zoomed out, the bus route lines.
- Vite's watcher here sometimes misses a second quick edit to a file and serves a stale module
  (e.g. "X is not defined" for something that is imported). Touch the file to refresh it.
- Underground positions are unreliable (no GPS in tunnels): fall back to stop status/predictions
  and fade or flag stale vehicles.
- The MBTA key never ships to the browser (2026-12-08): the app calls `MBTA_API` = `/mbta` (or
  `VITE_MBTA_API_BASE`). In dev/preview `vite.config.js` proxies `/mbta` to api-v3 adding
  `x-api-key` from `MBTA_API_KEY`. For a public deploy, `proxy/` is a Cloudflare Worker doing the
  same (path allowlist, GET only, CORS `ALLOWED_ORIGIN`); set `VITE_MBTA_API_BASE` to its URL.
- Keep scope to downtown / Back Bay / Cambridge and the subway lines, plus (added 2026-12-06 at
  the user's request) the Silver Line and every Commuter Rail line with all its stations, and
  (also 2026-12-06, at the user's request) every MBTA bus route with its stops, and (2026-12-08)
  the MBTA ferries with their piers. No list view,
  trip planner, or PWA for now.
- Attribution required: OpenStreetMap contributors, OpenFreeMap, OpenMapTiles, MBTA.
