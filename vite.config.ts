import { defineConfig, type Plugin } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { homedir } from 'node:os';
import { pwaIcons } from './tools/pwa-icons.ts';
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

/** Dev/preview only (never part of dist/): serves the optional ignored overlay sprite pack under /mobile-assets/ (src/cache/overlaySprites.ts).
 *  MOBILE_ASSETS_DIR overrides local/mobile-assets; a missing directory or file is a plain 404 so the client keeps its code-drawn icons. */
function mobileAssets(): Plugin {
  const dir = () => resolve(process.env.MOBILE_ASSETS_DIR ?? 'local/mobile-assets');
  const handler = (req: { url?: string }, res: { statusCode: number; setHeader(k: string, v: string): void; end(b?: Buffer | string): void }) => {
    const name = basename(decodeURIComponent((req.url ?? '').split('?')[0]));
    const file = resolve(dir(), name);
    if (!name || name.startsWith('.') || !file.startsWith(dir() + '/') || !existsSync(file)) { res.statusCode = 404; res.end('no pack'); return; }
    res.setHeader('content-type', name.endsWith('.json') ? 'application/json' : name.endsWith('.png') ? 'image/png' : 'application/octet-stream');
    res.setHeader('cache-control', 'no-cache'); res.end(readFileSync(file));
  };
  return { name: 'mobile-assets', configureServer: s => { s.middlewares.use('/mobile-assets', handler); }, configurePreviewServer: s => { s.middlewares.use('/mobile-assets', handler); } };
}

// xfwd: the relay reads the client's address from X-Forwarded-For (tools/client-address.ts)
const proxy = { '/socket': { target: `ws://${relay}`, ws: true, xfwd: true }, '/config.json': `http://${relay}` };
export default defineConfig({
  plugins: [devKeys(), mobileAssets(), pwaIcons()],
  server: { host: '127.0.0.1', port: Number(process.env.WEB_PORT ?? 59330), proxy },
  preview: { host: process.env.PREVIEW_HOST ?? '127.0.0.1', port: Number(process.env.PREVIEW_PORT ?? 59331), proxy },
  build: { target: 'es2022', rollupOptions: { input: { main: 'index.html', render: 'render.html' } } },
});
