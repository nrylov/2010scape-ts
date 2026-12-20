import { defineConfig, type Plugin } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
const relay = `127.0.0.1:${process.env.RELAY_PORT ?? 59320}`;

/** Dev-only: serves the map XTEA keys (never committed, never in the build) for the renderer harness page. */
function devKeys(): Plugin {
  return {
    name: 'dev-623-keys', apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/623keys.json', (_req, res) => {
        const path = process.env.XTEA_PATH ?? `${homedir()}/Repositories/2010scape/local/assets/623keys.json`;
        if (!existsSync(path)) { res.statusCode = 404; res.end('no keys'); return; }
        res.setHeader('content-type', 'application/json'); res.end(readFileSync(path));
      });
    },
  };
}

const proxy = { '/socket': { target: `ws://${relay}`, ws: true }, '/config.json': `http://${relay}` };
export default defineConfig({
  plugins: [devKeys()],
  server: { host: '127.0.0.1', port: Number(process.env.WEB_PORT ?? 59330), proxy: {
    '/socket': { target: `ws://${relay}`, ws: true }, '/config.json': `http://${relay}` } },
  preview: { host: process.env.PREVIEW_HOST ?? '127.0.0.1', port: Number(process.env.PREVIEW_PORT ?? 59331), proxy },
  build: { target: 'es2022', rollupOptions: { input: { main: 'index.html', render: 'render.html' } } },
});
