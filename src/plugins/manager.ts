import { CAMERA_BOUNDS, CAMERA_EXTENDED, RENDER_DEFAULTS, RENDER_LIMITS, type CameraLimits, type RenderSettings, type CameraState, type ConfigSchema, type ConfigValue, type KeyInfo, type MenuBuildInfo, type MenuEntry, type MouseInfo, type OverlayGraphics, type Plugin, type PluginContext, type PluginEventName, type PluginEvents, type PluginMeta, type PluginPolicy } from './api.ts';
import { coerceField, loadValues, validateSchema } from './config.ts';
import { menuApi } from './menu-api.ts';
import { makeWidgetApi, makeWorldApi, type HostServices } from './world-api.ts';
import { PluginUiHub } from './ui-hub.ts';

const PREFIX = 'rs623-plugin:';
const store = (): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem?(k: string): void } | undefined => { try { return (globalThis as unknown as { localStorage?: ReturnType<typeof store> }).localStorage; } catch { return undefined; } };

/** Per-plugin failure policy: this many failing hook calls inside the window auto-disable the plugin (until the user re-enables it). */
export interface ErrorPolicy { limit: number; windowMs: number }
export interface PluginInfo extends PluginMeta {
  enabled: boolean; /** wanted but not running (waiting for dependencies, or auto-disabled) */ pending: boolean;
  errors: number; lastError?: string; disabledReason?: string; order: number; source: 'builtin' | 'dynamic';
}
type Sub = { event: PluginEventName; fn: (e: never) => void };
interface Entry {
  plugin: Plugin; source: 'builtin' | 'dynamic'; running: boolean; wanted: boolean; errors: number; recent: number[]; lastError?: string; disabledReason?: string;
  values: Record<string, ConfigValue>; subs: Sub[]; ctx?: PluginContext;
  /** Removers of the overlays, info boxes and panels the plugin added (run on stop). */
  cleanups: (() => void)[];
}

