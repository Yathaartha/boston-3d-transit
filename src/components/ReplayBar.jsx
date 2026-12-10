import { REPLAY_SPEEDS } from '../hooks/useReplay';

const clock = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'America/New_York' });

// Playback controls while replaying the recorded feed.
export default function ReplayBar({ replay }) {
  const [start, end] = replay.range;
  if (!start) return null;
  const behind = Math.round((end - replay.t) / 60000);
  return (
    <div className="replay-bar" role="region" aria-label="Replay">
      <button className="play" onClick={replay.toggle} aria-label={replay.playing ? 'Pause' : 'Play'}>
        {replay.playing ? '❚❚' : '▶'}
      </button>
      <div className="when">
        <b>{clock(replay.t)}</b>
        <small>{behind > 0 ? `${behind} min ago` : 'caught up with live'}</small>
      </div>
      <input
        type="range"
        min={start}
        max={end}
        step={1000}
        value={Math.min(end, Math.max(start, replay.t))}
        onChange={(e) => replay.seek(Number(e.target.value))}
        aria-label="Replay time"
      />
      <div className="speeds" role="group" aria-label="Replay speed">
        {REPLAY_SPEEDS.map((s) => (
          <button key={s} className={replay.speed === s ? 'on' : ''} onClick={() => replay.setSpeed(s)}>{s}×</button>
        ))}
      </div>
      <button className="live" onClick={replay.stop}>Back to live</button>
      <small className="note">Arrival times in the panels stay live.</small>
    </div>
  );
}
