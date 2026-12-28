/*
 * Ported from 2010scape-client src/interfaces/state.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import { createWidgetDefinition, type WidgetDefinition, type WidgetHook } from './widget';
import { layoutWidget, type WidgetLayoutState } from './layout';

/** Native listener opcodes corresponding to the encoded hook slots. Slot0 is onLoad. */
export const CACHED_LISTENERS = [0, 1403, 1404, 1406, 1416, 1407, 1414, 1415, 1408, 1409, 1430, 1412, 1400, 1411, 1402, 1401, 1405, 1410, 1417, 1428, 1429] as const;
const TRANSMIT_LISTENERS = [1407, 1414, 1415, 1428, 1429] as const;

export const drawOrder = (w: WidgetInstance) => w.order ?? w.id & 0xffff;

export interface WidgetInstance extends WidgetDefinition {
  /** -1 means a cache-defined component; dynamic children retain their owner's packed ID. */
  childIndex: number;
  /** Draw position among its siblings when CS2 202/203 moved it (else the component id). */
  order?: number;
  children: (WidgetInstance | null)[];
  scrollX: number; scrollY: number;
  layout: WidgetLayoutState;
  listeners: Map<number, WidgetHook | null>;
  listenerTriggers: Map<number, readonly number[] | null>;
  dragParent: WidgetInstance | null;
  pauseCursor: number;
  modelType: number;
  projectionOffsetX: number; projectionOffsetY: number;
  itemId: number; itemCount: number; itemCountMode: number; itemAlternate: boolean;
  animationFrame: number; animationCycle: number;
  revision: number;
  /** relayout pass that last visited this widget (replaces a per-pass Set) */
  layoutPass?: number;
  alive: boolean;
  /** Click action of a component the host added to the title screen; it has no script of its own. */
  hostAction?: () => void;
}
/** A widget a press can act on by itself: a host action, a press/release/op listener or a named option. Hover hooks do not count. */
export function isPressable(w: Pick<WidgetInstance, 'hostAction' | 'listeners' | 'options'>): boolean {
  const l = w.listeners;
  return !!(w.hostAction || l.get(1400) || l.get(1401) || l.get(1409) || l.get(1411) || l.get(1402) || w.options.some((o) => !!o && o.trim() !== ""));
}
export interface WidgetGroups { group(id: number): Promise<ReadonlyMap<number, WidgetDefinition>>; }
/**
 * Presentation step (mobile gameframe, src/mobile/frame.ts): runs after the native layout of every widget and may move/resize the
 * computed box or hide it from painting. Raw (script-set) values are never touched, so every CS2 script keeps working; like Scorpia's
 * WidgetLayout steps for the OSRS mobile frame. Desktop installs none.
 */
export interface LayoutPresentation {
  adjust(widget: WidgetInstance, parentWidth: number, parentHeight: number): void;
  hidden(widget: WidgetInstance): boolean;
  /** a tiled sprite is drawn once, scaled to the widget, instead of repeated */
  stretch?(widget: WidgetInstance): boolean;
  /** the widget keeps its box and hit target but its sprite is not drawn */
  blankSprite?(widget: WidgetInstance): boolean;
}
function instantiate(definition: WidgetDefinition, childIndex = -1): WidgetInstance {
  const d = structuredClone(definition);
  const listeners = new Map<number, WidgetHook | null>();
  CACHED_LISTENERS.forEach((command, slot) => listeners.set(command, d.hooks[slot] ?? null));
  return { ...d, childIndex, children: [], scrollX: 0, scrollY: 0,
    layout: { x: 0, y: 0, width: 0, height: 0, aspectWidth: 1, aspectHeight: 1 },
    listeners, listenerTriggers: new Map(TRANSMIT_LISTENERS.map((command, slot) => [command, d.triggers[slot] ?? null])),
    dragParent: null, pauseCursor: -1, modelType: 1, projectionOffsetX: 0, projectionOffsetY: 0,
    itemId: -1, itemCount: 0, itemCountMode: 2, itemAlternate: false, animationFrame: 0, animationCycle: 0, revision: 0, alive: true };
}

