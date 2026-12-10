// Cloudflare Worker: a read-only proxy to the MBTA V3 API that adds the API key, so a deployed
// build never ships the key to browsers. Streams too (the live vehicle feed is server-sent
// events). Deploy: see README.md in this folder.
//
// Secrets / vars (wrangler): MBTA_API_KEY (secret), ALLOWED_ORIGIN (your site, e.g.
// https://transit.example.com; "*" while testing).

const UPSTREAM = 'https://api-v3.mbta.com';
// Only the endpoints the app reads.
const ALLOWED = /^\/(vehicles|routes|route_patterns|stops|predictions|alerts|schedules|trips(\/[^/]+)?)$/;

export default {
  async fetch(request, env) {
    const origin = env.ALLOWED_ORIGIN || '*';
    const cors = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'accept, last-event-id',
      vary: 'origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return new Response('GET only', { status: 405, headers: cors });
    if (origin !== '*' && request.headers.get('origin') && request.headers.get('origin') !== origin) {
      return new Response('origin not allowed', { status: 403, headers: cors });
    }

    const url = new URL(request.url);
    if (!ALLOWED.test(url.pathname)) return new Response('not found', { status: 404, headers: cors });
    const target = new URL(url.pathname + url.search, UPSTREAM);
    target.searchParams.delete('api_key'); // never accept a caller's key

    const upstream = await fetch(target, {
      headers: {
        accept: request.headers.get('accept') || 'application/vnd.api+json',
        'x-api-key': env.MBTA_API_KEY,
      },
    });
    const headers = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    // Static-ish data can sit in the edge cache for a minute; live data and streams can't.
    const live = /^\/(vehicles|predictions|alerts)/.test(url.pathname);
    if (!live && upstream.ok) headers.set('cache-control', 'public, max-age=60');
    return new Response(upstream.body, { status: upstream.status, headers });
  },
};
