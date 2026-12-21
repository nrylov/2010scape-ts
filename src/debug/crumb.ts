/**
 * Crash breadcrumb: the last load phase and approximate memory, written to localStorage as the page goes (localStorage writes leave the
 * WebContent process at once, so they survive iOS killing it: "A problem repeatedly occurred"). The next page load reads it: a session that
 * neither closed nor went to the background while it was in the world is reported as ended unexpectedly (a notice on the stage, the
 * console, `window.__crumbPrev`, and the ?debug status line).
 * Format (`rs623-crumb`): { v, phase, at, t (ms since load), open, hidden, quality, mem: { gpu, js, sq, vtx, pool, wpool, wmesh }, samples: [...] }.
 */
import { memoryReport, memoryHooks, renderers } from './memory.ts';
import { diagCrumb } from './remote.ts';
import { counterSample } from './counters.ts';

const KEY = 'rs623-crumb', PREV = 'rs623-crumb-prev';
export interface CrumbSample { t: number; phase: string; gpu: number; sq: number; vtx: number; mesh?: number; wpool?: number; wmesh?: number; /** src/debug/counters.ts */ c?: Record<string, number> }
export interface Crumb { v: 1; phase: string; at: number; t: number; open: boolean; hidden: boolean; quality?: string; ua: string; samples: CrumbSample[]; worldAt?: number }

const t0 = performance.now();
let cur: Crumb = { v: 1, phase: 'boot', at: Date.now(), t: 0, open: true, hidden: false, ua: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 160) : '', samples: [] };
let worker: { wpool?: number; wmesh?: number } = {};
const write = () => { try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch { /* storage full / disabled */ } };

/** The previous page load's crumb when that session ended unexpectedly in the world (read once at startup). */
export let previousCrash: Crumb | undefined;

function sample(): CrumbSample {
  const r = memoryReport(), game = r.renderers.find(x => x.name === 'game') ?? r.renderers[0];
  const c = game?.caches as { locMeshMB?: number } | undefined;
  return { t: Math.round(performance.now() - t0), phase: cur.phase, gpu: Math.round(r.mb.gpu), sq: game?.squares ?? 0, vtx: Math.round((game?.vertexBytes ?? 0) / 1048576), mesh: c?.locMeshMB, ...worker, c: counterSample() };
}
/** Records a phase change (and a sample) at once. */
export function crumbPhase(phase: string, extra: Partial<Pick<Crumb, 'quality'>> = {}) {
  cur.phase = phase; Object.assign(cur, extra); cur.at = Date.now(); cur.t = Math.round(performance.now() - t0);
  if (phase.startsWith('world') && !cur.worldAt) cur.worldAt = cur.t;
  if (!phase.startsWith('world')) cur.worldAt = undefined;
  push(); write(); diagCrumb(phase, cur.samples[cur.samples.length - 1], true);
}
function push() { cur.samples.push(sample()); if (cur.samples.length > 24) cur.samples.splice(0, cur.samples.length - 24); }

let timer: ReturnType<typeof setTimeout> | undefined;
/** In the world: a sample every second for the first 40 s after entering (when the remaining squares stream in), then every 5 s. */
function tick() {
  timer = undefined;
  if (cur.phase.startsWith('world')) {
    // first rendered world frame: the game renderer is running and has meshes
    const first = cur.phase === 'world-entered' && [...renderers].some(r => { const m = r.memoryDetail(); return m.name === 'game' && m.running && m.batches > 0; });
    if (first) cur.phase = 'world-rendering';
    cur.at = Date.now(); cur.t = Math.round(performance.now() - t0); push(); write(); diagCrumb(cur.phase, cur.samples[cur.samples.length - 1], first);
    void memoryHooks.workers?.().then(ws => {
      const w = (ws as { vertexPool?: { bytes: number }; caches?: { locMeshMB?: number }[] }[] | undefined)?.filter(Boolean) ?? [];
      worker = { wpool: Math.round(w.reduce((s, x) => s + (x.vertexPool?.bytes ?? 0), 0) / 1048576), wmesh: w.reduce((s, x) => s + (x.caches ?? []).reduce((a, c) => a + (c.locMeshMB ?? 0), 0), 0) };
    }).catch(() => {});
  }
  const inWorld = cur.worldAt !== undefined ? performance.now() - t0 - cur.worldAt : Infinity;
  timer = setTimeout(tick, inWorld < 40000 ? 1000 : 5000); // 5 s later on: time-based growth before a device crash shows in diag.log
}

/** Starts the breadcrumb (main.ts, first thing): moves the previous crumb aside and reports it when it ended in the world unexpectedly. */
export function installCrumb(): Crumb | undefined {
  try {
    const raw = localStorage.getItem(KEY), prev = raw ? JSON.parse(raw) as Crumb : undefined;
    if (prev?.v === 1) {
      localStorage.setItem(PREV, raw!);
      if (prev.open && !prev.hidden && prev.phase.startsWith('world')) previousCrash = prev;
    }
  } catch { /* unreadable: ignore */ }
  write();
  // a normal close / navigation, or the background (iOS may evict a hidden tab at any time: not a crash)
  addEventListener('pagehide', () => { cur.open = false; write(); });
  addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) { cur.open = true; write(); } });
  document.addEventListener('visibilitychange', () => { cur.hidden = document.visibilityState === 'hidden'; write(); });
  tick();
  (window as any).__crumb = () => cur; (window as any).__crumbPrev = previousCrash;
  return previousCrash;
}

/** One line for people: where the previous session died and how big it was. */
export function describeCrash(c: Crumb): string {
  const s = c.samples[c.samples.length - 1], inWorld = c.worldAt !== undefined ? ((c.t - c.worldAt) / 1000).toFixed(0) : '?';
  return `Previous session ended unexpectedly in "${c.phase}" ${inWorld} s after entering the world` + (s ? ` (GPU est. ${s.gpu} MB, ${s.sq} squares, vertices ${s.vtx} MB${s.mesh !== undefined ? `, loc meshes ${s.mesh} MB` : ''}${s.wpool !== undefined ? `, worker pool ${s.wpool} MB` : ''})` : '') + (c.quality ? `, graphics ${c.quality}` : '') + '.';
}

/** A small dismissible notice over the stage (shown without ?debug so a device retest is informative). */
export function showCrashNotice(stage: HTMLElement, text: string) {
  const d = document.createElement('div');
  d.textContent = text + ' (tap to dismiss)';
  Object.assign(d.style, { position: 'absolute', left: '8px', right: '8px', top: 'max(8px, env(safe-area-inset-top))', zIndex: '50', padding: '6px 8px', background: 'rgba(0,0,0,0.8)', color: '#fc6', font: '12px/1.35 sans-serif', border: '1px solid #864', borderRadius: '4px', pointerEvents: 'auto' });
  d.dataset.crumb = '1';
  d.addEventListener('click', () => d.remove()); d.addEventListener('touchend', () => d.remove());
  stage.appendChild(d);
  setTimeout(() => d.remove(), 30000);
}