/** Session-local component instances. Cached definitions are never mutated. */
export class InterfaceState {
  private readonly groups = new Map<number, Map<number, WidgetInstance>>();
  private readonly pending = new Map<number, Promise<Map<number, WidgetInstance>>>();
  private epoch = 0;
  private width = 765; private height = 503;
  readonly attachments = new Map<number, number>();
  readonly attachmentTypes = new Map<number, number>();
  primary: WidgetInstance | null = null;
  secondary: WidgetInstance | null = null;
  top = -1;
  graphicsSprites: readonly number[] = [];
  graphicsRevision = 0;
  presentation: LayoutPresentation | null = null;
  /** A component CS2 cc_dragpickup asked to be grabbed (offset from its corner); the input cycle takes it. */
  dragPickup: { widget: WidgetInstance; x: number; y: number } | null = null;
  /** The static component with this packed id if its interface is loaded. */
  peek(id: number): WidgetInstance | null { return this.groups.get(id >>> 16)?.get(id & 65535) ?? null; }
  setPresentation(p: LayoutPresentation | null) { this.presentation = p; this.relayout(); }
  constructor(private readonly definitions: WidgetGroups) {}
  get generation() { return this.epoch; }
  all() { const out: WidgetInstance[] = []; for (const group of this.groups.values()) for (const widget of group.values()) out.push(widget); return out; }
  resize(width: number, height: number) {
    if (![width, height].every(n => Number.isInteger(n) && n >= 0 && n <= 65535)) throw new Error('Invalid interface viewport');
    this.width = width; this.height = height;
    this.relayout();
  }
  async load(group: number): Promise<Map<number, WidgetInstance>> {
    if (!Number.isInteger(group) || group < 0 || group > 65535) throw new Error('Invalid interface ID');
    const existing = this.groups.get(group); if (existing) return existing;
    let result = this.pending.get(group);
    if (!result) {
      const epoch = this.epoch;
      result = this.definitions.group(group).then(definitions => {
        if (epoch !== this.epoch) throw new Error('Interface load belongs to an obsolete session');
        const instances = new Map([...definitions].map(([file, definition]) => [file, instantiate(definition)]));
        this.groups.set(group, instances);
        try { this.relayout(); }
        catch (error) { this.groups.delete(group); for (const widget of instances.values()) this.invalidate(widget); throw error; }
        return instances;
      });
      this.pending.set(group, result);
      const cleanup = () => { if (this.pending.get(group) === result) this.pending.delete(group); };
      result.then(cleanup, cleanup);
    }
    return result;
  }
  async find(id: number, child = -1): Promise<WidgetInstance | null> {
    const widget = (await this.load(id >>> 16)).get(id & 65535);
    if (!widget?.alive) return null;
    return child === -1 ? widget : widget.children[child] ?? null;
  }
  async require(id: number): Promise<WidgetInstance> {
    const widget = await this.find(id);
    if (!widget) throw new Error(`Missing widget ${id >>> 16}:${id & 65535}`);
    return widget;
  }
  active(secondary: boolean): WidgetInstance {
    const widget = secondary ? this.secondary : this.primary;
    if (!widget?.alive) throw new Error('No live active widget');
    return widget;
  }
  select(widget: WidgetInstance, secondary: boolean) { if (secondary) this.secondary = widget; else this.primary = widget; }
  create(parent: WidgetInstance, type: number, child: number): WidgetInstance {
    if (!parent.alive || !Number.isInteger(child) || child < 0 || child >= 5000 || ![3, 4, 5, 6, 9].includes(type)) throw new Error('Invalid dynamic widget');
    if (child > 0 && !parent.children[child - 1]) throw new Error(`Gap at dynamic child ${child - 1}`);
    const definition = createWidgetDefinition(parent.id, type); definition.parent = parent.id;
    const widget = instantiate(definition, child);
    if (parent.children[child]) this.invalidate(parent.children[child]!);
    while (parent.children.length <= child) parent.children.push(null);
    parent.children[child] = widget; this.changed(parent); return widget;
  }
  remove(widget: WidgetInstance) {
    if (widget.childIndex === -1) throw new Error('Cannot delete a static widget');
    const owner = this.groups.get(widget.id >>> 16)?.get(widget.id & 65535);
    if (!owner || owner.children[widget.childIndex] !== widget) throw new Error('Dynamic widget no longer belongs to its owner');
    owner.children[widget.childIndex] = null; this.invalidate(widget); this.changed(owner);
  }
  clearChildren(owner: WidgetInstance) { for (const child of owner.children) if (child) this.invalidate(child); owner.children = []; this.changed(owner); }
  private invalidate(widget: WidgetInstance) {
    widget.alive = false;
    for (const child of widget.children) if (child) this.invalidate(child);
    if (this.primary === widget) this.primary = null;
    if (this.secondary === widget) this.secondary = null;
  }
  visible(widget: WidgetInstance): boolean {
    // every live widget, every tick: no allocations (a depth bound catches cycles; real chains are under 128, see layoutNow)
    let current: WidgetInstance | undefined = widget;
    for (let depth = 0; current; depth++) {
      if (!current.alive || current.hidden) return false;
      if (depth >= 1024) throw new Error('Cyclic widget visibility chain');
      const parentId: number = current.childIndex !== -1 ? current.id : current.parent;
      if (parentId !== -1) {
        current = this.groups.get(parentId >>> 16)?.get(parentId & 65535);
        if (!current) return false;
      } else {
        const group: number = current.id >>> 16;
        current = undefined;
        for (const [anchor, child] of this.attachments) if (child === group) { current = this.groups.get(anchor >>> 16)?.get(anchor & 65535); break; }
      }
    }
    return true;
  }
  unload(group: number) {
    const instances = this.groups.get(group);
    if (instances) for (const widget of instances.values()) this.invalidate(widget);
    this.groups.delete(group);
  }
  /** Moves a component to the end (drawn on top) or the start of its interface's draw order (ot.b / ot.d). */
  restack(widget: WidgetInstance, front: boolean) {
    const orders = [...(this.groups.get(widget.id >>> 16)?.values() ?? [])].map(drawOrder);
    widget.order = front ? Math.max(...orders) + 1 : Math.min(...orders) - 1; this.changed(widget);
  }
  changed(widget: WidgetInstance) { if (!widget.alive) throw new Error('Widget is no longer live'); widget.revision++; }
  /**
   * Re-lays out every live widget. While a script batch is open (see beginBatch) the work is deferred and coalesced into one
   * pass: scripts that build hundreds of components (cc_create + cc_setposition ...) used to relayout the whole tree per
   * command, O(n^2) with a Set allocation per widget. Readers of layout results call flushLayout() first.
   */
  relayout() {
    if (this.batchDepth > 0) { this.layoutDirty = true; return; }
    this.layoutDirty = false; this.layoutNow();
  }
  private batchDepth = 0; private layoutDirty = false; private layoutPass = 0;
  /** The caller will change more before anything can look: lay out at the next flush (NativeInterfaces.enqueue runs one when its queue
   * drains) instead of once per queued packet. A login's packet burst was ~900 whole-tree passes in one task. */
  deferLayout() { this.layoutDirty = true; }
  beginBatch() { this.batchDepth++; }
  endBatch() { if (--this.batchDepth === 0 && this.layoutDirty) { this.layoutDirty = false; this.layoutNow(); } }
  /** Bounds getters (cc/if_getx/y/width/height) inside a script batch: lays out just this widget and its hosts, as the client's
   * setters do per component (dj.a), instead of the whole tree per call. The deferred full pass still runs at batch end. */
  layoutChain(widget: WidgetInstance, depth = 0) {
    if (!this.layoutDirty) return;
    if (depth >= 128) throw new Error('Cyclic or excessive widget parent chain');
    const parentId = widget.childIndex !== -1 ? widget.id : widget.parent; // dynamic children keep their owner's packed ID
    let host = parentId !== -1 ? this.groups.get(parentId >>> 16)?.get(parentId & 65535) : undefined;
    if (!host && parentId === -1) for (const [anchor, group] of this.attachments) if (group === widget.id >>> 16) { host = this.groups.get(anchor >>> 16)?.get(anchor & 65535); break; }
    if (host) this.layoutChain(host, depth + 1);
    const pw = host ? host.scrollWidth || host.layout.width : this.width, ph = host ? host.scrollHeight || host.layout.height : this.height;
    widget.layout = layoutWidget(widget, pw, ph, widget.layout);
    this.presentation?.adjust(widget, pw, ph);
  }
  /** Applies a deferred relayout now (cheap when nothing is pending). */
  flushLayout() { if (this.layoutDirty) { this.layoutDirty = false; this.layoutNow(); } }
  private layoutNow() {
    const pass = ++this.layoutPass, stack: WidgetInstance[] = [];
    const update = (widget: WidgetInstance, dynamicParent?: WidgetInstance) => {
      if (widget.layoutPass === pass) return;
      if (stack.includes(widget) || stack.length >= 128) throw new Error('Cyclic or excessive widget parent chain');
      stack.push(widget);
      const parent = dynamicParent ?? (widget.parent !== -1 ? this.groups.get(widget.parent >>> 16)?.get(widget.parent & 65535) : undefined);
      let host = parent;
      if (!host) for (const [anchor, group] of this.attachments) if (group === widget.id >>> 16) { host = this.groups.get(anchor >>> 16)?.get(anchor & 65535); break; }
      if (host) update(host);
      const pw = host ? host.scrollWidth || host.layout.width : this.width, ph = host ? host.scrollHeight || host.layout.height : this.height;
      widget.layout = layoutWidget(widget, pw, ph, widget.layout);
      this.presentation?.adjust(widget, pw, ph);
      widget.scrollX = Math.max(0, Math.min(widget.scrollX, widget.scrollWidth - widget.layout.width));
      widget.scrollY = Math.max(0, Math.min(widget.scrollY, widget.scrollHeight - widget.layout.height));
      stack.pop(); widget.layoutPass = pass;
      for (const child of widget.children) if (child) update(child, widget);
    };
    for (const group of this.groups.values()) for (const widget of group.values()) update(widget);
  }
  reset() {
    this.epoch++;
    for (const widget of this.all()) this.invalidate(widget);
    this.groups.clear(); this.pending.clear(); this.attachments.clear(); this.attachmentTypes.clear(); this.primary = this.secondary = null; this.top = -1; this.dragPickup = null; this.graphicsSprites = []; this.graphicsRevision++;
  }
}
