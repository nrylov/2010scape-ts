import type { ConfigSchema, OverlayRect, OverlayView, MouseInfo, Plugin, PluginContext } from '../api.ts';
import { SKILL_SPRITES, XP_TABLE, maxLevel, xpForLevel } from './skills.ts';
import { XpTrackerPlugin } from './xp-tracker.ts';

const schema = [
  { key: 'durationSec', type: 'number', label: 'Show for (s)', default: 10, min: 2, max: 120, integer: true, description: 'How long a globe stays after its last XP gain before fading out' },
  { key: 'size', type: 'number', label: 'Globe size (px)', default: 40, min: 24, max: 72, integer: true },
  { key: 'virtualLevels', type: 'boolean', label: 'Virtual levels past 99', default: false, description: 'Levels (and the ring) continue up to 120 instead of stopping at the maximum' },
  { key: 'totalLevel', type: 'boolean', label: 'Total level in the tooltip', default: false },
  { key: 'offsetX', type: 'number', label: 'Horizontal offset (px)', default: 0, min: -600, max: 600, integer: true, description: 'From the top centre of the game view; the globes still keep clear of the interfaces' },
  { key: 'offsetY', type: 'number', label: 'Vertical offset (px)', default: 0, min: 0, max: 400, integer: true },
] as const satisfies ConfigSchema;

export interface Globe { skill: number; name: string; xp: number; at: number }
export const MAX_GLOBES = 5, GAP = 6, FADE_MS = 600, TAP_MS = 5000;
const FADE_STEPS = 6, EDGE = 4;

export function globeLevel(xp: number, skill: number, virtual: boolean) {
  const max = virtual ? XP_TABLE.length : maxLevel(skill); let level = 1;
  while (level < max && xp >= XP_TABLE[level]) level++;
  const atMax = level >= max, lo = xpForLevel(level), hi = atMax ? lo : xpForLevel(level + 1);
  return { level, atMax, left: atMax ? 0 : hi - xp, progress: atMax ? 1 : Math.max(0, Math.min(1, (xp - lo) / (hi - lo))) };
}

/** Where a row of up to `count` globes of diameter `d` goes: as near the top centre (+ offset) as the obstacles allow, in the upper
 *  half of the view; fewer globes when the full row fits nowhere, undefined when not even one does. */
export function placeRow(view: { width: number; height: number }, obstacles: readonly OverlayRect[], count: number, d: number, offset = { x: 0, y: 0 }) {
  const tops = [...new Set([EDGE, ...obstacles.map(o => Math.ceil(o.y + o.h) + EDGE)])].map(y => Math.max(0, y + offset.y)).sort((a, b) => a - b).filter(y => y + d <= view.height / 2);
  for (let n = count; n > 0; n--) {
    const w = n * d + (n - 1) * GAP, hi = view.width - w - EDGE, ideal = (view.width - w) / 2 + offset.x;
    if (hi < EDGE) continue;
    const clamp = (x: number) => Math.round(Math.max(EDGE, Math.min(hi, x)));
    for (const y of tops) {
      const row = obstacles.filter(o => o.y < y + d + 2 && o.y + o.h > y - 2);
      let best: number | undefined;
      for (const c of [ideal, ...row.flatMap(o => [o.x - w - EDGE, o.x + o.w + EDGE])]) {
        const x = clamp(c);
        if (row.some(o => o.x < x + w && o.x + o.w > x)) continue;
        if (best === undefined || Math.abs(x - ideal) < Math.abs(best - ideal)) best = x;
      }
      if (best !== undefined) return { x: best, y, n, width: w };
    }
  }
  return undefined;
}

/** RuneLite / OSRS "XP globes": a circle per recently trained skill near the top centre of the game view with the original skill icon
 *  and a ring showing progress to the next level. Hover (tap on touch screens) for the figures. Drawn on one small retained canvas. */
export class XpGlobesPlugin implements Plugin {
  readonly id = 'xp-globes';
  readonly name = 'XP globes';
  readonly description = 'Circles at the top of the game view for skills gaining XP, with progress to the next level; hover or tap for details.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'skills'];
  readonly enabledByDefault = false;
  readonly config = schema;
  /** Shown globes, ordered by skill. */
  globes: Globe[] = [];
  private readonly sessions = new Map<number, { gained: number; first: number }>();
  private ctx!: PluginContext;
  private view: OverlayView | undefined;
  private rect: { x: number; y: number; width: number; height: number } | undefined;
  private shown: (Globe & { alpha: number })[] = [];
  private pinned: { skill: number; until: number } | undefined;
  private swallowUp = false;
  /** Time source and touch-screen test (tests). */
  now = () => performance.now();
  touch = () => !!globalThis.document?.documentElement.classList.contains('rs-mobile');

  private get cfg() { return this.ctx.config as unknown as { durationSec: number; size: number; virtualLevels: boolean; totalLevel: boolean; offsetX: number; offsetY: number }; }

  start(ctx: PluginContext) {
    this.ctx = ctx; this.clear();
    ctx.on('skill', e => {
      if (e.gained <= 0) return; // login baseline, level-only changes
      const now = this.now(), s = this.sessions.get(e.skill) ?? { gained: 0, first: now };
      s.gained += e.gained; this.sessions.set(e.skill, s);
      const old = this.globes.find(g => g.skill === e.skill);
      if (old) { old.xp = e.xp; old.at = now; return; }
      this.globes.push({ skill: e.skill, name: e.name, xp: e.xp, at: now });
      if (this.globes.length > MAX_GLOBES) this.globes.splice(this.globes.indexOf(this.globes.reduce((a, b) => b.at < a.at ? b : a)), 1);
      this.globes.sort((a, b) => a.skill - b.skill);
    });
    ctx.on('logout', () => this.clear());
    ctx.ui.addOverlay({ id: 'row', draggable: false, retained: view => this.frame(view), render: g => this.draw(g) });
  }
  stop() { this.clear(); }
  private clear() { this.globes = []; this.shown = []; this.sessions.clear(); this.rect = undefined; this.pinned = undefined; this.swallowUp = false; }

