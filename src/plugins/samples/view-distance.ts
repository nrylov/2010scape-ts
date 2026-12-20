import { parseFogColor } from '../../render/fog.ts';
import { CAMERA_BOUNDS, RENDER_LIMITS, type ConfigSchema, type KeyInfo, type MouseInfo, type Plugin, type PluginContext } from '../api.ts';

const IN_KEYS = ['Equal', 'NumpadAdd', 'BracketRight', 'PageUp'] as const;
const OUT_KEYS = ['Minus', 'NumpadSubtract', 'BracketLeft', 'PageDown'] as const;
const RESET_KEYS = ['Digit0', 'Home', 'Backslash', 'None'] as const;

const schema = [
  { key: 'zoomMin', type: 'number', label: 'Furthest zoom out', description: 'Zoom-out limit. The camera distance is divided by the zoom value (1 = default distance, 0.25 = four times as far). Original range 0.45 to 1.6; beyond ~0.3 the scene edge and far plane show.', default: 0.3, min: 0.25, max: 1, step: 0.05 },
  { key: 'zoomMax', type: 'number', label: 'Closest zoom in', description: 'Zoom-in limit (3 = a third of the default distance, 4 = a quarter).', default: 3, min: 1, max: 4, step: 0.1 },
  { key: 'zoom', type: 'number', label: 'Current zoom', description: 'Remembered between sessions; 1 = the original distance, below 1 = further away, above 1 = closer.', default: 1, min: 0.25, max: 4, step: 0.05 },
  { key: 'wheelZoom', type: 'boolean', label: 'Mouse wheel zoom', description: 'Zoom with the wheel over the 3D view (not over interfaces, chat or scroll areas).', default: true },
  { key: 'wheelStep', type: 'number', label: 'Wheel step', description: 'Zoom change per wheel notch (fraction).', default: 0.12, min: 0.02, max: 0.5, step: 0.01 },
  { key: 'hotkeys', type: 'boolean', label: 'Zoom hotkeys', default: true },
  { key: 'zoomInKey', type: 'select', ui: 'key', label: 'Zoom in key', default: IN_KEYS[0], options: IN_KEYS },
  { key: 'zoomOutKey', type: 'select', ui: 'key', label: 'Zoom out key', default: OUT_KEYS[0], options: OUT_KEYS },
  { key: 'resetKey', type: 'select', ui: 'key', label: 'Reset zoom key', default: RESET_KEYS[0], options: RESET_KEYS },
  { key: 'drawDistance', type: 'number', label: 'Draw distance (tiles)', description: '0 = original (29 tiles, 22 in low detail). Otherwise 16 to 104, the width of the loaded scene: nothing exists beyond it.', default: 0, min: 0, max: RENDER_LIMITS.drawDistance.max, step: 1, integer: true },
  { key: 'fogScale', type: 'number', label: 'Fog distance multiplier', description: 'Scales where the fog starts and ends (end = draw distance x this). 1 = original.', default: 1, min: RENDER_LIMITS.fogScale.min, max: RENDER_LIMITS.fogScale.max, step: 0.05 },
  { key: 'fogMode', type: 'select', label: 'Fog style', description: 'original = the 623 fog (a hard wall a couple of tiles wide). smooth = a wide gradual fade-in. edge = no fog nearby, only a fade into the sky colour at the draw distance (works with Fog off), so the scene edge never pops.', default: 'original', options: ['original', 'smooth', 'edge'] },
  { key: 'fogCurve', type: 'select', label: 'Fog falloff curve', description: 'Shape of the fade: linear, smoothstep (soft start and end) or exponential (quick build-up, long tail).', default: 'linear', options: ['linear', 'smoothstep', 'exponential'] },
  { key: 'fogStartPct', type: 'number', label: 'Smooth fade start (%)', description: 'Smooth style: where the fade begins, as a percentage of the fog end distance.', default: 40, min: RENDER_LIMITS.fogStartPct.min, max: RENDER_LIMITS.fogStartPct.max, step: 5, integer: true },
  { key: 'fogEdgePct', type: 'number', label: 'Edge fade width (%)', description: 'Edge style: width of the fade at the draw-distance edge, as a percentage of the draw distance.', default: 20, min: RENDER_LIMITS.fogEdgePct.min, max: RENDER_LIMITS.fogEdgePct.max, step: 2, integer: true },
  { key: 'fogEndTiles', type: 'number', label: 'Fog end distance (tiles)', description: '0 = the draw distance. Otherwise the fade is complete at this distance (never beyond the draw distance in smooth and edge styles).', default: 0, min: 0, max: RENDER_LIMITS.fogEndTiles.max, step: 1, integer: true },
  { key: 'fogCustomColor', type: 'boolean', label: 'Custom fog and sky colour', description: 'Off = each region keeps its own fog colour (also the sky behind the scene).', default: false },
  { key: 'fogColor', type: 'color', label: 'Fog colour', description: 'Used when Custom fog and sky colour is on.', default: '#c8c0a8' },
  { key: 'fogExtend', type: 'boolean', label: 'Extend fog with draw distance', description: 'On (original): the fog moves out with the draw distance. Off: it stays at the original 29 tiles (22 in low detail), which hides the extra distance unless the curve is exponential.', default: true },
  { key: 'fog', type: 'select', label: 'Fog', description: 'default = the graphics preset (on in high detail, off in low detail).', default: 'default', options: ['default', 'on', 'off'] },
] as const satisfies ConfigSchema;

