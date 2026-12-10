// End-to-end smoke test against the running dev server (`npm run dev` first, with MBTA_API_KEY
// in .env): live vehicles arrive, a station click opens its panel, a train click opens its panel
// and the follow camera zooms in, the HUD color modes switch, and the phone layout folds.
// Usage: npm run e2e [-- http://localhost:5173/]   Screenshots go to e2e-out/.
import { openPage, sleep } from './cdp.mjs';

const URL = process.argv[2] || 'http://localhost:5173/';
let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`);
  if (!ok) failed++;
};

async function desktop() {
  const p = await openPage(URL);
  try {
    await p.waitFor(`window.__map && window.__map.isStyleLoaded()`, 60000, 'the map');
    const n = await p.waitFor(`window.__map.getSource('vehicles') && window.__map.querySourceFeatures('vehicles').length`, 60000, 'live vehicles');
    check(n > 50, 'live vehicles on the map', `${n}`);

    // Station: Park Street.
    await p.evaluate(`window.__map.jumpTo({ center: [-71.0624, 42.3564], zoom: 16, pitch: 0, bearing: 0 })`);
    await sleep(4000);
    const pt = await p.evaluate(`(() => { const q = window.__map.project([-71.0624, 42.3564]); return [q.x, q.y]; })()`);
    await p.clickAt(pt[0], pt[1]);
    const station = await p.waitFor(`document.querySelector('.station-panel h2')?.textContent`, 15000, 'the station panel').catch(() => null);
    check(station === 'Park Street', 'station panel', station || 'none');
    await p.evaluate(`document.querySelector('.close')?.click()`);

    // A train at street level (Red Line cars, "R-..."): center on it, click it (a few tries,
    // the headless renderer is slow and trains move).
    await p.evaluate(`window.__map.jumpTo({ center: [-71.06, 42.35], zoom: 13.5, pitch: 0 })`);
    await sleep(4000);
    const ids = await p.evaluate(`[...new Set(window.__cars().filter((c) => /^R-/.test(c.id) && c.alt < 1).map((c) => c.id))]`);
    let train = null;
    let car = null;
    for (const cand of ids.slice(0, 5)) {
      const c = await p.evaluate(`window.__cars().find((x) => x.id === ${JSON.stringify(cand)})`);
      if (!c) continue;
      await p.evaluate(`window.__map.jumpTo({ center: [${c.lng}, ${c.lat}], zoom: 15.5, pitch: 40, bearing: 0 })`);
      await sleep(2000);
      car = await p.evaluate(`(() => { const c = window.__cars().find((x) => x.id === ${JSON.stringify(cand)}); if (!c) return null; const t = window.__map.transform; const q = t.coordinatePoint(t.locationCoordinate({ lng: c.lng, lat: c.lat }), c.alt); return [q.x, q.y]; })()`);
      if (!car) continue;
      await p.clickAt(car[0], car[1]);
      train = await p.waitFor(`document.querySelector('.train-panel:not(.station-panel) h2')?.textContent`, 4000).catch(() => null);
      if (train) break;
    }    check(!!train, 'train panel', train || (car ? `clicked a car at ${car.map(Math.round)}, no panel` : 'no car in view'));
    if (train) {
      await p.evaluate(`document.querySelector('button.follow')?.click()`);
      await sleep(6000);
      const z = await p.evaluate(`window.__map.getZoom()`);
      check(z > 17, 'follow camera zooms in', z.toFixed(2));
      await p.shot('follow');
    }

    // HUD color modes.
    for (const mode of ['Crowding', 'Delay', 'Line']) {
      await p.evaluate(`[...document.querySelectorAll('.seg button')].find((b) => b.textContent === '${mode}')?.click()`);
      await sleep(500);
      const on = await p.evaluate(`document.querySelector('.seg button.on')?.textContent`);
      check(on === mode, `color by ${mode}`);
    }
    const alerts = await p.evaluate(`document.querySelector('.alerts-head')?.innerText || ''`);
    check(/alert/.test(alerts), 'service alerts box', alerts.split('\n')[0]);
    check(!p.problems.length, 'no console errors', p.problems.slice(0, 3).join(' | '));
  } finally {
    p.close();
  }
}

async function phone() {
  const p = await openPage(URL, { width: 390, height: 844, mobile: true, port: 9336 });
  try {
    await p.waitFor(`window.__map && window.__map.isStyleLoaded()`, 60000, 'the map');
    const cls = await p.evaluate(`document.querySelector('.hud').className`);
    check(cls.includes('folded'), 'phone: HUD starts folded');
    await p.shot('phone');
  } finally {
    p.close();
  }
}

for (const run of [desktop, phone]) {
  try {
    await run();
  } catch (err) {
    check(false, run.name, err.message);
  }
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
