// Vercel Function: the production stand-in for Vite's dev proxy (vite.config.js) and the
// Cloudflare Worker (proxy/worker.js). vercel.json rewrites /mbta/<path> to
// /api/mbta?__path=<path>; this adds MBTA_API_KEY (a Vercel environment variable, never shipped
// to the browser) and forwards to the MBTA V3 API. Streams too: the live vehicle feed is
// server-sent events, which stay open until the function's maxDuration, then the browser's
// EventSource reconnects.

const UPSTREAM = 'https://api-v3.mbta.com';
// Only the endpoints the app reads.
const ALLOWED = /^\/(vehicles|routes|route_patterns|stops|predictions|alerts|schedules|trips(\/[^/]+)?)$/;

export async function GET(request) {
  const url = new URL(request.url);
  const path = '/' + (url.searchParams.get('__path') || '').replace(/^\/+/, '');
  url.searchParams.delete('__path');
  url.searchParams.delete('path'); // Vercel also adds the rewrite's :path as a query param
  url.searchParams.delete('api_key'); // never accept a caller's key
  if (!ALLOWED.test(path)) return new Response('not found', { status: 404 });

  const query = url.searchParams.toString();
  const target = UPSTREAM + path + (query ? `?${query}` : '');
  const key = process.env.MBTA_API_KEY || '';

  let upstream;
  try {
    upstream = await fetch(target, {
      headers: {
        accept: request.headers.get('accept') || 'application/vnd.api+json',
        ...(key ? { 'x-api-key': key } : {}),
      },
      signal: request.signal, // close the MBTA stream when the browser goes away
    });
  } catch (err) {
    return new Response(`upstream error: ${err.message}`, { status: 502 });
  }

  const headers = new Headers();
  for (const name of ['content-type', 'last-modified', 'etag']) {
    const v = upstream.headers.get(name);
    if (v) headers.set(name, v);
  }
  // Static-ish data can sit in Vercel's edge cache for a minute; live data and streams can't.
  const live = /^\/(vehicles|predictions|alerts)/.test(path);
  headers.set('cache-control', !live && upstream.ok ? 'public, s-maxage=60' : 'no-store');
  if ((upstream.headers.get('content-type') || '').includes('text/event-stream')) {
    headers.set('x-accel-buffering', 'no');
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
