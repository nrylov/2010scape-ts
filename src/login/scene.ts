import { SceneRenderer, type Quality } from '../render/index.ts';
import type { SceneCache } from '../scene/region.ts';
import type { CutsceneCamera } from './cutsceneCamera.ts';

/** The animated 3D title scene behind the login screen: the world around tile (2398, 4447) seen through the
 *  cache-scripted camera (cam_moveto/cam_lookat/splines, advanced by Login623 every 20 ms). */
const TITLE_SQUARE = [37, 69] as const;
const TWO_PI_PER_UNIT = (Math.PI * 2) / 16384;

export class LoginScene {
  canvas = document.createElement('canvas');
  renderer: SceneRenderer;
  ready = false;
  private resizeObserver?: ResizeObserver;
  private readonly keys: Map<number, readonly number[]>;
  /** Centre square of the scene currently on the GPU; the cache scripts move the camera to other map regions for later scenes. */
  private centre: readonly [number, number] = TITLE_SQUARE;
  private switching = false;
  /** A switch could not load its region (server unreachable): the canvas stays dark and the load is retried after this time. */
  private retryAt = 0;
  private failed = false;
  static retryMs = 3000;
  private addZeroKeys(cx: number, cy: number) {
    for (let sx = cx - 1; sx <= cx + 1; sx++) for (let sy = cy - 1; sy <= cy + 1; sy++) if (!this.keys.has((sx << 8) | sy)) this.keys.set((sx << 8) | sy, [0, 0, 0, 0]);
  }

