import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { mapStyle, DETAIL_ZOOM, groundPaint, buildingColorLit, bridgeColorLit } from '../lib/mapStyle';
import { applyEnv } from '../lib/environment';
import { createPrecip } from '../lib/precip';
import { fetchRouteShapes, fetchStations, fetchBusRoutes, fetchBusShapes, fetchBusStops, fetchStopPoints, fetchTripShapes } from '../lib/mbta';
import { addStationIcon, addBusStopIcon } from '../lib/stationIcons';
import { skyFor } from '../lib/look';
import { makeProjector, buildTrack, snapToTrack, pointAt } from '../lib/track';
import { CROWD, NO_DATA_COLOR, crowdLevel, delayClass } from '../lib/insights';
import { VehicleMotion } from '../lib/motion';
import { createScene3D } from '../lib/scene3d';
import { createTrains } from '../lib/trainLayer';
import { createBuildingTiles } from '../lib/buildings/tiles';
import { createBadges } from '../lib/trainBadges';
import { trainOf, paintFor, groupText, carsText, GENERATION } from '../lib/fleet';
import { createRealTracks } from '../lib/realTracks';
import { createSigns } from '../lib/signs';
import { createFamous } from '../lib/famous';
import { createUnderground } from '../lib/underground';
import { shapeWithDepth } from '../lib/underground/data';
import { liftShape } from '../lib/elevation';
import {
  BOSTON_VIEW, GROUPS, GROUP_BY_ID, ROUTE_TO_GROUP, SUBWAY_GROUPS, routeName, vehicleNoun, registerBusRoutes, isFerryRoute,
} from '../config';

const SUBWAY_SET = new Set(SUBWAY_GROUPS);
const isSubwayRoute = (routeId) => SUBWAY_SET.has(ROUTE_TO_GROUP[routeId]);
// Follow camera: zoom and tilt it eases in to (close behind the train: a car fills a good part
// of the screen).
const FOLLOW_ZOOM = 18;
const FOLLOW_PITCH = 64;

// From TRACK_IN to TRACK_FULL the schematic route lines (two offset copies of each MBTA shape)
// give way to the real tracks from OSM, and trains glide onto them. Below it, trains are drawn
// wider than life, too wide for real track spacing.
const TRACK_IN = 15.3;
const TRACK_FULL = 15.9;
// Only subway lines (feature property `real`) have real tracks to hand over to; Silver Line
// and Commuter Rail keep their route lines.
const fadeOut = (v) => ['interpolate', ['linear'], ['zoom'], TRACK_IN, v, TRACK_FULL, ['case', ['==', ['get', 'real'], true], 0, v]];
const fadeIn = (v) => ['interpolate', ['linear'], ['zoom'], TRACK_IN, 0, TRACK_FULL, v];
const TRACK_COLOR = ['match', ['get', 'group'], ...GROUPS.flatMap((g) => [g.id, g.color]), '#9aa0aa'];
const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
// Bus route lines: in from zoom 12-13, and faint at street level (where they would read as the
// roads' yellow center lines, and the buses themselves show the way).
const busRouteOpacity = (v) => ['interpolate', ['linear'], ['zoom'], 12, 0, 13, v, 16, v, 17.5, v * 0.3];

// Popup body for one vehicle: line and car number, consist (cars, age, models), status.
function trainInfo(v, stale) {
  const t = trainOf(v);
  const el = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = `${routeName(v.routeId)} · ${vehicleNoun(v.routeId)} ${v.label}`;
  el.append(title);

  const row = document.createElement('div');
  row.className = 'consist';
  if (t.gen) {
    const tag = document.createElement('b');
    tag.textContent = GENERATION[t.gen].label;
    tag.style.background = GENERATION[t.gen].color;
    row.append(tag);
  }
  row.append(` ${carsText(t)}`);
  el.append(row);

  if (t.known) {
    const list = document.createElement('ul');
    for (const g of t.groups) {
      const li = document.createElement('li');
      li.textContent = groupText(g);
      list.append(li);
    }
    el.append(list);
  }

  const detail = document.createElement('span');
  const bits = [STATUS_TEXT[v.status] || 'Tracking'];
  if (v.occupancy) bits.push(v.occupancy.toLowerCase().replace(/_/g, ' '));
  if (stale) bits.push('no recent update');
  detail.textContent = bits.join(' · ');
  el.append(detail);
  return el;
}

const EMPTY = { type: 'FeatureCollection', features: [] };
const WAKE_LOOK = { body: 'wake' };

// Service alerts drawn on the map.
const ALERT_TITLE = {
  SUSPENSION: 'Service suspended', SHUTTLE: 'Shuttle buses replace trains', STATION_CLOSURE: 'Station closed',
  STOP_CLOSURE: 'Stop closed', DETOUR: 'Detour', SERVICE_CHANGE: 'Service change', DELAY: 'Delays', CANCELLATION: 'Cancellations',
};
const ALERT_STRETCH = new Set(['SUSPENSION', 'SHUTTLE', 'DETOUR', 'SERVICE_CHANGE']);
// Points within 120m of one another (a station and its platforms) become one.
function nearbyMerged(pts) {
  const out = [];
  for (const p of pts) {
    if (!out.some((q) => Math.hypot((p[0] - q[0]) * 82000, (p[1] - q[1]) * 111000) < 120)) out.push(p);
  }
  return out;
}
// The part of a measured track between two distances, as [lng, lat] coordinates.
function sliceTrack(track, lo, hi) {
  const a = pointAt(track, lo);
  const b = pointAt(track, hi);
  const out = [[a.lng, a.lat]];
  for (let i = 0; i < track.coords.length; i++) {
    if (track.cum[i] > lo && track.cum[i] < hi) out.push([track.coords[i][0], track.coords[i][1]]);
  }
  out.push([b.lng, b.lat]);
  return out;
}

// Vehicle colors for the crowding / delay views (whole vehicle; cars may differ in crowding).
const crowdColor = (level) => (level == null ? NO_DATA_COLOR : CROWD[level].color);
function vehicleCrowd(v) {
  let level = crowdLevel(v.occupancy);
  for (const [status, pct] of v.carOccupancy || []) {
    const l = crowdLevel(status, pct);
    if (l != null && (level == null || l > level)) level = l;
  }
  return level;
}

const STATUS_TEXT = {
  INCOMING_AT: 'Approaching a station',
  STOPPED_AT: 'Stopped at a station',
  IN_TRANSIT_TO: 'In transit',
};

// Real cars are ~3m wide: a couple of pixels when zoomed out. Fatten them (not lengthen,
// which would push cars off the track) until you zoom in.
const exaggeration = (zoom) => Math.min(5, Math.max(1, 2 ** (16.5 - zoom)));

// Shape altitude -> scene altitude: above the street (bridges, viaducts) in real meters, below it
// (tunnels) times D, the reveal x depth exaggeration.
const sceneAlt = (alt, D) => (alt > 0 ? alt : alt * D);

// Two tracks per line, right-hand running: each direction's route shape is drawn offset to the
// right of its direction of travel, and each train sits the same distance right of its heading.
// Real track centers are ~4.2m apart; zoomed out, the spacing grows with the trains' width boost
// so trains on adjacent tracks never overlap.
const TRACK_HALF_SPACING_M = 2.1;
const trackLateral = (zoom) => TRACK_HALF_SPACING_M * exaggeration(zoom);
// The same distance in screen pixels for MapLibre's line-offset (512px tiles).
const M_PER_PX_Z0 = 78271.517 * Math.cos((BOSTON_VIEW.center[1] * Math.PI) / 180);
const lateralPx = (z) => (trackLateral(z) * 2 ** z) / M_PER_PX_Z0;
const EX_MAX_ZOOM = 16.5 - Math.log2(5); // below this the width boost is capped at 5x
// Exact: between these stops the offset is a constant times 2^zoom.
const TRACK_OFFSET = [
  'interpolate', ['exponential', 2], ['zoom'],
  ...[9, EX_MAX_ZOOM, 16.5, 22].flatMap((z) => [z, lateralPx(z)]),
];
// The same for the selected route, whose features say whether they keep a lane (boats don't).
const LANE_OFFSET = [
  'interpolate', ['exponential', 2], ['zoom'],
  ...[9, EX_MAX_ZOOM, 16.5, 22].flatMap((z) => [z, ['case', ['get', 'lane'], lateralPx(z), 0]]),
];

