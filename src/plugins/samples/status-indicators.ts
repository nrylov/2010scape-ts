import type { ConfigSchema, InfoBoxHandle, Plugin, PluginContext } from '../api.ts';
import { stripTags } from '../ui-hub.ts';
import { SKILL_SPRITES, levelForXp } from './skills.ts';

/**
 * Timed potion effects of the 2010scape revision-623 server (read-only reference ~/Repositories/2010scape, packages/gameplay/src):
 * durations are server game ticks (600 ms). Sources: items/potions.ts (antifire / super antifire 600, overload 500, recover special
 * lockout 50), combat/toxins.ts potionEffect (antipoison 150, super antipoison 600, antipoison+ / antidote+ mix 900, antipoison++ 1200,
 * Sanfew serum 600 poison + 1500 disease). Drinking is recognised from the server's own message "You drink some of your <item name>."
 * (lower-case item name without the dose), the effects end with its "worn off" messages, and death clears them (combat.ts). Icon item ids
 * are the 4-dose potions from content/items.json (cache 623 ids).
 */
export interface EffectDef { key: string; label: string; ticks: number; item: number }
export const EFFECTS: Record<string, EffectDef> = {
  antifire: { key: 'antifire', label: 'Antifire', ticks: 600, item: 2452 },
  superAntifire: { key: 'superAntifire', label: 'Super antifire', ticks: 600, item: 15304 },
  overload: { key: 'overload', label: 'Overload', ticks: 500, item: 15332 },
  antipoison: { key: 'antipoison', label: 'Poison immunity', ticks: 150, item: 2446 },
  antidisease: { key: 'antidisease', label: 'Disease immunity', ticks: 1500, item: 10925 },
  recoverSpecial: { key: 'recoverSpecial', label: 'Recover special (next dose)', ticks: 50, item: 15300 },
};
/** Drink message name -> [effect, ticks] list. */
export const DRINKS: Record<string, [string, number][]> = {
  'antifire': [['antifire', 600]], 'antifire mix': [['antifire', 600]],
  'super antifire': [['superAntifire', 600]],
  'overload': [['overload', 500]],
  'antipoison': [['antipoison', 150]], 'antipoison mix': [['antipoison', 150]],
  'super antipoison': [['antipoison', 600]], 'anti-p supermix': [['antipoison', 600]],
  'antipoison+': [['antipoison', 900]], 'antidote+ mix': [['antipoison', 900]],
  'antipoison++': [['antipoison', 1200]],
  'sanfew serum': [['antipoison', 600], ['antidisease', 1500]],
  'recover special': [['recoverSpecial', 50]],
};
const WORN_OFF: Record<string, string[]> = {
  'your antifire protection has worn off.': ['antifire'],
  'your super antifire protection has worn off.': ['superAntifire'],
  'the effects of the overload potion have worn off.': ['overload'],
  'your poison resistance has worn off.': ['antipoison'],
  'your disease resistance has worn off.': ['antidisease'],
  'oh dear, you are dead!': Object.keys(EFFECTS),
};
const COMBAT = [0, 2, 1, 4, 6];

const schema = [
  { key: 'potions', type: 'boolean', label: 'Potion timers', default: true },
  { key: 'warnSeconds', type: 'number', label: 'Warn when below (s)', default: 30, min: 0, max: 300, integer: true, description: 'The time turns red when this little is left' },
  { key: 'warnColor', type: 'color', label: 'Warning colour', default: '#ff3030' },
  { key: 'boosts', type: 'select', label: 'Boosted / drained levels', default: 'combat', options: ['off', 'combat', 'all'], description: 'combat = Attack, Strength, Defence, Ranged and Magic' },
] as const satisfies ConfigSchema;

