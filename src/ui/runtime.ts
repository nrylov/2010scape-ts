/*
 * Ported from 2010scape-client src/interfaces/runtime.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import { Reader } from './binary';
import { ServerOp } from './protocol';
import { ItemModels } from './items';
import { ScriptRepository, type ScriptCache } from './script';
import { WidgetRepository } from './widget';
import { InterfaceState, type WidgetInstance } from './state';
import { WidgetCommands } from './widget-commands';
import { ClientScriptVm, type ScriptInvocation, type ScriptResult, type ScriptStacks } from './vm';
import { InterfaceConfigs, extractVarbit, replaceVarbit } from './config';
import { InterfaceQueries, type InterfaceGameQueries } from './queries';
import { decodeScriptPacket, widgetInvocation, type WidgetEventContext } from './events';
import { PORTRAIT_SCRIPT } from '../media/portrait';
import { executeMath } from './math';
import { executeStrings } from './strings';
import { ViewportCommands } from './viewport';
import { InterfaceItems } from './item-queries';
import { InterfaceAssets } from './assets';
import { measureText, wrapText } from './font';
import { UiPreloader } from './preload';
import { UI_MISC_OPS } from '../game/handlers/misc';
import { applyExtraUiPacket } from './packetExtras';

const PACKETS = new Set<number>([ServerOp.IfOpenTop,ServerOp.IfOpenSub,ServerOp.IfCloseSub,ServerOp.IfSetText,ServerOp.IfSetHide,ServerOp.IfSetColour,ServerOp.IfSetModel,ServerOp.IfSetNpcHead,ServerOp.IfSetPlayerHead,ServerOp.IfSetAnim,ServerOp.IfSetItem,ServerOp.IfSetEvents,ServerOp.IfSetPosition,ServerOp.RunClientScript,
  ServerOp.VarpSmall,ServerOp.VarpLarge,ServerOp.VarbitSmall,ServerOp.VarbitLarge,ServerOp.VarcSmall,ServerOp.VarcLarge,ServerOp.VarcStrSmall,ServerOp.VarcStrLarge,ServerOp.UpdateInvFull,ServerOp.UpdateInvPartial,ServerOp.Skill,ServerOp.RunEnergy,ServerOp.Weight,ServerOp.GrandExchangeSlot,...UI_MISC_OPS]);
const sentinel = (value: number) => value === 65535 ? -1 : value;
export interface NativeInterfaceOptions {
  game: InterfaceGameQueries;
  female(): boolean;
  onChange?(): void;
  onError?(error: unknown): void;
  /** Host-provided commands (audio, chat, client settings...), consulted after the built-in command families. */
  extended?(opcode: number, secondary: boolean, stack: ScriptStacks): boolean | Promise<boolean>;
  /** The server's photo booth asked for the player's picture. */
  portrait?(token: string): void;
}

/** Ordered native interface lifecycle and script events shared by desktop and phone hosts.
 * It does not own a second login, fabricate inventories, or send automatic gameplay actions.
 */
/** Listener commands with transmit cursors, in the order their hooks queue. */
const TRANSMIT_COMMANDS = [1407,1414,1415,1422,1425,1428,1429,1418,1420,1421] as const;

