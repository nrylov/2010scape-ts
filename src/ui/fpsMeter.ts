/**
 * Runtime FPS / frame-pacing overlay (login screen and game). Off by default and nearly free when off: only a keydown
 * listener stays installed; the rAF loop and the DOM node exist only while on. Frame intervals come from rAF timestamps.
 * Toggle: Ctrl+Shift+F (no text is typed by it; F-keys are taken by the interface tabs), the `fps-meter` plugin, or `?fps=1`
 * (forces on). The choice persists in `rs623-prefs` (ClientPrefs.fps).
 */
import { clientPrefs } from './prefs.ts';

const WINDOW_MS = 5000, REFRESH_MS = 500;
export interface FpsStats { fps: number; avgMs: number; worstMs: number; dropped: number; frames: number }

/** Summarise (timestamp, interval) samples inside the trailing window; a frame is "dropped" when it took over 1.5 refresh periods (~25 ms at 60 Hz). */
export function summarise(samples: readonly { t: number; dt: number }[], now: number, windowMs = WINDOW_MS, dropAt = 25): FpsStats {
  let n = 0, sum = 0, worst = 0, dropped = 0;
  for (const s of samples) if (now - s.t <= windowMs) { n++; sum += s.dt; if (s.dt > worst) worst = s.dt; if (s.dt > dropAt) dropped++; }
  return { fps: sum > 0 ? n * 1000 / sum : 0, avgMs: n ? sum / n : 0, worstMs: worst, dropped, frames: n };
}

export class FpsMeter {
  on = false;
  onChange?: (on: boolean) => void;
  private el?: HTMLElement; private raf = 0; private last = 0; private shown = 0;
  private samples: { t: number; dt: number }[] = [];
  constructor(private readonly doc: Document | undefined = typeof document === 'undefined' ? undefined : document, private readonly prefs = clientPrefs) {}

  /** Install the hotkey and apply the stored / forced state. */
  install(forceOn = false) {
    this.doc?.addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyF' && !e.repeat) { e.preventDefault(); this.toggle(); } }, true);
    this.set(forceOn || this.prefs.fps === true, !forceOn);
  }
  toggle() { this.set(!this.on); }
  set(on: boolean, persist = true) {
    if (on === this.on) { if (persist && this.prefs.fps !== on) this.prefs.setFps(on); return; }
    this.on = on;
    if (persist) this.prefs.setFps(on);
    if (on) this.start(); else this.stop();
    this.onChange?.(on);
  }
  private start() {
    const d = this.doc; if (!d) return;
    const el = this.el = d.createElement('div');
    Object.assign(el.style, { position: 'fixed', left: '6px', top: '6px', zIndex: '99999', font: '11px/1.35 monospace', color: '#8f8', background: 'rgba(0,0,0,.6)', padding: '3px 6px', pointerEvents: 'none', whiteSpace: 'pre', borderRadius: '3px' });
    el.textContent = 'fps ...'; d.body.appendChild(el);
    this.samples = []; this.last = 0; this.shown = 0;
    const loop = (t: number) => {
      this.raf = requestAnimationFrame(loop);
      if (this.last) { this.samples.push({ t, dt: t - this.last }); if (this.samples.length > 600) this.samples.splice(0, this.samples.length - 600); }
      this.last = t;
      if (t - this.shown >= REFRESH_MS) { this.shown = t; const s = summarise(this.samples, t); el.textContent = `${s.fps.toFixed(0)} fps  ${s.avgMs.toFixed(1)} ms\nworst ${s.worstMs.toFixed(0)} ms  dropped ${s.dropped}/${s.frames} (5s)`; }
    };
    this.raf = requestAnimationFrame(loop);
  }
  private stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; this.el?.remove(); this.el = undefined; this.samples = []; }
}
export const fpsMeter = new FpsMeter();
