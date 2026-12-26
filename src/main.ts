import { CacheConnection, CONNECT_ERROR_TEXT, retryWhile } from './net/js5.ts';
import { UiPreloader } from './ui/preload.ts';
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
import { PluginSidebar } from './plugins/sidebar.ts';
import { clientPrefs } from './ui/prefs.ts';
import { BootProgress } from './loading/progress.ts';
import { LoadingOverlay } from './loading/overlay.ts';
import { LoadingScreens } from './loading/screens.ts';
import { mobileActive } from './mobile/mode.ts';
import { setLayoutFill } from './layout/display.ts';
import { MobileShell } from './mobile/shell.ts';
import { installKeyGuard } from './mobile/keyboard.ts';
import { overlaySprites } from './cache/overlaySprites.ts';
import { budget, setLowMemory } from './render/budget.ts';
import { installCrumb, crumbPhase, describeCrash, showCrashNotice } from './debug/crumb.ts';
import { installRemoteDiag, diag } from './debug/remote.ts';
import { SceneRenderer } from './render/index.ts';
import { RegionStreamer } from './scene/stream.ts';
import { setWebsite } from './ui/website.ts';
import { applyClearParam, diagSummary } from './cache/manage.ts';
import './cache/panel.ts';
import { setStorageTransport } from './cache/store.ts';
import { isWebKit, sharedStorageTransport } from './workers/shared.ts';

const status = document.getElementById('status')!;
const stage = document.getElementById('stage')!;
// The browser's own context menu (image/save-as) must never appear over the game: the client draws its own menus.
stage.addEventListener('contextmenu', e => { if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault(); });
const params = new URLSearchParams(location.search);
// WebKit: storage and scene work share one worker (src/workers/shared.ts); without scene workers the storage worker is the only one
if (isWebKit() && !params.has('noworkers') && !/^[02-9]/.test(params.get('workers') ?? '')) setStorageTransport(sharedStorageTransport);
// Mobile mode (docs/MOBILE-PLAN.md): decided once per page load, before the title screen picks its display mode
const mobile = mobileActive();
// low-memory budget (src/render/budget.ts): mobile, or ?lowmem=1|0 for one load
// lean (src/render/budget.ts): ?lean=1|0, default on iOS WebKit (iPhone / iPad, also iPadOS desktop mode with touch)
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
setLowMemory(params.has('lowmem') ? params.get('lowmem') !== '0' : mobile, params.has('lean') ? leanParam(params.get('lean')) : ios && mobile ? 2 : 0);
function leanParam(v: string | null) { const n = Number(v); return v === '' || v === null ? 2 : Number.isFinite(n) ? Math.max(0, Math.min(2, Math.round(n))) : 2; }
RegionStreamer.nearOnly = budget.nearOnly;
SceneRenderer.meshCacheLimit = budget.mainMeshes;
// crash breadcrumb (src/debug/crumb.ts): report a previous session that died in the world; on such a crash with high detail, the next
// world entry uses the existing 'safe' preset (persisted like the options-menu choice, which switches it back)
{
  const crash = installCrumb();
  // default: mobile over HTTPS (the official instance's proxy has /__diag; plain-HTTP test previews do not: their 404s would be page errors)
  installRemoteDiag(params.has('diag') ? params.get('diag') !== '0' : mobile && location.protocol === 'https:', { mobile, ios, ...budget, maxDpr: budget.maxDpr === Infinity ? 'none' : budget.maxDpr, maxDrawTiles: budget.maxDrawTiles === Infinity ? 'none' : budget.maxDrawTiles, quality: clientPrefs.quality ?? 'high', crashBefore: !!crash });
  if (crash) {
    let text = describeCrash(crash);
    if (crash.quality === 'high' && clientPrefs.quality !== 'safe') { clientPrefs.setQuality('safe'); text += ' Graphics switched to Safe mode (Options can switch it back).'; }
    console.warn(text); (window as any).__crashNotice = text;
    queueMicrotask(() => showCrashNotice(stage, text));
  }
}
setLayoutFill(mobile);
if (mobile) installKeyGuard(); // before any game key listener (src/mobile/keyboard.ts)
(window as any).__overlay = overlaySprites; void overlaySprites.load(); // optional ignored icon pack (sprite ids >= 4000); absent -> code-drawn fallbacks

