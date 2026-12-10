// Optional ambient sound, synthesized (no audio files): a city hum that swells as you zoom in to
// street level, a low rumble as a train passes near the middle of the view (rising and falling
// with distance), and rain hiss or a hush of snow with the weather. Off until the user turns it
// on (browsers only start audio after a click).

function noise(ctx, brown) {
  const len = ctx.sampleRate * 3;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else d[i] = w;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  return src;
}

function voice(ctx, out, { brown, type, freq, q = 0.7 }) {
  const src = noise(ctx, brown);
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  src.connect(filter).connect(gain).connect(out);
  src.start();
  return { gain, filter };
}

export function createSoundscape() {
  let ctx = null;
  let v = null;
  const set = (g, value, secs = 0.4) => g.gain.setTargetAtTime(value, ctx.currentTime, secs);
  return {
    get on() {
      return !!ctx && ctx.state === 'running';
    },
    async start() {
      if (!ctx) {
        ctx = new AudioContext();
        const master = ctx.createGain();
        master.gain.value = 0.9;
        master.connect(ctx.destination);
        v = {
          city: voice(ctx, master, { brown: true, type: 'lowpass', freq: 500 }),
          rumble: voice(ctx, master, { brown: true, type: 'lowpass', freq: 140, q: 1.2 }),
          rain: voice(ctx, master, { brown: false, type: 'bandpass', freq: 2800, q: 0.5 }),
        };
      }
      await ctx.resume();
    },
    stop() {
      ctx?.suspend();
    },
    // zoom: map zoom; nearM: meters from the view center to the nearest vehicle (Infinity if
    // none); under: 0-1 how far underground the view is; precip: { kind, intensity } or null.
    update({ zoom, nearM, under, precip }) {
      if (!ctx || ctx.state !== 'running') return;
      const street = Math.min(1, Math.max(0, (zoom - 12.5) / 4.5)); // 0 zoomed out .. 1 at z17
      set(v.city, 0.05 + 0.1 * street * (1 - 0.6 * under));
      const near = Number.isFinite(nearM) ? Math.max(0, 1 - nearM / 160) : 0;
      set(v.rumble, 0.55 * near * near * street * (1 + 0.6 * under), 0.25);
      v.rumble.filter.frequency.setTargetAtTime(110 + 120 * near, ctx.currentTime, 0.3);
      const wet = precip ? precip.intensity : 0;
      set(v.rain, precip?.kind === 'snow' ? 0.03 * wet : 0.16 * wet, 1.2);
    },
    dispose() {
      ctx?.close();
      ctx = null;
    },
  };
}
