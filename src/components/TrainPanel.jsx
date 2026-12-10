import { useEffect, useState } from 'react';
import { trainOf, groupText, carsText, paintFor, GENERATION } from '../lib/fleet';
import { remainingStops } from '../hooks/useTripPlan';
import { routeName, vehicleNoun } from '../config';

const clock = (ms) =>
  new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });

function eta(ms, now) {
  if (ms == null) return '–';
  const min = Math.round((ms - now) / 60000);
  if (min <= 0) return 'Now';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

// Side panel for the selected train: what it is, its next stop, and every stop left with
// predicted arrival times.
// Where the vehicle is drawn: in a tunnel, at street level, or up on a bridge or viaduct.
const levelText = (l) =>
  l.kind === 'under' ? `Underground · ${l.meters} m down` : l.kind === 'up' ? `Above the street · ${l.meters} m up` : 'Street level';

export default function TrainPanel({ vehicle, trip, onClose, following = false, onFollow, delay = null, crowd = null, level = null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);

  const v = vehicle;
  const t = trainOf(v);
  const unit = t.unit;
  const color = paintFor(v.routeId);
  const stops = remainingStops(trip.plan, v, now);
  const here = stops[0]?.here ? stops[0] : null;
  const next = here ? stops[1] : stops[0];
  const last = stops[stops.length - 1];

  return (
    <aside className="train-panel" style={{ '--c': color }}>
      <header>
        <div>
          <h2>{routeName(v.routeId)}</h2>
          <p className="sub">
            {vehicleNoun(v.routeId)} {v.label}
            {trip.plan?.headsign && <> · to <b>{trip.plan.headsign}</b></>}
          </p>
        </div>
        <button className="close" onClick={onClose} aria-label="Close">×</button>
      </header>

      <div className="consist">
        {t.gen && <b style={{ background: GENERATION[t.gen].color }}>{GENERATION[t.gen].label}</b>}
        <span>{carsText(t)}</span>
        {t.known && <span className="models">{t.groups.map(groupText).join(' + ')}</span>}
      </div>

      {(delay || crowd || level) && (
        <div className="insights">
          {level && unit !== 'boat' && <span className={`tag level ${level.kind}`}>{levelText(level)}</span>}
          {delay && <span className="tag">{delay}</span>}
          {crowd && (
            <span className="tag" style={{ '--tc': crowd.color }}>
              <i /> {crowd.label}
            </span>
          )}
        </div>
      )}

      <button className={following ? 'follow on' : 'follow'} onClick={() => onFollow?.(!following)}>
        {following ? 'Following · drag the map to stop' : `Follow this ${vehicleNoun(v.routeId).toLowerCase()}`}
      </button>

      {here && (
        <p className="now-at">
          Now at <b>{here.name}</b>
          {here.departure && <> · leaves {eta(here.departure, now).toLowerCase()}</>}
        </p>
      )}

      {next ? (
        <div className="next">
          <span className="label">Next stop</span>
          <div className="next-row">
            <strong>{next.name}</strong>
            <span className="eta">{eta(next.time, now)}</span>
          </div>
          {next.time && <span className="at">arrives {clock(next.time)}</span>}
        </div>
      ) : (
        !here && (
          <p className="empty">
            {trip.loading ? 'Loading stops…' : trip.error ? 'Couldn’t load predictions.' : 'No stop predictions for this train right now.'}
          </p>
        )
      )}

      {stops.length > (here ? 2 : 1) && (
        <ol className="stops">
          {stops.slice(here ? 1 : 0).map((s, i, arr) => (
            <li key={s.seq} className={i === 0 ? 'is-next' : i === arr.length - 1 ? 'is-last' : ''}>
              <i />
              <span className="name">
                {s.name}
                {s === last && <em>last stop</em>}
              </span>
              <span className="time">
                <b>{eta(s.time, now)}</b>
                {s.time && <small>{clock(s.time)}</small>}
              </span>
            </li>
          ))}
        </ol>
      )}

      <p className="foot">Times are MBTA predictions and update every 20 seconds.</p>
    </aside>
  );
}
