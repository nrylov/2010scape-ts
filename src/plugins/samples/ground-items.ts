import type { ConfigOf, ConfigSchema, MouseInfo, KeyInfo, MenuBuildInfo, MenuEntry, OverlayGraphics, Plugin, PluginContext, DefView, GroundItemView } from '../api.ts';
import {
  addToList, buildStacks, colTag, formatQty, inList, judge, labelText, ownershipOk, parseList, removeFromList, stackAlch, stackStore, timerColor, timerOf, timerText, valueBy,
  type ItemInfo, type Ownership, type PriceDisplay, type PriceSource, type Rules, type Stack, type TimerMode,
} from './ground-items-rules.ts';

const schema = [
  { key: 'highlighted', type: 'string', multiline: true, label: 'Highlighted items', default: '', maxLength: 4000, description: 'Comma separated. Name, item id, rune* wildcard, "Exact name", Name>10 / Name<10 (quantity) and an optional colour: Dragon bones=#ff00ff' },
  { key: 'hidden', type: 'string', multiline: true, label: 'Hidden items', default: 'Vial, Ashes, Coins, Bones, Bucket, Jug, Seaweed', maxLength: 4000, description: 'Same format; an exact match beats a wildcard in the other list. Hold the hotkey to show them anyway' },
  { key: 'showHighlightedOnly', type: 'boolean', label: 'Show highlighted items only', default: false },
  { key: 'hideUnderValue', type: 'number', label: 'Hide under value', default: 0, min: 0, max: 100000000, integer: true, description: 'Hide stacks worth less than this on both store value and high alchemy' },
  { key: 'dontHideUntradeables', type: 'boolean', label: 'Do not hide untradeables', default: true, description: 'Untradeable items ignore "Hide under value"' },
  { key: 'priceSource', type: 'select', label: 'Value used for colours', default: 'highest', options: ['highest', 'store', 'alch'], description: 'store = the item cache value (the guide price: this client has no exchange feed), alch = 60% of it' },
  { key: 'priceDisplay', type: 'select', label: 'Price display', default: 'both', options: ['both', 'store', 'alch', 'off'] },
  { key: 'ownership', type: 'select', label: 'Ownership filter', default: 'all', options: ['all', 'takeable', 'drops'], description: 'all; takeable = hide items without a Take option; drops = only items you dropped or looted' },
  { key: 'hideCannotTake', type: 'boolean', label: "Hide names you can't take", default: false, description: 'Hides items whose ground options have no Take' },
  { key: 'defaultColor', type: 'color', label: 'Default colour', default: '#ffffff' },
  { key: 'highlightedColor', type: 'color', label: 'Highlighted colour', default: '#aa00ff' },
  { key: 'hiddenColor', type: 'color', label: 'Hidden colour', default: '#808080', description: 'Hidden items while the hotkey is held, and their menu entries' },
  { key: 'lowColor', type: 'color', label: 'Low value colour', default: '#66b2ff' },
  { key: 'lowPrice', type: 'number', label: 'Low value price', default: 20000, min: 0, max: 2000000000, integer: true },
  { key: 'mediumColor', type: 'color', label: 'Medium value colour', default: '#99ff99' },
  { key: 'mediumPrice', type: 'number', label: 'Medium value price', default: 100000, min: 0, max: 2000000000, integer: true },
  { key: 'highColor', type: 'color', label: 'High value colour', default: '#ff9600' },
  { key: 'highPrice', type: 'number', label: 'High value price', default: 1000000, min: 0, max: 2000000000, integer: true },
  { key: 'insaneColor', type: 'color', label: 'Insane value colour', default: '#ff66b2' },
  { key: 'insanePrice', type: 'number', label: 'Insane value price', default: 10000000, min: 0, max: 2000000000, integer: true },
  { key: 'timer', type: 'select', label: 'Despawn timer', default: 'pie', options: ['pie', 'seconds', 'ticks', 'off'], description: 'For items you dropped or looted (the server: private 100 ticks, public 300 more; green while private, yellow after)' },
  { key: 'showTotal', type: 'boolean', label: 'Show total stack value', default: true, description: 'A line with the summed value above piles of two or more items' },
  { key: 'menuColor', type: 'select', label: 'Menu highlight', default: 'name', options: ['name', 'option', 'both', 'off'], description: 'Colours Take (and the other ground options) like the label' },
  { key: 'recolorHidden', type: 'boolean', label: 'Recolour hidden items in menu', default: false },
  { key: 'menuQuantities', type: 'boolean', label: 'Show quantities in menu', default: true },
  { key: 'menuEntries', type: 'select', label: 'Highlight / Hide menu entries', default: 'shift', options: ['shift', 'always', 'off'], description: 'Adds Highlight and Hide next to Examine of a ground item: with Shift held (RuneLite), always or never' },
  { key: 'hotkey', type: 'string', ui: 'key', label: 'Show-hidden hotkey', default: 'AltLeft', description: 'While held, hidden items are drawn too (in the hidden colour)' },
  { key: 'textOutline', type: 'boolean', label: 'Text outline', default: false, description: 'An outline instead of the text shadow' },
  { key: 'range', type: 'number', label: 'Range (tiles)', default: 19, min: 1, max: 50, integer: true },
] as const satisfies ConfigSchema;
type Cfg = Omit<ConfigOf<typeof schema>, 'hotkey' | 'menuColor' | 'menuEntries'> & { hotkey: string; menuColor: string; menuEntries: string };

