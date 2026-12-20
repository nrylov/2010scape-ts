import { SceneRenderer, type Quality } from '../render/index.ts';
import type { SceneCache } from '../scene/region.ts';
import type { CutsceneCamera } from './cutsceneCamera.ts';

/** The animated 3D title scene behind the login screen: the world around tile (2398, 4447) seen through the
 *  cache-scripted camera (cam_moveto/cam_lookat/splines, advanced by Login623 every 20 ms). */
const TITLE_SQUARE = [37, 69] as const;
const TWO_PI_PER_UNIT = (Math.PI * 2) / 16384;

export class LoginScene {
  readonly canvas = document.createElement('canvas');
  readonly renderer: SceneRenderer;
  ready = false;
  private resizeObserver?: ResizeObserver;

  constructor(private readonly stage: HTMLElement, cache: SceneCache, private readonly camera: CutsceneCamera, keys: ReadonlyMap<number, readonly number[]>, quality: Quality = 'high') {
    Object.assign(this.canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', zIndex: '0' });
    stage.insertBefore(this.canvas, stage.firstChild);
    // No server packet carries map keys before login, so the relay config supplies the title squares' keys.
    // The key file has no entry for some title squares (incl. the centre 37_69): those landscapes are unencrypted, i.e. zero key.
    const allKeys = new Map(keys);
    for (let sx = TITLE_SQUARE[0] - 1; sx <= TITLE_SQUARE[0] + 1; sx++) for (let sy = TITLE_SQUARE[1] - 1; sy <= TITLE_SQUARE[1] + 1; sy++) if (!allKeys.has((sx << 8) | sy)) allKeys.set((sx << 8) | sy, [0, 0, 0, 0]);
    this.renderer = new SceneRenderer(this.canvas, cache, { quality, keys: allKeys });
    // Camera units: 512 per tile and heights up-negative (client units); renderer: 128 per tile, y up.
    camera.groundHeight = (x, z) => -this.renderer.heightAt(x / 512, z / 512) * 4;
    this.renderer.roofRemoval = false; // no local player at the title screen: the original's per-frame roof removal (mn.a) has nothing to follow, all roofs stay
    this.renderer.onFrame = () => this.applyCamera();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(stage);
    this.resize();
  }

  private rect?: { left: number; top: number; width: number; height: number };
  /** Confines the scene to the display-mode frame (fixed: 765x503 centred, like the original's canvas; resizable: the whole window). */
  setRect(left: number, top: number, width: number, height: number) {
    this.rect = { left, top, width, height };
    Object.assign(this.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    this.resize();
  }
  private resize() { const r = this.rect; this.renderer.resize(r ? r.width : this.stage.clientWidth, r ? r.height : this.stage.clientHeight, Math.min(window.devicePixelRatio || 1, 2)); }

  private applyCamera() {
    const p = this.camera.pose;
    if (this.camera.mode === 0) { this.renderer.freeCamera = undefined; return; }
    this.renderer.freeCamera = { x: p.x / 4, y: -p.y / 4, z: -p.z / 4, yaw: p.yaw * TWO_PI_PER_UNIT, pitch: p.pitch * TWO_PI_PER_UNIT };
  }

  async start() {
    this.renderer.start();
    await this.renderer.loadRegion(TITLE_SQUARE[0], TITLE_SQUARE[1], { radius: 1, plane: 0 });
    this.ready = true;
  }

  stop() { this.renderer.stop(); this.canvas.style.display = 'none'; }
  resume() { this.canvas.style.display = ''; this.renderer.start(); }
}
