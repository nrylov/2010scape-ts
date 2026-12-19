import type { Session } from './game/session.ts';
import type { ScriptCache } from './ui/script.ts';
import { SceneRenderer, type Quality } from './render/index.ts';
import type { SceneCache } from './scene/region.ts';
import { Rs623Ui, FIXED_WIDTH, FIXED_HEIGHT } from './ui/Rs623Ui.ts';
import type { PluginManager } from './plugins/manager.ts';
import type { KeyInfo } from './plugins/api.ts';

/** In-world view: the original cache-driven game frame (interfaces + CS2) fed by the live session packets.
 *  Created as soon as the login is requested so no packet from the login burst is lost; shown once logged in. */
export class GameView {
  readonly ui: Rs623Ui;
  private readonly hud = document.createElement('pre');
  private readonly off: () => void;
  private readonly offPackets: () => void;
  private readonly onResize = () => this.layout();
  /** Enter toggles typing mode (as chat does in the original); outside it, plugins may claim keys such as WASD. */
  private typing = false;
  private readonly keyInfo = (e: KeyboardEvent): KeyInfo => ({ code: e.code, key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, repeat: e.repeat, typing: this.typing });
  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (this.ui.canvas.style.display === 'none') return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { this.typing = !this.typing; return; }
    if (e.code === 'Escape') { this.typing = false; return; }
    if (e.code.startsWith('Arrow') && !this.typing) { this.arrows.add(e.code); }
    if (this.plugins.keyDown(this.keyInfo(e))) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  private readonly onKeyUp = (e: KeyboardEvent) => { this.arrows.delete(e.code); if (this.plugins.keyUp(this.keyInfo(e))) { e.preventDefault(); e.stopImmediatePropagation(); } };
  readonly sceneCanvas = document.createElement('canvas');
  scene?: SceneRenderer;
  private viewport: { x: number; y: number; width: number; height: number } | null = null;
  private loadedRegion = -1;
  private arrows = new Set<string>();
  quality: Quality = (new URLSearchParams(location.search).get('quality') === 'safe' ? 'safe' : 'high');
  constructor(private readonly stage: HTMLElement, private readonly session: Session, private readonly cache: ScriptCache & SceneCache, readonly plugins: PluginManager) {
    // Registered before the interface input so plugins see keys first.
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    plugins.setTypingProbe(() => this.typing);
    this.ui = new Rs623Ui(cache, () => undefined, (op, body) => session.send(op, body), {}, {});
    Object.assign(this.ui.canvas.style, { display: 'none', imageRendering: 'auto', transformOrigin: '0 0', zIndex: '2' });
    Object.assign(this.sceneCanvas.style, { position: 'absolute', display: 'none', zIndex: '1' });
    stage.appendChild(this.sceneCanvas);
    stage.appendChild(this.ui.canvas);
    this.ui.onViewportChange = rect => { this.viewport = rect; this.layout(); };
    this.ui.attachInput(stage);
    Object.assign(this.hud.style, { position: 'absolute', left: '8px', top: '8px', margin: '0', color: '#ff0', font: '12px monospace', zIndex: '3', display: 'none', pointerEvents: 'none' });
    stage.appendChild(this.hud);
    this.offPackets = session.onPacket((op, body) => { void this.ui.packet(op, body); });
    this.off = session.subscribe(() => this.update());
    window.addEventListener('resize', this.onResize);
  }
  show() {
    this.ui.canvas.style.display = ''; this.hud.style.display = ''; this.layout(); this.update();
    void this.session.ready.then(() => this.startScene()).catch(e => console.error('scene start failed', e));
  }

  private async startScene() {
    const world = this.session.world;
    const scene = this.scene = new SceneRenderer(this.sceneCanvas, this.cache, { quality: this.quality, keys: world.regionKeys });
    (window as any).__scene = scene;
    this.sceneCanvas.style.display = '';
    this.layout();
    scene.setFollow(() => ({ x: this.session.world.x + 0.5, y: this.session.world.y + 0.5 }));
    scene.onFrame = dt => this.frame(dt);
    scene.start();
    await this.ensureRegion();
    this.off2 = this.session.subscribe(() => { void this.ensureRegion(); });
  }
  private off2?: () => void;
  private async ensureRegion() {
    const w = this.session.world, key = ((w.x >> 6) << 8) | (w.y >> 6);
    if (!this.scene || key === this.loadedRegion) return;
    this.loadedRegion = key;
    try { await this.scene.loadRegion(w.x >> 6, w.y >> 6, { plane: w.plane }); } catch (e) { console.error('loadRegion failed', e); this.loadedRegion = -1; }
  }
  /** Per-frame: built-in arrow-key camera, then plugins (which may claim/adjust the camera), then apply to the renderer. */
  private frame(dt: number) {
    const cam = this.plugins.camera;
    const held = this.arrows;
    if (held.has('ArrowLeft')) cam.yaw -= 0.5 * dt; if (held.has('ArrowRight')) cam.yaw += 0.5 * dt;
    if (held.has('ArrowUp')) cam.pitch += 0.3 * dt; if (held.has('ArrowDown')) cam.pitch -= 0.3 * dt;
    this.plugins.cameraUpdate(dt);
    cam.yaw = ((cam.yaw % 2048) + 2048) % 2048; cam.pitch = Math.min(1024, Math.max(128, cam.pitch));
    this.scene?.setCamera({ yaw: cam.yaw / 2048 * Math.PI * 2, pitch: cam.pitch / 2048 * Math.PI * 2, distance: 1300 / cam.zoom });
  }
  /** Fixed 765x503 frame, aspect-fitted and centred. (Resizable mode comes with the interface-size milestone.) */
  private layout() {
    const s = Math.min(this.stage.clientWidth / FIXED_WIDTH, this.stage.clientHeight / FIXED_HEIGHT);
    const v = this.viewport;
    if (v && this.scene) {
      const sc = this.sceneCanvas.style, ox = (this.stage.clientWidth - FIXED_WIDTH * s) / 2, oy = (this.stage.clientHeight - FIXED_HEIGHT * s) / 2;
      sc.left = `${ox + v.x * s}px`; sc.top = `${oy + v.y * s}px`; sc.width = `${v.width * s}px`; sc.height = `${v.height * s}px`;
      this.scene.resize(v.width * s, v.height * s, window.devicePixelRatio || 1);
    }
    const c = this.ui.canvas.style;
    c.position = 'absolute'; c.width = `${FIXED_WIDTH * s}px`; c.height = `${FIXED_HEIGHT * s}px`;
    c.left = `${(this.stage.clientWidth - FIXED_WIDTH * s) / 2}px`; c.top = `${(this.stage.clientHeight - FIXED_HEIGHT * s) / 2}px`;
  }
  private update() {
    const w = this.session.world;
    this.hud.textContent = `tile ${w.x},${w.y} plane ${w.plane}`;
  }
  dispose() { this.scene?.stop(); this.off2?.(); this.sceneCanvas.remove(); this.off(); this.offPackets(); window.removeEventListener('resize', this.onResize); window.removeEventListener('keydown', this.onKeyDown, true); window.removeEventListener('keyup', this.onKeyUp, true); this.hud.remove(); this.ui.dispose(); }
}