interface Timed { spawn: number; own: boolean }
const key = (x: number, y: number, plane: number, id: number) => `${x},${y},${plane},${id}`;
/** Ticks an inventory loss counts as the cause of a ground spawn on / next to the player's tile; ticks an NPC tile stays "a kill" for loot. */
const DROP_WINDOW = 3, LOOT_WINDOW = 12, WARMUP = 3;

export function rulesOf(c: Cfg, showHidden = false): Rules {
  return {
    highlighted: parseList(c.highlighted), hidden: parseList(c.hidden), showHighlightedOnly: c.showHighlightedOnly, hideUnder: c.hideUnderValue, dontHideUntradeables: c.dontHideUntradeables,
    priceSource: c.priceSource as PriceSource, defaultColor: c.defaultColor, highlightedColor: c.highlightedColor, hiddenColor: c.hiddenColor, hideCannotTake: c.hideCannotTake, showHidden,
    tiers: { low: c.lowPrice, medium: c.mediumPrice, high: c.highPrice, insane: c.insanePrice, colors: { low: c.lowColor, medium: c.mediumColor, high: c.highColor, insane: c.insaneColor } },
  };
}
export const infoOf = (d: DefView | undefined): ItemInfo | undefined => d && d.value !== undefined ? { name: d.name, value: d.value, stackable: !!d.stackable, exchangeable: !!d.exchangeable, noteId: d.noteId ?? -1, noteTemplate: d.noteTemplate ?? -1, takeable: !d.groundOptions || d.groundOptions.some(o => o === 'Take') } : undefined;

/** RuneLite/Scorpia "Ground Items": name labels (quantity, value-tier colours) over the item piles, highlight/hide lists, despawn timers for your drops
 *  and loot, coloured Take entries and Highlight/Hide menu entries. Values are the item cache's store value (no network price feed). */
export class GroundItemsPlugin implements Plugin {
  readonly id = 'ground-items';
  readonly name = 'Ground items';
  readonly description = 'Item name labels on the ground with quantities, value colours, highlight/hide lists, despawn timers and coloured Take entries.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'items', 'menu'];
  readonly config = schema;
  readonly enabledByDefault = false;
  /** Item piles' timers: tile+item -> items first seen (oldest first). Exposed for tests. */
  timers = new Map<string, Timed[]>();
  tick = 0; private tickAt = 0; private ticksSinceLogin = 0;
  private lost = new Map<number, number>();
  private kills: { x: number; y: number; plane: number; tick: number }[] = [];
  private held = false;
  /** Set by the mobile "Edit ground items" hotkey: + / - buttons beside every nearby item add it to the highlighted / hidden list. */
  editing = false;
  private buttons: { x: number; y: number; size: number; list: 'highlighted' | 'hidden'; name: string }[] = [];
  private canvas?: HTMLCanvasElement;
  private swallow = false;
  private ctx!: PluginContext;
  now = () => performance.now();

  start(ctx: PluginContext) {
    this.ctx = ctx; this.timers.clear(); this.lost.clear(); this.kills = []; this.ticksSinceLogin = 0; this.held = false; this.tickAt = this.now();
    ctx.on('gameTick', e => { this.tick = e.tick; this.tickAt = e.at; this.ticksSinceLogin++; this.prune(); });
    ctx.on('inventory', e => { if (e.before && (!e.after || e.after.id !== e.before.id || e.after.amount < e.before.amount)) this.lostItem(e.before.id); });
    ctx.on('npcDespawn', e => { this.kills.push({ x: e.npc.x, y: e.npc.y, plane: e.npc.plane, tick: this.tick }); });
    ctx.on('groundItemSpawn', e => this.spawned(e.item));
    ctx.on('groundItemDespawn', e => this.despawned(e.item));
    ctx.on('logout', () => { this.timers.clear(); this.ticksSinceLogin = 0; });
    ctx.on('login', () => { this.timers.clear(); this.ticksSinceLogin = 0; });
  }
  stop() { this.timers.clear(); this.editing = false; this.buttons = []; }

