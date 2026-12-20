/** Pure rules of the Ground Items plugin (RuneLite/Scorpia semantics, no DOM): item lists, value tiers, price formatting, filters, despawn timers.
 *  Kept separate from the plugin so it can be unit tested. */

/** One entry of the highlighted / hidden lists: `Name`, `"Exact name"`, `rune*`, `Name>10`, `Name<10`, an item id, each optionally `=#rrggbb`. */
export interface ListEntry { id?: number; name?: string; regex?: RegExp; quantity: number; lessThan: boolean; color?: string }

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function splitList(text: string): string[] { return text.split(/,|\r?\n/).map(s => s.trim()).filter(Boolean); }

export function parseEntry(raw: string): ListEntry | undefined {
  let e = raw.trim(), color: string | undefined;
  const c = /=\s*(#[0-9a-f]{6})$/i.exec(e); if (c) { color = c[1].toLowerCase(); e = e.slice(0, c.index).trim(); }
  let quantity = 0, lessThan = false;
  const q = /^(.*?)\s*([<>])\s*(\d+)$/.exec(e); if (q) { e = q[1]; lessThan = q[2] === '<'; quantity = Number(q[3]); }
  const quoted = /^"(.*)"$/.exec(e); if (quoted) e = quoted[1];
  const name = norm(e); if (!name) return undefined;
  if (!quoted && /^\d+$/.test(name)) return { id: Number(name), quantity, lessThan, color };
  const wildcard = !quoted && name.includes('*');
  return { name, regex: wildcard ? new RegExp(`^${name.split('*').map(esc).join('.*')}$`) : undefined, quantity, lessThan, color };
}
export const parseList = (text: string): ListEntry[] => splitList(text).map(parseEntry).filter((x): x is ListEntry => !!x);

export const NONE = 0, WILDCARD = 1, EXACT = 2;
export interface ListMatch { level: number; color?: string }
/** Exact (name or id) matches beat wildcard matches, as RuneLite's ItemList. */
export function matchList(list: readonly ListEntry[], id: number, name: string, quantity: number): ListMatch {
  const n = norm(name); let wild: ListEntry | undefined;
  for (const t of list) {
    if (!(t.lessThan ? quantity < t.quantity : quantity > t.quantity) && t.quantity > 0) continue;
    if (t.id !== undefined) { if (t.id === id) return { level: EXACT, color: t.color }; continue; }
    if (t.regex) { if (!wild && t.regex.test(n)) wild = t; } else if (t.name === n) return { level: EXACT, color: t.color };
  }
  return wild ? { level: WILDCARD, color: wild.color } : { level: NONE };
}
export type ListResult = 'highlighted' | 'hidden' | 'none';
export function classify(hl: readonly ListEntry[], hid: readonly ListEntry[], id: number, name: string, quantity: number): { result: ListResult; color?: string } {
  const a = matchList(hl, id, name, quantity), b = matchList(hid, id, name, quantity);
  if (a.level === EXACT) return { result: 'highlighted', color: a.color };
  if (b.level === EXACT) return { result: 'hidden' };
  if (a.level === WILDCARD) return { result: 'highlighted', color: a.color };
  if (b.level === WILDCARD) return { result: 'hidden' };
  return { result: 'none' };
}
/** Adds `name` to a list text (case-insensitive dedupe) / removes every plain entry with that name. */
export function addToList(text: string, name: string): string { const l = splitList(text); return l.some(x => norm(x) === norm(name)) ? text : [...l, name].join(', '); }
export function removeFromList(text: string, name: string): string { return splitList(text).filter(x => { const p = parseEntry(x); return !(p && !p.regex && p.id === undefined && p.name === norm(name) && !p.quantity); }).join(', '); }
export const inList = (text: string, name: string) => parseList(text).some(p => !p.regex && p.id === undefined && p.name === norm(name));

// ---- prices ----
export type PriceSource = 'highest' | 'store' | 'alch';
/** High alchemy pays 60% of the store value (the nature rune cost is not subtracted, as the RuneLite overlay). */
export const alchValue = (cost: number) => Math.floor(cost * 0.6);
export const valueBy = (mode: PriceSource, store: number, alch: number) => mode === 'store' ? store : mode === 'alch' ? alch : Math.max(store, alch);

export interface Tiers { low: number; medium: number; high: number; insane: number; colors: { low: string; medium: string; high: string; insane: string } }
/** First tier (highest first) whose threshold the stack value exceeds, as RuneLite (`price > threshold`). */
export function tierColor(value: number, t: Tiers): string | undefined {
  if (value > t.insane) return t.colors.insane; if (value > t.high) return t.colors.high; if (value > t.medium) return t.colors.medium; if (value > t.low) return t.colors.low;
  return undefined;
}

/** `9,999`, then `15K`, `123K`, `1.2M`, `1.23B` (RuneLite quantityToStackSize). */
export function formatQty(n: number): string {
  if (n < 0) return `-${formatQty(-n)}`;
  const fmt = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 3 });
  if (n < 10_000) return fmt(Math.floor(n));
  const [div, suf] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : [1e3, 'K'];
  let s = fmt(n / div); s = s.length > 4 ? s.slice(0, 4) : s; if (s.endsWith('.')) s = s.slice(0, 3);
  return s + suf;
}

