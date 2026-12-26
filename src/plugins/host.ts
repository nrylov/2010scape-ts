import type { Session } from '../game/session.ts';
import type { MenuDefs } from '../menu/defs.ts';
import type { SceneRenderer } from '../render/index.ts';
import type { Rs623Ui } from '../ui/Rs623Ui.ts';
import type { MouseInfo } from './api.ts';
import { interfaceControl, SHOW_SIDE_PANEL } from './interfaces.ts';
import { reorderForPlugins } from './menu-reorder.ts';
import { menuEntryId, menuKind, targetName } from './menu-api.ts';
import type { PluginManager } from './manager.ts';
import { WorldObserver } from './observer.ts';
import { OverlayLayer } from './overlay.ts';
import { ScreenOverlayRenderer } from './screen-overlay.ts';
import type { DefsLike, HostServices, WidgetLike } from './world-api.ts';

/** What the interfaces paint over the 3D viewport (hits after the viewport component), in stage CSS pixels. Containers, empty text and
 *  anything covering half the view (full-screen layers, not a panel to keep clear of) are left out. */
function interfaceRects(ui: Rs623Ui) {
  const hits = ui.painter.hits, at = hits.findIndex(h => h.widget.contentType === 1337), v = ui.viewportRect, c = ui.canvas;
  const out: { x: number; y: number; w: number; h: number }[] = [];
  if (!v || !c.width) return out;
  const s = parseFloat(c.style.width) / c.width || 1, ox = parseFloat(c.style.left) || 0, oy = parseFloat(c.style.top) || 0;
  for (let i = at + 1; i < hits.length; i++) {
    const h = hits[i], w = h.widget;
    if (w.type === 0 || (w.type === 4 && !w.text)) continue;
    const x = Math.max(h.x, h.clip[0], v.x), y = Math.max(h.y, h.clip[1], v.y);
    const x2 = Math.min(h.x + h.w, h.clip[2], v.x + v.width), y2 = Math.min(h.y + h.h, h.clip[3], v.y + v.height);
    if (x2 <= x || y2 <= y || (x2 - x) * (y2 - y) > v.width * v.height / 2) continue;
    out.push({ x: ox + x * s, y: oy + y * s, w: (x2 - x) * s, h: (y2 - y) * s });
  }
  // an open modal as a whole: its backdrop is large and its gaps paint nothing, yet nothing belongs on top of it
  const state = ui.runtime.state;
  const modals = new Set([...state.attachments].filter(([parent]) => state.attachmentTypes.get(parent) === 0).map(([, group]) => group));
  for (const group of modals) {
    const own = hits.filter(h => h.widget.id >>> 16 === group && h.w > 0 && h.h > 0);
    if (!own.length) continue;
    const x = Math.min(...own.map(h => Math.max(h.x, h.clip[0]))), y = Math.min(...own.map(h => Math.max(h.y, h.clip[1])));
    const x2 = Math.max(...own.map(h => Math.min(h.x + h.w, h.clip[2]))), y2 = Math.max(...own.map(h => Math.min(h.y + h.h, h.clip[3])));
    if (x2 > x && y2 > y) out.push({ x: ox + x * s, y: oy + y * s, w: (x2 - x) * s, h: (y2 - y) * s });
  }
  return out;
}

export interface PluginHostOptions {
  plugins: PluginManager; session: Session; ui: Rs623Ui; stage: HTMLElement; sceneCanvas: HTMLCanvasElement;
  scene: () => SceneRenderer | undefined; defs: () => MenuDefs | undefined;
  tileAtPointer: () => { x: number; y: number } | undefined; pointer: () => { x: number; y: number };
  /** The walk destination (minimap flag), world tiles. */
  destination?: () => { x: number; y: number; plane: number } | undefined;
}

/** Controls drawn over the game: plugin overlays, the plugin sidebar/drawer and the mobile shell buttons. */
const OVERLAY_UI = '[data-plugin-ui],[data-mobile-shell],.rsb';

/** Glue between the running game view and the plugin layer (events, overlay, mouse, packet and interaction taps). One per GameView. */
export class PluginHost {
  readonly overlay: OverlayLayer;
  readonly observer: WorldObserver;
  readonly screen: ScreenOverlayRenderer;
  private readonly offs: (() => void)[] = [];
  private readonly rawSend: Session['send'];