export class PluginManager {
  private readonly entries: Entry[] = [];
  readonly camera: CameraState = { yaw: 0, pitch: 128, zoom: 1 };
  readonly cameraLimits: CameraLimits = { ...CAMERA_BOUNDS };
  /** Opt-in capabilities; everything here is OFF by default (owner decision Q6 on packet interception is open). */
  readonly policy: PluginPolicy = { unsafePackets: false };
  errorPolicy: ErrorPolicy = { limit: 5, windowMs: 10_000 };
  services: HostServices = {};
  /** Screen overlays, info boxes, tooltips and sidebar panels of all plugins (rendered by screen-overlay.ts and sidebar.ts). */
  readonly ui = new PluginUiHub();
  private typingProbe: () => boolean = () => false;
  private lastTick = performance.now();
  /** Set when a plugin changed the camera this frame; the renderer applies it and clears it. */
  cameraDirty = false;
  /** Renderer settings (draw distance, fog); the game view applies them to the scene when `renderDirty` is set. */
  readonly renderSettings: RenderSettings = { ...RENDER_DEFAULTS };
  renderDirty = false;
  /** Validates and clamps a render-settings patch (0 = original draw distance; otherwise 16..104 tiles; fog scale 0.25..4). */
  setRenderSettings(p: Partial<RenderSettings>) {
    const r = this.renderSettings, c = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)), L = RENDER_LIMITS;
    if (p.drawDistance !== undefined && Number.isFinite(p.drawDistance)) r.drawDistance = p.drawDistance <= 0 ? 0 : Math.round(c(p.drawDistance, L.drawDistance.min, L.drawDistance.max));
    if (p.fogScale !== undefined && Number.isFinite(p.fogScale)) r.fogScale = c(p.fogScale, L.fogScale.min, L.fogScale.max);
    if ('fogEnabled' in p) r.fogEnabled = typeof p.fogEnabled === 'boolean' ? p.fogEnabled : undefined;
    if (p.fogMode === 'original' || p.fogMode === 'smooth' || p.fogMode === 'edge') r.fogMode = p.fogMode;
    if (p.fogCurve === 'linear' || p.fogCurve === 'smoothstep' || p.fogCurve === 'exponential') r.fogCurve = p.fogCurve;
    if (p.fogStartPct !== undefined && Number.isFinite(p.fogStartPct)) r.fogStartPct = c(p.fogStartPct, L.fogStartPct.min, L.fogStartPct.max);
    if (p.fogEdgePct !== undefined && Number.isFinite(p.fogEdgePct)) r.fogEdgePct = c(p.fogEdgePct, L.fogEdgePct.min, L.fogEdgePct.max);
    if (p.fogEndTiles !== undefined && Number.isFinite(p.fogEndTiles)) r.fogEndTiles = p.fogEndTiles <= 0 ? 0 : c(p.fogEndTiles, 8, L.fogEndTiles.max);
    if (p.fogColor !== undefined && Number.isFinite(p.fogColor)) r.fogColor = p.fogColor < 0 ? -1 : Math.floor(p.fogColor) & 0xffffff;
    if (typeof p.fogExtend === 'boolean') r.fogExtend = p.fogExtend;
    this.renderDirty = true;
  }
  private loggedIn = false;
  private readonly changeListeners = new Set<() => void>();
  private readonly world = makeWorldApi(() => this.services);
  private readonly widgets = makeWidgetApi(() => this.services);

  setTypingProbe(fn: () => boolean) { this.typingProbe = fn; }
  /** UI refresh notifications (enable/disable, errors, config). */
  onChange(fn: () => void) { this.changeListeners.add(fn); return () => this.changeListeners.delete(fn); }
  private changed() { for (const f of this.changeListeners) try { f(); } catch { /* UI listener failure never reaches plugins */ } }

  // ---- registry ----
  register(plugin: Plugin, source: 'builtin' | 'dynamic' = 'builtin') {
    if (!plugin || typeof plugin.id !== 'string' || !/^[a-z0-9][a-z0-9-_.]*$/i.test(plugin.id)) throw new Error(`Invalid plugin id ${(plugin as Plugin | undefined)?.id}`);
    if (typeof plugin.name !== 'string' || !plugin.name) throw new Error(`Plugin ${plugin.id} needs a name`);
    if (this.entries.some(e => e.plugin.id === plugin.id)) throw new Error(`Duplicate plugin ${plugin.id}`);
    validateSchema(plugin.config);
    let stored: unknown; try { stored = JSON.parse(store()?.getItem(PREFIX + plugin.id + ':config') ?? '{}'); } catch { /* corrupt config: use defaults */ }
    let wanted = plugin.enabledByDefault ?? false;
    try { const s = store()?.getItem(PREFIX + plugin.id + ':enabled'); if (s !== null && s !== undefined) wanted = s === '1'; } catch { /* default */ }
    this.entries.push({ plugin, source, running: false, wanted, errors: 0, recent: [], values: loadValues(plugin.config, stored), subs: [], cleanups: [] });
    this.reconcile();
    this.changed();
  }
  /** Stops and removes a plugin (dynamic plugins; built-ins may be removed too). Dependents are stopped first. */
  unregister(id: string) {
    const e = this.find(id); if (!e) return;
    this.stopWithDependents(e, 'unregistered');
    this.entries.splice(this.entries.indexOf(e), 1); this.changed();
  }
  list(): PluginInfo[] {
    return this.order().map((e, i) => ({ id: e.plugin.id, name: e.plugin.name, description: e.plugin.description, version: e.plugin.version, author: e.plugin.author, tags: e.plugin.tags, dependencies: e.plugin.dependencies, enabledByDefault: e.plugin.enabledByDefault, config: e.plugin.config, capabilities: e.plugin.capabilities, keys: e.plugin.keys, enabled: e.running, pending: e.wanted && !e.running, errors: e.errors, lastError: e.lastError, disabledReason: e.disabledReason, order: i, source: e.source }));
  }
  /** Forgets recorded errors (the plugin stays as it is); lets the panel dismiss a status after the user looked at it. */
  clearErrors(id: string) { const e = this.find(id); if (!e) return; e.errors = 0; e.recent = []; e.lastError = undefined; if (!e.running) e.disabledReason = undefined; this.changed(); }
  isEnabled(id: string) { return !!this.find(id)?.running; }
  get(id: string): Plugin | undefined { return this.find(id)?.plugin; }
  private find(id: string) { return this.entries.find(e => e.plugin.id === id); }
  /** Registration order, adjusted so every plugin comes after its dependencies (load order = dispatch order). */
  private order(): Entry[] {
    const out: Entry[] = [], seen = new Set<Entry>();
    const visit = (e: Entry, trail: Entry[]) => {
      if (seen.has(e) || trail.includes(e)) return;
      for (const d of e.plugin.dependencies ?? []) { const de = this.find(d); if (de) visit(de, [...trail, e]); }
      seen.add(e); out.push(e);
    };
    for (const e of this.entries) visit(e, []);
    return out;
  }
  private depsReady(e: Entry) { return (e.plugin.dependencies ?? []).every(d => this.find(d)?.running); }

  // ---- lifecycle ----
  /** Enable/disable at runtime. Enabling also enables dependencies; disabling also disables dependents. `persist` stores the choice. */
  setEnabled(id: string, on: boolean, persist = true) {
    const e = this.find(id); if (!e) return;
    if (on) {
      e.wanted = true; e.disabledReason = undefined; if (!e.running) { e.errors = 0; e.recent = []; e.lastError = undefined; }
      for (const d of e.plugin.dependencies ?? []) { const de = this.find(d); if (de && !de.running) this.setEnabled(d, true, persist); }
      this.reconcile();
      if (!e.running && !e.disabledReason) e.disabledReason = `waiting for dependencies: ${(e.plugin.dependencies ?? []).filter(d => !this.find(d)?.running).join(', ')}`;
    } else { e.wanted = false; this.stopWithDependents(e, undefined); }
    if (persist) { try { store()?.setItem(PREFIX + id + ':enabled', on ? '1' : '0'); } catch { /* ignore */ } }
    this.changed();
  }
  private reconcile() {
    for (let progress = true; progress;) {
      progress = false;
      for (const e of this.order()) if (e.wanted && !e.running && !e.disabledReason?.startsWith('auto') && this.depsReady(e) && this.startEntry(e)) progress = true;
    }
  }
  private startEntry(e: Entry): boolean {
    e.ctx = this.makeContext(e); e.running = true; e.disabledReason = undefined;
    try { e.plugin.start?.(e.ctx); }
    catch (err) { e.running = false; this.clearSubs(e); e.wanted = false; e.errors++; e.lastError = `start: ${(err as Error).message}`; e.disabledReason = 'start failed'; console.error(`[plugin ${e.plugin.id}] start failed`, err); return false; }
    if (this.loggedIn) this.safe(e, 'onLogin', () => e.plugin.onLogin?.());
    return true;
  }
  private stopEntry(e: Entry) {
    if (!e.running) return;
    try { e.plugin.stop?.(); } catch (err) { console.error(`[plugin ${e.plugin.id}] stop failed`, err); }
    e.running = false; this.clearSubs(e);
  }
  private stopWithDependents(e: Entry, reason: string | undefined) {
    for (const o of this.entries) if (o !== e && o.running && (o.plugin.dependencies ?? []).includes(e.plugin.id)) { this.stopWithDependents(o, `dependency ${e.plugin.id} stopped`); }
    this.stopEntry(e); if (reason && reason !== 'unregistered') e.disabledReason = reason;
  }
  private clearSubs(e: Entry) { e.subs.length = 0; for (const f of e.cleanups.splice(0).reverse()) try { f(); } catch { /* ignore */ } }

  // ---- errors ----
  private safe<T>(e: Entry, hook: string, fn: () => T): T | undefined {
    try { return fn(); } catch (err) { this.recordError(e, hook, err); return undefined; }
  }
  /** Runs `fn` as a hook of a running plugin (errors are counted and isolated like any hook); used by the screen UI renderers. */
  guard<T>(id: string, hook: string, fn: () => T): T | undefined { const e = this.find(id); return e?.running ? this.safe(e, hook, fn) : undefined; }
  private errorSeq = 0;
  private recordError(e: Entry, hook: string, err: unknown) {
    this.errorSeq++;
    const now = performance.now(), msg = `${hook}: ${(err as Error)?.message ?? err}`;
    e.errors++; e.lastError = msg; e.recent.push(now);
    while (e.recent.length && now - e.recent[0] > this.errorPolicy.windowMs) e.recent.shift();
    if (e.errors <= 3 || e.errors % 100 === 0) console.error(`[plugin ${e.plugin.id}] ${hook} failed`, err);
    if (e.running && e.recent.length >= this.errorPolicy.limit) {
      this.stopWithDependents(e, `auto-disabled after ${e.recent.length} errors (last: ${msg})`);
      e.disabledReason = `auto-disabled after ${e.recent.length} errors (last: ${msg})`;
      console.warn(`[plugin ${e.plugin.id}] ${e.disabledReason}`);
    }
    this.changed();
  }
  private active() { return this.order().filter(e => e.running); }

  // ---- context ----
  private makeContext(e: Entry): PluginContext {
    const self = this, id = e.plugin.id, schema = e.plugin.config;
    const config = new Proxy(e.values, {
      set: (t, k, v) => { if (typeof k === 'string') self.setConfigValue(id, k, v); return true; },
      deleteProperty: () => false, defineProperty: () => false,
    });
    return {
      id,
      get camera() { return self.camera; },
      setCamera: patch => { Object.assign(self.camera, patch); self.clampCamera(); self.cameraDirty = true; },
      get cameraLimits() { return self.cameraLimits; },
      setCameraLimits: p => {
        const l = self.cameraLimits, b = e.plugin.capabilities?.includes('extended-camera') ? CAMERA_EXTENDED : CAMERA_BOUNDS, c = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
        if (p.pitchMin !== undefined) l.pitchMin = c(p.pitchMin, b.pitchMin, l.pitchMax);
        if (p.pitchMax !== undefined) l.pitchMax = c(p.pitchMax, l.pitchMin, b.pitchMax);
        if (p.zoomMin !== undefined) l.zoomMin = c(p.zoomMin, b.zoomMin, l.zoomMax);
        if (p.zoomMax !== undefined) l.zoomMax = c(p.zoomMax, l.zoomMin, b.zoomMax);
        self.clampCamera(); self.cameraDirty = true;
      },
      render: { get: () => self.renderSettings, set: patch => self.setRenderSettings(patch), reset: () => self.setRenderSettings({ ...RENDER_DEFAULTS }) },
      isTyping: () => this.typingProbe(),
      config: schema ? config : {},
      on: (event, fn) => {
        const sub: Sub = { event, fn: fn as (e: never) => void }; e.subs.push(sub);
        return () => { const i = e.subs.indexOf(sub); if (i >= 0) e.subs.splice(i, 1); };
      },
      world: this.world, widgets: this.widgets, menu: menuApi,
      interfaces: {
        menuOpen: () => this.services.interfaces?.menuOpen() ?? false, closeMenu: () => this.services.interfaces?.closeMenu(),
        hasClosable: () => this.services.interfaces?.hasClosable() ?? false, close: () => this.services.interfaces?.close() ?? false,
        openTab: name => this.services.interfaces?.openTab(name) ?? false,
        logout: () => this.services.interfaces?.logout() ?? false, requestIdleLimit: minutes => this.services.interfaces?.requestIdleLimit(minutes) ?? false,
      },
      mouse: () => this.services.pointer?.() ?? { x: 0, y: 0 },
      get unsafe() {
        if (!self.policy.unsafePackets || !e.plugin.capabilities?.includes('unsafe-packets')) return undefined;
        return { sendPacket: (op: number, body: Uint8Array = new Uint8Array(0)) => {
          if (!self.policy.unsafePackets) throw new Error('unsafe packets are disabled');
          self.services.sendRaw?.(op, body);
        } };
      },
      ui: this.ui.api(id, f => e.cleanups.push(f)),
      log: m => console.log(`[plugin ${id}]`, m),
    };
  }
  private clampCamera() {
    const c = this.camera, l = this.cameraLimits;
    c.pitch = Math.min(l.pitchMax, Math.max(l.pitchMin, c.pitch)); c.zoom = Math.min(l.zoomMax, Math.max(l.zoomMin, c.zoom));
  }

  // ---- config ----
  getConfig(id: string): Readonly<Record<string, ConfigValue>> { return this.find(id)?.values ?? {}; }
  schemaOf(id: string): ConfigSchema { return this.find(id)?.plugin.config ?? []; }
  /** Validates, stores and persists one config field and notifies the plugin (`onConfigChanged`). Returns the stored value. */
  setConfigValue(id: string, key: string, value: unknown): ConfigValue | undefined {
    const e = this.find(id), f = e?.plugin.config?.find(x => x.key === key); if (!e || !f) return undefined;
    const v = coerceField(f, value); if (e.values[key] === v) return v;
    e.values[key] = v;
    try { store()?.setItem(PREFIX + id + ':config', JSON.stringify(e.values)); } catch { /* storage unavailable */ }
    if (e.running) this.safe(e, 'onConfigChanged', () => e.plugin.onConfigChanged?.(key, v));
    this.changed(); return v;
  }
  resetConfig(id: string) { const e = this.find(id); if (e) for (const f of e.plugin.config ?? []) this.setConfigValue(id, f.key, f.default); }

  // ---- events ----
  hasListeners(event: PluginEventName) { return this.entries.some(e => e.running && e.subs.some(s => s.event === event)); }
  emit<K extends PluginEventName>(event: K, payload: PluginEvents[K]) {
    for (const e of this.active()) for (const s of [...e.subs]) if (s.event === event) this.safe(e, `event ${event}`, () => (s.fn as (p: PluginEvents[K]) => void)(payload));
  }

  // ---- hooks ----
  /** Returns true when a plugin consumed the key. */
  keyDown(key: KeyInfo): boolean { return this.dispatchKey('onKeyDown', key); }
  keyUp(key: KeyInfo): boolean { return this.dispatchKey('onKeyUp', key); }
  private dispatchKey(hook: 'onKeyDown' | 'onKeyUp', key: KeyInfo): boolean {
    let consumed = false;
    for (const e of this.active()) if (e.plugin[hook] && this.safe(e, hook, () => e.plugin[hook]!(key)) === true) consumed = true;
    return consumed;
  }
  /** Returns true when a plugin consumed the pointer event (later plugins still see it). */
  mouse(m: MouseInfo): boolean {
    let consumed = false;
    for (const e of this.active()) if (e.plugin.onMouse && this.safe(e, 'onMouse', () => e.plugin.onMouse!(m)) === true) consumed = true;
    return consumed;
  }
  tick() {
    const now = performance.now(), dt = now - this.lastTick; this.lastTick = now;
    for (const e of this.active()) if (e.plugin.onTick) this.safe(e, 'onTick', () => e.plugin.onTick!(dt));
  }
  /** Run after the built-in camera update each frame. Returns true if a plugin claimed the camera. */
  /** Core (non-plugin) camera input such as touch gestures (src/mobile): plugin-unit deltas and a zoom factor, applied at the start of the
   *  next cameraUpdate (before the plugins) and clamped to the current camera limits. */
  nudgeCamera(dYaw: number, dPitch: number, zoomFactor = 1) { const n = this.nudge; n.yaw += dYaw; n.pitch += dPitch; n.zoom *= zoomFactor; }
  private readonly nudge = { yaw: 0, pitch: 0, zoom: 1 };
  /** True while chat, a prompt or the console owns the keyboard (the probe GameView installs). */
  get typing() { return this.typingProbe(); }
  /** Read-only interface queries for host code (the same API plugins get as ctx.widgets). */
  get widgetApi() { return this.widgets; }
  cameraUpdate(dtMs: number): boolean {
    let claimed = false;
    { const n = this.nudge, c = this.camera; if (n.yaw || n.pitch || n.zoom !== 1) { c.yaw = ((c.yaw + n.yaw) % 2048 + 2048) % 2048; c.pitch += n.pitch; c.zoom *= n.zoom; n.yaw = 0; n.pitch = 0; n.zoom = 1; this.clampCamera(); this.cameraDirty = true; } }
    for (const e of this.active()) if (e.plugin.onCameraUpdate && this.safe(e, 'onCameraUpdate', () => e.plugin.onCameraUpdate!(dtMs)) === true) claimed = true;
    this.clampCamera();
    return claimed;
  }
  /** True while an enabled plugin listens to keys (it may claim letters), so chat typing is gated behind Enter (src/console/chatGate.ts). */
  hasKeyHooks() { return this.entries.some(e => e.running && !!e.plugin.onKeyDown && e.plugin.textKeys !== false); }
  hasRenderHooks() { return this.entries.some(e => e.running && e.plugin.onRender); }
  render(g: OverlayGraphics, dtMs: number) {
    for (const e of this.active()) if (e.plugin.onRender) { g.ctx.save(); this.safe(e, 'onRender', () => e.plugin.onRender!(g, dtMs)); g.ctx.restore(); }
  }
  menu(entries: MenuEntry[]): MenuEntry[] {
    let out = entries;
    for (const e of this.active()) if (e.plugin.onMenu) {
      const snapshot = out.slice(), seq = this.errorSeq;
      const r = this.safe(e, 'onMenu', () => e.plugin.onMenu!(out));
      if (this.errorSeq !== seq) { out.length = 0; out.push(...snapshot); } // a throwing plugin leaves no half-edited menu
      else if (Array.isArray(r)) out = r as MenuEntry[];
    }
    return out;
  }
  /** `onMenuReorder` chain (see api.ts). Same isolation as `menu`: a throwing plugin leaves the list as it was. */
  menuReorder(entries: MenuEntry[], info: MenuBuildInfo): MenuEntry[] {
    let out = entries;
    for (const e of this.active()) if (e.plugin.onMenuReorder) {
      const snapshot = out.slice(), seq = this.errorSeq;
      const r = this.safe(e, 'onMenuReorder', () => e.plugin.onMenuReorder!(out, info));
      if (this.errorSeq !== seq) { out.length = 0; out.push(...snapshot); }
      else if (Array.isArray(r)) out = r as MenuEntry[];
    }
    return out;
  }
  hasMenuReorder() { return this.entries.some(e => e.running && !!e.plugin.onMenuReorder); }
  serverPacket(op: number, body: Uint8Array) { for (const e of this.active()) if (e.plugin.onServerPacket) this.safe(e, 'onServerPacket', () => e.plugin.onServerPacket!(op, body)); }
  /** Outgoing packet. Returns true when the packet must be dropped (only unsafe plugins may drop, and only while the policy allows it). */
  clientPacket(op: number, body: Uint8Array): boolean {
    let drop = false;
    for (const e of this.active()) if (e.plugin.onClientPacket) {
      const r = this.safe(e, 'onClientPacket', () => e.plugin.onClientPacket!(op, body));
      if (r === 'drop' && this.policy.unsafePackets && e.plugin.capabilities?.includes('unsafe-packets')) drop = true;
    }
    return drop;
  }
  /** The player picked a menu entry (scene or widget). */
  interact(entry: PluginEvents['interact']) { this.emit('interact', entry); }
  login() { if (this.loggedIn) return; this.loggedIn = true; for (const e of this.active()) { this.safe(e, 'onLogin', () => e.plugin.onLogin?.()); } this.emit('login', {}); this.changed(); }
  logout() { if (!this.loggedIn) return; this.loggedIn = false; for (const e of this.active()) this.safe(e, 'onLogout', () => e.plugin.onLogout?.()); this.emit('logout', {}); this.changed(); }
  get isLoggedIn() { return this.loggedIn; }
}
