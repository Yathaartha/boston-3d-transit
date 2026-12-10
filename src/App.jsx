import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TransitMap from './components/TransitMap';
import Hud, { glide } from './components/Hud';
import ReplayBar from './components/ReplayBar';
import TrainPanel from './components/TrainPanel';
import { useVehicles } from './hooks/useVehicles';
import StationPanel from './components/StationPanel';
import { useTripPlan, remainingStops } from './hooks/useTripPlan';
import { useStationPredictions, groupArrivals } from './hooks/useStationPredictions';
import { GROUPS, GROUP_BY_ID } from './config';
import { trainOf } from './lib/fleet';
import { useEnvironment } from './hooks/useEnvironment';
import { useReplay } from './hooks/useReplay';
import { usePolling } from './hooks/usePolling';
import { fetchDelays, fetchLineAlerts, crowdLevel, CROWD, delayText } from './lib/insights';
import { TOURS, runTour } from './lib/tours';
import { createSoundscape } from './lib/sound';

// How full a vehicle is, in words: the most crowded car (or the bus as a whole), or null.
function crowdOf(v) {
  let level = crowdLevel(v.occupancy);
  for (const [s, pct] of v.carOccupancy || []) {
    const l = crowdLevel(s, pct);
    if (l != null && (level == null || l > level)) level = l;
  }
  return level == null ? null : CROWD[level];
}

