import type { ConfigSchema, OverlayGraphics, Plugin, PluginContext } from '../api.ts';

const schema = [
  { key: 'x', type: 'number', label: 'Left offset (px)', default: 8, min: 0, max: 600, integer: true },
  { key: 'y', type: 'number', label: 'Top offset (px)', default: 24, min: 0, max: 400, integer: true },
  { key: 'timeoutSec', type: 'number', label: 'Hide skills idle for (s)', default: 120, min: 10, max: 3600, integer: true },
  { key: 'color', type: 'color', label: 'Text colour', default: '#ffff00' },
] as const satisfies ConfigSchema;

interface Row { skill: number; name: string; gained: number; level: number; last: number; first: number }

/** XP tracker: gained XP per skill (and per hour) from the Skill packet, drawn on the overlay canvas. */
export class XpTrackerPlugin implements Plugin {
  readonly id = 'xp-tracker';
  readonly name = 'XP tracker';
  readonly description = 'Shows experience gained per skill, and the hourly rate, in the top-left of the game view.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'skills'];
  readonly config = schema;
  readonly rows = new Map<number, Row>();
  private ctx!: PluginContext;

  start(ctx: PluginContext) {
    this.ctx = ctx; this.rows.clear();
    ctx.on('skill', e => {
      if (e.gained <= 0) { const r = this.rows.get(e.skill); if (r) r.level = e.level; return; } // level-only change
      const now = performance.now(), r = this.rows.get(e.skill) ?? { skill: e.skill, name: e.name, gained: 0, level: e.level, last: now, first: now };
      r.gained += e.gained; r.level = e.level; r.last = now; this.rows.set(e.skill, r);
    });
    ctx.on('logout', () => this.rows.clear());
  }
  stop() { this.rows.clear(); }

  /** Rows still visible, newest activity first. */
  visible(now = performance.now()): Row[] {
    const idle = (this.ctx.config.timeoutSec as number) * 1000;
    return [...this.rows.values()].filter(r => now - r.last < idle).sort((a, b) => b.last - a.last);
  }
  static perHour(r: Row, now: number) { const h = Math.max(now - r.first, 60_000) / 3_600_000; return Math.round(r.gained / h); }

  onRender(g: OverlayGraphics) {
    const c = this.ctx.config as { x: number; y: number; color: string }, now = performance.now(), rows = this.visible(now);
    if (!rows.length) return;
    const w = 168, h = 18 + rows.length * 16;
    g.ctx.fillStyle = 'rgba(0,0,0,0.55)'; g.ctx.fillRect(c.x, c.y, w, h);
    g.text('XP gained', c.x + 6, c.y + 13, { align: 'left', color: '#ffffff', font: 'bold 11px Arial, sans-serif' });
    rows.forEach((r, i) => g.text(`${r.name} ${r.level}: ${r.gained.toLocaleString('en-US')} (${XpTrackerPlugin.perHour(r, now).toLocaleString('en-US')}/h)`, c.x + 6, c.y + 29 + i * 16, { align: 'left', color: c.color, font: '11px Arial, sans-serif' }));
  }
}
