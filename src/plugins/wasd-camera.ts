import type { KeyInfo, Plugin, PluginContext } from './api.ts';

/** Rotate the camera with WASD (A/D yaw, W/S pitch), Q/E zoom. Never active while a text field owns the keyboard. */
export class WasdCameraPlugin implements Plugin {
  readonly id = 'wasd-camera';
  readonly name = 'WASD camera';
  readonly description = 'Rotate the camera with W/A/S/D and zoom with Q/E.';
  readonly enabledByDefault = true;
  private ctx!: PluginContext;
  private cfg = { yawSpeed: 0.8, pitchSpeed: 1.0, zoomSpeed: 0.0012 };
  private readonly held = new Set<string>();
  private static readonly KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);

  start(ctx: PluginContext) { this.ctx = ctx; this.cfg = ctx.config(this.id, this.cfg); }
  stop() { this.held.clear(); }

  onKeyDown(k: KeyInfo) {
    if (k.typing || k.ctrl || k.alt || !WasdCameraPlugin.KEYS.has(k.code)) return false;
    this.held.add(k.code); return true;
  }
  onKeyUp(k: KeyInfo) {
    const had = this.held.delete(k.code);
    return had;
  }
  onCameraUpdate(dtMs: number) {
    if (!this.held.size || this.ctx.isTyping()) { if (this.ctx.isTyping()) this.held.clear(); return false; }
    const c = this.ctx.camera, h = this.held;
    let { yaw, pitch, zoom } = c;
    // Speeds are units per millisecond: yaw 0.8 -> about 800 units/s (a full turn is 2048).
    if (h.has('KeyA')) yaw += this.cfg.yawSpeed * dtMs;
    if (h.has('KeyD')) yaw -= this.cfg.yawSpeed * dtMs;
    if (h.has('KeyW')) pitch += this.cfg.pitchSpeed * dtMs;
    if (h.has('KeyS')) pitch -= this.cfg.pitchSpeed * dtMs;
    if (h.has('KeyQ')) zoom += this.cfg.zoomSpeed * dtMs;
    if (h.has('KeyE')) zoom -= this.cfg.zoomSpeed * dtMs;
    yaw = ((yaw % 2048) + 2048) % 2048;
    pitch = Math.min(384, Math.max(128, pitch)); // original limits 1024..3072 client units = 128..384
    zoom = Math.min(1.6, Math.max(0.45, zoom));
    this.ctx.setCamera({ yaw, pitch, zoom });
    return true;
  }
}
