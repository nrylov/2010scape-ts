import type { ConfigSchema, KeyInfo, Plugin, PluginContext } from '../api.ts';

const schema = [
  { key: 'yawSpeed', type: 'number', label: 'Rotation speed', description: 'Camera units per millisecond (a full turn is 2048).', default: 0.5, min: 0.1, max: 3, step: 0.1 },
  { key: 'pitchSpeed', type: 'number', label: 'Tilt speed', description: 'Default matches the arrow keys.', default: 0.25, min: 0.1, max: 3, step: 0.1 },
  { key: 'zoomSpeed', type: 'number', label: 'Zoom speed', default: 0.0012, min: 0.0002, max: 0.005, step: 0.0002 },
] as const satisfies ConfigSchema;

/** Rotate the camera with WASD (A/D yaw, W/S pitch), Q/E zoom. Never active while a text field owns the keyboard. */
export class WasdCameraPlugin implements Plugin {
  readonly id = 'wasd-camera';
  readonly name = 'WASD camera';
  readonly description = 'Rotate the camera with W/A/S/D and zoom with Q/E.';
  readonly version = '1.1.0';
  readonly tags = ['camera', 'input'];
  readonly enabledByDefault = false;
  readonly keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'] as const;
  readonly config = schema;
  private ctx!: PluginContext;
  private readonly held = new Set<string>();
  private static readonly KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);

  start(ctx: PluginContext) { this.ctx = ctx; }
  stop() { this.held.clear(); }

  onKeyDown(k: KeyInfo) {
    if (k.typing || k.ctrl || k.alt || !WasdCameraPlugin.KEYS.has(k.code)) return false;
    this.held.add(k.code); return true;
  }
  onKeyUp(k: KeyInfo) { return this.held.delete(k.code); }
  onCameraUpdate(dtMs: number) {
    if (!this.held.size || this.ctx.isTyping()) { if (this.ctx.isTyping()) this.held.clear(); return false; }
    const c = this.ctx.camera, h = this.held, cfg = this.ctx.config as { yawSpeed: number; pitchSpeed: number; zoomSpeed: number }, lim = this.ctx.cameraLimits;
    let { yaw, pitch, zoom } = c;
    // Speeds are units per millisecond: yaw 0.5 / pitch 0.25 equal the arrow keys' steady speed (24 / 12 client units per 20 ms cycle, /8) (a full turn is 2048).
    if (h.has('KeyA')) yaw += cfg.yawSpeed * dtMs;
    if (h.has('KeyD')) yaw -= cfg.yawSpeed * dtMs;
    if (h.has('KeyW')) pitch += cfg.pitchSpeed * dtMs;
    if (h.has('KeyS')) pitch -= cfg.pitchSpeed * dtMs;
    if (h.has('KeyQ')) zoom += cfg.zoomSpeed * dtMs;
    if (h.has('KeyE')) zoom -= cfg.zoomSpeed * dtMs;
    yaw = ((yaw % 2048) + 2048) % 2048;
    pitch = Math.min(lim.pitchMax, Math.max(lim.pitchMin, pitch)); // original limits 1024..3072 client units = 128..384
    zoom = Math.min(lim.zoomMax, Math.max(lim.zoomMin, zoom));
    this.ctx.setCamera({ yaw, pitch, zoom });
    return true;
  }
}
