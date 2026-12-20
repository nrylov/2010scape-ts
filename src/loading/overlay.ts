/**
 * The boot loading overlay: covers the stage from the first script tick until the login screen (with its title scene) is ready.
 * Before the cache loading screens are available it draws the original client's AWT loading bar (`hp.a(Color,int,String,int,Color,
 * Color)`: black, 304x34 frame in (140,17,17) centred 18 px above the middle, 3 px per percent fill, Helvetica bold 13 label, the
 * "RuneScape is loading - please wait..." line (`wr.d`, `mt.Ab`) 26 px above the middle); afterwards the cache loading screens
 * (./screens.ts, archive 33). The stage text and percent come from ./progress.ts. One frame per 20 ms like the client's loading
 * thread (`raa.run`). AGPL-3.0-only.
 */
import type { BootProgress, BootStageView } from './progress.ts';
import type { LoadingScreens } from './screens.ts';

const LOADING_LINE = 'RuneScape is loading - please wait...';

/** `hp.a`: the applet's own loading bar, used until the cache loading screens are ready. */
export function drawAwtLoadingBar(g: CanvasRenderingContext2D, w: number, h: number, text: string, percent: number) {
  const red = 'rgb(140,17,17)', n4 = Math.floor(w / 2) - 152, n5 = Math.floor(h / 2) - 18, fill = 3 * Math.max(0, Math.min(100, percent));
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  // Java drawRect(x, y, w, h) covers w+1 x h+1 pixels
  const rect = (x: number, y: number, rw: number, rh: number, c: string) => { g.fillStyle = c; g.fillRect(x, y, rw + 1, 1); g.fillRect(x, y + rh, rw + 1, 1); g.fillRect(x, y, 1, rh + 1); g.fillRect(x + rw, y, 1, rh + 1); };
  rect(n4, n5, 303, 33, red);
  g.fillStyle = red; g.fillRect(n4 + 2, n5 + 2, fill, 30);
  rect(n4 + 1, n5 + 1, 301, 31, '#000');
  g.fillStyle = '#000'; g.fillRect(n4 + 2 + fill, n5 + 2, 300 - fill, 30);
  g.font = 'bold 13px Helvetica, Arial, sans-serif'; g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
  g.fillText(text, Math.floor((304 - 6 * text.length) / 2) + n4, n5 + 22);
  g.fillText(LOADING_LINE, Math.floor(w / 2 - LOADING_LINE.length * 6 / 2), Math.floor(h / 2) - 26);
}

export class LoadingOverlay {
  readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private timer = 0;
  private screens?: LoadingScreens;
  private view: BootStageView;
  visible = true;
  /** for tests and diagnostics (window.__loading) */
  get text() { return this.view.text; }
  get percent() { return this.view.percent; }
  get stage() { return this.view.stage; }
  readonly frames = { awt: 0, screens: 0 };

  constructor(private readonly host: HTMLElement, private readonly progress: BootProgress) {
    Object.assign(this.canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', zIndex: '5', imageRendering: 'pixelated', opacity: '1' });
    this.canvas.setAttribute('aria-label', 'Loading');
    host.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d')!;
    this.view = progress.tick();
    this.frame();
    this.timer = window.setInterval(() => this.frame(), 20);
  }
  /** Switches from the AWT bar to the cache loading screens (stage fc.s in the original). */
  useScreens(s: LoadingScreens) { this.screens = s; }

  private frame() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.view = this.progress.tick();
    try {
      if (this.screens) { this.screens.draw(this.g, w, h, this.view, performance.now()); this.frames.screens++; return; }
    } catch (e) { console.warn('loading screen draw failed, AWT bar kept', e); this.screens = undefined; }
    drawAwtLoadingBar(this.g, w, h, this.view.text, this.view.percent); this.frames.awt++;
  }

  /** Enters boot stage `s` and waits for the next loading frame (the original advances one stage per frame). */
  step(s: number): Promise<void> { this.progress.enter(s); return new Promise(r => window.setTimeout(() => { this.frame(); r(); }, 20)); }

  /** Fades the overlay out over `ms` (the login screen behind it is already complete) and removes it. */
  hide(ms = 300): Promise<void> {
    if (!this.visible) return Promise.resolve();
    clearInterval(this.timer);
    this.frame(); // the final "100%" frame
    return new Promise(resolve => {
      const c = this.canvas.style;
      c.transition = `opacity ${ms}ms linear`;
      requestAnimationFrame(() => { c.opacity = '0'; });
      window.setTimeout(() => { this.visible = false; this.canvas.remove(); resolve(); }, ms + 20);
    });
  }
}
