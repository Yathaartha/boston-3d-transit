import { useState } from 'react';
import { GROUPS } from '../config';
import { GENERATION } from '../lib/fleet';
import { COLOR_MODES, CROWD, DELAY, NO_DATA_COLOR } from '../lib/insights';
import { TOURS } from '../lib/tours';
import EnvControls from './EnvControls';

const AGE_ORDER = ['new', 'mid', 'old', 'mixed'];
const AGE_HINT = {
  new: 'built 2015 or later',
  mid: 'built 1990–2014',
  old: 'built before 1990',
  mixed: 'old and new cars coupled together',
};

const STATUS_LABEL = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  error: 'Connection lost',
};

const ALERT_LABEL = {
  SUSPENSION: 'Suspended', SHUTTLE: 'Shuttle', STATION_CLOSURE: 'Closed', STOP_CLOSURE: 'Closed', DETOUR: 'Detour',
  SERVICE_CHANGE: 'Change', DELAY: 'Delays', CANCELLATION: 'Cancelled',
};

// Animate the ground slider from one value to another ("Go underground", the tours).
let glideFrame = 0;
export function glide(from, to, set) {
  if (!set) return;
  cancelAnimationFrame(glideFrame);
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / 1400);
    const e = t * t * (3 - 2 * t);
    set(from + (to - from) * e);
    if (t < 1) glideFrame = requestAnimationFrame(step);
  };
  glideFrame = requestAnimationFrame(step);
}

const narrow = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches;