export default function App() {
  const { vehicles: liveVehicles, status, recorder } = useVehicles();
  // Replay: the recorded feed instead of the live one (useReplay.js).
  const replay = useReplay(recorder);
  const vehicles = replay.active ? replay.vehicles : liveVehicles;
  const [enabled, setEnabled] = useState(() => new Set(GROUPS.map((g) => g.id)));
  const [selectedId, setSelectedId] = useState(null);
  const [level, setLevel] = useState(null); // the selected vehicle: { kind: under/street/up, meters }
  const [ground, setGround] = useState(1); // base map opacity, the x-ray slider
  const [depthEx, setDepthEx] = useState(3); // underground vertical exaggeration
  const [offsetH, setOffsetH] = useState(0); // time slider: hours from now
  const [weatherMode, setWeatherMode] = useState('live'); // or a preset
  const { env, weather, error: weatherError, date } = useEnvironment(offsetH, weatherMode);
  const [following, setFollowing] = useState(false); // camera rides with the selected train
  const [colorBy, setColorBy] = useState('line'); // line | crowding | delay
  const [showAlerts, setShowAlerts] = useState(true);
  const { data: delays } = usePolling(fetchDelays, 60000, colorBy === 'delay' || !!selectedId);
  const { data: alerts } = usePolling(fetchLineAlerts, 120000);
  const mapRef = useRef(null); // the MapLibre map (camera tours)

  // Ambient sound (off until switched on: browsers need a click to start audio).
  const soundscape = useRef(null);
  const [soundOn, setSoundOn] = useState(false);
  const toggleSound = () => {
    soundscape.current ||= createSoundscape();
    if (soundOn) soundscape.current.stop();
    else soundscape.current.start();
    setSoundOn(!soundOn);
  };
  useEffect(() => () => soundscape.current?.dispose(), []);

  const toggle = (id) =>
    setEnabled((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Trains on the enabled lines, and how many are new / mid-age / old / mixed.
  const { count, ages } = useMemo(() => {
    const shown = vehicles.filter((v) => enabled.has(v.group));
    const tally = {};
    for (const v of shown) {
      const gen = trainOf(v).gen;
      if (gen) tally[gen] = (tally[gen] || 0) + 1;
    }
    return { count: shown.length, ages: tally };
  }, [vehicles, enabled]);

  // The selected train. Keep its last known state if it drops out of the feed for a moment.
  const lastSelected = useRef(null);
  const live = selectedId ? vehicles.find((v) => v.id === selectedId) : null;
  if (live) lastSelected.current = live;
  const selected = selectedId ? live || (lastSelected.current?.id === selectedId ? lastSelected.current : null) : null;
  // The selected station ({ id, name, groups, lng, lat }); a train and a station are never
  // selected at once.
  const [station, setStation] = useState(null);
  const selectTrain = (id) => {
    if (id !== selectedId) setFollowing(false);
    setSelectedId(id);
    if (id) setStation(null);
  };
  const selectStation = (s) => {
    setStation(s);
    if (s) setSelectedId(null);
  };

  // Camera tours (tours.js). A tour may end by riding with the nearest live vehicle of a line.
  const [tour, setTour] = useState(null); // running tour id
  const tourCtrl = useRef(null);
  const groundRef = useRef(ground);
  groundRef.current = ground;
  const vehiclesRef = useRef(vehicles);
  vehiclesRef.current = vehicles;
  const stopTour = useCallback(() => {
    tourCtrl.current?.abort();
    tourCtrl.current = null;
    setTour(null);
  }, []);
  const startTour = (id) => {
    const map = mapRef.current;
    const t = TOURS.find((x) => x.id === id);
    if (!map || !t) return;
    tourCtrl.current?.abort();
    const ctrl = new AbortController();
    tourCtrl.current = ctrl;
    setTour(id);
    setFollowing(false);
    setSelectedId(null);
    setStation(null);
    const hooks = {
      setGround: (g) => glide(groundRef.current, g, setGround),
      abort: () => ctrl.abort(),
      follow: ({ group, near, within }) => {
        let best = null;
        let bestD = within;
        for (const v of vehiclesRef.current) {
          if (v.group !== group) continue;
          const d = Math.hypot((v.lng - near[0]) * 82000, (v.lat - near[1]) * 111000);
          if (d < bestD) {
            bestD = d;
            best = v;
          }
        }
        if (!best) return false;
        setSelectedId(best.id);
        setStation(null);
        setFollowing(true);
        return true;
      },
    };
    runTour(map, t, hooks, ctrl.signal)
      .catch((err) => { if (err.name !== 'AbortError') console.warn('tour:', err); })
      .finally(() => { if (tourCtrl.current === ctrl) { tourCtrl.current = null; setTour(null); } });
  };

  useEffect(() => {
    if (selected && !enabled.has(selected.group)) setSelectedId(null); // its line was switched off
  }, [selected, enabled]);
  useEffect(() => {
    if (station && !station.groups.some((g) => enabled.has(g))) setStation(null); // all its lines off
  }, [station, enabled]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      setSelectedId(null);
      setStation(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const trip = useTripPlan(selected?.tripId ?? null, selected?.stopSeq ?? null);
  const arrivals = useStationPredictions(station?.id ?? null, !!station?.bus);

  // What the map needs to highlight: the route, the stops still ahead.
  const stopKey = selected ? `${selected.stopSeq}|${selected.status}` : '';
  const trainSelection = useMemo(() => {
    if (!selected) return null;
    return {
      kind: 'train',
      id: selected.id,
      trainIds: [selected.id],
      routeId: selected.routeId,
      directionId: selected.direction,
      color: GROUP_BY_ID[selected.group].color,
      shape: trip.shape,
      stops: remainingStops(trip.plan, selected),
    };
    // Recompute when the trip data or the train's stop changes, not on every position update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, trip.shape, trip.plan, stopKey]);

  // A station: every route through it (on the enabled lines) and the trains heading there.
  const stationSelection = useMemo(() => {
    if (!station) return null;
    const groups = station.groups.filter((g) => enabled.has(g));
    // A bus stop: the routes predicted there (a line group of 150 bus routes is too many).
    const routes = station.bus
      ? [...new Map((arrivals.list || []).filter((p) => enabled.has(p.group))
        .map((p) => [p.routeId, { routeId: p.routeId, color: GROUP_BY_ID[p.group]?.color || GROUP_BY_ID.Bus.color }])).values()]
      : groups.flatMap((g) => GROUP_BY_ID[g].routes.map((routeId) => ({ routeId, color: GROUP_BY_ID[g].color })));
    const trainIds = groupArrivals(arrivals.list, enabled).flatMap((g) => g.trains.map((p) => p.vehicleId)).filter(Boolean);
    return {
      kind: 'station',
      id: station.id,
      trainIds,
      routes,
      color: GROUP_BY_ID[groups[0] || station.groups[0]].color,
      stops: [{ name: station.name, lng: station.lng, lat: station.lat }],
    };
  }, [station, arrivals.list, enabled]);

  const selection = trainSelection || stationSelection;

  return (
    <>
      <TransitMap
        vehicles={vehicles}
        enabled={enabled}
        selection={selection}
        onSelect={selectTrain}
        onSelectStation={selectStation}
        ground={ground}
        depthEx={depthEx}
        env={env}
        follow={following && selected ? selected.id : null}
        onFollowEnd={() => setFollowing(false)}
        colorBy={colorBy}
        delays={delays}
        alerts={alerts}
        showAlerts={showAlerts}
        mapRef={mapRef}
        replay={replay.active ? { speed: replay.speed, clock: replay.clock } : null}
        sound={soundOn ? soundscape.current : null}
        levelFor={selected ? selected.id : null}
        onLevel={setLevel}
      />
      <Hud
        status={status} count={count} ages={ages} enabled={enabled} onToggle={toggle}
        ground={ground} onGround={setGround} depthEx={depthEx} onDepthEx={setDepthEx}
        colorBy={colorBy} onColorBy={setColorBy}
        alerts={alerts} showAlerts={showAlerts} onShowAlerts={setShowAlerts}
        tours={{ active: tour, onTour: startTour, onStop: stopTour }}
        replay={replay}
        sound={{ on: soundOn, onToggle: toggleSound }}
        envProps={{
          env, weather, date, offsetH, onOffset: setOffsetH, mode: weatherMode, onMode: setWeatherMode, error: weatherError,
        }}
      />
      {selected && (
        <TrainPanel
          vehicle={selected}
          trip={trip}
          onClose={() => setSelectedId(null)}
          following={following}
          onFollow={setFollowing}
          delay={delayText(delays?.get(selected.id))}
          crowd={crowdOf(selected)}
          level={level}
        />
      )}
      {replay.active && <ReplayBar replay={replay} />}
      {station && (
        <StationPanel
          station={station}
          arrivals={arrivals}
          vehicles={vehicles}
          enabled={enabled}
          onSelectTrain={selectTrain}
          onClose={() => setStation(null)}
        />
      )}
    </>
  );
}