  /** Index of the drawn globe under a viewport point, -1 = none. */
  globeAt(p: { x: number; y: number }) {
    const r = this.rect; if (!r) return -1;
    const d = this.cfg.size;
    return this.shown.findIndex((_, i) => Math.hypot(p.x - (r.x + i * (d + GAP) + d / 2), p.y - (r.y + d / 2)) <= d / 2);
  }

  frame(view: OverlayView) {
    this.view = view; this.rect = undefined; this.shown = [];
    if (!this.globes.length) return undefined;
    const now = this.now(), life = this.cfg.durationSec * 1000, d = this.cfg.size;
    this.globes = this.globes.filter(g => now - g.at < life + FADE_MS);
    if (this.pinned && now >= this.pinned.until) this.pinned = undefined;
    if (!this.globes.length) return undefined;
    const at = placeRow(view, view.obstacles(), this.globes.length, d, { x: this.cfg.offsetX, y: this.cfg.offsetY });
    if (!at) return undefined;
    // too narrow for all of them: the most recently trained ones
    const fit = at.n < this.globes.length ? [...this.globes].sort((a, b) => b.at - a.at).slice(0, at.n).sort((a, b) => a.skill - b.skill) : this.globes;
    this.rect = { x: at.x, y: at.y, width: at.width, height: d };
    this.shown = fit.map(g => ({ ...g, alpha: 1 }));
    const hover = this.pinned ? fit.findIndex(g => g.skill === this.pinned!.skill) : this.touch() ? -1 : this.globeAt(view.pointer());
    if (hover >= 0) { fit[hover].at = now; this.tooltip(fit[hover]); } // looking at a globe keeps it
    this.shown = fit.map(g => ({ ...g, alpha: Math.max(1, Math.ceil(Math.min(1, (life + FADE_MS - (now - g.at)) / FADE_MS) * FADE_STEPS)) / FADE_STEPS }));
    const key = this.shown.map(g => `${g.skill}:${g.xp}:${g.alpha}:${this.ctx.ui.sprite(SKILL_SPRITES[g.skill]) ? 1 : 0}`).join(',') + `:${this.cfg.virtualLevels}`;
    return { ...this.rect, key };
  }

  draw(g: CanvasRenderingContext2D) {
    const d = this.cfg.size, ring = Math.max(2.5, d / 13), r = d / 2 - ring / 2 - 0.5;
    this.shown.forEach((globe, i) => {
      const cx = i * (d + GAP) + d / 2, cy = d / 2, s = globeLevel(globe.xp, globe.skill, this.cfg.virtualLevels);
      g.globalAlpha = globe.alpha;
      g.beginPath(); g.arc(cx, cy, d / 2 - 0.5, 0, Math.PI * 2); g.fillStyle = 'rgba(46,40,31,0.85)'; g.fill();
      g.lineWidth = ring; g.strokeStyle = '#14100a'; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = s.atMax ? '#ffd23f' : '#ff981f';
      if (s.progress > 0) { g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + s.progress * Math.PI * 2); g.stroke(); }
      const img = this.ctx.ui.sprite(SKILL_SPRITES[globe.skill]) as HTMLCanvasElement | undefined;
      if (!img?.width) return;
      const k = Math.min(1.6, d * 0.6 / Math.max(img.width, img.height)), w = img.width * k, h = img.height * k;
      g.drawImage(img, cx - w / 2, cy - h / 2, w, h);
    });
    g.globalAlpha = 1;
  }

  tooltipLines(globe: Globe): string[] {
    const s = globeLevel(globe.xp, globe.skill, this.cfg.virtualLevels), rec = this.sessions.get(globe.skill);
    const n = (v: number) => Math.round(v).toLocaleString('en-US'), line = (k: string, v: string) => `<col=ff981f>${k}: </col>${v}`;
    const out = [`${globe.name} <col=ff981f>level </col>${s.level}`, line('XP', n(globe.xp)), s.atMax ? 'Maximum level' : line('To next level', n(s.left))];
    if (rec) out.push(line('XP/hour', n(XpTrackerPlugin.perHour(rec, this.now()))));
    if (this.cfg.totalLevel) out.push(line('Total level', n(SKILL_SPRITES.reduce((sum, _, i) => sum + globeLevel(this.ctx.world.xp(i), i, this.cfg.virtualLevels).level, 0))));
    return out;
  }
  private tooltip(globe: Globe) { for (const l of this.tooltipLines(globe)) this.ctx.ui.tooltip(l); }

  /** A left click / tap on a globe is kept from the scene (no accidental walking); on touch it shows the figures for a few seconds. */
  onMouse(m: MouseInfo) {
    if (m.type === 'up') { const up = this.swallowUp; this.swallowUp = false; return up; }
    if (m.type !== 'down' || m.button !== 0 || !this.view) return false;
    const i = m.overUi ? -1 : this.globeAt(this.view.pointer()), was = this.pinned?.skill;
    this.pinned = undefined;
    if (i < 0) return false;
    const skill = this.shown[i].skill;
    if (this.touch() && was !== skill) this.pinned = { skill, until: this.now() + TAP_MS };
    return this.swallowUp = true;
  }
}