  // ---- ownership + timers ----
  /** Whether a new ground item is something the local player dropped or looted (so the server's 100 + 300 tick timings apply from now). */
  isOwn(it: GroundItemView): boolean {
    if (this.ticksSinceLogin < WARMUP) return false;
    const me = this.ctx.world.player(), t = this.lost.get(it.id);
    if (t !== undefined && this.tick - t <= DROP_WINDOW && it.plane === me.plane && Math.max(Math.abs(it.x - me.x), Math.abs(it.y - me.y)) <= 1) return true;
    for (const n of this.ctx.world.npcs({ plane: it.plane, within: 20 })) if (n.x === it.x && n.y === it.y) return true;
    return this.kills.some(k => k.plane === it.plane && k.x === it.x && k.y === it.y && this.tick - k.tick <= LOOT_WINDOW);
  }
  /** An inventory slot lost item `id`: it was possibly dropped. The ground packet may have been applied before the inventory one, so claim fresh pile entries too. */
  private lostItem(id: number) {
    this.lost.set(id, this.tick);
    if (this.ticksSinceLogin < WARMUP) return;
    const me = this.ctx.world.player();
    for (const [k, list] of this.timers) {
      const [x, y, plane, iid] = k.split(',').map(Number);
      if (iid !== id || plane !== me.plane || Math.max(Math.abs(x - me.x), Math.abs(y - me.y)) > 1) continue;
      const fresh = list.find(t => !t.own && this.tick - t.spawn <= DROP_WINDOW); if (fresh) fresh.own = true;
    }
  }
  private spawned(it: GroundItemView) {
    const k = key(it.x, it.y, it.plane, it.id), list = this.timers.get(k) ?? [];
    list.push({ spawn: this.tick, own: this.isOwn(it) }); this.timers.set(k, list);
  }
  private despawned(it: GroundItemView) {
    const k = key(it.x, it.y, it.plane, it.id), list = this.timers.get(k); if (!list) return;
    list.shift(); if (!list.length) this.timers.delete(k);
  }
  private prune() {
    this.kills = this.kills.filter(k => this.tick - k.tick <= LOOT_WINDOW); for (const [id, t] of this.lost) if (this.tick - t > DROP_WINDOW + 2) this.lost.delete(id);
    const limit = (400 + 5);
    for (const [k, l] of this.timers) { const m = l.filter(t => this.tick - t.spawn <= limit); if (m.length) this.timers.set(k, m); else this.timers.delete(k); }
  }
  /** The timer of the oldest own item of that kind on the tile. */
  timerFor(x: number, y: number, plane: number, id: number) {
    const own = this.timers.get(key(x, y, plane, id))?.filter(t => t.own); if (!own?.length) return undefined;
    return timerOf(own[0].spawn, this.tick, this.now() - this.tickAt);
  }
  hasOwn(x: number, y: number, plane: number, id: number) { return !!this.timers.get(key(x, y, plane, id))?.some(t => t.own); }

  // ---- model ----
  /** Current value of a config field (tests, host tools). */
  ctxConfig(k: string): string { return String((this.ctx.config as unknown as Record<string, unknown>)[k]); }
  private cfg() { return this.ctx.config as unknown as Cfg; }
  info = (id: number) => infoOf(this.ctx.world.itemDef(id));
  stacksAt(items: readonly GroundItemView[]): Stack[] { return buildStacks(items, this.info); }
  /** Piles of the loaded scene within range, grouped by tile, each with its judged stacks (highest value first). */
  piles(range: number, showHidden: boolean) {
    const c = this.cfg(), me = this.ctx.world.player(), rules = rulesOf(c, showHidden), out: { x: number; y: number; plane: number; stacks: { s: Stack; color: string; hidden: boolean; own: boolean }[] }[] = [];
    const tiles = new Map<string, GroundItemView[]>();
    for (const it of this.ctx.world.groundItems({ within: range, plane: me.plane })) { const k = `${it.x},${it.y}`; (tiles.get(k) ?? tiles.set(k, []).get(k)!).push(it); }
    for (const items of tiles.values()) {
      const first = items[0], stacks: { s: Stack; color: string; hidden: boolean; own: boolean }[] = [];
      for (const s of this.stacksAt(items)) {
        const v = judge(s, rules), own = this.hasOwn(first.x, first.y, first.plane, s.id);
        if (!v.show || !ownershipOk(c.ownership as Ownership, own, s.takeable)) continue;
        stacks.push({ s, color: v.color, hidden: v.hidden, own });
      }
      stacks.sort((a, b) => valueBy(rules.priceSource, stackStore(b.s), stackAlch(b.s)) - valueBy(rules.priceSource, stackStore(a.s), stackAlch(a.s)));
      if (stacks.length) out.push({ x: first.x, y: first.y, plane: first.plane, stacks });
    }
    return out;
  }