  constructor(private readonly o: PluginHostOptions) {
    const { plugins, session, ui } = o;
    const services: HostServices = {
      world: session.world as never,
      defs: { npc: (id: number) => o.defs()?.npc(id), item: (id: number) => o.defs()?.item(id), loc: (id: number) => o.defs()?.loc(id) } as DefsLike,
      widgets: { all: () => ui.runtime.state.all() as unknown as WidgetLike[], visible: w => ui.runtime.state.visible(w as never) },
      staticLocs: function* () { const m = o.scene()?.data.pickLocs; if (m) for (const list of m.values()) for (const l of list) yield l.p; },
      pointer: () => { const p = o.pointer(); return { x: p.x, y: p.y, tile: o.tileAtPointer() }; },
    };
    services.interfaces = interfaceControl(ui, () => window.dispatchEvent(new Event(SHOW_SIDE_PANEL)));
    plugins.services = services;
    this.rawSend = session.send.bind(session);
    services.sendRaw = (op, body) => this.rawSend(op, body);
    this.observer = new WorldObserver(plugins, () => plugins.services);
    this.overlay = new OverlayLayer(o.stage, plugins, () => o.scene());
    this.screen = new ScreenOverlayRenderer(o.stage, plugins);
    plugins.ui.services = {
      hover: () => { const h = ui.hoverState(); if (!h) return undefined; const p = o.pointer(), r = o.stage.getBoundingClientRect(); return { ...h, x: p.x - r.left, y: p.y - r.top }; },
      sprite: (id, frame) => ui.painter.sprites.get(id)?.frames[frame],
      itemIcon: (id, amount) => ui.itemIcon(id, amount),
      destination: () => { const d = o.destination?.(); return d && { x: d.x, y: d.y, plane: d.plane }; },
      obstacles: () => interfaceRects(ui),
    };
    this.offs.push(() => { plugins.ui.services = {}; });

    this.offs.push(session.onPacket((op, body) => { this.observer.packet(op, body); plugins.serverPacket(op, body); }));
    // Outgoing packets: plugins see them read-only; only unsafe plugins (policy off by default) can drop one.
    session.send = (op, body = new Uint8Array(0)) => { if (!plugins.clientPacket(op, body)) this.rawSend(op, body); };
    this.offs.push(() => { session.send = this.rawSend; });
    // Menu choices (scene and widget entries both end in input.perform).
    const input = ui.input, perform = input.perform.bind(input);
    input.perform = e => { plugins.interact({ id: menuEntryId(e.action, e.option), kind: menuKind(e.action), option: e.option, target: e.target, targetName: targetName(e.target), action: e.action }); perform(e); };
    this.offs.push(() => { input.perform = perform; });
    // Final menu reorder (plugins' onMenuReorder): modifiers come from the DOM events themselves (the widget key queue only sees keys while a widget wants them).
    input.reorder = (entries, x, y) => reorderForPlugins(plugins, entries, { modifiers: { ...this.mods }, pointer: { x, y }, targetMode: !!input.target });
    this.offs.push(() => { input.reorder = undefined; });
    this.modifierListeners();
    // CS2 scripts started by the interface runtime.
    const rt = ui.runtime, script = rt.script.bind(rt);
    rt.script = inv => { this.observer.script(inv); return script(inv); };
    this.offs.push(() => { rt.script = script; });
    this.mouseListeners();
  }

  /** Shift/Ctrl/Alt as of the last key or mouse event (blur clears). */
  private readonly mods = { shift: false, ctrl: false, alt: false };
  private setMods(e: KeyboardEvent | MouseEvent) {
    const m = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey };
    if (m.shift === this.mods.shift && m.ctrl === this.mods.ctrl && m.alt === this.mods.alt) return;
    Object.assign(this.mods, m);
    if (this.o.plugins.hasMenuReorder()) this.o.ui.refreshMenuHover();
  }
  private modifierListeners() {
    const on = (e: Event) => this.setMods(e as KeyboardEvent), blur = () => { this.mods.shift = this.mods.ctrl = this.mods.alt = false; };
    for (const n of ['keydown', 'keyup', 'mousedown', 'mousemove']) { window.addEventListener(n, on, true); this.offs.push(() => window.removeEventListener(n, on, true)); }
    window.addEventListener('blur', blur); this.offs.push(() => window.removeEventListener('blur', blur));
  }

  private mouseListeners() {
    const { plugins, sceneCanvas } = this.o;
    const make = (type: MouseInfo['type']) => (e: Event) => {
      // presses on overlay controls floating over the canvas (also the mouse events a tap synthesizes there) are not canvas input
      if (sceneCanvas.style.display === 'none' || (e.target as Element | null)?.closest?.(OVERLAY_UI)) return;
      const me = e as MouseEvent & WheelEvent, r = sceneCanvas.getBoundingClientRect();
      const inScene = me.clientX >= r.left && me.clientY >= r.top && me.clientX < r.right && me.clientY < r.bottom;
      const m: MouseInfo = { type, x: me.clientX, y: me.clientY, button: me.button ?? 0, deltaY: me.deltaY ?? 0, shift: me.shiftKey, ctrl: me.ctrlKey || me.metaKey, alt: me.altKey, inScene, tile: inScene ? this.o.tileAtPointer() : undefined, overUi: this.o.ui.eventOverUi(me) };
      if (plugins.mouse(m)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    for (const [name, type] of [['mousedown', 'down'], ['mouseup', 'up'], ['mousemove', 'move'], ['wheel', 'wheel']] as const) {
      const f = make(type); window.addEventListener(name, f, { capture: true, passive: false }); this.offs.push(() => window.removeEventListener(name, f, true));
    }
  }

  /** Call once the scene exists and the game view has installed its own world callbacks: taps hits, locs and var changes. */
  hookWorld() {
    const w = this.o.session.world, { onHit, onObject, onVar } = w;
    w.onHit = (npc, index, hit) => { onHit?.(npc, index, hit); this.observer.hit(npc, index, hit); };
    w.onObject = obj => { onObject?.(obj); this.observer.loc(obj); };
    w.onVar = (kind, id) => { onVar?.(kind, id); this.observer.varChanged(kind, id); };
    this.offs.push(() => { w.onHit = onHit; w.onObject = onObject; w.onVar = onVar; });
  }
  layout(left: number, top: number, cssWidth: number, cssHeight: number, nativeWidth: number, nativeHeight: number) { this.overlay.layout(left, top, cssWidth, cssHeight, nativeWidth, nativeHeight); this.screen.layout(left, top, cssWidth, cssHeight); }
  frame(now: number) { this.overlay.frame(now); this.screen.frame(); }
  dispose() { for (const f of this.offs.reverse()) f(); this.offs.length = 0; this.overlay.dispose(); this.screen.dispose(); }
}
