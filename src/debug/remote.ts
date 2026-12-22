/**
 * Remote diagnostics for device retests (mobile over HTTPS by default, ?diag=1|0): small JSON breadcrumbs POSTed with navigator.sendBeacon to the
 * serving origin's /__diag (tools/official-proxy.ts appends them to a size-capped local/official/logs/diag.log). Beacons are queued by the
 * browser outside the page, so the last phase before the WebContent process dies still arrives. Sent: phase changes and the crumb samples
 * (src/debug/crumb.ts), the previous load's saved crumb (`rs623-crumb-prev`), JS errors, WebGL context loss / restore, page hide / show,
 * the memory report at phase changes, viewport / DPR / budget, the build's chunk name and the user agent. Never credentials, account names
 * or chat: nothing from the session or the interface is read here.
 */
import { memoryReport, diagHook } from './memory.ts';
import { installCounters } from './counters.ts';

const ENDPOINT = '/__diag';
const sid = Math.random().toString(36).slice(2, 10);
const build = (() => { try { return new URL(import.meta.url).pathname.split('/').pop() ?? '?'; } catch { return '?'; } })();
const t0 = performance.now();
let enabled = false, seq = 0, errors = 0, currentPhase = 'boot';

export function diag(kind: string, data: Record<string, unknown> = {}) {
  if (!enabled) return;
  const body = JSON.stringify({ k: kind, sid, n: seq++, t: Math.round(performance.now() - t0), build, ...data });
  if (body.length > 15000) return;
  try {
    if (navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'text/plain' }))) return;
  } catch { /* fall through */ }
  try { void fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {}); } catch { /* offline */ }
}
const compactMem = () => { try { const r = memoryReport(); return { mb: r.mb, canvases: r.canvases, renderers: r.renderers.map(x => ({ name: x.name, running: x.running, canvas: x.canvas, vtxMB: Math.round(x.vertexBytes / 1048576), squares: x.squares, batches: x.batches, caches: x.caches })) }; } catch (e) { return { err: String(e) }; } };

/** Starts remote diagnostics (main.ts, after installCrumb). `profile`: the budget / mode the page chose. */
export function installRemoteDiag(on: boolean, profile: Record<string, unknown>) {
  enabled = on; if (!on) return;
  installCounters(); // before any WebGL context, socket or canvas exists (main.ts calls this first)
  diag('load', { ua: navigator.userAgent, vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio, screen: [screen.width, screen.height], secure: isSecureContext, cores: navigator.hardwareConcurrency, mem: (navigator as { deviceMemory?: number }).deviceMemory, profile, url: location.pathname + location.search.replace(/[?&](user|pass|name)=[^&]*/g, '') });
  try { const prev = localStorage.getItem('rs623-crumb-prev'); if (prev) diag('prev-crumb', { crumb: JSON.parse(prev) }); } catch { /* unreadable */ }
  // Errors. "Script error." with no position is WebKit's opaque report (a script of another origin, e.g. a browser extension's injected code,
  // or an error object it may not expose): record what is still known - the error's type, the phase, the time - to tell it apart from ours.
  window.addEventListener('error', (e: Event) => {
    if (errors++ >= 30) return;
    const t = e.target as (HTMLElement & { src?: string; href?: string }) | null;
    if (!(e instanceof ErrorEvent) && t && t !== (window as unknown) && t.tagName) { diag('resource-error', { tag: t.tagName, src: String(t.src ?? t.href ?? '').replace(location.origin, '').slice(0, 200) }); return; }
    const ee = e as ErrorEvent, err = ee.error as Error | undefined;
    diag('error', { msg: String(ee.message).slice(0, 400), file: String(ee.filename ?? '').replace(location.origin, '').slice(0, 200), line: ee.lineno, col: ee.colno, type: err?.constructor?.name ?? typeof ee.error, name: err?.name, stack: String(err?.stack ?? '').slice(0, 800), opaque: ee.message === 'Script error.' && !ee.filename, phase: currentPhase, vis: document.visibilityState });
  }, true); // capture: also resource load failures (script / img / link elements), which do not bubble
  window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
    if (errors++ >= 30) return;
    const r = e.reason as Error | undefined;
    diag('rejection', { msg: String(r?.message ?? r).slice(0, 400), type: r?.constructor?.name ?? typeof r, name: r?.name, stack: String(r?.stack ?? '').slice(0, 800), phase: currentPhase });
  });
  window.addEventListener('securitypolicyviolation', e => diag('csp', { blocked: String(e.blockedURI).slice(0, 200), dir: e.violatedDirective }));
  addEventListener('pagehide', e => diag('pagehide', { persisted: (e as PageTransitionEvent).persisted }));
  addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) diag('pageshow'); });
  document.addEventListener('visibilitychange', () => diag('visibility', { state: document.visibilityState }));
  diagHook.event = (kind, data) => diag(kind, { ...data, mem: kind.startsWith('webgl') ? compactMem() : undefined });
}
/** A crumb phase change (with the full memory report) or a periodic sample (the sample only). */
export function diagCrumb(phase: string, sample: unknown, changed: boolean) {
  currentPhase = phase;
  diag(changed ? 'phase' : 'sample', changed ? { phase, sample, mem: compactMem() } : { phase, sample });
  // the world as it is drawn: one line with the effective profile, to compare retests
  if (changed && phase === 'world-rendering') {
    const s = (window as any).__scene as { quality?: string; reachTiles?: number; canvas?: HTMLCanvasElement; viewSettings?: { drawDistanceTiles?: number } } | undefined;
    diag('profile-world', { quality: s?.quality, reachTiles: s?.reachTiles, drawOverride: s?.viewSettings?.drawDistanceTiles ?? null, canvas: s?.canvas ? [s.canvas.width, s.canvas.height] : null, css: s?.canvas ? [Math.round(s.canvas.getBoundingClientRect().width), Math.round(s.canvas.getBoundingClientRect().height)] : null });
  }
}