// colorBy / onColorBy: vehicle coloring. alerts: service alerts (insights.js), showAlerts /
// onShowAlerts: their map layer. tours: { active, onTour(id), onStop }. replay: useReplay().
// sound: { on, onToggle }.
export default function Hud({
  status, count, ages = {}, enabled, onToggle, ground = 1, onGround, depthEx = 3, onDepthEx, envProps,
  colorBy = 'line', onColorBy, alerts = null, showAlerts = true, onShowAlerts, tours, replay, sound,
}) {
  const [open, setOpen] = useState(() => !narrow()); // phones: start folded
  const [alertsOpen, setAlertsOpen] = useState(false);
  const replayMinutes = replay?.range[0] ? Math.floor((replay.range[1] - replay.range[0]) / 60000) : 0;

  return (
    <aside className={open ? 'hud' : 'hud folded'}>
      <h1>
        <span className="title">Boston <span>Transit 3D</span></span>
        <button className="fold" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? 'Hide controls' : 'Show controls'}>
          {open ? '–' : '+'}
        </button>
      </h1>

      <div className="row">
        <span className={`pill ${replay?.active ? 'replay' : status}`}>
          <i /> {replay?.active ? 'Replay' : STATUS_LABEL[status]}
        </span>
        <span className="count">
          <b>{count}</b> vehicles
        </span>
      </div>

      {open && (
        <div className="hud-body">
          <div className="chips">
            {GROUPS.map((g) => (
              <button
                key={g.id}
                className={enabled.has(g.id) ? 'chip on' : 'chip'}
                style={{ '--c': g.color }}
                onClick={() => onToggle(g.id)}
              >
                <i /> {g.name}
              </button>
            ))}
          </div>

          <div className="section">
            <div className="seg" role="group" aria-label="Color vehicles by">
              <span>Color by</span>
              {COLOR_MODES.map(([k, label]) => (
                <button key={k} className={colorBy === k ? 'on' : ''} onClick={() => onColorBy?.(k)}>{label}</button>
              ))}
            </div>
            {colorBy === 'line' && (
              <div className="ages">
                {AGE_ORDER.filter((k) => ages[k]).map((k) => (
                  <span key={k} title={AGE_HINT[k]}>
                    <i style={{ background: GENERATION[k].color }} />
                    {GENERATION[k].label} <b>{ages[k]}</b>
                  </span>
                ))}
              </div>
            )}
            {colorBy === 'crowding' && (
              <div className="ages legend">
                {CROWD.map((c) => <span key={c.key}><i style={{ background: c.color }} />{c.label}</span>)}
                <span><i style={{ background: NO_DATA_COLOR }} />No data</span>
                <small>Buses report as a whole; newer trains report each car.</small>
              </div>
            )}
            {colorBy === 'delay' && (
              <div className="ages legend">
                {DELAY.map((d) => <span key={d.label}><i style={{ background: d.color }} />{d.label}</span>)}
                <span><i style={{ background: NO_DATA_COLOR }} />No timetable</span>
                <small>Commuter Rail and ferries, against their timetables. The subway runs by headway.</small>
              </div>
            )}
          </div>

          {alerts && (
            <div className="section alerts-box">
              <div className="alerts-head">
                <button className="link" onClick={() => setAlertsOpen((o) => !o)} aria-expanded={alertsOpen}>
                  {alerts.length ? `${alerts.length} service alert${alerts.length === 1 ? '' : 's'}` : 'No service alerts'}
                  {alerts.length > 0 && <span>{alertsOpen ? ' ▴' : ' ▾'}</span>}
                </button>
                <label className="check">
                  <input type="checkbox" checked={showAlerts} onChange={(e) => onShowAlerts?.(e.target.checked)} /> on map
                </label>
              </div>
              {alertsOpen && (
                <ul>
                  {alerts.map((a) => (
                    <li key={a.id}>
                      <b>{ALERT_LABEL[a.effect] || 'Alert'}</b>
                      {a.header}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {envProps && <EnvControls {...envProps} />}

          <button
            className={ground < 0.5 ? 'dig on' : 'dig'}
            onClick={() => glide(ground, ground < 0.5 ? 1 : 0.04, onGround)}
            title="Fade the city away and look at the tunnels"
          >
            {ground < 0.5 ? 'Back to the street' : 'Go underground'}
          </button>

          <label className="ground">
            <span>
              Ground <b>{Math.round(ground * 100)}%</b>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={Math.round(ground * 100)}
              onChange={(e) => onGround?.(Number(e.target.value) / 100)}
              aria-label="Ground opacity"
            />
          </label>

          {ground < 0.98 && (
            <label className="ground">
              <span>
                Depth <b>×{depthEx}</b>
              </span>
              <input
                type="range"
                min="1"
                max="6"
                step="0.5"
                value={depthEx}
                onChange={(e) => onDepthEx?.(Number(e.target.value))}
                aria-label="Underground vertical exaggeration"
              />
            </label>
          )}

          <div className="section explore">
            <div className="label">Tours</div>
            <div className="tours">
              {TOURS.map((t) => (
                <button key={t.id} className={tours?.active === t.id ? 'on' : ''} onClick={() => (tours?.active === t.id ? tours.onStop() : tours?.onTour(t.id))}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="explore-row">
              <button
                className={replay?.active ? 'on' : ''}
                disabled={!replay?.active && replayMinutes < 1}
                onClick={() => (replay.active ? replay.stop() : replay.start())}
                title={replayMinutes < 1 ? 'Recording the live feed: replay opens after a minute' : 'Play back what was recorded'}
              >
                {replay?.active ? 'Back to live' : `Replay ${replayMinutes ? `last ${Math.min(60, replayMinutes)} min` : '(recording…)'}`}
              </button>
              <button className={sound?.on ? 'on' : ''} onClick={sound?.onToggle} aria-pressed={!!sound?.on}>
                {sound?.on ? 'Sound on' : 'Sound off'}
              </button>
            </div>
          </div>

          <p className="hint">
            Drag to pan · right-drag (or Ctrl-drag) to tilt · hover a train or bus for its cars ·
            click it for its route and upcoming stops · click a station or bus stop for arrivals ·
            zoom in to label every train
          </p>
          {status === 'error' && (
            <p className="warn">
              Can't reach the MBTA live feed. The dev proxy needs a free key as <code>MBTA_API_KEY</code> in{' '}
              <code>.env</code> (restart after adding it).
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
