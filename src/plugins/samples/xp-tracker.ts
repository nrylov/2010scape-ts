import type { ConfigSchema, OverlayGraphics, Plugin, PluginContext } from '../api.ts';
import { SKILL_SPRITES, levelForXp, maxLevel, xpForLevel } from './skills.ts';

const schema = [
  { key: 'overlay', type: 'boolean', label: 'Show in the game view', default: false, description: 'Also draw the gained XP in the top-left of the game view (the sidebar panel is always available)' },
  { key: 'x', type: 'number', label: 'Left offset (px)', default: 8, min: 0, max: 600, integer: true },
  { key: 'y', type: 'number', label: 'Top offset (px)', default: 24, min: 0, max: 400, integer: true },
  { key: 'timeoutSec', type: 'number', label: 'Hide skills idle for (s)', default: 120, min: 10, max: 3600, integer: true, description: 'Game-view overlay only; the panel keeps every skill until reset' },
  { key: 'color', type: 'color', label: 'Text colour', default: '#ffff00' },
] as const satisfies ConfigSchema;

export interface XpRow { skill: number; name: string; gained: number; level: number; xp: number; actions: number; last: number; first: number }
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const fmtShort = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : fmt(n);
const fmtDuration = (ms: number) => { if (!Number.isFinite(ms) || ms <= 0) return '-'; const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`; };

/** XP tracker (RuneLite "XP Tracker"): experience gained per skill this session from the Skill packet (the login burst only sets the baseline),
 *  XP/hour, actions and time left to the next level and a progress bar, in a sidebar panel with the original skill icons; optionally a
 *  summary in the game view. */
export class XpTrackerPlugin implements Plugin {
  readonly id = 'xp-tracker';
  readonly name = 'XP tracker';
  readonly description = 'Sidebar panel with experience gained per skill, XP/hour, actions and time to the next level; optional game-view summary.';
  readonly version = '2.0.0';
  readonly tags = ['overlay', 'skills', 'panel'];
  readonly enabledByDefault = false;
  readonly config = schema;
  readonly rows = new Map<number, XpRow>();
  private ctx!: PluginContext;
  /** Time source (tests). */
  now = () => performance.now();

  start(ctx: PluginContext) {
    this.ctx = ctx; this.rows.clear();
    ctx.on('skill', e => {
      if (e.gained <= 0) { const r = this.rows.get(e.skill); if (r) { r.level = e.level; r.xp = e.xp; } return; } // level-only change
      const now = this.now(), r = this.rows.get(e.skill) ?? { skill: e.skill, name: e.name, gained: 0, level: e.level, xp: e.xp, actions: 0, last: now, first: now };
      r.gained += e.gained; r.level = e.level; r.xp = e.xp; r.actions++; r.last = now; this.rows.set(e.skill, r);
    });
    ctx.on('logout', () => this.rows.clear());
    ctx.ui.addPanel({ id: 'panel', icon: () => ctx.ui.sprite(SKILL_SPRITES[0]), packIcon: 'plugin-xp-overall', tooltip: 'XP Tracker', priority: 10, mount: el => this.mount(el), refresh: el => this.renderPanel(el) });
  }
  stop() { this.rows.clear(); }
  reset(skill?: number) { if (skill === undefined) this.rows.clear(); else this.rows.delete(skill); }

  /** Rows still visible in the game view, newest activity first. */
  visible(now = this.now()): XpRow[] {
    const idle = (this.ctx.config.timeoutSec as number) * 1000;
    return [...this.rows.values()].filter(r => now - r.last < idle).sort((a, b) => b.last - a.last);
  }
  static perHour(r: { gained: number; first: number }, now: number) { const h = Math.max(now - r.first, 60_000) / 3_600_000; return Math.round(r.gained / h); }
  /** Derived figures for one row (pure). */
  static stats(r: XpRow, now: number) {
    const level = levelForXp(r.xp, r.skill), max = level >= maxLevel(r.skill), lo = xpForLevel(level), hi = max ? lo : xpForLevel(level + 1);
    const left = max ? 0 : Math.max(0, hi - r.xp), rate = XpTrackerPlugin.perHour(r, now), perAction = r.actions ? r.gained / r.actions : 0;
    return { level, left, rate, progress: max ? 1 : Math.min(1, Math.max(0, (r.xp - lo) / (hi - lo))), actionsLeft: perAction ? Math.ceil(left / perAction) : 0, timeLeftMs: rate ? left / rate * 3_600_000 : Infinity, max };
  }

  private mount(el: HTMLElement) {
    el.classList.add('xpt');
    const style = document.createElement('style');
    style.textContent = `.xpt .xpt-sum{display:flex;justify-content:space-between;color:#cbbd96;font-size:11px;margin-bottom:6px}.xpt .xpt-row{background:#4a4033;border:1px solid #1c150c;box-shadow:inset 0 0 0 1px #5d513f;padding:5px;margin-bottom:5px}
.xpt .xpt-top{display:flex;gap:6px;align-items:center}.xpt .xpt-top canvas{flex:none;image-rendering:pixelated}.xpt .xpt-name{flex:1;color:#ffb83f;font-weight:bold}
.xpt .xpt-grid{display:grid;grid-template-columns:1fr 1fr;gap:1px 8px;font-size:10px;color:#e8d9b0;margin:3px 0}.xpt .xpt-grid span b{color:#fff;font-weight:normal}
.xpt .xpt-bar{position:relative;height:12px;background:#2a231a;border:1px solid #1c150c}.xpt .xpt-bar i{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(#3fae2a,#2c7a1c)}.xpt .xpt-bar em{position:absolute;inset:0;text-align:center;font:9px Verdana,Arial,sans-serif;font-style:normal;color:#fff;line-height:12px}
.xpt button{background:#5d513f;color:#e8d9b0;border:1px solid #1c150c;box-shadow:inset 0 0 0 1px #7d6f56;padding:1px 6px;cursor:pointer;font:11px Verdana,Arial,sans-serif}.xpt button:hover{background:#6e604a}
.xpt .xpt-x{padding:0 5px}.xpt .xpt-empty{color:#a89a78;text-align:center;padding:14px 4px}`;
    el.append(style, document.createElement('div'));
  }
  renderPanel(el: HTMLElement) {
    const host = el.lastElementChild as HTMLElement | null; if (!host) return;
    const now = this.now(), rows = [...this.rows.values()].sort((a, b) => b.gained - a.gained);
    const total = rows.reduce((s, r) => s + r.gained, 0), first = Math.min(...rows.map(r => r.first));
    const kids: HTMLElement[] = [];
    const sum = document.createElement('div'); sum.className = 'xpt-sum';
    sum.append(Object.assign(document.createElement('span'), { textContent: `Total ${fmt(total)} xp` }), Object.assign(document.createElement('span'), { textContent: rows.length ? `${fmtShort(XpTrackerPlugin.perHour({ gained: total, first }, now))}/h` : '' }));
    const resetAll = Object.assign(document.createElement('button'), { textContent: 'Reset all', type: 'button', title: 'Reset the session for every skill' }); resetAll.onclick = () => { this.reset(); this.renderPanel(el); };
    sum.append(resetAll); kids.push(sum);
    if (!rows.length) kids.push(Object.assign(document.createElement('div'), { className: 'xpt-empty', textContent: 'Gain some experience: each skill you train this session appears here.' }));
    for (const r of rows) {
      const s = XpTrackerPlugin.stats(r, now), row = document.createElement('div'); row.className = 'xpt-row'; row.dataset.skill = String(r.skill);
      const top = document.createElement('div'); top.className = 'xpt-top';
      const img = this.ctx.ui.sprite(SKILL_SPRITES[r.skill]), c = document.createElement('canvas'); c.width = 25; c.height = 25;
      if (img) { const w = (img as HTMLCanvasElement).width, h = (img as HTMLCanvasElement).height; c.getContext('2d')!.drawImage(img, (25 - w) >> 1, (25 - h) >> 1); }
      const x = Object.assign(document.createElement('button'), { className: 'xpt-x', textContent: '↺', type: 'button', title: `Reset ${r.name}` }); x.onclick = () => { this.reset(r.skill); this.renderPanel(el); };
      top.append(c, Object.assign(document.createElement('span'), { className: 'xpt-name', textContent: `${r.name} ${s.level}` }), x);
      const grid = document.createElement('div'); grid.className = 'xpt-grid';
      const cell = (k: string, v: string) => { const sp = document.createElement('span'); sp.append(`${k} `, Object.assign(document.createElement('b'), { textContent: v })); grid.append(sp); };
      cell('Gained:', fmt(r.gained)); cell('XP/h:', fmt(s.rate));
      cell('Left:', s.max ? 'max' : fmt(s.left)); cell('Actions:', s.max ? '-' : s.actionsLeft ? fmt(s.actionsLeft) : '-');
      cell('Time left:', s.max ? '-' : fmtDuration(s.timeLeftMs)); cell('Done:', String(r.actions));
      const bar = document.createElement('div'); bar.className = 'xpt-bar'; bar.title = s.max ? 'Maximum level' : `${fmt(s.left)} xp to level ${s.level + 1}`;
      const fill = document.createElement('i'); fill.style.width = `${(s.progress * 100).toFixed(1)}%`;
      bar.append(fill, Object.assign(document.createElement('em'), { textContent: s.max ? 'max' : `${Math.floor(s.progress * 100)}% to ${s.level + 1}` }));
      row.append(top, grid, bar); kids.push(row);
    }
    host.replaceChildren(...kids);
  }

  onRender(g: OverlayGraphics) {
    const c = this.ctx.config as { overlay: boolean; x: number; y: number; color: string }, now = this.now(), rows = this.visible(now);
    if (!rows.length || !c.overlay) return;
    const w = 168, h = 18 + rows.length * 16;
    g.ctx.fillStyle = 'rgba(0,0,0,0.55)'; g.ctx.fillRect(c.x, c.y, w, h);
    g.text('XP gained', c.x + 6, c.y + 13, { align: 'left', color: '#ffffff', font: 'bold 11px Arial, sans-serif' });
    rows.forEach((r, i) => g.text(`${r.name} ${r.level}: ${r.gained.toLocaleString('en-US')} (${XpTrackerPlugin.perHour(r, now).toLocaleString('en-US')}/h)`, c.x + 6, c.y + 29 + i * 16, { align: 'left', color: c.color, font: '11px Arial, sans-serif' }));
  }
}
