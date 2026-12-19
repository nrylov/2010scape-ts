import { CacheConnection } from './net/js5.ts';
import { CacheRepository } from './cache/repository.ts';
import { Login623 } from './login/Login623.ts';
import type { ScriptCache } from './ui/script.ts';
import { openGameSession } from './game/connect.ts';
import { GameStateId } from './login/session.ts';
import type { Session } from './game/session.ts';
import type { SceneCache } from './scene/region.ts';
import { GameView } from './game-view.ts';
import { PluginManager } from './plugins/manager.ts';
import { WasdCameraPlugin } from './plugins/wasd-camera.ts';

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
  const cache = { files: (a: number, g: number, k?: readonly number[]) => repo.files(a, g, k), table: (a: number) => repo.table(a) } satisfies ScriptCache & SceneCache;
  const login = new Login623(cache, stage);
  (window as any).__login = login;
  const plugins = new PluginManager();
  plugins.register(new WasdCameraPlugin());
  (window as any).__plugins = plugins;
  setInterval(() => plugins.tick(), 20);
  let active: Session | undefined;
  login.onLoginRequest = (username, password) => {
    const session = openGameSession(`${proto}://${location.host}/socket`, username, password, config.login);
    (window as any).__session = session;
    const view = new GameView(stage, session, cache, plugins);
    view.username = username;
    (window as any).__view = view;
    session.loginReady.then(() => {
      active = session;
      login.session.receiveResponse(2);
      login.setVisible(false);
      view.show();
      status.textContent = 'in world';
    }, () => {
      // Server rejections carry the original response code; transport failures map to "could not connect" (-5 path).
      view.dispose();
      login.session.receiveResponse(session.responseCode || -5);
      login.session.setState(GameStateId.Login);
    });
  };
  void active;
  await login.start();
  status.textContent = 'ready';
  if (!params.has('debug')) setTimeout(() => (status.style.display = 'none'), 1500);
}
boot().catch(e => { status.textContent = 'error: ' + (e as Error).message; console.error(e); (window as any).__bootError = String(e); });