  constructor(private readonly stage: HTMLElement, private readonly cache: SceneCache, private readonly camera: CutsceneCamera, keys: ReadonlyMap<number, readonly number[]>, private readonly quality: Quality = 'high') {
    Object.assign(this.canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', zIndex: '0', opacity: '0' });
    stage.insertBefore(this.canvas, stage.firstChild);
    // No server packet carries map keys before login, so the relay config supplies the title squares' keys.
    // The key file has no entry for some title squares (incl. the centre 37_69): those landscapes are unencrypted, i.e. zero key.
    const allKeys = this.keys = new Map(keys);
    this.addZeroKeys(TITLE_SQUARE[0], TITLE_SQUARE[1]);
    this.renderer = this.create();
    // Camera units: 512 per tile and heights up-negative (client units); renderer: 128 per tile, y up.
    camera.groundHeight = (x, z) => -this.renderer.heightAt(x / 512, z / 512) * 4;
    void allKeys;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(stage);
    this.resize();
  }
  private create(): SceneRenderer {
    const r = new SceneRenderer(this.canvas, this.cache, { quality: this.quality, keys: this.keys });
    r.debugName = 'title';
    r.roofRemoval = false; // no local player at the title screen: the original's per-frame roof removal (mn.a) has nothing to follow, all roofs stay
    r.onFrame = () => this.applyCamera();
    return r;
  }
  /** True after release(): the scene is rebuilt (and reloaded) by the next resume(). */
  released = false;
  /**
   * Frees the whole title scene while the player is in the world (mobile: two WebGL scenes resident at once cost several hundred MB, see
   * src/debug/memory.ts): its GL context, meshes, atlas and decode caches. resume() rebuilds it on a fresh canvas and loads it again.
   */
  release() {
    if (this.released) return;
    this.released = true; this.ready = false; this.revealed = false; this.switching = false; this.failed = false; this.retryAt = 0; this.waitingFor = undefined; this.centre = TITLE_SQUARE;
    this.renderer.dispose();
    // a canvas whose context was lost cannot get a new one: swap in a fresh canvas element with the same placement
    const old = this.canvas, c = document.createElement('canvas');
    c.style.cssText = old.style.cssText; c.style.opacity = '0'; c.style.transition = ''; c.style.display = 'none';
    old.replaceWith(c); this.canvas = c;
  }
  private rect?: { left: number; top: number; width: number; height: number };
  /** Confines the scene to the display-mode frame (fixed: 765x503 centred, like the original's canvas; resizable: the whole window). */
  setRect(left: number, top: number, width: number, height: number) {
    this.rect = { left, top, width, height };
    Object.assign(this.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    this.resize();
  }
  private resize() { const r = this.rect; this.renderer.resize(r ? r.width : this.stage.clientWidth, r ? r.height : this.stage.clientHeight, Math.min(window.devicePixelRatio || 1, 2)); }

  /** The camera cut to another map region (next title scene): fade to black, load that region's 3x3 squares (zero key where the relay has none),
   *  drop the previous ones and fade back in with the new region's own sky/fog/lighting. The sequence loops forever, so squares are re-fetched on wrap. */
  private async switchTo(sx: number, sy: number) {
    this.switching = true;
    const c = this.canvas.style;
    try {
      c.transition = 'opacity 150ms linear'; c.opacity = '0';
      this.addZeroKeys(sx, sy);
      const old = this.renderer.loadedSquares();
      this.waitingFor = [sx, sy];
      await this.renderer.loadRegion(sx, sy, { radius: 1, plane: 0, allPlanes: true });
      // a load that lost the connection resolves with empty squares: keep what is on the GPU and try again later
      if (!this.renderer.hasSquare(sx, sy, 0)) throw new Error(`square ${sx}_${sy} did not load`);
      this.centre = [sx, sy]; this.failed = false;
      for (const k of old) { const ox = k >> 8, oy = k & 255; if (Math.abs(ox - sx) > 1 || Math.abs(oy - sy) > 1) this.renderer.removeSquare(ox, oy); }
    } catch (e) { console.warn('title scene switch failed', e); this.failed = true; this.retryAt = performance.now() + LoginScene.retryMs; }
    finally { this.waitingFor = undefined; this.switching = false; if (!this.failed) { c.transition = 'opacity 250ms linear'; c.opacity = '1'; } }
  }
  /** Square whose ground level must be on the GPU before the canvas fades in (the rest of the 3x3 streams in while visible). */
  private waitingFor?: [number, number];

  private applyCamera() {
    const p = this.camera.pose;
    if (this.waitingFor && this.renderer.hasSquare(this.waitingFor[0], this.waitingFor[1], 0)) { this.waitingFor = undefined; this.canvas.style.transition = 'opacity 250ms linear'; this.canvas.style.opacity = '1'; }
    if (!this.revealed && this.renderer.hasSquare(TITLE_SQUARE[0], TITLE_SQUARE[1], 0)) this.reveal();
    if (!this.switching && this.revealed && this.camera.mode !== 0) {
      const sx = Math.floor(p.x / 512 / 64), sy = Math.floor(p.z / 512 / 64);
      if (!this.renderer.hasSquare(sx, sy, 0)) { if (performance.now() >= this.retryAt) void this.switchTo(sx, sy); }
      else if (this.failed) { this.failed = false; this.canvas.style.opacity = '1'; } // the camera is back on a loaded region
    }
    // Mode 0 (cam_reset on the state changes login -> lobby -> login) keeps the last scripted pose until a script moves the camera again:
    // clearing it would draw the renderer's default overhead orbit camera for the frames before the next screen's script runs.
    if (this.camera.mode === 0) return;
    this.renderer.freeCamera = { x: p.x / 4, y: -p.y / 4, z: -p.z / 4, yaw: p.yaw * TWO_PI_PER_UNIT, pitch: p.pitch * TWO_PI_PER_UNIT, roll: p.roll * TWO_PI_PER_UNIT };
  }

  /**
   * Loads the whole first view: all 3x3 squares (every plane), the map NPCs' models and their atlas layers, then a few rendered frames
   * so the GPU uploads and shader variants are warm. `onProgress` gets 0..1. With `preload` (boot: the loading screen covers the stage)
   * the canvas only becomes visible once everything is in place, so nothing streams into view; without it (option switched on later on
   * the title screen) the first square fades in as soon as it is drawn, as before.
   */
  async start(opts: { preload?: boolean; onProgress?: (f: number) => void } = {}) {
    this.enabled = true; this.canvas.style.display = '';
    this.preloading = !!opts.preload;
    this.renderer.start();
    const phase = { materials: 0.1, prefetch: 0.25, terrain: 0.3 } as const;
    await this.renderer.loadRegion(TITLE_SQUARE[0], TITLE_SQUARE[1], { radius: 1, plane: 0, allPlanes: true, centreFirst: !this.preloading,
      onPhase: p => opts.onProgress?.(phase[p]), onLevel: (d, t) => opts.onProgress?.(0.3 + 0.55 * d / t), onProgress: () => { if (!this.preloading) this.reveal(); } });
    await this.settle(f => opts.onProgress?.(0.85 + 0.15 * f));
    this.preloading = false;
    this.reveal(0);
    this.ready = true;
  }
  /** Waits (bounded) until the map NPC models are on the GPU and the renderer drew a few frames with the final scene. */
  private async settle(onProgress: (f: number) => void) {
    const actors = (this.renderer.actors as unknown as { entries?: Map<unknown, { ready: boolean; failed: boolean }> }).entries;
    const pending = () => actors ? [...actors.values()].filter(e => !e.ready && !e.failed).length : 0;
    const total = Math.max(1, actors?.size ?? 1), t0 = performance.now();
    while (pending() && performance.now() - t0 < 5000) { onProgress(0.8 * (1 - pending() / total)); await new Promise(r => setTimeout(r, 16)); }
    let frames = 0;
    await new Promise<void>(resolve => {
      const t1 = performance.now();
      const tick = () => { if (++frames >= 4 || performance.now() - t1 > 1000) resolve(); else requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    onProgress(1);
  }
  private preloading = false;

  private revealed = false;
  private reveal(ms = 250) {
    if (this.revealed || this.preloading) return; this.revealed = true;
    this.canvas.style.transition = ms ? `opacity ${ms}ms linear` : ''; this.canvas.style.opacity = '1';
  }

  /** False while "Animated background" is off or the scene failed: resume() then keeps it stopped and hidden. */
  enabled = false;
  stop() { this.renderer.stop(); this.canvas.style.display = 'none'; }
  resume() {
    if (!this.enabled) return;
    if (this.released) {
      this.released = false; this.renderer = this.create(); this.resize();
      this.onReload?.(); // main.ts: static picture until the reloaded scene is ready, then the cross-fade (as when the option is switched on)
      return;
    }
    this.canvas.style.display = ''; this.renderer.start();
  }
  /** resume() after release(): the owner reloads the scene (start()) */
  onReload?: () => void;
  /** release() instead of stop() when the player enters the world (mobile mode) */
  releaseInWorld = false;
  /** Drop the scene (option off, load failure or timeout): the static 2D picture stays in front. */
  disable() { this.enabled = false; this.stop(); }
}
