import { CacheConnection } from './net/js5.ts';
import { CacheRepository } from './cache/repository.ts';
import { Login623 } from './login/Login623.ts';
import type { ScriptCache } from './ui/script.ts';

const status = document.getElementById('status')!;
const stage = document.getElementById('stage')!;
const params = new URLSearchParams(location.search);

async function boot() {
  const config = await (await fetch('/config.json')).json();
  if (!config.js5) throw new Error('relay has no JS5 key');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const conn = new CacheConnection(`${proto}://${location.host}/socket`);
  const repo = new CacheRepository({ request: (a, g) => conn.request(a, g) }, config.js5);
  status.textContent = 'verifying cache…';
  await repo.initialise();
  const cache: ScriptCache = { files: (a, g) => repo.files(a, g) };
  const login = new Login623(cache, stage);
  (window as any).__login = login;
  await login.start();
  status.textContent = 'ready';
  if (!params.has('debug')) setTimeout(() => (status.style.display = 'none'), 1500);
}
boot().catch(e => { status.textContent = 'error: ' + (e as Error).message; console.error(e); (window as any).__bootError = String(e); });