// ---- piles ----
export interface RawItem { id: number; amount: number }
export interface Stack {
  id: number; name: string; amount: number; count: number;
  /** Unnoted item id for prices / lists. */
  baseId: number; store: number; alch: number; tradeable: boolean; takeable: boolean;
}
export interface ItemInfo { name: string; value: number; stackable: boolean; exchangeable: boolean; noteId: number; noteTemplate: number; takeable: boolean }
export const COINS = 995;
/** Merges the items of one tile by id (RuneLite: one label per distinct item with the summed quantity) and prices them. `info` resolves definitions (noted items price as their base). */
export function buildStacks(items: readonly RawItem[], info: (id: number) => ItemInfo | undefined, noted: (id: number) => ItemInfo | undefined = info): Stack[] {
  const by = new Map<number, Stack>();
  for (const it of items) {
    const d = info(it.id); if (!d) continue;
    const s = by.get(it.id);
    if (s) { s.amount += it.amount; s.count++; continue; }
    const base = d.noteTemplate >= 0 && d.noteId >= 0 ? (noted(d.noteId) ?? d) : d, baseId = d.noteTemplate >= 0 && d.noteId >= 0 ? d.noteId : it.id;
    by.set(it.id, { id: it.id, name: d.name, amount: it.amount, count: 1, baseId, store: base.value, alch: alchValue(base.value), tradeable: base.exchangeable, takeable: d.takeable });
  }
  return [...by.values()];
}
export const stackStore = (s: Stack) => s.store * s.amount;
export const stackAlch = (s: Stack) => s.alch * s.amount;

export type PriceDisplay = 'off' | 'store' | 'alch' | 'both';
/** `Name (1.2K)` and the price text `(Store: 6K gp) (Alch: 3.6K gp)`; coins carry no price. */
export function labelText(s: Stack, display: PriceDisplay, qty = true): string {
  let t = s.name; if (qty && s.amount > 1) t += ` (${formatQty(s.amount)})`;
  if (s.id === COINS || display === 'off') return t;
  const st = stackStore(s), al = stackAlch(s);
  if (display === 'both') { if (st > 0) t += ` (Value: ${formatQty(st)} gp)`; if (al > 0) t += ` (HA: ${formatQty(al)} gp)`; }
  else { const v = display === 'store' ? st : al; if (v > 0) t += ` (${display === 'store' ? 'Value' : 'HA'}: ${formatQty(v)} gp)`; }
  return t;
}

export interface Rules {
  highlighted: readonly ListEntry[]; hidden: readonly ListEntry[]; showHighlightedOnly: boolean; hideUnder: number; dontHideUntradeables: boolean;
  priceSource: PriceSource; tiers: Tiers; defaultColor: string; highlightedColor: string; hiddenColor: string; hideCannotTake: boolean;
  /** Show hidden items too (hotkey held), drawn in the hidden colour. */
  showHidden: boolean;
}
export interface Verdict { show: boolean; hidden: boolean; color: string; highlighted: boolean }
/** Whether a stack is drawn and in what colour: item colour > highlight colour > value tier > default; hidden by list or under the value. */
export function judge(s: Stack, r: Rules): Verdict {
  const c = classify(r.highlighted, r.hidden, s.baseId, s.name, s.amount);
  const value = valueBy(r.priceSource, stackStore(s), stackAlch(s));
  const highlighted = c.result === 'highlighted';
  const canHide = value > 0 || s.tradeable || !r.dontHideUntradeables;
  const hidden = c.result === 'hidden' || (!highlighted && canHide && stackStore(s) < r.hideUnder && stackAlch(s) < r.hideUnder);
  let color = r.defaultColor;
  if (highlighted) color = c.color ?? r.highlightedColor; else if (hidden) color = r.hiddenColor; else color = tierColor(value, r.tiers) ?? r.defaultColor;
  let show = hidden ? r.showHidden : true;
  if (!highlighted && r.showHighlightedOnly && !r.showHidden) show = false;
  if (r.hideCannotTake && !s.takeable && !r.showHidden) show = false;
  return { show, hidden, color, highlighted };
}

// ---- despawn timers (server: world/zones.ts dropItem, privateTicks 100 + lifeTicks 300, one world tick = 600 ms) ----
export const PRIVATE_TICKS = 100, PUBLIC_TICKS = 300, TICK_MS = 600;
export interface TimerInfo { privateLeft: number; despawnLeft: number; isPrivate: boolean; fraction: number }
/** Remaining time (ms) of an item first seen at `spawn` (server tick count of the client), as of `nowMs` since the tick at `tickAt`. */
export function timerOf(spawnTick: number, tick: number, sinceTickMs: number): TimerInfo {
  const elapsed = (tick - spawnTick) * TICK_MS + Math.max(0, Math.min(TICK_MS, sinceTickMs)), total = (PRIVATE_TICKS + PUBLIC_TICKS) * TICK_MS;
  const despawnLeft = Math.max(0, total - elapsed), privateLeft = Math.max(0, PRIVATE_TICKS * TICK_MS - elapsed);
  return { privateLeft, despawnLeft, isPrivate: privateLeft > 0, fraction: despawnLeft / total };
}
export type TimerMode = 'off' | 'pie' | 'ticks' | 'seconds';
export function timerText(t: TimerInfo, mode: TimerMode): string {
  if (mode === 'ticks') return `${Math.ceil(t.despawnLeft / TICK_MS)}`;
  const s = Math.ceil(t.despawnLeft / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
/** Timer colours: green while only you can see/take it, yellow once public (RuneLite). */
export const timerColor = (t: TimerInfo) => t.isPrivate ? '#00ff00' : '#ffff00';

/** Ownership filter: all / takeable (hide items you cannot take) / drops (only items you dropped or looted). */
export type Ownership = 'all' | 'takeable' | 'drops';
export const ownershipOk = (mode: Ownership, own: boolean, takeable: boolean) => mode === 'drops' ? own : mode === 'takeable' ? takeable : true;

/** Colour tag of a menu target for a ground item: `<col=rrggbb>Name`. */
export const colTag = (hex: string) => `<col=${hex.replace('#', '')}>`;