export const formatTime = (sec: number) => { const s = Math.max(0, Math.ceil(sec)); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`; };

/** RuneLite "Timers" + "Boosts" info boxes: potion effect countdowns (icon + time left, warning colour near the end) and
 *  boosted/drained skill levels against the level from experience. */
export class StatusIndicatorsPlugin implements Plugin {
  readonly id = 'status-indicators';
  readonly name = 'Status indicators';
  readonly description = 'Info boxes for potion timers (antifire, super antifire, overload, antipoison/immunity, recover special) and boosted or drained levels.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'combat', 'infobox'];
  readonly enabledByDefault = false;
  readonly config = schema;
  /** Remaining server ticks per active effect. */
  readonly timers = new Map<string, number>();
  private readonly boxes = new Map<string, InfoBoxHandle>();
  private ctx!: PluginContext;

  start(ctx: PluginContext) {
    this.ctx = ctx; this.timers.clear(); this.boxes.clear();
    ctx.on('chat', e => { if (e.type === 0 || e.kind === 'game') this.message(e.text); });
    ctx.on('gameTick', () => this.tick());
    ctx.on('skill', () => this.syncBoosts());
    ctx.on('logout', () => { for (const k of [...this.timers.keys()]) this.end(k); });
    this.syncBoosts();
  }
  stop() { this.timers.clear(); this.boxes.clear(); }
  onConfigChanged(key: string) { if (key === 'boosts') this.syncBoosts(); if (key === 'potions') for (const k of [...this.timers.keys()]) this.sync(k); }

  /** A game message from the server. */
  message(raw: string) {
    const text = stripTags(raw).trim(), lower = text.toLowerCase();
    const m = /^you drink some of your (.+?)\.$/.exec(lower);
    if (m) { for (const [k, t] of DRINKS[m[1]] ?? []) this.begin(k, t); return; }
    for (const k of WORN_OFF[lower] ?? []) this.end(k);
  }
  begin(key: string, ticks: number) {
    this.timers.set(key, ticks);
    this.sync(key);
  }
  end(key: string) { this.timers.delete(key); this.sync(key); }
  tick() {
    for (const [k, t] of this.timers) { if (t <= 1) { this.timers.delete(k); this.sync(k); } else this.timers.set(k, t - 1); }
  }
  seconds(key: string) { return (this.timers.get(key) ?? 0) * 0.6; }
  private sync(key: string) {
    const on = this.timers.has(key) && this.ctx.config.potions !== false, box = this.boxes.get(key), def = EFFECTS[key];
    if (!on) { box?.remove(); this.boxes.delete(key); return; }
    if (box || !def) return;
    this.boxes.set(key, this.ctx.ui.addInfoBox({
      id: 'timer-' + key, icon: { item: def.item }, priority: 10,
      text: () => formatTime(this.seconds(key)),
      color: () => this.seconds(key) <= (this.ctx.config.warnSeconds as number) ? this.ctx.config.warnColor as string : '#ffffff',
      tooltip: () => `<col=ff981f>${def.label}</col>: ${formatTime(this.seconds(key))} left`,
    }));
  }
  /** Info boxes for levels that differ from the level of their experience. */
  syncBoosts() {
    const mode = this.ctx.config.boosts as string, w = this.ctx.world;
    const skills = mode === 'off' ? [] : mode === 'combat' ? COMBAT : [...Array(25).keys()].filter(s => s !== 3 && s !== 5 && s !== 23); // constitution is life points, prayer/summoning are points
    const want = new Set<string>();
    for (const s of skills) {
      const cur = w.level(s), base = levelForXp(w.xp(s), s);
      if (!w.player().loggedIn || cur === base || w.xp(s) <= 0 && cur <= 1) continue;
      const key = 'boost-' + s; want.add(key);
      if (!this.boxes.has(key)) this.boxes.set(key, this.ctx.ui.addInfoBox({
        id: key, icon: { sprite: SKILL_SPRITES[s] }, priority: 20 + s,
        text: () => `${w.level(s)}/${levelForXp(w.xp(s), s)}`,
        color: () => w.level(s) > levelForXp(w.xp(s), s) ? '#00ff00' : '#ff3030',
        tooltip: () => `<col=ff981f>${w.skillName(s)}</col>: ${w.level(s)}/${levelForXp(w.xp(s), s)} (boosts fall and drains recover by 1 each minute)`,
      }));
    }
    for (const [k, b] of this.boxes) if (k.startsWith('boost-') && !want.has(k)) { b.remove(); this.boxes.delete(k); }
  }
}