export class NativeInterfaces {
  readonly state: InterfaceState;
  readonly configs: InterfaceConfigs;
  readonly assets: InterfaceAssets;
  readonly varps = new Map<number,number>();
  readonly varcs = new Map<number,number>();
  readonly varcStrings = new Map<number,string | null>();
  readonly commands: WidgetCommands;
  readonly viewport: ViewportCommands;
  private readonly vm: ClientScriptVm;
  /** Fetches the groups of an interface in parallel as soon as its open packet arrives, ahead of the serial packet queue. */
  readonly preloader: UiPreloader;
  private readonly extended: (opcode: number, secondary: boolean, stack: ScriptStacks) => boolean | Promise<boolean>;
  private readonly controller = new AbortController();
  private chain: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private closed = false;
  private tickPending = false;
  private depth = 0;
  /** Per-command log of changed var/inventory/stat ids with a per-widget cursor, so a widget that was hidden or not yet loaded
   * catches up when it becomes visible (the original client keeps per-widget transmit counters the same way). */
  private readonly changes = new Map<number,{base:number;ids:number[]}>();
  private readonly cursors = new WeakMap<WidgetInstance,Map<number,number>>();
  private readonly masks = new Map<number,{from:number;to:number;settings:number}[]>();
  private readonly eventParams = new Map<number,{from:number;to:number;value:number}[]>();
  verification = 0;
  constructor(cache: ScriptCache, private readonly options: NativeInterfaceOptions) {
    const widgets = new WidgetRepository(cache);
    this.state = new InterfaceState(widgets); this.configs = new InterfaceConfigs(cache); this.assets = new InterfaceAssets(cache); this.viewport = new ViewportCommands(this.state);
    const scripts = new ScriptRepository(cache); this.preloader = new UiPreloader(cache,widgets,scripts);
    const itemQueries = new InterfaceItems(cache,() => options.game.members()), items = new ItemModels(cache), queries = new InterfaceQueries(this.configs,options.game);
    this.commands = new WidgetCommands(this.state,{item:id => items.definition(id),settings:widget => this.settings(widget),resizeEvent:widget => {
      const depth = this.depth + 1;
      if (depth > 10) throw new Error('Native resize event depth exceeded');
      void this.enqueue(() => this.hook(widget,1427,{},depth)).catch(() => {});
    }});
    this.vm = new ClientScriptVm(id => scripts.load(id), {
      getVarp:id => this.varps.get(id) ?? 0,
      // Script varp/varbit writes (ops 2/27 -> ia.b) only arm the 500 ms client-value timer; onVarTransmit (ufa.sb / jk.i) advances
      // only for server-set varps (ia.a reports nodes carrying the server flag). Marking them re-ran the quest list 2169 next tick.
      setVarp:(id,value) => { this.varps.set(id,value | 0); },
      getVarbit:async id => { const d = await this.configs.varbit(id); return extractVarbit(d,this.varps.get(d.varp) ?? 0); },
      setVarbit:(id,value) => this.varbit(id,value,false),
      // Original ld/cr: qd.i is filled with -1 (every varc, again for non-persistent ones on world entry), never 0 -- 905's unused
      // product slots (varcs 120/185/87/90) rely on -1 to hide.
      getVarc:id => this.varcs.get(id) ?? -1,
      // Script writes (opcodes 43/48: qd.i[id] = v / bv.n[id] = s, then only the persistence marker qt.b / gb.a) never advance the
      // varc transmit counters mm.d / af.a: those move only for server VARC packets (uba). Marking them here re-ran every
      // onVarcTransmit listener next tick, and listeners that use a varc as a loop variable (quest list 2169, varc 699) rebuilt forever.
      setVarc:(id,value) => { this.varcs.set(id,value | 0); },
      getVarcString:id => this.varcStrings.get(id) ?? null,
      setVarcString:(id,value) => { this.varcStrings.set(id,value); },
    },this.extended = (opcode,secondary,stack) => {
      if (executeMath(opcode,stack) || executeStrings(opcode,secondary,stack,options) || this.viewport.execute(opcode,secondary,stack)) return true;
      return this.dispatch(opcode,secondary,stack);
    });
    const families: ((opcode: number, secondary: boolean, stack: ScriptStacks) => boolean | Promise<boolean>)[] = [
      (opcode,secondary,stack) => this.fontQuery(opcode,stack),
      (opcode,secondary,stack) => this.commands.execute(opcode,secondary,stack),
      (opcode,secondary,stack) => queries.execute(opcode,secondary,stack),
      (opcode,secondary,stack) => itemQueries.execute(opcode,secondary,stack),
      (opcode,secondary,stack) => options.extended?.(opcode,secondary,stack) ?? false,
    ];
    /** Families accept by opcode alone, so the one that took an opcode is asked first next time (skips up to four awaited misses). */
    const owner = new Map<number,number>();
    this.dispatch = async (opcode,secondary,stack) => {
      const known = owner.get(opcode);
      if (known !== undefined && await families[known](opcode,secondary,stack)) return true;
      for (let i = 0; i < families.length; i++) if (i !== known && await families[i](opcode,secondary,stack)) { owner.set(opcode,i); return true; }
      return false;
    };
  }
  private readonly dispatch: (opcode: number, secondary: boolean, stack: ScriptStacks) => Promise<boolean>;
  private async fontQuery(opcode: number, stack: ScriptStacks): Promise<boolean> {
      if ([4108,4109,4125].includes(opcode)) {
        const id = stack.popInt(), width = opcode === 4125 ? 0 : stack.popInt(), text = stack.popString();
        if (text === null) throw new Error('Null native font text');
        const font = (await this.assets.font(id)).metrics;
        // inline <img=n> chat icons come from sprite group 'name_icons' (archive 8 group 1455); advance = sprite width (gda.java A())
        const icons = text.includes('<img=') ? await this.assets.sprite(1455).catch(() => null) : null;
        const imageWidth = (n: number) => icons && n >= 0 && n < icons.frames.length ? icons.width : 0;
        stack.pushInt(opcode === 4125 ? measureText(font,text,imageWidth) : opcode === 4108 ? wrapText(font,text,width,imageWidth).length : Math.max(0,...wrapText(font,text,width,imageWidth).map(line => measureText(font,line,imageWidth)))); return true;
      }
      return false;
  }
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Native interfaces are closed'));
    if (this.pending >= 2048) return Promise.reject(new Error('Native interface event queue exceeded'));
    this.pending++;
    const result = this.chain.then(async () => {
      this.controller.signal.throwIfAborted();
      try { return await operation(); }
      finally { if (this.pending === 1) this.state.flushLayout(); } // the last queued event leaves a clean layout
    });
    this.chain = result.catch(error => { this.options.onError?.(error); }).finally(() => { this.pending--; });
    return result;
  }
  /** Layout after a queued event; left to the drain flush in enqueue() while more events are waiting. */
  private relayout() { if (this.pending > 1) this.state.deferLayout(); else this.state.relayout(); }
  /** True when no interface event is queued or running and every opened group has run its onLoad. Hosts present frames only
   * then: the original client runs a script to completion inside one cycle, so a half-built component tree (cc_deleteall
   * followed by cc_create...) or a group whose onLoad has not run yet is never drawn. */
  get settled() { return this.pending === 0 && this.pendingLoads.length === 0; }
  async idle() { while (this.pending) { const current = this.chain; await current; if (this.chain === current) break; } }
  private variable(map: Map<number,number>, command: number, id: number, value: number) {
    if ((map.get(id) ?? 0) === value) return;
    map.set(id,value | 0); this.mark(command,id);
  }
  private async varbit(id: number, value: number, server = true) {
    const d = await this.configs.varbit(id);
    this.controller.signal.throwIfAborted();
    const packed = replaceVarbit(d,this.varps.get(d.varp) ?? 0,value);
    if (server) this.variable(this.varps,1407,d.varp,packed); else this.varps.set(d.varp,packed | 0);
  }
  private mark(command: number, id: number) {
    let log = this.changes.get(command); if (!log) this.changes.set(command,log = {base:0,ids:[]});
    log.ids.push(id);
    if (log.ids.length > 512) { log.ids.splice(0,256); log.base += 256; }
  }
  private async run(invocation: ScriptInvocation, depth = 0): Promise<ScriptResult> {
    this.depth = depth;
    this.state.beginBatch(); // coalesce the script's relayout calls into one pass (see InterfaceState.relayout)
    try { return await this.vm.run({instructionLimit:1_000_000,...invocation,signal:this.controller.signal}); }
    finally { this.state.endBatch(); }
  }
  script(invocation: ScriptInvocation) { return this.enqueue(() => this.run(invocation)); }
  private async hook(widget: WidgetInstance, command: number, event: Partial<WidgetEventContext> = {}, depth = 0) {
    await this.invoke(widget,widget.listeners.get(command),event,depth);
  }
  private async invoke(widget: WidgetInstance, hook: ReturnType<WidgetInstance['listeners']['get']>, event: Partial<WidgetEventContext> = {}, depth = 0) {
    if (!widget.alive || !hook || hook[0] === -1) return;
    const invocation = widgetInvocation(hook,{mouseX:0,mouseY:0,operation:0,source:{id:widget.id,child:widget.childIndex},target:null,keyCode:0,keyChar:0,opBase:widget.opBase,...event});
    this.state.primary = this.state.secondary = widget;
    await this.run(invocation,depth);
  }
  event(widget: WidgetInstance, command: number, event: Partial<WidgetEventContext> = {}) { return this.enqueue(() => this.hook(widget,command,event)); }
  settings(widget: WidgetInstance): number {
    const masks = this.masks.get(widget.id);
    if (masks) for (let i = masks.length - 1; i >= 0; i--) if (widget.childIndex >= masks[i].from && widget.childIndex <= masks[i].to) return masks[i].settings;
    return widget.settings;
  }
  private pendingLoads: number[] = [];
  /** A server IF_OPENSUB / IF_CLOSESUB happened: the onSubChange hooks (1424) of the top interface run next tick (client qj.a / ge.a -> iu.a(1, top, 2) -> as.a, only when the change is not script-driven). */
  private subChanged = false;
  /** True while freshly opened interface groups still wait for their onLoad scripts. */
  get hasPendingLoads() { return this.pendingLoads.length > 0; }
  /** Interface groups are instantiated at once, but their onLoad scripts run on the next tick, after the rest of the
   * server's packet batch (varcs/varps sent right after the frame opens) has been applied, as the original client does. */
  private async loaded(group: number) {
    await this.state.load(group);
    this.pendingLoads.push(group);
    this.relayout(); this.options.onChange?.();
  }
  /** Server IF_OPENTOP / IF_OPENSUB: qj.a -> ot.c(group) runs every onLoad of the group at once, inside the packet handler (later
   * packets of the batch then reach the group's transmit listeners). Only script-driven opens (3111, qj.a(true)) differ. */
  private async loadedNow(group: number) {
    await this.state.load(group);
    this.relayout();
    for (const widget of this.state.all().filter(widget => widget.id >>> 16 === group)) await this.hook(widget,0);
    this.options.onChange?.();
  }
  private async runLoads() {
    while (this.pendingLoads.length) {
      const group = this.pendingLoads.shift()!;
      const widgets = this.state.all().filter(widget => widget.id >>> 16 === group);
      for (const widget of widgets) await this.hook(widget,0);
    }
  }
  private descendants(widget: WidgetInstance): WidgetInstance[] {
    return [widget,...widget.children.flatMap(child => child ? this.descendants(child) : [])];
  }
  private liveWidgets() {
    const groups = new Set([this.state.top,...this.state.attachments.values()]);
    const out: WidgetInstance[] = [], add = (widget: WidgetInstance) => { out.push(widget); for (const child of widget.children) if (child) add(child); };
    for (const widget of this.state.all()) if (groups.has(widget.id >>> 16)) add(widget);
    return out;
  }
  private async closeGroup(group: number) {
    const widgets = this.state.all().filter(widget => widget.id >>> 16 === group);
    for (const widget of widgets.flatMap(widget => this.descendants(widget))) await this.hook(widget,1423);
    for (const [parent,child] of this.state.attachments) if (parent >>> 16 === group) { this.state.attachments.delete(parent); this.state.attachmentTypes.delete(parent); await this.closeGroup(child); }
    this.state.unload(group);
    for (const id of this.masks.keys()) if (id >>> 16 === group) this.masks.delete(id);
  }
  /** onClose hooks of groups closed from inside a running script (3111/3112): the VM is not re-entrant, so they run next tick. */
  private deferredClose: WidgetInstance[] = [];
  private closeGroupDeferred(group: number) {
    const widgets = this.state.all().filter(widget => widget.id >>> 16 === group);
    this.deferredClose.push(...widgets.flatMap(widget => this.descendants(widget)));
    for (const [parent,child] of this.state.attachments) if (parent >>> 16 === group) { this.state.attachments.delete(parent); this.state.attachmentTypes.delete(parent); this.closeGroupDeferred(child); }
    this.state.unload(group);
    for (const id of this.masks.keys()) if (id >>> 16 === group) this.masks.delete(id);
  }
  /** Client-side interface open (clientscript 3111): like IF_OPENSUB but issued by a script, so it runs inside it. */
  async openSubInline(parent: number, group: number, type: number) {
    await this.state.require(parent);
    const old = this.state.attachments.get(parent);
    if (old === group) return;
    if (old !== undefined) this.closeGroupDeferred(old);
    this.state.attachments.set(parent, group); this.state.attachmentTypes.set(parent, type);
    await this.loaded(group);
  }
  /** Client-side interface close (clientscript 3112). */
  async closeSubInline(parent: number) {
    const old = this.state.attachments.get(parent);
    if (old === undefined) return;
    this.state.attachments.delete(parent); this.state.attachmentTypes.delete(parent);
    this.closeGroupDeferred(old);
    this.relayout(); this.options.onChange?.();
  }
  /** Key event for every live widget with an onKey listener (1419): `keyCode` for key presses, `keyChar` for typed characters. */
  keyEvent(keyCode: number, keyChar: number) {
    return this.enqueue(async () => {
      for (const widget of this.liveWidgets()) if (widget.listeners.get(1419)) await this.hook(widget,1419,{keyCode,keyChar});
    });
  }
  /** Opens a top-level interface locally (the login screen runs before any server packet exists). */
  async openTopInline(group: number) {
    if (this.state.top !== -1) await this.closeGroup(this.state.top);
    this.state.attachments.clear(); this.state.attachmentTypes.clear(); this.state.top = group; await this.loaded(group);
  }
  /** Used by the host after a viewport/layout-mode change; resize listeners are queued, never re-enter the VM. */
  resize(width: number, height: number) {
    return this.enqueue(async () => {
      this.state.flushLayout();
      const before = new Map(this.liveWidgets().map(widget => [widget,[widget.layout.width,widget.layout.height]]));
      this.state.resize(width,height);
      for (const [widget,size] of before) if (widget.layout.width !== size[0] || widget.layout.height !== size[1]) await this.hook(widget,1427,{},1);
      this.options.onChange?.();
    });
  }
  tick() {
    if (this.closed || this.tickPending) return Promise.resolve();
    this.tickPending = true;
    return this.enqueue(async () => {
      await this.runLoads();
      if (this.subChanged) {
        this.subChanged = false;
        for (const widget of this.state.all().filter(w => w.id >>> 16 === this.state.top).flatMap(w => this.descendants(w))) await this.hook(widget,1424);
      }
      while (this.deferredClose.length) { const widget = this.deferredClose.shift()!; await this.hook(widget,1423); }
      // The original queues every widget's hooks first (client.java component loop), with the arguments of that moment, then runs all
      // timers (cea.c) before any transmit hook (uba.u). A transmit script that removes a timer (968 ending the level-up flash) thus
      // still lets the already queued run (969) restore the widget.
      const timers: [WidgetInstance, NonNullable<ReturnType<WidgetInstance['listeners']['get']>>][] = [];
      const transmits: [WidgetInstance, number][] = [];
      for (const widget of this.liveWidgets()) {
        if (!widget.listeners.size || !this.state.visible(widget)) continue;
        const timer = widget.listeners.get(1408);
        if (timer) timers.push([widget,timer]);
        let cursors = this.cursors.get(widget); if (!cursors) this.cursors.set(widget,cursors = new Map());
        for (const command of TRANSMIT_COMMANDS) {
          if (!widget.listeners.get(command)) continue;
          const log = this.changes.get(command) ?? {base:0,ids:[]}, end = log.base + log.ids.length, cursor = cursors.get(command);
          const triggers = widget.listenerTriggers.get(command);
          let fire = cursor === undefined || cursor < log.base || end - cursor > 32;
          if (!fire && cursor !== undefined && cursor < end) fire = !triggers || log.ids.slice(cursor - log.base).some(id => triggers.includes(id));
          cursors.set(command,end);
          if (fire) transmits.push([widget,command]);
        }
      }
      for (const [widget,timer] of timers) await this.invoke(widget,timer);
      for (const [widget,command] of transmits) await this.hook(widget,command);
      this.relayout(); this.options.onChange?.();
    }).finally(() => { this.tickPending = false; });
  }
  /** Static support probe (rs623 audit): true when some command family accepts the opcode. Runs on a dummy stack. */
  async supports(opcode: number): Promise<boolean> {
    const stack: ScriptStacks = { popInt: () => 0, pushInt: () => {}, popString: () => '', pushString: () => {} };
    try { return await this.extended(opcode, false, stack); } catch { return true; }
  }
  /** A chat message arrived: widgets with an onChatTransmit (1418) hook run on the next tick. */
  markChat() { this.mark(1418,0); }
  /** W13: friend list (nca.e, hook 1420) or clan channel (cr.h, hook 1421) or a misc value (ku.g, hook 1422) changed: widgets with those transmit hooks run on the next tick. */
  markTransmit(command: 1420 | 1421 | 1422) { this.mark(command,0); }
  handles(opcode: number) { return PACKETS.has(opcode); }
  packet(opcode: number, bytes: Uint8Array): Promise<boolean> {
    if (!this.handles(opcode)) return Promise.resolve(false);
    const body = bytes.slice();
    if (opcode === ServerOp.IfOpenSub) void this.preloader.open(new Reader(body).le16());
    else if (opcode === ServerOp.IfOpenTop) { const r = new Reader(body); r.sub8(); void this.preloader.open(r.add16()); }
    return this.enqueue(async () => {
      const r = new Reader(body), counter = (value: number) => { this.verification = value + 1 & 65535; };
      switch (opcode) {
        case ServerOp.IfOpenTop: {
          r.sub8(); const group = r.add16(); counter(r.add16());
          if (this.state.top !== -1) await this.closeGroup(this.state.top);
          this.state.attachments.clear(); this.state.attachmentTypes.clear(); this.state.top = group; await this.loadedNow(group); break;
        }
        case ServerOp.IfOpenSub: {
          const group = r.le16(), type = r.sub8(); counter(r.le16()); const parent = r.middle32();
          await this.state.require(parent);
          const old = this.state.attachments.get(parent); if (old !== undefined) await this.closeGroup(old);
          this.state.attachments.set(parent,group); this.state.attachmentTypes.set(parent,type); await this.loadedNow(group); this.subChanged = true; break;
        }
        case ServerOp.IfCloseSub: { this.subChanged = true; counter(r.u16()); const parent = r.i32(), old = this.state.attachments.get(parent); this.state.attachments.delete(parent); this.state.attachmentTypes.delete(parent); if (old !== undefined) await this.closeGroup(old); break; }
        case ServerOp.RunClientScript: { const packet = decodeScriptPacket(body); counter(packet.verification);
          if (packet.invocation.script === PORTRAIT_SCRIPT) this.options.portrait?.(packet.invocation.strings?.[0] ?? '');
          else await this.run(packet.invocation);
          r.take(r.remaining); break; }
        // W14: signed add16 x, u16 counter, inverse32 id, signed le16 y: absolute offsets, both alignment modes reset (deferred state 11)
        case ServerOp.IfSetPosition: { const x = r.add16() << 16 >> 16, c = r.u16(), id = r.inverse32(), y = r.le16() << 16 >> 16; counter(c); const widget = await this.state.require(id); Object.assign(widget,{rawX:x,rawY:y,xMode:0,yMode:0}); this.state.changed(widget); break; }
        case ServerOp.IfSetEvents: {
          const id = r.inverse32(), settings = r.i32(), from = sentinel(r.add16()); counter(r.addLe16()); const to = sentinel(r.add16());
          if (from > to) throw new Error('Invalid native widget event range');
          const ranges: {from:number;to:number;settings:number}[] = [];
          for (const old of this.masks.get(id) ?? []) {
            if (old.to < from || old.from > to) ranges.push(old);
            else {
              if (old.from < from) ranges.push({...old,to:from - 1});
              if (old.to > to) ranges.push({...old,from:to + 1});
            }
          }
          ranges.push({from,to,settings}); ranges.sort((a,b) => a.from - b.from);
          const merged: typeof ranges = [];
          for (const range of ranges) {
            const previous = merged.at(-1);
            if (previous && previous.to + 1 === range.from && previous.settings === range.settings) previous.to = range.to;
            else merged.push(range);
          }
          if (merged.length > 1024) throw new Error('Native widget event range limit exceeded');
          this.masks.set(id,merged); break;
        }
        case ServerOp.IfSetText: { const widget = await this.state.require(r.inverse32()); widget.text = r.text(); counter(r.addLe16()); this.state.changed(widget); break; }
        case ServerOp.IfSetHide: { const widget = await this.state.require(r.i32()); counter(r.addLe16()); widget.hidden = r.sub8() === 1; this.state.changed(widget); break; }
        case ServerOp.IfSetColour: { const rgb = r.le16(); counter(r.le16()); const widget = await this.state.require(r.inverse32()); widget.colour = (rgb >>> 10 & 31) << 19 | (rgb >>> 5 & 31) << 11 | (rgb & 31) << 3; this.state.changed(widget); break; }
        case ServerOp.IfSetModel: { const model = sentinel(r.add16()); counter(r.le16()); const widget = await this.state.require(r.le32()); widget.modelType = 1; widget.model = model; this.state.changed(widget); break; }
        case ServerOp.IfSetNpcHead: { const id = r.middle32(); counter(r.le16()); const widget = await this.state.require(id); widget.modelType = 2; widget.model = sentinel(r.addLe16()); this.state.changed(widget); break; }
        case ServerOp.IfSetPlayerHead: { const id = r.i32(); counter(r.le16()); const widget = await this.state.require(id); widget.modelType = 3; widget.model = -1; this.state.changed(widget); break; }
        case ServerOp.IfSetAnim: { counter(r.add16()); const animation = sentinel(r.le16()), widget = await this.state.require(r.inverse32()); if (widget.animation !== animation) {widget.animation = animation; widget.animationFrame = widget.animationCycle = 0;} this.state.changed(widget); break; }
        case ServerOp.IfSetItem: {
          const id = r.inverse32(), amount = r.inverse32(); counter(r.u16()); const item = sentinel(r.addLe16());
          const ints = [item,amount,id];
          await this.commands.execute(2200,false,{popInt:() => {if (!ints.length) throw new Error('Item packet stack underflow'); return ints.pop()!;},pushInt:() => {throw new Error('Unexpected item packet result');},popString:() => {throw new Error('Unexpected item packet string');},pushString:() => {throw new Error('Unexpected item packet string result');}}); break;
        }
        case ServerOp.VarpSmall: { const value = r.sub8() << 24 >> 24; this.variable(this.varps,1407,r.le16(),value); break; }
        case ServerOp.VarpLarge: { const id = r.u16(); this.variable(this.varps,1407,id,r.le32()); break; }
        case ServerOp.VarbitSmall: { const value = r.u8(); await this.varbit(r.addLe16(),value); break; }
        case ServerOp.VarbitLarge: { const id = r.add16(); await this.varbit(id,r.le32()); break; }
        case ServerOp.VarcSmall: { const value = r.neg8() << 24 >> 24, id = r.add16(); counter(r.u16()); this.varcs.set(id,value); this.mark(1428,id); break; }
        case ServerOp.VarcLarge: { counter(r.add16()); const value = r.middle32(); const id = r.u16(); this.varcs.set(id,value); this.mark(1428,id); break; }
        case ServerOp.VarcStrSmall: { const id = r.le16(); counter(r.le16()); this.varcStrings.set(id,r.text()); this.mark(1429,id); break; }
        case ServerOp.VarcStrLarge: { const id = r.u16(); this.varcStrings.set(id,r.text()); counter(r.addLe16()); this.mark(1429,id); break; }
        case ServerOp.UpdateInvFull: case ServerOp.UpdateInvPartial: { this.mark(1414,r.u16()); r.take(r.remaining); break; }
        case ServerOp.Skill: { this.mark(1415,r.u8()); r.take(r.remaining); break; }
        // run energy and weight are the client's "misc" stat changes: widgets with an onMiscTransmit (1422) hook re-run (settings run-energy %, orbs)
        case ServerOp.RunEnergy: case ServerOp.Weight: { this.mark(1422,0); r.take(r.remaining); break; }
        // the offer itself is kept by ClientWorld; widgets with an onStockTransmit (1425) hook re-read it
        case ServerOp.GrandExchangeSlot: { this.mark(1425,0); r.take(r.remaining); break; }
        default: await applyExtraUiPacket({ state: this.state, closeGroup: group => this.closeGroup(group), counter, eventParams: this.eventParams }, opcode, body); r.take(r.remaining); break;
      }
      if (r.remaining) throw new Error(`Native interface packet ${opcode} has ${r.remaining} trailing bytes`);
      this.relayout(); this.options.onChange?.(); return true;
    });
  }
  close() { if (this.closed) return; this.closed = true; this.controller.abort(new Error('Native interface session closed')); this.state.reset(); this.masks.clear(); this.changes.clear(); }
}
