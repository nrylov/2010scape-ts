import { ServerOp } from '../game/shared/protocol.ts';
import type { ActorRef, ChatKind, GroundItemView, ItemStack, LocView, NpcView, PlayerView, PluginEventName, PluginEvents } from './api.ts';
import { groundView, locView, npcView, playerView, skillName, walkWidgets, widgetView, type HostServices, type WidgetLike } from './world-api.ts';

export interface EventSink { emit<K extends PluginEventName>(event: K, payload: PluginEvents[K]): void; hasListeners(event: PluginEventName): boolean }
const eq = (a: ItemStack | null | undefined, b: ItemStack | null | undefined) => (a?.id ?? -1) === (b?.id ?? -1) && (a?.amount ?? 0) === (b?.amount ?? 0);
const MAX_WIDGET_EVENTS = 200;

/** Turns server packets and client callbacks into plugin events by diffing the client world after each packet.
 *  Baselines are kept up to date even with no listener, so a plugin that subscribes later only sees later changes. */
export class WorldObserver {
  private tickNo = 0;
  private levels: number[] = []; private xp: number[] = [];
  private readonly inv = new Map<number, (ItemStack | null)[]>();
  private readonly npcs = new Map<number, { view: NpcView; anim: number }>();
  private readonly players = new Map<number, { view: PlayerView; anim: number }>();
  private selfAnim = -1;
  private ground = new Map<string, GroundItemView>(); private groundRev = -1;
  private messages = 0;
  private readonly vars = new Map<string, number>();
  private readonly widgetRev = new WeakMap<object, number>(); private widgetsSeen = false;

  constructor(private readonly sink: EventSink, private readonly services: () => HostServices) {}

  /** Call after the world applied the packet. */
  packet(op: number, body: Uint8Array) {
    const s = this.services(), w = s.world; if (!w) return;
    switch (op) {
      case ServerOp.Skill: this.skill(w, body[0]); break;
      case ServerOp.UpdateInvFull: case ServerOp.UpdateInvPartial: this.inventory(w, (body[0] << 8) | body[1]); break;
      case ServerOp.Message: this.chatLines(w); break;
      case ServerOp.NpcInfo: this.actorsNpc(s); break;
      case ServerOp.PlayerInfo: this.actorsPlayer(s); this.groundItems(s); this.tick(s); break;
      default: if (op === ServerOp.GroundItemAdd || op === ServerOp.GroundItemRemove || op === ServerOp.GroundItemUpdate) this.groundItems(s);
    }
  }
  /** Skill packet (u8 skill first): the first packet seen for a skill (the login burst) only sets the baseline, so login XP is never "gained". */
  private skill(w: NonNullable<HostServices['world']>, i: number) {
    const level = w.levels[i], xp = w.xp[i], pl = this.levels[i] ?? level, px = this.xp[i] ?? xp;
    this.levels[i] = level; this.xp[i] = xp;
    if (level !== pl || xp !== px) this.sink.emit('skill', { skill: i, name: skillName(i), level, prevLevel: pl, xp, prevXp: px, gained: xp - px });
  }
  private inventory(w: NonNullable<HostServices['world']>, key: number) {
    const now = w.inventories.get(key) ?? [], before = this.inv.get(key) ?? [], n = Math.max(now.length, before.length);
    const copy: (ItemStack | null)[] = [];
    for (let i = 0; i < n; i++) {
      const a = before[i] ?? null, b = now[i] ? { id: now[i]!.id, amount: now[i]!.amount } : null;
      copy[i] = b;
      if (!eq(a, b)) this.sink.emit('inventory', { key, slot: i, before: a, after: b });
    }
    this.inv.set(key, copy);
  }
  private chatLines(w: NonNullable<HostServices['world']>) {
    const list = w.messages ?? [];
    for (; this.messages < list.length; this.messages++) { const m = list[this.messages]; this.sink.emit('chat', { type: m.type, kind: chatKind(m.type), text: m.text, from: m.from }); }
  }
  /** Public chat (opcode 61) is decoded by the game view; it reports lines here. */
  publicChat(from: string, text: string) { this.sink.emit('chat', { type: 2, kind: 'public', text, from }); }