type Cfg = { zoomMin: number; zoomMax: number; zoom: number; wheelZoom: boolean; wheelStep: number; hotkeys: boolean; zoomInKey: string; zoomOutKey: string; resetKey: string; drawDistance: number; fogScale: number; fog: string; fogMode: 'original' | 'smooth' | 'edge'; fogCurve: 'linear' | 'smoothstep' | 'exponential'; fogStartPct: number; fogEdgePct: number; fogEndTiles: number; fogCustomColor: boolean; fogColor: string; fogExtend: boolean };

/** New zoom goal after a wheel event: scroll up (negative deltaY) zooms in (raises the multiplier), down zooms out. Multiplicative, so every notch feels the same at any distance. */
export function wheelZoomGoal(goal: number, deltaY: number, step: number, min: number, max: number): number {
  const notches = Math.max(-3, Math.min(3, deltaY / 100)); // trackpads send many small deltas, mice 100 per notch
  return Math.min(max, Math.max(min, goal * Math.exp(-notches * step)));
}

/**
 * Camera zoom beyond the original range and draw/fog distance. Default off; enable it in the plugin panel (Alt+P).
 * Zoom feeds the camera's orbit-distance multiplier (picking, projection and the minimap follow the real eye pose); draw distance and
 * fog feed the renderer's far plane, culling and fog uniforms through ctx.render. With the plugin off nothing changes.
 */
export class ViewDistancePlugin implements Plugin {
  readonly id = 'view-distance';
  readonly name = 'Zoom and view distance';
  readonly description = 'Zoom further in or out (wheel, hotkeys, limits) and raise the draw and fog distance of the 3D view.';
  readonly version = '1.0.0';
  readonly tags = ['camera', 'render'];
  readonly enabledByDefault = false;
  readonly capabilities = ['extended-camera'] as const;
  readonly config = schema;
  private ctx!: PluginContext;
  private goal = 1;
  private applied = 1;

