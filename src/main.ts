import { CacheConnection } from './net/js5.ts';
import { CacheRepository } from './cache/repository.ts';
import { Login623 } from './login/Login623.ts';
import type { ScriptCache } from './ui/script.ts';
import { installSessionFlow } from './lobby/flow.ts';
import type { SceneCache } from './scene/region.ts';
import { LoginScene } from './login/scene.ts';
import { GameView } from './game-view.ts';
import { installAudio } from './audio/index.ts';
import { PluginManager } from './plugins/manager.ts';
import { fpsMeter } from './ui/fpsMeter.ts';
import { builtinPlugins } from './plugins/builtin.ts';
import { restoreDynamicPlugins } from './plugins/loader.ts';
import { PluginPanel } from './plugins/panel.ts';
import { clientPrefs } from './ui/prefs.ts';

const status = document.getElementById('status')!;
const stage = document.getElementById('stage')!;
// The browser's own context menu (image/save-as) must never appear over the game: the client draws its own menus.
stage.addEventListener('contextmenu', e => { if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault(); });
const params = new URLSearchParams(location.search);

async function boot() {
  const config = await (await fetch('/config.json')).json();
  if (!config.js5) throw new Error('relay has no JS5 key');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const conn = new CacheConnection(`${proto}://${location.host}/socket`);
  const repo = new CacheRepository({ request: (a, g) => conn.request(a, g) }, config.js5);
  status.textContent = 'verifying cache…';
  await repo.initialise();
  const cache = { files: (a: number, g: number, k?: readonly number[]) => repo.files(a, g, k), table: (a: number) => repo.table(a), remote: () => repo.remote() } satisfies ScriptCache & SceneCache;
  (window as any).__cache = cache;
  const login = new Login623(cache, stage, params.has('directlogin'));
  (window as any).__login = login;
  login.session.loadPrefs(clientPrefs.all()); // persisted client preferences (volumes, chat, screen size...) before the audio engine reads them
  login.syncMode(); // stored (or ?mode=) screen-size mode drives the title, lobby and world alike
  installAudio(cache, login.session);
  { const audioHook = login.session.onPreferenceChange; login.session.onPreferenceChange = (g, v) => { audioHook?.(g, v); clientPrefs.set(g, v); }; }
  // The 3D title scene is optional decoration behind the login box: if it cannot even be created (no WebGL...), a stopped stand-in keeps the flow working.
  let titleScene: LoginScene;
  try { titleScene = new LoginScene(stage, cache, login.camera, new Map(Object.entries(config.titleKeys ?? {}).map(([k, v]) => [Number(k), v as number[]]))); }
  catch (e) { console.warn('title scene unavailable, static login background kept', e); titleScene = { enabled: false, ready: false, start: async () => { throw e; }, stop() {}, resume() {}, disable() {}, setRect() {} } as unknown as LoginScene; }
  (window as any).__titleScene = titleScene;
  login.onLayout = f => titleScene.setRect(f.left, f.top, f.logicalWidth * f.scale, f.logicalHeight * f.scale);
  if (login.frame) login.onLayout(login.frame);
  login.ui.canvas.style.zIndex = '1';
  const plugins = new PluginManager();
  fpsMeter.install(params.get('fps') === '1'); // before the plugins so the stored/forced state is authoritative
  for (const p of builtinPlugins()) plugins.register(p);
  (window as any).__pluginPanel = new PluginPanel(plugins);
  void restoreDynamicPlugins(plugins, (d, e) => console.warn('plugin not restored', d.id ?? d.source.slice(0, 40), e.message));
  (window as any).__plugins = plugins;
  plugins.setEnabled('fps-meter', fpsMeter.on); fpsMeter.onChange = on => plugins.setEnabled('fps-meter', on);
  setInterval(() => plugins.tick(), 20);
  const flow = installSessionFlow({ stage, login, titleScene, cache, plugins, url: `${proto}://${location.host}/socket`, key: config.login, status });
  (window as any).__flow = flow;
  await login.start();
  // Boot order of the regular client: the static 2D picture and the login box come first (they are up now). Only with
  // "Animated background" on is the 3D title scene loaded behind them; the picture cross-fades away once the scene is ready.
  // Any failure (missing keys, renderer error, timeout) leaves the static picture and the working login box in place.
  // The panel's sprites/fonts share the JS5 connection with the landscape, so the scene waits until the interface settled.
  let sceneRun = 0;
  const startTitleScene = async () => {
    const run = ++sceneRun;
    const t0 = performance.now();
    while (!login.ui.runtime.settled && performance.now() - t0 < 4000) await new Promise(r => setTimeout(r, 8));
    if (run !== sceneRun || !login.animatedBackground) return;
    try {
      if (params.has('titlefault')) throw new Error('titlefault: injected title scene failure');
      let timer = 0;
      await Promise.race([titleScene.start(), new Promise((_, rej) => { timer = window.setTimeout(() => rej(new Error('title scene load timed out')), 45000); })]).finally(() => clearTimeout(timer));
      if (run !== sceneRun || !login.animatedBackground) return;
      if (titleScene.canvas) titleScene.canvas.style.visibility = '';
      login.setSceneReady(true);
    } catch (e) {
      if (run !== sceneRun) return;
      console.warn('title scene unavailable, static login background kept:', (e as Error)?.message ?? e);
      titleScene.disable(); login.setSceneReady(false); if (titleScene.canvas) titleScene.canvas.style.visibility = 'hidden';
    }
  };
  login.onBackgroundModeChange = animated => {
    if (animated) { if (!titleScene.ready || !titleScene.enabled) void startTitleScene(); }
    else { sceneRun++; titleScene.disable(); login.setSceneReady(false); if (titleScene.canvas) titleScene.canvas.style.visibility = 'hidden'; }
  };
  // Until it is ready the scene renders unseen (in resizable mode the picture does not cover the whole window).
  if (titleScene.canvas) titleScene.canvas.style.visibility = 'hidden';
  if (login.animatedBackground) void startTitleScene(); else titleScene.disable();
  status.textContent = 'ready';
  if (!params.has('debug')) setTimeout(() => (status.style.display = 'none'), 1500);
}
boot().catch(e => { status.textContent = 'error: ' + (e as Error).message; console.error(e); (window as any).__bootError = String(e); });