  private actorsNpc(s: HostServices) {
    const w = s.world!, seen = new Set<number>();
    for (const n of w.npcs.values()) {
      seen.add(n.index); const view = npcView(s, n), anim = n.animation?.version ?? -1, old = this.npcs.get(n.index);
      this.npcs.set(n.index, { view, anim });
      if (!old) this.sink.emit('npcSpawn', { npc: view });
      else if (anim !== old.anim && n.animation) this.sink.emit('animation', { actor: ref('npc', n.index, false), animation: n.animation.id });
    }
    for (const [i, o] of this.npcs) if (!seen.has(i)) { this.npcs.delete(i); this.sink.emit('npcDespawn', { npc: o.view }); }
  }
  private actorsPlayer(s: HostServices) {
    const w = s.world!, seen = new Set<number>();
    for (const p of w.players.values()) {
      if (p.index === w.index) continue;
      seen.add(p.index); const view = playerView(s, p), anim = p.animation?.version ?? -1, old = this.players.get(p.index);
      this.players.set(p.index, { view, anim });
      if (!old) this.sink.emit('playerSpawn', { player: view });
      else if (anim !== old.anim && p.animation) this.sink.emit('animation', { actor: ref('player', p.index, false), animation: p.animation.id });
    }
    for (const [i, o] of this.players) if (!seen.has(i)) { this.players.delete(i); this.sink.emit('playerDespawn', { player: o.view }); }
    const a = w.playerAnimation; if (a && a.version !== this.selfAnim) { this.selfAnim = a.version; this.sink.emit('animation', { actor: ref('player', w.index, true), animation: a.id }); }
  }
  private groundItems(s: HostServices) {
    const w = s.world!, rev = (w as unknown as { groundRev?: number }).groundRev ?? w.groundItems.length;
    if (rev === this.groundRev) return; this.groundRev = rev;
    const now = new Map<string, GroundItemView>(), counts = new Map<string, number>();
    for (const g of w.groundItems) { const base = `${g.x},${g.y},${g.plane},${g.id}`, n = counts.get(base) ?? 0; counts.set(base, n + 1); now.set(`${base}#${n}`, groundView(s, g)); }
    for (const [k, v] of now) { const o = this.ground.get(k); if (!o || o.amount !== v.amount) { if (o) this.sink.emit('groundItemDespawn', { item: o }); this.sink.emit('groundItemSpawn', { item: v }); } }
    for (const [k, v] of this.ground) if (!now.has(k)) this.sink.emit('groundItemDespawn', { item: v });
    this.ground = now;
  }
  private tick(s: HostServices) {
    this.sink.emit('gameTick', { tick: ++this.tickNo, at: performance.now() });
    if (this.sink.hasListeners('widgetChanged')) this.widgetDiff(s);
  }
  private widgetDiff(s: HostServices) {
    const src = s.widgets; if (!src) return;
    let emitted = 0; const first = !this.widgetsSeen; this.widgetsSeen = true;
    for (const root of src.all()) for (const w of walkWidgets(root as WidgetLike)) {
      const old = this.widgetRev.get(w); this.widgetRev.set(w, w.revision);
      if (!first && old !== w.revision && emitted++ < MAX_WIDGET_EVENTS) this.sink.emit('widgetChanged', { widget: widgetView(src, w) });
    }
  }

  // ---- callbacks wired by the host ----
  hit(npc: boolean, index: number, hit: { damage: number; type: number; ratio: number }) {
    const w = this.services().world;
    this.sink.emit('hitsplat', { actor: ref(npc ? 'npc' : 'player', index, !npc && !!w && index === w.index), damage: hit.damage, type: hit.type, ratio: hit.ratio });
  }
  loc(o: { id: number; x: number; y: number; plane: number; shape: number; rotation: number; removed: boolean }) {
    const s = this.services(); if (!s.world) return;
    const view: LocView = locView(s, o);
    this.sink.emit(o.removed ? 'locDespawn' : 'locSpawn', { loc: view });
  }
  varChanged(kind: 'varp' | 'varbit', id: number) {
    const w = this.services().world; if (!w) return;
    const value = (kind === 'varp' ? w.varps : w.varbits).get(id) ?? 0, key = `${kind}:${id}`, prev = this.vars.get(key);
    this.vars.set(key, value); this.sink.emit(kind, { id, value, prev });
  }
  script(inv: { script: number; ints?: readonly number[]; strings?: readonly (string | null)[] }) { this.sink.emit('script', { id: inv.script, ints: inv.ints ?? [], strings: inv.strings ?? [] }); }
}
const ref = (kind: 'npc' | 'player', index: number, local: boolean): ActorRef => ({ kind, index, local });
const chatKind = (type: number): ChatKind => type === 0 ? 'game' : type === 2 ? 'public' : 'other';