  private get cfg() { return this.ctx.config as unknown as Cfg; }
  start(ctx: PluginContext) {
    this.ctx = ctx;
    this.applyLimits(); this.applyRender();
    this.goal = this.clampZoom(this.cfg.zoom);
    this.applied = this.goal; ctx.setCamera({ zoom: this.goal });
  }
  stop() {
    const c = this.ctx;
    c.setCameraLimits({ zoomMin: CAMERA_BOUNDS.zoomMin, zoomMax: CAMERA_BOUNDS.zoomMax });
    c.setCamera({ zoom: Math.min(CAMERA_BOUNDS.zoomMax, Math.max(CAMERA_BOUNDS.zoomMin, c.camera.zoom)) });
    c.render.reset();
  }
  onConfigChanged(key: string) {
    if (key === 'zoomMin' || key === 'zoomMax') { this.applyLimits(); this.setGoal(this.goal); }
    else if (key === 'zoom') { this.goal = this.clampZoom(this.cfg.zoom); }
    else this.applyRender();
  }
  private clampZoom(z: number) { const l = this.ctx.cameraLimits; return Math.min(l.zoomMax, Math.max(l.zoomMin, z)); }
  private applyLimits() {
    const c = this.ctx, cfg = this.cfg, lo = Math.min(cfg.zoomMin, 1), hi = Math.max(cfg.zoomMax, 1);
    c.setCameraLimits({ zoomMin: 0.25, zoomMax: 4 }); c.setCameraLimits({ zoomMin: lo, zoomMax: hi }); // widen first, then narrow to the choice
  }
  private applyRender() {
    const cfg = this.cfg;
    this.ctx.render.set({ drawDistance: cfg.drawDistance, fogScale: cfg.fogScale, fogEnabled: cfg.fog === 'on' ? true : cfg.fog === 'off' ? false : undefined,
      fogMode: cfg.fogMode, fogCurve: cfg.fogCurve, fogStartPct: cfg.fogStartPct, fogEdgePct: cfg.fogEdgePct, fogEndTiles: cfg.fogEndTiles, fogExtend: cfg.fogExtend,
      fogColor: cfg.fogCustomColor ? parseFogColor(cfg.fogColor) : -1 });
  }
  private setGoal(z: number) {
    this.goal = this.clampZoom(z);
    if (Math.abs(this.cfg.zoom - this.goal) > 1e-3) this.ctx.config.zoom = Math.round(this.goal * 1000) / 1000; // persists (stored as the new default state)
  }

  onMouse(m: MouseInfo) {
    if (m.type !== 'wheel' || !this.cfg.wheelZoom || !m.inScene || m.overUi || m.ctrl || m.alt) return false;
    this.setGoal(wheelZoomGoal(this.goal, m.deltaY, this.cfg.wheelStep, this.ctx.cameraLimits.zoomMin, this.ctx.cameraLimits.zoomMax));
    return true;
  }
  onKeyDown(k: KeyInfo) {
    const cfg = this.cfg;
    if (!cfg.hotkeys || k.typing || k.ctrl || k.alt) return false;
    const l = this.ctx.cameraLimits;
    if (k.code === cfg.zoomInKey) this.setGoal(this.goal * Math.exp(cfg.wheelStep * 1.5));
    else if (k.code === cfg.zoomOutKey) this.setGoal(this.goal / Math.exp(cfg.wheelStep * 1.5));
    else if (cfg.resetKey !== 'None' && k.code === cfg.resetKey) this.setGoal(Math.min(l.zoomMax, Math.max(l.zoomMin, 1)));
    else return false;
    return true;
  }
  onCameraUpdate(dtMs: number) {
    const c = this.ctx.camera;
    if (Math.abs(c.zoom - this.applied) > 1e-6) { this.goal = this.clampZoom(c.zoom); this.applied = c.zoom; } // another plugin (WASD Q/E) moved it
    if (Math.abs(this.goal - c.zoom) < 1e-4) return false;
    const next = c.zoom + (this.goal - c.zoom) * (1 - Math.exp(-dtMs / 70));
    this.applied = next; this.ctx.setCamera({ zoom: Math.abs(this.goal - next) < 1e-3 ? this.goal : next });
    this.applied = this.ctx.camera.zoom;
    return false;
  }
}
