import type { ConfigSchema, OverlayGraphics, Plugin, PluginContext } from '../api.ts';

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
  private ctx!: PluginContext;

  start(ctx: PluginContext) {
    this.ctx = ctx; this.total = this.hits = this.max = 0;
    ctx.on('hitsplat', e => {
      if (!this.ctx.config.hitTracker || e.actor.kind !== 'npc' || e.damage <= 0) return;
      this.total += e.damage; this.hits++; this.max = Math.max(this.max, e.damage);
    });
    ctx.on('logout', () => { this.total = this.hits = this.max = 0; });
  }

  onRender(g: OverlayGraphics) {
    const cfg = this.ctx.config as { range: number; showLevel: boolean; highlightTile: boolean; hitTracker: boolean; color: string };
    for (const n of this.ctx.world.npcs({ within: cfg.range })) {
      if (!n.name) continue; // definition still loading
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
}
