import { defineConfig } from 'vite';
const relay = `127.0.0.1:${process.env.RELAY_PORT ?? 59320}`;
export default defineConfig({
  server: { host: '127.0.0.1', port: Number(process.env.WEB_PORT ?? 59330), proxy: {
    '/socket': { target: `ws://${relay}`, ws: true }, '/config.json': `http://${relay}` } },
  build: { target: 'es2022' },
});