  // ---- drawing ----
  onKeyDown(k: KeyInfo) { if (!k.typing && k.code === this.cfg().hotkey && k.code !== 'None') this.held = true; }
  onKeyUp(k: KeyInfo) { if (k.code === this.cfg().hotkey) this.held = false; }
  onLogout() { this.held = false; this.editing = false; this.buttons = []; }
  onMouse(m: MouseInfo) {
    if (m.type === 'up' && this.swallow) { this.swallow = false; return true; }
    if (!this.editing || m.type !== 'down' || m.button !== 0 || m.overUi) return false;
    const c = this.canvas, r = c?.getBoundingClientRect(); if (!c || !r?.width) return false;
    const x = (m.x - r.left) * c.width / r.width, y = (m.y - r.top) * c.height / r.height;
    const hit = this.buttons.find(b => x >= b.x && y >= b.y && x < b.x + b.size && y < b.y + b.size);
    if (!hit) return false;
    this.toggle(hit.list, hit.name); this.swallow = true; return true;
  }
  onRender(g: OverlayGraphics) {
    this.buttons = [];
    const c = this.cfg(), me = this.ctx.world.player(); if (!me.loggedIn) return;
    const ctx2 = g.ctx; this.canvas = ctx2.canvas;
    // touch-sized edit buttons: 22 CSS px, in overlay pixels
    const r = this.editing ? ctx2.canvas.getBoundingClientRect?.() : undefined, size = r?.width ? 22 * ctx2.canvas.width / r.width : 22, step = this.editing ? size + 2 : 14; ctx2.font = '12px Arial, sans-serif'; ctx2.textBaseline = 'alphabetic';
    const timerMode = c.timer as TimerMode, display = c.priceDisplay as PriceDisplay;
    for (const pile of this.piles(this.editing ? Math.min(c.range, 8) : c.range, this.held || this.editing)) {
      const base = g.tileCenterToScreen(pile.x, pile.y, 30); if (!base) continue;
      let y = base.y;
      for (const row of pile.stacks) {
        const text = labelText(row.s, display), tm = timerMode !== 'off' ? this.timerFor(pile.x, pile.y, pile.plane, row.s.id) : undefined;
        const w = ctx2.measureText(text).width, tw = tm && timerMode !== 'pie' ? ctx2.measureText(` ${timerText(tm, timerMode)}`).width : 0, pieW = tm && timerMode === 'pie' ? 15 : 0;
        const left = base.x - (w + tw + pieW) / 2;
        this.label(ctx2, text, left + pieW, y, row.color, c.textOutline);
        if (tm && timerMode === 'pie') this.pie(ctx2, left + 6, y - 4, 5, tm.fraction, timerColor(tm));
        else if (tm) this.label(ctx2, ` ${timerText(tm, timerMode)}`, left + w, y, timerColor(tm), c.textOutline);
        if (this.editing) {
          const name = row.s.name, top = y - 4 - size / 2;
          this.editButton(ctx2, { x: left - size - 4, y: top, size, list: 'highlighted', name }, inList(c.highlighted, name));
          this.editButton(ctx2, { x: left + w + tw + pieW + 4, y: top, size, list: 'hidden', name }, inList(c.hidden, name));
          ctx2.font = '12px Arial, sans-serif';
        }
        y -= step;
      }
      if (c.showTotal && pile.stacks.length > 1) {
        const total = pile.stacks.reduce((n, r) => n + valueBy(c.priceSource as PriceSource, stackStore(r.s), stackAlch(r.s)), 0);
        if (total > 0) { const t = `Total: ${formatQty(total)} gp`; this.label(ctx2, t, base.x - ctx2.measureText(t).width / 2, y, '#ffd24a', c.textOutline); }
      }
    }
  }
  private editButton(c: CanvasRenderingContext2D, b: GroundItemsPlugin['buttons'][number], on: boolean) {
    this.buttons.push(b);
    const plus = b.list === 'highlighted', m = b.size / 2, a = b.size * 0.25;
    c.fillStyle = on ? (plus ? '#7a3fb0' : '#8c2f22') : 'rgba(0,0,0,0.7)'; c.fillRect(b.x, b.y, b.size, b.size);
    c.strokeStyle = plus ? '#d8a0ff' : '#ff8070'; c.lineWidth = Math.max(1, b.size / 16); c.strokeRect(b.x, b.y, b.size, b.size);
    c.strokeStyle = '#fff'; c.lineWidth = Math.max(2, b.size / 9); c.beginPath(); c.moveTo(b.x + m - a, b.y + m); c.lineTo(b.x + m + a, b.y + m);
    if (plus) { c.moveTo(b.x + m, b.y + m - a); c.lineTo(b.x + m, b.y + m + a); }
    c.stroke();
  }
  private label(c: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, outline: boolean) {
    c.textAlign = 'left';
    if (outline) { c.lineWidth = 3; c.lineJoin = 'round'; c.strokeStyle = '#000'; c.strokeText(text, x, y); } else { c.fillStyle = '#000'; c.fillText(text, x + 1, y + 1); }
    c.fillStyle = color; c.fillText(text, x, y);
  }
  private pie(c: CanvasRenderingContext2D, x: number, y: number, r: number, fraction: number, color: string) {
    c.beginPath(); c.arc(x, y, r + 1, 0, Math.PI * 2); c.fillStyle = '#000'; c.fill();
    c.beginPath(); c.moveTo(x, y); c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, Math.min(1, fraction))); c.closePath(); c.fillStyle = color; c.fill();
  }

  // ---- menu ----
  private amountAt(x: number, y: number, id: number) {
    let n = 0; for (const g of this.ctx.world.groundItems({ within: 60, plane: this.ctx.world.player().plane })) if (g.x === x && g.y === y && g.id === id) n += g.amount;
    return n;
  }
  onMenuReorder(entries: MenuEntry[], info: MenuBuildInfo) {
    const c = this.cfg(), mode = c.menuColor, rules = rulesOf(c, true);
    const added = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]; if (e.kind !== 'ground' && !(e.action === 1009 && e.tileX !== undefined)) continue;
      if (e.key === undefined || e.tileX === undefined || e.tileY === undefined) continue;
      const items = this.ctx.world.groundItems({ within: 60 }).filter(g => g.x === e.tileX && g.y === e.tileY && g.id === e.key);
      if (!items.length) continue;
      const stack = this.stacksAt(items)[0]; if (!stack) continue;
      const v = judge(stack, rules);
      if (e.kind === 'ground' && mode !== 'off' && (v.highlighted || v.hidden ? (v.highlighted || c.recolorHidden) : v.color !== c.defaultColor)) {
        const tag = colTag(v.color);
        if (mode === 'name' || mode === 'both') e.target = e.target.replace(/<col=[0-9a-f]{6}>/i, tag);
        if (mode === 'option' || mode === 'both') e.option = `${tag}${e.option.replace(/<[^>]*>/g, '')}`;
      }
      if (e.kind === 'ground' && c.menuQuantities && stack.amount > 1 && this.ctx.world.itemDef(stack.id)?.stackable && !e.target.includes('->') && !/ \([\d,.]+[KMB]?\)$/.test(e.target)) e.target += ` (${formatQty(stack.amount)})`;
      if (e.action === 1009 && c.menuEntries !== 'off' && (c.menuEntries === 'always' || info.modifiers.shift)) {
        const idKey = `${e.key}:${e.tileX}:${e.tileY}`; if (added.has(idKey)) continue; added.add(idKey);
        const name = stack.name, hl = inList(c.highlighted, name), hd = inList(c.hidden, name), tg = e.target.replace(/<col=[0-9a-f]{6}>/i, colTag(v.color));
        if (entries.some(x => x.id === `external:gi-highlight:${idKey}`)) continue;
        entries.splice(i + 1, 0,
          { option: hl ? 'Unhighlight' : 'Highlight', target: tg, id: `external:gi-highlight:${idKey}`, run: () => this.toggle('highlighted', name) },
          { option: hd ? 'Unhide' : 'Hide', target: tg, id: `external:gi-hide:${idKey}`, run: () => this.toggle('hidden', name) });
        i += 2;
      }
    }
  }
  /** Adds or removes an item name in the highlighted / hidden list (adding to one removes it from the other). Returns whether it is in the list afterwards. */
  toggle(list: 'highlighted' | 'hidden', name: string): boolean {
    const c = this.ctx.config as unknown as Record<string, string>, other = list === 'hidden' ? 'highlighted' : 'hidden';
    if (inList(c[list], name)) { c[list] = removeFromList(c[list], name); return false; }
    c[list] = addToList(c[list], name); c[other] = removeFromList(c[other], name); return true;
  }
}
