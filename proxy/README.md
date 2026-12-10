# MBTA API proxy

The app never puts the MBTA API key in the browser. It calls `/mbta/...` and a proxy adds the
key:

- **Local dev / `npm run preview`:** Vite's proxy (`vite.config.js`) reads `MBTA_API_KEY` from
  `.env`. Nothing to deploy.
- **A deployed build:** this Cloudflare Worker.

## Deploy the Worker

```sh
cd proxy
npx wrangler login
npx wrangler secret put MBTA_API_KEY      # paste the key
# set ALLOWED_ORIGIN in wrangler.toml to your site's origin, then:
npx wrangler deploy
```

Then build the site against it:

```sh
VITE_MBTA_API_BASE=https://boston-transit-mbta-proxy.<you>.workers.dev npm run build
```

The Worker forwards only GET requests to the endpoints the app uses (vehicles, routes,
route_patterns, stops, predictions, alerts, schedules, trips), streams the live vehicle feed,
drops any `api_key` a caller sends, and lets the edge cache static data for a minute.
