import type { ConfigSchema, MenuBuildInfo, MenuEntry, NpcView, OverlayGraphics, Plugin, PluginContext } from '../api.ts';

import { drawTile } from './tiles.ts';

const TAGS = 'rs623-plugin:npc-info:tags';
const TAG_COLOR = '#00ffff', EXAMINE_NPC = 1006;

const schema = [
  { key: 'range', type: 'number', label: 'Show NPCs within (tiles)', default: 10, min: 1, max: 30, integer: true },
  { key: 'showLevel', type: 'boolean', label: 'Show combat level', default: true },
  { key: 'highlightTile', type: 'boolean', label: 'Outline the NPC tile', default: true },
  { key: 'hitTracker', type: 'boolean', label: 'Track hits I deal', description: 'Keeps a running total of damage dealt to NPCs (hitsplat events).', default: true },
  { key: 'color', type: 'color', label: 'Name colour', default: '#ffff00' },
] as const satisfies ConfigSchema;

/** NPC overlay: name and combat level above nearby NPCs (from the NPC definitions), plus a small hit tracker. */
export class NpcInfoPlugin implements Plugin {
  readonly id = 'npc-info';
  readonly name = 'NPC info and hit tracker';
  readonly description = 'Draws NPC names and levels above their heads and totals the damage shown on NPCs.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'combat'];
  readonly config = schema;
  total = 0; hits = 0; max = 0;
  /** Set by the mobile "NPC highlight" hotkey: tagged NPCs are drawn and the NPC menu offers Tag / Tag-All. */
  highlighting = false;
  /** The hotkey started the plugin itself: draw only the tagged NPCs, not every name and the hit tracker. */
  tagOnly = false;
  /** NPCs tagged by index (this session) and by name (saved). */
  readonly taggedIndex = new Set<number>(); taggedNames = new Set<string>();
  private ctx!: PluginContext;

  private loadTags() { try { const v = JSON.parse(globalThis.localStorage?.getItem(TAGS) ?? '[]'); if (Array.isArray(v)) this.taggedNames = new Set(v.filter((x): x is string => typeof x === 'string')); } catch { /* none */ } }
  private saveTags() { try { globalThis.localStorage?.setItem(TAGS, JSON.stringify([...this.taggedNames])); } catch { /* storage unavailable */ } }
  isTagged(n: { index: number; name: string }) { return this.taggedIndex.has(n.index) || this.taggedNames.has(n.name); }
  tag(index: number) { if (!this.taggedIndex.delete(index)) this.taggedIndex.add(index); }
  tagAll(name: string) { if (!this.taggedNames.delete(name)) this.taggedNames.add(name); this.saveTags(); }
  stop() { this.highlighting = this.tagOnly = false; this.taggedIndex.clear(); }

  /** Entries sit just above Examine / Cancel, so the left click (a tap) keeps its normal action. */
  onMenuReorder(entries: MenuEntry[], info: MenuBuildInfo) {
    if (!this.highlighting || info.targetMode) return;
    const npcs = new Map<number, { name: string; target: string }>();
    for (const e of entries) if (e.key !== undefined && (e.kind === 'npc' || (e.action !== undefined && e.action % 2000 === EXAMINE_NPC)) && e.targetName) npcs.set(e.key, { name: e.targetName, target: e.target });
    for (const [index, { name, target }] of npcs) {
      if (entries.some(e => e.id === `external:tag:${index}`)) continue;
      let at = entries.findIndex(e => e.kind === 'examine' || e.kind === 'cancel'); if (at < 0) at = entries.length;
      entries.splice(at, 0,
        { option: this.taggedIndex.has(index) ? 'Un-tag' : 'Tag', target, id: `external:tag:${index}`, run: () => this.tag(index) },
        { option: this.taggedNames.has(name) ? 'Un-tag-All' : 'Tag-All', target, id: `external:tag-all:${index}`, run: () => this.tagAll(name) });
    }
  }

  start(ctx: PluginContext) {
    this.ctx = ctx; this.total = this.hits = this.max = 0; this.loadTags();
    ctx.on('hitsplat', e => {
      if (!this.ctx.config.hitTracker || e.actor.kind !== 'npc' || e.damage <= 0) return;
      this.total += e.damage; this.hits++; this.max = Math.max(this.max, e.damage);
    });
    ctx.on('logout', () => { this.total = this.hits = this.max = 0; this.taggedIndex.clear(); });
  }

  onRender(g: OverlayGraphics) {
    const cfg = this.ctx.config as { range: number; showLevel: boolean; highlightTile: boolean; hitTracker: boolean; color: string };
    if (this.highlighting) for (const n of this.ctx.world.npcs({ within: 30 })) if (n.name && this.isTagged(n)) this.drawTagged(g, n);
    if (this.tagOnly) return;
    for (const n of this.ctx.world.npcs({ within: cfg.range })) {
      if (!n.name || (this.highlighting && this.isTagged(n))) continue; // definition still loading / drawn above
      if (cfg.highlightTile) g.tile(n.x, n.y, 'rgba(255,255,0,0.6)');
      const p = g.actorToScreen({ kind: 'npc', index: n.index, local: false }, 'head'); if (!p) continue;
      g.text(cfg.showLevel && n.combatLevel > 0 ? `${n.name} (level-${n.combatLevel})` : n.name, p.x, p.y - 22, { color: cfg.color, font: 'bold 11px Arial, sans-serif' });
    }
    if (cfg.hitTracker && this.hits) {
      g.ctx.fillStyle = 'rgba(0,0,0,0.55)'; g.ctx.fillRect(g.width - 150, 24, 142, 48);
      g.text(`Damage dealt: ${this.total}`, g.width - 144, 40, { align: 'left', font: '11px Arial, sans-serif' });
      g.text(`Hits ${this.hits}, max ${this.max}, avg ${(this.total / this.hits).toFixed(1)}`, g.width - 144, 58, { align: 'left', font: '11px Arial, sans-serif' });
    }
  }
  private drawTagged(g: OverlayGraphics, n: NpcView) {
    drawTile(g, n.x, n.y, TAG_COLOR, 2, 0.2);
    const p = g.actorToScreen({ kind: 'npc', index: n.index, local: false }, 'head'); if (p) g.text(n.name, p.x, p.y - 22, { color: TAG_COLOR, font: 'bold 12px Arial, sans-serif' });
  }
}