// The client's own files (hashed bundles, workers) stay on the device (public/sw.js); production builds only, ?nosw opts out
if ('serviceWorker' in navigator && isSecureContext && import.meta.env.PROD && !params.has('nosw')) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(reg => reg.active?.postMessage({ t: 'precache', urls: performance.getEntriesByType('resource').map(r => r.name).concat(Array.from(document.scripts, s => s.src)) })).catch(() => {}); });

async function boot() {
  CacheRepository.groupByteLimit = budget.lowMemory ? 24 << 20 : 128 << 20; CacheRepository.groupCountLimit = 2048;
  if (await applyClearParam()) console.info('cache cleared (?clearcache=1)');
  // The original boot sequence (cr.a stages, see src/loading): the loading overlay covers the stage until the login screen and its
  // animated title scene are completely loaded, so nothing pops in after the reveal.
  if (!params.has('debug')) status.style.display = 'none'; // the loading screen shows the progress; ?debug keeps the status line
  const progress = new BootProgress();
  const overlay = new LoadingOverlay(stage, progress);
  (window as any).__loading = overlay; (window as any).__bootProgress = progress;
  // Server or relay unreachable during the boot: say so and keep trying, as the original's loading screen does.
  let booting = true;
  const outage = document.createElement('div');
  outage.id = 'connect-error'; outage.setAttribute('role', 'alert'); outage.textContent = CONNECT_ERROR_TEXT;
  outage.style.cssText = 'position:absolute;left:0;right:0;top:12px;z-index:50;text-align:center;color:#fff;font:bold 14px Arial,sans-serif;text-shadow:1px 1px 0 #000;pointer-events:none';
  const reachable = <T,>(load: () => Promise<T>) => retryWhile(load, () => booting, down => { if (down) stage.appendChild(outage); else outage.remove(); });
  const config = await reachable(async () => { const r = await fetch('/config.json'); if (!r.ok) throw new Error(`config ${r.status}`); return r.json(); });
  setWebsite(config.website);
  if (!config.js5) throw new Error('relay has no JS5 key');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const conn = new CacheConnection(`${proto}://${location.host}/socket`);
  // JS5 requests sent/answered (main thread and scene workers): smooths the shown percent between the measured load steps
  const net = { sent: 0, done: 0 };
  const repo = new CacheRepository({ request: (a, g) => { net.sent++; const r = reachable(() => conn.request(a, g)); r.then(() => net.done++, () => net.done++); return r; } }, config.js5);
  status.textContent = 'verifying cache…';
  progress.enter(1);
  const archives = await repo.initialise();
  progress.enter(2);
  // group requests started/finished: the real progress of the login interface load (sprites, fonts, scripts, interface groups)
  const fetches = { started: 0, done: 0 };
  const files = (a: number, g: number, k?: readonly number[]) => { fetches.started++; const r = repo.files(a, g, k); r.then(() => fetches.done++, () => fetches.done++); return r; };
  const cache = { files, table: (a: number) => repo.table(a), prefetch: (a: number, g: number) => repo.prefetch(a, g), raw: (a: number, g: number) => repo.raw(a, g), remote: () => repo.remote() } satisfies ScriptCache & SceneCache;
  (window as any).__cache = cache;
  // fc.o..fc.s: the loading screens (archives 32/33/13); until they are ready the AWT bar is shown
  try { overlay.useScreens(await LoadingScreens.load(cache)); } catch (e) { console.warn('loading screens unavailable, plain loading bar kept', e); }
  progress.enter(7);
  // fc.v (5..98%): every archive's reference table
  progress.enter(8);
  { let done = 0; await Promise.all(Array.from({ length: archives }, (_, a) => repo.table(a).catch(() => undefined).finally(() => progress.report(++done / archives)))); }
  progress.enter(10);
  // fc.y (Fetching Updates 0..92%): the login interface, audio and the title scene with its models and textures
  progress.enter(11);
  const login = new Login623(cache, stage, params.has('directlogin'));
  (window as any).__login = login;
  login.session.loadPrefs(clientPrefs.all()); // persisted client preferences (volumes, chat, screen size...) before the audio engine reads them
  login.syncMode(); // stored (or ?mode=) screen-size mode drives the title, lobby and world alike
  installAudio(cache, login.session);
  { const audioHook = login.session.onPreferenceChange; login.session.onPreferenceChange = (g, v) => { audioHook?.(g, v); clientPrefs.set(g, v); }; }
  // The 3D title scene is optional decoration behind the login box: if it cannot even be created (no WebGL...), a stopped stand-in keeps the flow working.
  let titleScene: LoginScene;
  try { titleScene = new LoginScene(stage, cache, login.camera, new Map(Object.entries(config.titleKeys ?? {}).map(([k, v]) => [Number(k), v as number[]]))); }
  catch (e) { console.warn('title scene unavailable, static login background kept', e); titleScene = { enabled: false, ready: false, start: async () => { throw e; }, stop() {}, resume() {}, disable() {}, setRect() {}, release() {}, releaseInWorld: false } as unknown as LoginScene; }
  (window as any).__titleScene = titleScene;
  login.onLayout = f => titleScene.setRect(f.left, f.top, f.logicalWidth * f.scale, f.logicalHeight * f.scale);
  if (login.frame) login.onLayout(login.frame);
  login.ui.canvas.style.zIndex = '1';
  const plugins = new PluginManager();
  fpsMeter.install(params.get('fps') === '1'); // before the plugins so the stored/forced state is authoritative
  for (const p of builtinPlugins()) plugins.register(p);
  // RuneLite-style sidebar on the right edge (plugin configuration + plugin panels); it narrows the stage while open
  { const sidebar = new PluginSidebar(plugins, stage); (window as any).__sidebar = sidebar; (window as any).__pluginPanel = sidebar.config; }
  void restoreDynamicPlugins(plugins, (d, e) => console.warn('plugin not restored', d.id ?? d.source.slice(0, 40), e.message));
  (window as any).__plugins = plugins;
  plugins.setEnabled('fps-meter', fpsMeter.on); fpsMeter.onChange = on => plugins.setEnabled('fps-meter', on);
  setInterval(() => plugins.tick(), 20);
  const flow = installSessionFlow({ stage, login, titleScene, cache, plugins, url: `${proto}://${location.host}/socket`, key: config.login, status });
  (window as any).__flow = flow;
  if (mobile) (window as any).__mobile = new MobileShell({ stage, login, flow, plugins, sidebar: (window as any).__sidebar });
  // Login interface and (with "Animated background" on) the whole first title view load concurrently behind the overlay.
  let loginDone = false, sceneFrac = login.animatedBackground ? 0 : 1;
  const report = () => { const ui = loginDone ? (login.ui.runtime.settled ? 1 : 0.9) : 0.85 * fetches.done / Math.max(1, fetches.started); progress.report(0.3 * ui + 0.7 * Math.min(1, sceneFrac + (sceneFrac < 1 ? 0.12 * net.done / Math.max(1, net.sent) : 0))); };
  const reporter = window.setInterval(report, 20);
  const loginOpen = login.start().then(async () => {
    // What the title needs to answer a login attempt must be here before the server can go away.
    await new UiPreloader(cache).titleAssets();
    loginDone = true;
    const t0 = performance.now();
    while (!login.ui.runtime.settled && performance.now() - t0 < 4000) await new Promise(r => setTimeout(r, 8));
  });
  // Boot order of the regular client: the static 2D picture (sprite 1407) is the login background without "Animated background";
  // with it, the 3D title scene replaces the picture. Any failure (missing keys, renderer error, timeout) leaves the static picture
  // and the working login box in place.
  let sceneRun = 0;
  const startTitleScene = async (preload = false) => {
    const run = ++sceneRun;
    if (!preload) { const t0 = performance.now(); while (!login.ui.runtime.settled && performance.now() - t0 < 4000) await new Promise(r => setTimeout(r, 8)); }
    if (run !== sceneRun || !login.animatedBackground) return;
    try {
      if (params.has('titlefault')) throw new Error('titlefault: injected title scene failure');
      let timer = 0;
      await Promise.race([titleScene.start({ preload, onProgress: f => { if (preload) sceneFrac = Math.max(sceneFrac, f); } }), new Promise((_, rej) => { timer = window.setTimeout(() => rej(new Error('title scene load timed out')), 45000); })]).finally(() => clearTimeout(timer));
      if (run !== sceneRun || !login.animatedBackground) return;
      if (titleScene.canvas) titleScene.canvas.style.visibility = '';
      // loaded behind the boot overlay: the picture is already replaced when the overlay fades; later (option switched on): cross-fade
      login.setSceneReady(true, preload && overlay.visible);
    } catch (e) {
      if (run !== sceneRun) return;
      console.warn('title scene unavailable, static login background kept:', (e as Error)?.message ?? e);
      titleScene.disable(); login.setSceneReady(false); if (titleScene.canvas) titleScene.canvas.style.visibility = 'hidden';
    } finally { if (preload) sceneFrac = 1; }
  };
  login.onBackgroundModeChange = animated => {
    if (animated) { if (!titleScene.ready || !titleScene.enabled) void startTitleScene(); }
    else { sceneRun++; titleScene.disable(); login.setSceneReady(false); if (titleScene.canvas) titleScene.canvas.style.visibility = 'hidden'; }
  };
  // Mobile: the title scene is freed in the world and reloaded on the way back (src/login/scene.ts release()).
  titleScene.releaseInWorld = mobile && !params.has('keeptitle');
  titleScene.onReload = () => { login.setSceneReady(false); if (titleScene.canvas) titleScene.canvas.style.visibility = ''; void startTitleScene(); };
  const sceneLoad = login.animatedBackground && !budget.noTitle ? startTitleScene(true) : (titleScene.disable(), Promise.resolve());
  // A slow scene must not hold the login screen for long: after this budget the static picture is shown and the scene cross-fades in later.
  const BOOT_SCENE_BUDGET_MS = 20000;
  await Promise.all([loginOpen, Promise.race([sceneLoad, new Promise(r => setTimeout(r, BOOT_SCENE_BUDGET_MS))])]);
  clearInterval(reporter); report();
  if (!titleScene.ready && titleScene.canvas) titleScene.canvas.style.visibility = 'hidden';
  // fc.z..fc.J: nothing left to load; the remaining stages pass one per loading frame like the original's, ending on "100%"
  for (const s of [12, 13, 14, 15, 16, 17, 18, 19, 20]) await overlay.step(s);
  // the login screen is complete: repaint it once so the first visible frame is final, then fade the loading screen out
  login.ui.repaint();
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  await overlay.hide();
  booting = false; outage.remove();
  progress.enter(21);
  status.textContent = 'ready';
  crumbPhase('login-screen');
  void diagSummary().then(d => diag('cache', { ...d, net: { ...repo.stats } }));
  if ((window as any).__crashNotice && params.has('debug')) status.textContent = 'ready | ' + (window as any).__crashNotice;
}
boot().catch(e => { diag('boot-error', { msg: String((e as Error)?.message ?? e).slice(0, 400) }); status.style.display = ''; status.textContent = 'error: ' + (e as Error).message; console.error(e); (window as any).__bootError = String(e); });
