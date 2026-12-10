import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// The MBTA API key stays on the server: the browser calls /mbta/..., and this proxy forwards to
// the MBTA with the key in a header (dev server and `vite preview`). A deployed build uses the
// Cloudflare Worker in proxy/ instead (VITE_MBTA_API_BASE). The key is read from MBTA_API_KEY
// (or the old VITE_MBTA_API_KEY name) in .env; nothing in src/ reads it, so it is never bundled.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const key = env.MBTA_API_KEY || env.VITE_MBTA_API_KEY || '';
  if (!key) console.warn('[mbta] no MBTA_API_KEY in .env: the vehicle stream needs one');
  const mbta = {
    '/mbta': {
      target: 'https://api-v3.mbta.com',
      changeOrigin: true,
      rewrite: (p) => p.replace(/^\/mbta/, ''),
      headers: key ? { 'x-api-key': key } : {},
    },
  };
  return {
    plugins: [react()],
    server: { proxy: mbta },
    preview: { proxy: mbta },
    build: {
      // Libraries in their own chunks: they change far less often than the app, so the
      // browser keeps them cached across deploys, and they download in parallel.
      chunkSizeWarningLimit: 1100,
      rollupOptions: {
        output: {
          manualChunks: {
            maplibre: ['maplibre-gl'],
            three: ['three'],
            react: ['react', 'react-dom'],
          },
        },
      },
    },
  };
});
