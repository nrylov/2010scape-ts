import type { CameraState, KeyInfo, MenuEntry, Plugin, PluginContext } from './api.ts';

const PREFIX = 'rs623-plugin:';

export class PluginManager {
  private readonly plugins: Plugin[] = [];
  private readonly enabled = new Set<string>();
  private readonly configs = new Map<string, object>();
  readonly camera: CameraState = { yaw: 0, pitch: 128, zoom: 1 };
  private typingProbe: () => boolean = () => false;
  private lastTick = performance.now();
  /** Set when a plugin changed the camera this frame; the renderer applies it and clears it. */
  cameraDirty = false;
  private readonly ctx: PluginContext;

  constructor() {
    const self = this;
    this.ctx = {
      get camera() { return self.camera; },
      setCamera: patch => { Object.assign(self.camera, patch); self.cameraDirty = true; },
      isTyping: () => this.typingProbe(),
      config: <T extends object>(id: string, defaults: T): T => {
        let c = this.configs.get(id) as T | undefined;
        if (!c) {
          let stored: Partial<T> = {};
          try { stored = JSON.parse(localStorage.getItem(PREFIX + id + ':config') ?? '{}'); } catch { /* corrupt config: use defaults */ }
          c = { ...defaults, ...stored }; this.configs.set(id, c);
        }
        return c;
      },
      saveConfig: id => { try { localStorage.setItem(PREFIX + id + ':config', JSON.stringify(this.configs.get(id) ?? {})); } catch { /* storage unavailable */ } },
      log: m => console.log('[plugin]', m),
    };
  }

  setTypingProbe(fn: () => boolean) { this.typingProbe = fn; }

  register(plugin: Plugin) {
    if (this.plugins.some(p => p.id === plugin.id)) throw new Error(`Duplicate plugin ${plugin.id}`);
    this.plugins.push(plugin);
    let on = plugin.enabledByDefault ?? false;
    try { const s = localStorage.getItem(PREFIX + plugin.id + ':enabled'); if (s !== null) on = s === '1'; } catch { /* default */ }
    if (on) this.setEnabled(plugin.id, true, false);
  }

  list() { return this.plugins.map(p => ({ id: p.id, name: p.name, description: p.description, enabled: this.enabled.has(p.id) })); }
  isEnabled(id: string) { return this.enabled.has(id); }

  setEnabled(id: string, on: boolean, persist = true) {
    const p = this.plugins.find(x => x.id === id);
    if (!p || this.enabled.has(id) === on) return;
    if (on) { this.enabled.add(id); this.safe(p, 'start', () => p.start?.(this.ctx)); }
    else { this.safe(p, 'stop', () => p.stop?.()); this.enabled.delete(id); }
    if (persist) { try { localStorage.setItem(PREFIX + id + ':enabled', on ? '1' : '0'); } catch { /* ignore */ } }
  }

  private safe(p: Plugin, hook: string, fn: () => unknown): unknown {
    try { return fn(); } catch (e) { console.error(`[plugin ${p.id}] ${hook} failed`, e); return undefined; }
  }
  private active() { return this.plugins.filter(p => this.enabled.has(p.id)); }

  /** Returns true when a plugin consumed the key. */
  keyDown(key: KeyInfo): boolean { return this.dispatchKey('onKeyDown', key); }
  keyUp(key: KeyInfo): boolean { return this.dispatchKey('onKeyUp', key); }
  private dispatchKey(hook: 'onKeyDown' | 'onKeyUp', key: KeyInfo): boolean {
    let consumed = false;
    for (const p of this.active()) if (this.safe(p, hook, () => p[hook]?.(key)) === true) consumed = true;
    return consumed;
  }

  tick() {
    const now = performance.now(), dt = now - this.lastTick; this.lastTick = now;
    for (const p of this.active()) this.safe(p, 'onTick', () => p.onTick?.(dt));
  }
  /** Run after the built-in camera update each frame. Returns true if a plugin claimed the camera. */
  cameraUpdate(dtMs: number): boolean {
    let claimed = false;
    for (const p of this.active()) if (this.safe(p, 'onCameraUpdate', () => p.onCameraUpdate?.(dtMs)) === true) claimed = true;
    return claimed;
  }
  menu(entries: MenuEntry[]): MenuEntry[] {
    let out = entries;
    for (const p of this.active()) { const r = this.safe(p, 'onMenu', () => p.onMenu?.(out)); if (Array.isArray(r)) out = r as MenuEntry[]; }
    return out;
  }
  serverPacket(op: number, body: Uint8Array) { for (const p of this.active()) this.safe(p, 'onServerPacket', () => p.onServerPacket?.(op, body)); }
  clientPacket(op: number, body: Uint8Array) { for (const p of this.active()) this.safe(p, 'onClientPacket', () => p.onClientPacket?.(op, body)); }
  login() { for (const p of this.active()) this.safe(p, 'onLogin', () => p.onLogin?.()); }
  logout() { for (const p of this.active()) this.safe(p, 'onLogout', () => p.onLogout?.()); }
}