// Screen point of a lng/lat at an altitude (m, negative = underground). MapLibre's public
// project() is ground-only; its transform takes an elevation.
export function projectAt(map, lng, lat, alt = 0) {
  const t = map.transform;
  if (!alt || !t.coordinatePoint || !t.locationCoordinate) return map.project([lng, lat]);
  return t.coordinatePoint(t.locationCoordinate({ lng, lat }), alt);
}

// Meters per screen pixel at a zoom (512px tiles), for click hit-testing cars.
const metersPerPx = (zoom, lat) => (78271.517 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;

// selection, or null:
//   { kind: 'train', id, trainIds, routeId, directionId, color, shape, stops } for a train;
//   { kind: 'station', id, trainIds, routes: [{ routeId, color }], color, stops: [station] }.
// trainIds get the highlighted glow (the selected train, or the trains due at the station).
// onSelect(trainId | null), onSelectStation({ id, name, groups, lng, lat } | null).
// How far the underground is revealed for a ground opacity: nothing at full ground, everything
// (sunk to its exaggerated depth) once the ground is mostly faded.
const revealFor = (ground) => 1 - smoothstep(0.3, 0.98, ground);

// ground: base map opacity 0-1 (buildings, streets, water, land).
// depthEx: vertical exaggeration of the underground (real tunnels are only 5-32m deep).
// env: sun, sky, night and weather (environment.js computeEnv), or null for the default day.
// follow: a vehicle id the camera rides along with, or null; onFollowEnd() when the user takes
// the camera back (drag or rotate).
export default function TransitMap({
  vehicles, enabled, selection, onSelect, onSelectStation, ground = 1, depthEx = 3, env = null, follow = null, onFollowEnd,
  colorBy = 'line', delays = null, alerts = null, showAlerts = true, mapRef: outerMapRef = null,
  replay = null, sound = null, levelFor = null, onLevel,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const proj = useRef(makeProjector(BOSTON_VIEW.center)).current;
  const motion = useRef(new VehicleMotion(proj)).current;
  const realTracks = useRef(createRealTracks(proj)).current;
  const vehiclesRef = useRef(vehicles);
  const trainsRef = useRef(null);
  const badgesRef = useRef(null);
  const buildingsRef = useRef(null);
  const signsRef = useRef(null);
  const famousRef = useRef(null);
  const undergroundRef = useRef(null);
  const precipRef = useRef(null);
  const sceneRef = useRef(null);
  const followRef = useRef({ id: follow, since: 0 });
  const pressedRef = useRef(false); // a mouse button / finger is down on the map
  const releaseListeners = useRef(null);
  const onFollowEndRef = useRef(onFollowEnd);
  onFollowEndRef.current = onFollowEnd;
  const depthRef = useRef({ reveal: revealFor(ground), exag: depthEx }); // read every frame
  const colorRef = useRef({ mode: colorBy, delays }); // vehicle coloring, read every update
  const stationPointsRef = useRef(new Map()); // station / stop id -> [lng, lat] (alert markers)
  const [stationsReady, setStationsReady] = useState(false);
  const shapesRef = useRef(new Map()); // routeId -> [{ directionId, coords }]
  const carsRef = useRef([]); // last frame's cars, for click hit-testing
  const selectedRef = useRef(new Set(selection?.trainIds || []));
  // levelFor: the vehicle whose level (underground / street / up on a bridge) goes to onLevel.
  const levelRef = useRef({ id: levelFor, onLevel, last: null });
  levelRef.current.id = levelFor;
  levelRef.current.onLevel = onLevel;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onSelectStationRef = useRef(onSelectStation);
  onSelectStationRef.current = onSelectStation;
  const stopMarkers = useRef([]);
  const pushTracksRef = useRef(null);
  const enabledRef = useRef(enabled);
  const dirty = useRef(false);
  const [ready, setReady] = useState(false);
  const [shapesReady, setShapesReady] = useState(false);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let buildings = null;
    let signs = null;
    let famous = null;
    let underground = null;
    let precip = null;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: mapStyle,
      ...BOSTON_VIEW,
      minZoom: 9,
      maxPitch: 80,
      antialias: true, // MSAA for the 3D scene, which shares MapLibre's GL context
      attributionControl: {
        customAttribution: 'Transit data <a href="https://www.mbta.com/developers">MBTA</a> | Weather <a href="https://open-meteo.com/">Open-Meteo</a>',
      },
    });
    mapRef.current = map;
    if (outerMapRef) outerMapRef.current = map; // App: camera tours
    if (import.meta.env.DEV) window.__map = map; // poke at it from the console
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.on('zoom', () => (dirty.current = true));

    // Following a train: a drag or a rotation by the user hands the camera back.
    // Stop at once: one more jumpTo from the frame loop would abort the user's drag (and its
    // mouseup would then count as a click on the map).
    const stopFollow = (e) => {
      if (!e.originalEvent || !followRef.current.id) return;
      followRef.current = { id: null, since: 0 };
      onFollowEndRef.current?.();
    };
    map.on('dragstart', stopFollow);
    map.on('rotatestart', stopFollow);
    // While a button or finger is down the camera holds still: a jumpTo resets MapLibre's
    // gesture handlers, so on a slow frame the drag would never start (and its mouseup would
    // count as a click that deselects the train).
    const canvasBox = map.getCanvasContainer();
    const press = () => (pressedRef.current = true);
    const release = () => (pressedRef.current = false);
    canvasBox.addEventListener('mousedown', press);
    canvasBox.addEventListener('touchstart', press, { passive: true });
    window.addEventListener('mouseup', release);
    window.addEventListener('touchend', release);
    window.addEventListener('touchcancel', release);
    releaseListeners.current = () => {
      canvasBox.removeEventListener('mousedown', press);
      canvasBox.removeEventListener('touchstart', press);
      window.removeEventListener('mouseup', release);
      window.removeEventListener('touchend', release);
      window.removeEventListener('touchcancel', release);
    };

    map.on('load', () => {
      // Night: a tint over the ground (under bridges, buildings, lines and the 3D scene), and the
      // warm glow of streetlights along the streets above it.
      map.addLayer({
        id: 'night-tint',
        type: 'background',
        paint: { 'background-color': '#0a1230', 'background-opacity': 0 },
      }, 'bridges');
      map.addLayer({
        id: 'street-glow',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['all',
          ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']]],
          ['!=', ['get', 'brunnel'], 'tunnel']],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['match', ['get', 'class'], ['motorway', 'trunk'], '#ffc46b', '#ffb14e'],
          'line-width': ['interpolate', ['exponential', 2], ['zoom'], 11, 1.2, 14, 5, 17, 34, 20, 200],
          'line-blur': ['interpolate', ['exponential', 2], ['zoom'], 11, 1, 14, 4, 17, 26, 20, 160],
          'line-opacity': 0,
        },
      }, 'bridges');

      // Bus routes: thin yellow lines under the rail lines once zoomed in a little, one per
      // direction to the right of travel (like the rail lines and the buses on them).
      map.addSource('bus-routes', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'bus-routes-casing',
        type: 'line',
        source: 'bus-routes',
        minzoom: 12,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.6, 16, 4, 19, 7],
          'line-offset': TRACK_OFFSET,
          'line-opacity': busRouteOpacity(0.8),
        },
      });
      map.addLayer({
        id: 'bus-routes',
        type: 'line',
        source: 'bus-routes',
        minzoom: 12,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': GROUP_BY_ID.Bus.color,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 2, 19, 4],
          'line-offset': TRACK_OFFSET,
          'line-opacity': busRouteOpacity(0.9),
        },
      });

      // Route lines: soft glow, white casing, colored core
      map.addSource('routes', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'routes-glow',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 16, 22],
          'line-blur': 8,
          'line-opacity': 0.3,
        },
      });
      map.addLayer({
        id: 'routes-casing',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.4, 16, 5.5, 19, 10],
          'line-offset': TRACK_OFFSET,
        },
      });
      map.addLayer({
        id: 'routes-core',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 16, 3.2, 19, 6],
          'line-offset': TRACK_OFFSET,
          'line-opacity': fadeOut(1),
        },
      });

      // Ferry routes: dashed sea lanes across the harbor (one lane for both directions, boats
      // keep no side). Same source as the rail lines; the rail layers leave them out.
      map.addLayer({
        id: 'ferry-routes-casing',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'group'], 'Ferry'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.6, 16, 6, 19, 10],
          'line-opacity': 0.7,
        },
      });
      map.addLayer({
        id: 'ferry-routes',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'group'], 'Ferry'],
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': GROUP_BY_ID.Ferry.color,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.4, 16, 3.4, 19, 6],
          'line-dasharray': [2.2, 1.6],
        },
      });

      // Real tracks once zoomed in: every track OSM maps (four at Park Street, crossovers,
      // loops), colored by the line using it; grey where no line runs (yards, connections).
      map.addSource('real-tracks', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'real-tracks-casing',
        type: 'line',
        source: 'real-tracks',
        minzoom: TRACK_IN,
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['exponential', 2], ['zoom'], 15, 2.2, 18, 6, 21, 30],
          'line-opacity': fadeIn(1),
        },
      });
      map.addLayer({
        id: 'real-tracks',
        type: 'line',
        source: 'real-tracks',
        minzoom: TRACK_IN,
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': TRACK_COLOR,
          'line-width': [
            'interpolate', ['exponential', 2], ['zoom'],
            15, ['case', ['==', ['get', 'group'], 'none'], 0.8, 1.2],
            18, ['case', ['==', ['get', 'group'], 'none'], 2, 3.4],
            21, ['case', ['==', ['get', 'group'], 'none'], 10, 20],
          ],
          'line-opacity': fadeIn(1),
        },
      });

      // The selected train's route: a bold line over its track, and its remaining stops.
      map.addSource('selected-route', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'selected-route-glow',
        type: 'line',
        source: 'selected-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 14, 16, 36],
          'line-blur': 10,
          'line-opacity': 0.55,
          'line-offset': LANE_OFFSET,
        },
      });
      map.addLayer({
        id: 'selected-route-casing',
        type: 'line',
        source: 'selected-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 16, 12, 19, 18],
          'line-offset': LANE_OFFSET,
          'line-opacity': fadeOut(1), // zoomed in, the real tracks carry the highlight
        },
      });
      map.addLayer({
        id: 'selected-route',
        type: 'line',
        source: 'selected-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 16, 8, 19, 12],
          'line-offset': LANE_OFFSET,
          'line-opacity': fadeOut(1),
        },
      });
      // Service alerts: the stretch of line a suspension / shuttle / detour covers, hatched red.
      map.addSource('alerts', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'alert-lines-casing',
        type: 'line',
        source: 'alerts',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 16, 16],
          'line-opacity': 0.9,
        },
      });
      map.addLayer({
        id: 'alert-lines',
        type: 'line',
        source: 'alerts',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': '#d7263d',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 11],
          'line-dasharray': [1, 0.8],
        },
      });

      map.addSource('selected-stops', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'selected-stops',
        type: 'circle',
        source: 'selected-stops',
        paint: {
          'circle-color': '#ffffff',
          'circle-stroke-color': ['get', 'color'],
          'circle-stroke-width': ['case', ['get', 'ring'], 5, ['get', 'major'], 4, 3],
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            10, ['case', ['get', 'ring'], 9, ['get', 'major'], 6, 3.5],
            16, ['case', ['get', 'ring'], 17, ['get', 'major'], 11, 7],
          ],
        },
      });

      // Ground glow under each train: keeps trains visible zoomed out, and is the hover target.
      map.addSource('vehicles', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'vehicles-glow',
        type: 'circle',
        source: 'vehicles',
        // Local buses (hundreds of them) get a smaller, fainter glow than the trains.
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            10, ['case', ['get', 'selected'], 16, ['get', 'bus'], 4, 9],
            16, ['case', ['get', 'selected'], 56, ['get', 'bus'], 18, 34],
          ],
          'circle-blur': 0.9,
          'circle-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            11,
            ['*', ['case', ['get', 'selected'], 1, ['get', 'bus'], 0.55, 0.7], ['get', 'alpha']],
            16,
            ['*', ['case', ['get', 'selected'], 0.7, ['get', 'bus'], 0.3, 0.35], ['get', 'alpha']],
          ],
        },
      });

      // 3D scene on top: trains, and detailed buildings once zoomed in.
      const scene3d = createScene3D('scene-3d', BOSTON_VIEW.center);
      trainsRef.current = createTrains(scene3d);
      signs = createSigns(scene3d); // PRUDENTIAL on the Pru
      signsRef.current = signs;
      famous = createFamous(scene3d); // Zakim, Longfellow, Tobin, the Library, State House dome...
      famousRef.current = famous;
      if (import.meta.env.DEV) window.__famous = famous;
      underground = createUnderground(scene3d); // tunnels, platforms, lobbies, shafts
      undergroundRef.current = underground;
      sceneRef.current = scene3d;
      precip = createPrecip(scene3d); // live rain / snow
      precipRef.current = precip;
      if (import.meta.env.DEV) {
        window.__underground = underground;
        window.__cars = () => carsRef.current; // last frame's cars: { id, lng, lat, alt }
        window.__motion = motion;
      }
      let tracksPending = 0;
      const pushTracks = () => {
        if (tracksPending) return;
        tracksPending = setTimeout(() => {
          tracksPending = 0;
          if (!cancelled) map.getSource('real-tracks')?.setData(realTracks.geojson());
          dirty.current = true; // trains may snap to new tracks
        }, 250);
      };
      pushTracksRef.current = pushTracks;
      buildings = createBuildingTiles(scene3d, {
        minZoom: DETAIL_ZOOM,
        onChange: () => (dirty.current = true),
        onTracks: (key, lines) => {
          realTracks.add(key, lines);
          pushTracks();
        },
      });
      buildingsRef.current = buildings;
      if (import.meta.env.DEV) {
        window.__buildings = buildings;
        window.__tracks = realTracks;
      }
      map.addLayer(scene3d.layer);
      let pending = 0;
      const updateTiles = () => {
        if (pending) return;
        pending = setTimeout(() => {
          pending = 0;
          if (!cancelled) buildings.update(map);
        }, 200);
      };
      map.on('move', updateTiles);
      map.on('moveend', updateTiles);
      buildings.update(map);

      // Stations: a T in the colors of the lines stopping there, and the name once zoomed in.
      // Above the 3D layer so buildings never hide them.
      map.addSource('stations', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'stations',
        type: 'symbol',
        source: 'stations',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.45, 13, 0.7, 16, 0.95],
          'icon-allow-overlap': true,
          'icon-pitch-alignment': 'viewport',
          'text-field': ['step', ['zoom'], '', 12.3, ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.3, 11, 16, 13.5],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': ['interpolate', ['linear'], ['zoom'], 12.3, 0.9, 16, 1.2],
          'text-justify': 'auto',
          'text-optional': true,
          'symbol-sort-key': ['-', 0, ['get', 'lines']], // transfer stations win label collisions
        },
        paint: {
          'text-color': '#1d2433',
          'text-halo-color': 'rgba(255, 255, 255, 0.95)',
          'text-halo-width': 1.6,
        },
      });
      // Freedom Trail sites: numbered brick-red medallions, named once zoomed in. Above the 3D
      // layer (buildings would hide them) but under the station icons.
      map.addLayer({
        id: 'freedom-sites',
        type: 'circle',
        source: 'freedom-trail',
        minzoom: 14,
        filter: ['==', ['get', 'kind'], 'site'],
        paint: {
          'circle-color': '#c4472f',
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 4, 17, 8],
          'circle-stroke-color': '#f3d9a4',
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 14, 1.2, 17, 2],
          'circle-pitch-alignment': 'viewport',
        },
      }, 'stations');
      map.addLayer({
        id: 'freedom-sites-num',
        type: 'symbol',
        source: 'freedom-trail',
        minzoom: 15,
        filter: ['==', ['get', 'kind'], 'site'],
        layout: {
          'text-field': ['to-string', ['get', 'n']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 15, 7.5, 17, 10],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff' },
      }, 'stations');
      map.addLayer({
        id: 'freedom-sites-label',
        type: 'symbol',
        source: 'freedom-trail',
        minzoom: 15.5,
        filter: ['==', ['get', 'kind'], 'site'],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 15.5, 10, 17, 12],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': 0.9,
          'text-optional': true,
        },
        paint: {
          'text-color': '#8c2a1e',
          'text-halo-color': 'rgba(255, 250, 240, 0.95)',
          'text-halo-width': 1.4,
        },
      }, 'stations');
      // Bus stops: a yellow bus sign once zoomed in to street level, the name closer still.
      // Under the stations and Freedom Trail sites.
      map.addSource('bus-stops', { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'bus-stops',
        type: 'symbol',
        source: 'bus-stops',
        minzoom: 14.6,
        layout: {
          'icon-image': addBusStopIcon(map),
          'icon-size': ['interpolate', ['linear'], ['zoom'], 14.6, 0.6, 17, 1],
          'icon-allow-overlap': true,
          'icon-pitch-alignment': 'viewport',
          'text-field': ['step', ['zoom'], '', 16.8, ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': 10.5,
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': 1,
          'text-optional': true,
        },
        paint: {
          'icon-opacity': ['interpolate', ['linear'], ['zoom'], 14.6, 0, 15, 1],
          'text-color': '#5a4300',
          'text-halo-color': 'rgba(255, 255, 255, 0.95)',
          'text-halo-width': 1.4,
        },
      }, 'freedom-sites');

      // Alert markers on closed stations / stops (under the station icons, which stay clickable).
      map.addLayer({
        id: 'alert-stops',
        type: 'circle',
        source: 'alerts',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-color': '#d7263d',
          'circle-opacity': 0.25,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 9, 16, 22],
          'circle-stroke-color': '#d7263d',
          'circle-stroke-width': 2.5,
          'circle-pitch-alignment': 'viewport',
        },
      }, 'stations');
      const alertPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, className: 'vehicle-popup' });
      for (const id of ['alert-lines', 'alert-stops']) {
        map.on('mousemove', id, (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const el = document.createElement('div');
          const b = document.createElement('strong');
          b.textContent = f.properties.title;
          const t = document.createElement('span');
          t.textContent = f.properties.header;
          el.append(b, t);
          alertPopup.setLngLat(e.lngLat).setDOMContent(el).addTo(map);
        });
        map.on('mouseleave', id, () => alertPopup.remove());
      }

      fetchStations()
        .then((stations) => {
          if (cancelled) return;
          // Bus stops, minus the stops already in a station marker (Silver Line stops).
          const skip = new Set(stations.flatMap((s) => s.id.split(',')));
          fetchBusStops(skip)
            .then((stops) => {
              if (cancelled) return;
              map.getSource('bus-stops')?.setData({
                type: 'FeatureCollection',
                features: stops.map((s) => ({
                  type: 'Feature',
                  properties: { id: s.id, name: s.name },
                  geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
                })),
              });
            })
            .catch((err) => console.warn('bus stops:', err));
          for (const s of stations) for (const id of s.id.split(',')) stationPointsRef.current.set(id, [s.lng, s.lat]);
          setStationsReady(true);
          map.getSource('stations')?.setData({
            type: 'FeatureCollection',
            features: stations.map((s) => ({
              type: 'Feature',
              properties: { id: s.id, name: s.name, groups: s.groups.join(','), lines: s.groups.length, icon: addStationIcon(map, s.groups) },
              geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
            })),
          });
        })
        .catch((err) => console.warn('stations:', err));

      badgesRef.current = createBadges(map);
      map.on('moveend', () => (dirty.current = true)); // labels for trains panned into view

      // Hover a train for its details; click it to select it (click empty map to let go).
      const hover = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14, className: 'vehicle-popup' });
      const infoFor = (e) => {
        const f = e.features && e.features[0];
        const s = f && motion.states.get(f.properties.id);
        return s ? { f, el: trainInfo(s.meta, f.properties.stale) } : null;
      };
      map.on('mousemove', 'vehicles-glow', (e) => {
        map.getCanvas().style.cursor = 'pointer';
        const info = infoFor(e);
        if (info) hover.setLngLat(info.f.geometry.coordinates.slice()).setDOMContent(info.el).addTo(map);
      });
      map.on('mouseleave', 'vehicles-glow', () => {
        map.getCanvas().style.cursor = '';
        hover.remove();
      });
      map.on('click', (e) => {
        // In order: a station icon (drawn above the trains, so it wins), a car right under the
        // click, a car near the click, a glow.
        const zoom = map.getZoom();
        const carAt = (slack) => {
          let best = null;
          let bestD = Infinity;
          for (const c of carsRef.current) {
            const p = projectAt(map, c.lng, c.lat, c.alt);
            const d = Math.hypot(p.x - e.point.x, p.y - e.point.y);
            const r = c.length / 2 / metersPerPx(zoom, c.lat) + slack; // body as a circle
            if (d < r && d < bestD) {
              best = c.id;
              bestD = d;
            }
          }
          return best;
        };
        const pickTrain = (id) => {
          hover.remove();
          onSelectRef.current?.(id);
        };
        const pad = 4; // a few pixels of slack around the station icon
        const box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
        const st = map.queryRenderedFeatures(box, { layers: ['stations'] })[0];
        if (st) {
          const p = st.properties;
          const [lng, lat] = st.geometry.coordinates;
          onSelectStationRef.current?.({ id: p.id, name: p.name, groups: String(p.groups).split(','), lng, lat });
          return undefined;
        }
        const bs = map.getLayer('bus-stops') && map.queryRenderedFeatures(box, { layers: ['bus-stops'] })[0];
        if (bs) {
          const [lng, lat] = bs.geometry.coordinates;
          onSelectStationRef.current?.({ id: bs.properties.id, name: bs.properties.name, groups: ['Bus'], lng, lat, bus: true });
          return undefined;
        }
        const direct = carAt(2);
        if (direct) return pickTrain(direct);
        const near = carAt(12) ?? map.queryRenderedFeatures(e.point, { layers: ['vehicles-glow'] })[0]?.properties.id;
        if (near) return pickTrain(near);
        onSelectRef.current?.(null); // empty map: let go of everything
        onSelectStationRef.current?.(null);
        return undefined;
      });
      map.on('mouseenter', 'stations', () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'stations', () => (map.getCanvas().style.cursor = ''));
      map.on('mouseenter', 'bus-stops', () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'bus-stops', () => (map.getCanvas().style.cursor = ''));

      setReady(true);

      // Bus routes: register them (names, line group), then their shapes in a few batches, as
      // tracks for the buses and the thin yellow route lines.
      fetchBusRoutes()
        .then((list) => {
          if (cancelled) return null;
          registerBusRoutes(list);
          return fetchBusShapes(GROUP_BY_ID.Bus.routes);
        })
        .then((byRoute) => {
          if (cancelled || !byRoute) return;
          const features = [];
          for (const [routeId, shapes] of byRoute) {
            // Depth along each shape: 71/73... dive into Harvard's bus tunnel, the rest stay up.
            motion.setTracks(routeId, shapes.map((sh) => buildTrack(shapeWithDepth(sh.coords, 'Bus', routeId), proj, { routeId, directionId: sh.directionId, street: true })));
            shapesRef.current.set(routeId, shapes);
            for (const sh of shapes) {
              features.push({
                type: 'Feature',
                properties: { group: 'Bus', routeId, directionId: sh.directionId },
                geometry: { type: 'LineString', coordinates: sh.coords },
              });
            }
          }
          map.getSource('bus-routes')?.setData({ type: 'FeatureCollection', features });
          motion.update(vehiclesRef.current, performance.now()); // re-match buses to their streets
          dirty.current = true;
        })
        .catch((err) => console.warn('bus routes:', err));

      // Platforms and piers: between reports, trains coast toward the next one (motion.js).
      fetchStopPoints()
        .then((stops) => !cancelled && motion.setStops(stops))
        .catch((err) => console.warn('platforms:', err));

      // Route shapes arrive async: draw them, and hand them to the motion model as tracks.
      Promise.allSettled(
        GROUPS.filter((g) => g.mode !== 'localbus').flatMap((g) =>
          g.routes.map(async (routeId) => ({ g, routeId, shapes: await fetchRouteShapes(routeId) })),
        ),
      ).then((results) => {
        if (cancelled) return;
        const features = [];
        for (const r of results) {
          if (r.status !== 'fulfilled') {
            console.warn(r.reason);
            continue;
          }
          const { g, routeId, shapes } = r.value;
          // Depth along each shape (tunnels); boats stay on the water.
          // plus the bridges and viaducts a line rides on (elevation.js): up is real meters.
          const withDepth = (coords) => (g.mode === 'ferry' ? coords : liftShape(shapeWithDepth(coords, g.id, routeId), g.id));
          motion.setTracks(
            routeId,
            shapes.map((sh) => buildTrack(withDepth(sh.coords), proj, { routeId, directionId: sh.directionId, street: g.mode === 'bus' })),
          );
          shapesRef.current.set(routeId, shapes);
          for (const sh of shapes) {
            features.push({
              type: 'Feature',
              properties: { group: g.id, color: g.color, routeId, directionId: sh.directionId, real: g.mode === 'subway' },
              geometry: { type: 'LineString', coordinates: sh.coords },
            });
          }
        }
        map.getSource('routes')?.setData({ type: 'FeatureCollection', features });
        // Color the real tracks by line: subway shapes only (Commuter Rail runs right beside
        // the Orange Line on the Southwest Corridor).
        realTracks.setRoutes(
          new Map([...shapesRef.current].filter(([routeId]) => isSubwayRoute(routeId))),
          ROUTE_TO_GROUP,
        );
        pushTracksRef.current?.();
        motion.update(vehiclesRef.current, performance.now()); // re-match vehicles to tracks
        dirty.current = true;
        setShapesReady(true);
      });
    });

    return () => {
      cancelled = true;
      setReady(false);
      trainsRef.current = null;
      buildingsRef.current = null;
      badgesRef.current?.dispose();
      badgesRef.current = null;
      buildings?.dispose();
      signs?.dispose();
      signsRef.current = null;
      famous?.dispose();
      famousRef.current = null;
      underground?.dispose();
      undergroundRef.current = null;
      precip?.dispose();
      precipRef.current = null;
      sceneRef.current = null;
      releaseListeners.current?.();
      map.remove();
      mapRef.current = null;
    };
  }, [motion, proj, realTracks]);

  // Toggle lines on/off.
  useEffect(() => {
    enabledRef.current = enabled;
    dirty.current = true;
    const map = mapRef.current;
    if (!ready || !map) return;
    const filter = ['in', ['get', 'group'], ['literal', Array.from(enabled)]];
    map.setFilter('routes-glow', filter);
    const rail = ['all', filter, ['!=', ['get', 'group'], 'Ferry']]; // ferries: dashed layers
    for (const id of ['routes-casing', 'routes-core']) map.setFilter(id, rail);
    const ferry = enabled.has('Ferry') ? 'visible' : 'none';
    for (const id of ['ferry-routes', 'ferry-routes-casing']) map.setLayoutProperty(id, 'visibility', ferry);
    const trackFilter = ['in', ['get', 'group'], ['literal', [...enabled, 'none']]];
    for (const id of ['real-tracks', 'real-tracks-casing']) map.setFilter(id, trackFilter);
    // A station shows while any line through it is on.
    map.setFilter('stations', ['any', ...Array.from(enabled, (g) => ['in', g, ['get', 'groups']])]);
    const bus = enabled.has('Bus') ? 'visible' : 'none';
    for (const id of ['bus-routes', 'bus-routes-casing', 'bus-stops']) map.setLayoutProperty(id, 'visibility', bus);
  }, [enabled, ready]);

  // Ground opacity: fade the base map and the 3D buildings, leaving lines, stations and trains.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const [id, prop, value] of groundPaint(ground)) map.setPaintProperty(id, prop, value);
    // Invisible extrusions still hide trains (depth), so drop them entirely near zero.
    for (const id of ['buildings', 'bridges']) map.setLayoutProperty(id, 'visibility', ground > 0.02 ? 'visible' : 'none');
    buildingsRef.current?.setOpacity(ground);
    signsRef.current?.setOpacity(ground);
    famousRef.current?.setOpacity(ground);
    dirty.current = true;
  }, [ground, ready]);

  // Sun, sky, night and weather.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !env) return;
    applyEnv(env); // shader light, night windows, snow, haze density
    if (import.meta.env.DEV) window.__env = env;
    map.setSky(skyFor(ground, env.sky)); // sky and horizon haze, matching the 3D scene's haze
    map.setLight(env.light);
    map.setPaintProperty('night-tint', 'background-color', env.tint.color);
    map.setPaintProperty('night-tint', 'background-opacity', env.tint.opacity * ground);
    map.setPaintProperty('street-glow', 'line-opacity', ['interpolate', ['linear'], ['zoom'], 11, 0.4 * env.streetGlow * ground, 15, 0.55 * env.streetGlow * ground, 18, 0.32 * env.streetGlow * ground]);
    map.setLayoutProperty('street-glow', 'visibility', env.streetGlow * ground > 0.02 ? 'visible' : 'none');
    map.setPaintProperty('buildings', 'fill-extrusion-color', buildingColorLit(env.extrusion));
    map.setPaintProperty('bridges', 'fill-extrusion-color', bridgeColorLit(env.extrusion));
    precipRef.current?.set(env.precip, env.night);
    dirty.current = true;
    map.triggerRepaint();
  }, [env, ground, ready]);

  // Vehicle coloring: by line, by crowding or by delay (read by the frame loop).
  useEffect(() => {
    colorRef.current = { mode: colorBy, delays };
    dirty.current = true;
  }, [colorBy, delays]);

  // Service alerts: a hatched red stretch over the line a suspension / shuttle / detour covers
  // (between the first and last stop it names), a ring on each closed station.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const features = [];
    if (showAlerts && alerts) {
      const pointOf = (id) => stationPointsRef.current.get(id) || motion.stops.get(id);
      for (const a of alerts) {
        if (!a.routes.some((r) => enabled.has(ROUTE_TO_GROUP[r] || (isFerryRoute(r) ? 'Ferry' : '')))) continue;
        const props = { title: ALERT_TITLE[a.effect] || 'Service alert', header: a.header || '' };
        const pts = nearbyMerged(a.stops.map(pointOf).filter(Boolean));
        let drawn = false;
        if (ALERT_STRETCH.has(a.effect) && pts.length >= 2) {
          for (const routeId of a.routes) {
            const sh = (shapesRef.current.get(routeId) || [])[0]; // one direction is enough
            if (!sh) continue;
            const track = buildTrack(sh.coords, proj);
            const ds = pts
              .map(([lng, lat]) => snapToTrack(track, ...proj.toXY(lng, lat), 400))
              .filter((s) => s.offset <= 400)
              .map((s) => s.dist);
            if (ds.length < 2) continue;
            const lo = Math.min(...ds);
            const hi = Math.max(...ds);
            if (hi - lo < 30) continue;
            features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: sliceTrack(track, lo, hi) } });
            drawn = true;
          }
        }
        if (!drawn) {
          for (const pt of pts) features.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: pt } });
        }
      }
    }
    map.getSource('alerts')?.setData({ type: 'FeatureCollection', features });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alerts, showAlerts, ready, shapesReady, stationsReady, enabled]);

  // Underground: sinks out of the street as the ground fades (trains follow in the frame loop).
  useEffect(() => {
    depthRef.current = { reveal: revealFor(ground), exag: depthEx };
    dirty.current = true;
    mapRef.current?.triggerRepaint();
  }, [ground, depthEx]);

  // Selected train: highlight the route it is running, mark its remaining stops, dim the rest.
  // Selected station: highlight every route through it (both directions) and ring the station.
  useEffect(() => {
    selectedRef.current = new Set(selection?.trainIds || []);
    dirty.current = true;
    const map = mapRef.current;
    if (!ready || !map) return;
    const sel = selection;

    const routeFeatures = [];
    if (sel?.kind === 'station') {
      // A line group can hold many routes (13 Commuter Rail lines): only those whose shape
      // passes this station.
      const [sx, sy] = proj.toXY(sel.stops[0].lng, sel.stops[0].lat);
      const passes = (coords) => {
        for (let i = 1; i < coords.length; i++) {
          const [ax, ay] = proj.toXY(coords[i - 1][0], coords[i - 1][1]);
          const [bx, by] = proj.toXY(coords[i][0], coords[i][1]);
          const dx = bx - ax;
          const dy = by - ay;
          const l2 = dx * dx + dy * dy;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((sx - ax) * dx + (sy - ay) * dy) / l2)) : 0;
          if (Math.hypot(ax + dx * t - sx, ay + dy * t - sy) < 200) return true;
        }
        return false;
      };
      for (const { routeId, color } of sel.routes) {
        const shapes = shapesRef.current.get(routeId) || [];
        if (!shapes.some((s) => passes(s.coords))) continue;
        for (const s of shapes) {
          routeFeatures.push({ type: 'Feature', properties: { color, real: isSubwayRoute(routeId), lane: !isFerryRoute(routeId) }, geometry: { type: 'LineString', coordinates: s.coords } });
        }
      }
    } else if (sel?.shape) {
      routeFeatures.push({ type: 'Feature', properties: { color: sel.color, real: isSubwayRoute(sel.routeId), lane: !isFerryRoute(sel.routeId) }, geometry: { type: 'LineString', coordinates: sel.shape } });
    } else if (sel) {
      // Until the trip's own shape arrives: this route's shapes in the train's direction.
      const lines = (shapesRef.current.get(sel.routeId) || [])
        .filter((s) => s.directionId === sel.directionId)
        .map((s) => s.coords);
      if (lines.length) {
        routeFeatures.push({ type: 'Feature', properties: { color: sel.color, real: isSubwayRoute(sel.routeId), lane: !isFerryRoute(sel.routeId) }, geometry: { type: 'MultiLineString', coordinates: lines } });
      }
    }
    map.getSource('selected-route')?.setData({ type: 'FeatureCollection', features: routeFeatures });

    const stops = (sel?.stops || []).filter((s) => s.lng != null && s.lat != null);
    const isStation = sel?.kind === 'station';
    map.getSource('selected-stops')?.setData({
      type: 'FeatureCollection',
      features: stops.map((s, i) => ({
        type: 'Feature',
        properties: { color: sel.color, major: isStation || i === 0 || i === stops.length - 1, ring: isStation },
        geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
      })),
    });

    // Underground the street-level lines step back: the tunnels below carry the lines.
    const street = 1 - 0.75 * revealFor(ground);
    const dim = (sel ? 0.3 : 1) * street;
    map.setPaintProperty('bus-routes', 'line-opacity', busRouteOpacity(0.9 * dim));
    map.setPaintProperty('bus-routes-casing', 'line-opacity', busRouteOpacity(0.8 * dim));
    map.setPaintProperty('bus-stops', 'icon-opacity', ['interpolate', ['linear'], ['zoom'], 14.6, 0, 15, 0.25 + 0.75 * street]);
    map.setPaintProperty('bus-stops', 'text-opacity', street);
    map.setPaintProperty('routes-core', 'line-opacity', fadeOut(dim));
    map.setPaintProperty('routes-casing', 'line-opacity', fadeOut(dim));
    map.setPaintProperty('ferry-routes', 'line-opacity', 0.9 * dim);
    map.setPaintProperty('ferry-routes-casing', 'line-opacity', 0.7 * dim);
    // The schematic glow stays faintly (it covers tiles whose real tracks aren't loaded yet).
    const glow = (sel ? 0.1 : 0.3) * street;
    map.setPaintProperty('routes-glow', 'line-opacity', ['interpolate', ['linear'], ['zoom'], TRACK_IN, glow, TRACK_FULL, glow * 0.35]);
    // Real tracks: the selected train's line / the station's lines stay bright.
    const lit = sel?.kind === 'station' ? [...new Set(sel.routes.map((r) => ROUTE_TO_GROUP[r.routeId]))]
      : sel ? [ROUTE_TO_GROUP[sel.routeId]] : null;
    const trackOpacity = lit ? ['case', ['in', ['get', 'group'], ['literal', lit]], street, 0.3 * street] : street;
    map.setPaintProperty('real-tracks', 'line-opacity', fadeIn(trackOpacity));
    map.setPaintProperty('real-tracks-casing', 'line-opacity', fadeIn(trackOpacity));

    // Name tags on the next stop and the last stop.
    for (const m of stopMarkers.current) m.remove();
    stopMarkers.current = [];
    const tag = (s, kind, text) => {
      const el = document.createElement('div');
      el.className = `stop-label ${kind}`;
      el.style.setProperty('--c', sel.color);
      const k = document.createElement('i');
      k.textContent = text;
      el.append(k, s.name);
      stopMarkers.current.push(
        new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -10] }).setLngLat([s.lng, s.lat]).addTo(map),
      );
    };
    if (sel?.kind === 'train') {
      if (stops.length) tag(stops[0], 'next', sel.stops[0]?.here ? 'Now at' : 'Next');
      if (stops.length > 1) tag(stops[stops.length - 1], 'last', 'Last stop');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, ready, shapesReady, ground > 0.97 ? 100 : Math.round(ground * 20)]);

  // Ambient sound (sound.js) while it is on: what is near the middle of the view, 4 times a second.
  const envRef = useRef(env);
  envRef.current = env;
  useEffect(() => {
    if (!sound || !ready) return undefined;
    const t = setInterval(() => {
      const map = mapRef.current;
      if (!map || !sound.on) return;
      const c = map.getCenter();
      const [cx, cy] = proj.toXY(c.lng, c.lat);
      let nearM = Infinity;
      for (const car of carsRef.current) {
        const [x, y] = proj.toXY(car.lng, car.lat);
        nearM = Math.min(nearM, Math.hypot(x - cx, y - cy));
      }
      sound.update({ zoom: map.getZoom(), nearM, under: depthRef.current.reveal, precip: envRef.current?.precip || null });
    }, 250);
    return () => clearInterval(t);
  }, [sound, ready, proj]);

  // Replay ({ speed, clock() }) or live (null): the motion model's time. Switching between them
  // starts every vehicle afresh (positions jump across time).
  const replaying = !!replay;
  useEffect(() => {
    motion.states = new Map();
    dirty.current = true;
  }, [replaying, motion]);
  useEffect(() => {
    motion.timeScale = replay ? Math.max(1, replay.speed) : 1;
    motion.clock = replay ? replay.clock : () => Date.now();
  }, [replay?.speed, replay?.clock, motion]); // eslint-disable-line react-hooks/exhaustive-deps

  // New vehicle data: snap to tracks and start new glides.
  useEffect(() => {
    vehiclesRef.current = vehicles;
    motion.update(vehicles, performance.now());
    dirty.current = true;
  }, [vehicles, motion]);

  // Vehicles off every route shape (a variant of their route, a shuttle, a detour) get their own
  // trip's shape as a track, so they follow its streets instead of gliding across blocks. Every
  // 10s, only trips not asked about before (a trip without a shape is asked once).
  useEffect(() => {
    const asked = new Set();
    const ctrl = new AbortController();
    let busy = false;
    const check = async () => {
      if (busy) return;
      const trips = motion.offRouteTrips().filter((t) => !asked.has(t));
      if (!trips.length) return;
      busy = true;
      trips.forEach((t) => asked.add(t));
      try {
        const shapes = await fetchTripShapes(trips, ctrl.signal);
        const byTrip = new Map();
        for (const s of motion.states.values()) if (s.meta.tripId) byTrip.set(s.meta.tripId, s.meta);
        for (const [tripId, sh] of shapes) {
          const v = byTrip.get(tripId);
          if (!v) continue;
          const coords = liftShape(shapeWithDepth(sh.coords, v.group, v.routeId), v.group);
          motion.setTripTrack(tripId, buildTrack(coords, motion.proj, { routeId: v.routeId, directionId: sh.directionId, tripId }));
        }
        if (shapes.size) {
          motion.update(vehiclesRef.current, performance.now());
          dirty.current = true;
        }
      } catch (err) {
        if (err.name !== 'AbortError') console.warn('trip shapes:', err.message);
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(check, 10000);
    const first = setTimeout(check, 4000);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
      ctrl.abort();
    };
  }, [motion]);
  // Animation loop: sample every vehicle, push glow points and 3D cars while anything moves.
  useEffect(() => {
    if (!ready) return undefined;
    let raf;
    let wasMoving = false;
    let lastCars = -Infinity; // when the cars were last placed
    let lastGlow = -Infinity; // when the glow points were last sent to MapLibre
    const stats = { frames: 0, updates: 0, still: 0, ms: 0, cars: 0 }; // dev: window.__frameStats
    if (import.meta.env.DEV) window.__frameStats = stats;

    let lastNow = performance.now();
    const frame = (now) => {
      const rawDt = Math.max(0, (now - lastNow) / 1000);
      const dt = Math.min(0.1, rawDt);
      lastNow = now;
      stats.frames++;
      const map = mapRef.current;
      const following = !!followRef.current.id;
      const zoom = map ? map.getZoom() : BOSTON_VIEW.zoom;
      // Zoomed out, a train crosses a pixel in a fraction of a second: placing ~1000 vehicles'
      // cars every frame then only moves them by sub-pixel steps. Place them as often as needed
      // for 0.4px steps at 25 m/s (every frame from zoom ~16, ~10 times a second at 13, at
      // least 4 times a second). Data changes, zooming and following go at once.
      const every = following ? 0 : Math.min(250, ((metersPerPx(zoom, BOSTON_VIEW.center[1]) * 0.4) / 25) * 1000);
      const wasDirty = dirty.current;
      let followTarget = null;
      if (wasDirty || following || now - lastCars >= every) {
        const t0 = performance.now();
        const { items, moving } = motion.sample(now);
        if (moving || wasMoving || wasDirty || following) {
          // The last update before everything stands still sends the glow too.
          placeVehicles(items, zoom, map, now, wasDirty || !moving, (t) => (followTarget = t));
          lastCars = now;
          stats.updates++;
          stats.ms += performance.now() - t0;
        } else stats.still++;
        wasMoving = moving;
      }
      if (map && followTarget && !pressedRef.current) followCamera(map, followTarget, now, dt, rawDt);
      // Rain / snow fall every frame around the view center.
      const precip = precipRef.current;
      if (map && precip?.active && sceneRef.current) {
        const c = map.getCenter();
        const center = sceneRef.current.toScene(c.lng, c.lat);
        if (precip.tick(now, center, metersPerPx(map.getZoom(), c.lat))) map.triggerRepaint();
      }
      raf = requestAnimationFrame(frame);
    };

    // Glow points for every vehicle (zoomed out they are what you see, and the hover target);
    // 3D cars only for the vehicles in or near the view (zoomed in to a few streets, that is a
    // few dozen of ~1000), plus the followed one.
    const placeVehicles = (items, zoom, map, now, force, onFollowTarget) => {
      const ex = exaggeration(zoom);
      const lateral = trackLateral(zoom);
      const deckTol = Math.min(24, 10 + lateral); // how far a car may sit from a bridge's track
      const onTracks = smoothstep(TRACK_IN, TRACK_FULL, zoom); // how far trains move onto real tracks
      const buildings = buildingsRef.current;
      const { reveal, exag } = depthRef.current;
      const D = reveal * exag; // scene meters per meter of depth
      undergroundRef.current?.setView({ reveal, exag, ex });
      // The view, padded: a long train or a deep tunnel train (drawn lower on screen) just
      // outside still shows.
      let west = -180;
      let east = 180;
      let south = -90;
      let north = 90;
      if (map) {
        const b = map.getBounds();
        const pad = 700 / 111320;
        const padLng = pad / Math.cos((b.getCenter().lat * Math.PI) / 180);
        west = b.getWest() - padLng;
        east = b.getEast() + padLng;
        south = b.getSouth() - pad;
        north = b.getNorth() + pad;
      }
      const glowDue = force || now - lastGlow >= 100;
      const followId = followRef.current.id;
      const enabledNow = enabledRef.current;
      const selectedNow = selectedRef.current;
      const { mode: colorMode, delays: delayMap } = colorRef.current;
      const features = glowDue ? [] : null;
      const cars = [];
      const badges = [];
      const hits = [];
      const lv = levelRef.current;
      let level = null; // [kind, meters] for lv.id
      for (const it of items) {
        const v = it.v;
        if (v.id === lv.id) {
          // From its shape: tunnels below, known bridges/viaducts above (refined by the deck below).
          const a = it.alt || 0;
          level = a < -0.3 ? ['under', -a] : a > 1.5 ? ['up', a] : ['street', 0];
        }
        if (!enabledNow.has(v.group)) continue;
        const train = trainOf(v);
        const boat = train.unit === 'boat';
        const side = boat ? 0 : lateral; // boats keep no lane
        const alpha = it.stale ? 0.35 : 1;
        const [lng, lat] = motion.shift(it.lng, it.lat, it.heading, side);
        // Crowding / delay view: the vehicle's color (per car below for crowding).
        let tint = null;
        if (colorMode === 'crowding') tint = crowdColor(vehicleCrowd(v));
        else if (colorMode === 'delay') {
          const sec = delayMap?.get(v.id);
          tint = sec == null ? NO_DATA_COLOR : delayClass(sec).color;
        }
        if (features) {
          // The glow stays on the street plane: over a sunk train it is only a faint shadow.
          const underAlpha = (it.alt || 0) < -0.3 ? 1 - 0.75 * reveal : 1;
          features.push({
            type: 'Feature',
            properties: { id: v.id, group: v.group, color: tint || GROUP_BY_ID[v.group].color, alpha: alpha * underAlpha, stale: it.stale, selected: selectedNow.has(v.id), bus: v.group === 'Bus' },
            geometry: { type: 'Point', coordinates: [lng, lat] },
          });
        }
        const followed = v.id === followId;
        if (!followed && (lng < west || lng > east || lat < south || lat > north)) continue;
        badges.push({ id: v.id, lng, lat, alt: sceneAlt(it.alt || 0, D), train });

        const linePaint = tint || paintFor(v.routeId);
        // Crowding: each car its own level where the train reports per car.
        const carPaint = (i) => {
          if (colorMode !== 'crowding') return linePaint;
          const o = v.carOccupancy?.[i];
          const l = o ? crowdLevel(o[0], o[1]) : null;
          return l == null ? linePaint : crowdColor(l);
        };
        const n = train.models.length;
        const placed = motion.cars(it, train.lengths, side);
        if (onTracks > 0 && SUBWAY_SET.has(v.group)) {
          // Zoomed in: onto the nearest real track of this line (e.g. one of Park Street's four).
          for (const c of placed) {
            const s = realTracks.snap(c.lng, c.lat, c.heading, v.group, 14);
            if (!s) continue;
            c.lng += (s.lng - c.lng) * onTracks;
            c.lat += (s.lat - c.lat) * onTracks;
            c.heading = lerpAngle(c.heading, s.heading, onTracks);
          }
        }
        const isBus = train.unit === 'bus';
        const mid = Math.floor(n / 2);
        for (let i = 0; i < placed.length; i++) {
          const c = placed[i];
          const m = train.models[i];
          if (boat) {
            // A ferry: the hull (sitting a little low in the water, pointed bow) and its cabin
            // on top, set back from the bow. Not widened as much as trains: boats are wide.
            const bx = Math.min(ex, 2.2);
            const hullH = m.height * bx;
            const cab = train.cabin;
            const back = (m.length - cab.length) / 2 - 2.5; // cabin center behind the hull's
            const [clng, clat] = motion.shift(c.lng, c.lat, c.heading + Math.PI / 2, -back);
            hits.push({ id: v.id, lng: c.lng, lat: c.lat, alt: 0, length: m.length });
            if (followed) onFollowTarget({ lng: c.lng, lat: c.lat, alt: 0, heading: c.heading });
            cars.push({ ...c, alt: -0.5, pitch: 0, length: m.length, width: m.width * bx, height: hullH, paint: linePaint, look: m.look, cab: 3, alpha });
            // Wake behind a moving boat, longer the faster it goes.
            const sp = v.status === 'STOPPED_AT' ? 0 : it.state.speed || it.state.coast?.speed || 0;
            if (sp > 1.5) {
              const wl = Math.min(80, Math.max(18, sp * 6));
              const [wlng, wlat] = motion.shift(c.lng, c.lat, c.heading + Math.PI / 2, -(m.length / 2 + wl / 2 - 4));
              cars.push({ ...c, lng: wlng, lat: wlat, alt: 0.05, pitch: 0, length: wl, width: m.width * bx * 2.4, height: 0.02, paint: linePaint, look: WAKE_LOOK, cab: 0, alpha });
            }
            cars.push({ ...c, lng: clng, lat: clat, alt: hullH - 0.6, pitch: 0, length: cab.length, width: cab.width * bx, height: cab.height * bx, paint: linePaint, look: cab.look, cab: 3, alpha });
            continue;
          }
          // On a transit bridge the car rides the deck (and tilts on its ramps); a bus rides
          // the road deck it is driving along (one-way decks only in their direction).
          // In a tunnel (shape depth from underground/data.js) it sinks with the underground.
          const below = c.alt < -0.3;
          const pose = below ? null : isBus
            ? buildings?.carPose(c.lng, c.lat, c.heading, m.length, 3 + lateral, true)
            : buildings?.carPose(c.lng, c.lat, c.heading, m.length, deckTol);
          // Up on a structure the shape knows (elevation.js): real meters; below: times the depth
          // exaggeration (0 with the ground showing: the train is drawn on the street plane).
          const alt = pose ? pose.alt : sceneAlt(c.alt, D);
          if (pose && i === mid && v.id === lv.id && pose.alt > 1.5) level = ['up', pose.alt];
          hits.push({ id: v.id, lng: c.lng, lat: c.lat, alt, length: m.length });
          if (followed && i === mid) onFollowTarget({ lng: c.lng, lat: c.lat, alt, heading: c.heading });
          cars.push({
            ...c,
            alt,
            pitch: pose ? pose.pitch : Math.atan2((c.rise || 0) * (c.alt > 0 ? 1 : D), m.length),
            length: m.length,
            width: m.width * ex,
            height: m.height * ex,
            paint: carPaint(i),
            look: m.look,
            cab: n === 1 ? 3 : i === 0 ? 1 : i === n - 1 ? 2 : 0,
            alpha,
          });
        }
      }
      if (features) {
        // MapLibre re-indexes a GeoJSON source in its worker on every setData: ~10 times a
        // second is plenty for a soft glow under the trains.
        map?.getSource('vehicles')?.setData({ type: 'FeatureCollection', features });
        lastGlow = now;
      }
      if (lv.onLevel) {
        const key = level ? `${level[0]}:${Math.round(level[1])}` : null;
        if (key !== lv.last) {
          lv.last = key;
          lv.onLevel(level && { kind: level[0], meters: Math.round(level[1]) });
        }
      }
      trainsRef.current?.setCars(cars);
      carsRef.current = hits;
      badgesRef.current?.update(badges);
      stats.cars = cars.length;
      dirty.current = false;
    };

    // Ride along: keep the followed train in the middle, the camera behind it looking where it
    // goes. The first seconds also ease the zoom and tilt in; after that the user's zoom and tilt
    // stay. A train in a tunnel is drawn below the street: aim at the street point it shows
    // through (back toward the camera by its depth x tan(pitch)).
    const followCamera = (map, t, now, dt, rawDt = dt) => {
      const f = followRef.current;
      if (!f.since) f.since = now;
      const pitch = map.getPitch();
      // Intro: ease zoom and tilt in until close (at most 4s), by time, not frames.
      const intro = now - f.since < 4000 && (Math.abs(map.getZoom() - FOLLOW_ZOOM) > 0.03 || Math.abs(pitch - FOLLOW_PITCH) > 0.5) && !f.introDone;
      if (!intro) f.introDone = true;
      // The intro eases by real time even on slow frames, so it gets close within its 4s.
      const k = 1 - Math.exp(-(intro ? Math.min(0.5, rawDt) : dt) / (intro ? 0.35 : 0.25));
      const bearingTo = 90 - (t.heading * 180) / Math.PI;
      const cur = map.getBearing();
      const bearing = cur + (((bearingTo - cur + 540) % 360) - 180) * (1 - Math.exp(-dt / (intro ? 0.6 : 1.2)));
      let { lng, lat } = t;
      if (t.alt < -1) {
        const back = -t.alt * Math.tan((pitch * Math.PI) / 180);
        const b = (bearing * Math.PI) / 180;
        const [x, y] = proj.toXY(lng, lat);
        [lng, lat] = proj.toLngLat(x - Math.sin(b) * back, y - Math.cos(b) * back);
      }
      const c = map.getCenter();
      const opts = { center: [c.lng + (lng - c.lng) * k, c.lat + (lat - c.lat) * k], bearing };
      if (intro) {
        opts.zoom = map.getZoom() + (FOLLOW_ZOOM - map.getZoom()) * k;
        opts.pitch = pitch + (FOLLOW_PITCH - pitch) * k;
      }
      map.jumpTo(opts);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [ready, motion, proj]);

  // Start / stop following.
  useEffect(() => {
    followRef.current = { id: follow, since: 0 };
    dirty.current = true;
  }, [follow]);

  return <div ref={containerRef} className="map" />;
}
