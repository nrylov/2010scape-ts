import type { InfoBoxIcon, OverlayPosition, OverlayRect, OverlayView } from './api.ts';
import type { PluginManager } from './manager.ts';
import { colourRuns, type OverlayItem } from './ui-hub.ts';

/** RuneLite's standard overlay background (ComponentConstants.STANDARD_BACKGROUND_COLOR) and its outline. */
const BG = 'rgba(70,61,50,0.61)', BORDER = 'rgba(56,48,35,1)', BORDER_IN = 'rgba(90,82,69,1)';
const CSS = `
.pso{position:absolute;z-index:3;pointer-events:none;image-rendering:auto}
.pso-drag .pso[data-drag]{pointer-events:auto;outline:1px dashed #ffff00;cursor:move}
.pso-ib{display:flex;flex-wrap:wrap;gap:2px;max-width:340px}
.pso-box{position:relative;width:35px;height:35px;background:${BG};border:1px solid ${BORDER};box-shadow:inset 0 0 0 1px ${BORDER_IN};box-sizing:border-box;display:flex;align-items:center;justify-content:center;font:bold 11px Verdana,Arial,sans-serif;color:#fff}
.pso-box canvas{max-width:31px;max-height:31px}
.pso-box b{position:absolute;left:0;right:1px;bottom:0;text-align:right;font:bold 10px Verdana,Arial,sans-serif;text-shadow:1px 1px #000;white-space:nowrap}
.pso-tip{position:absolute;z-index:4;pointer-events:none;background:${BG};border:1px solid ${BORDER};box-shadow:inset 0 0 0 1px ${BORDER_IN};padding:3px 6px;font:bold 12px Verdana,Arial,sans-serif;text-shadow:1px 1px #000;white-space:nowrap;display:none}
.pso-tip div+div{margin-top:2px}
`;
const INFOBOX_KEY = 'infoboxes';

/** Draws the plugins' screen overlays (anchored, Alt+drag movable, positions saved), the info-box row and the pointer tooltip on DOM
 *  layers over the stage. Coordinates: CSS pixels relative to the 3D viewport rectangle (`layout`). One per PluginHost. */
export class ScreenOverlayRenderer {
  private readonly root = document.createElement('div');
  private readonly scratch = document.createElement('canvas');
  private readonly sctx = this.scratch.getContext('2d')!;
  private readonly els = new Map<string, HTMLCanvasElement>();
  private readonly ib = document.createElement('div');
  private readonly boxes = new Map<string, { el: HTMLElement; icon: HTMLElement; text: HTMLElement; iconKey: string }>();
  private readonly tip = document.createElement('div');
  private vp = { x: 0, y: 0, w: 0, h: 0 };
  private mouse = { x: -1, y: -1 };
  private drag: { key: string; el: HTMLElement; dx: number; dy: number } | undefined;
  private readonly offs: (() => void)[] = [];
  private lastTip = '';
  /** Retained overlays: what each element currently shows. */
  private readonly drawn = new Map<HTMLCanvasElement, string>();
  private readonly view: OverlayView = {
    width: 0, height: 0,
    pointer: () => ({ x: this.mouse.x - this.vp.x, y: this.mouse.y - this.vp.y }),
    obstacles: () => this.obstacles(),
  };

  constructor(private readonly stage: HTMLElement, private readonly plugins: PluginManager) {
    const style = document.createElement('style'); style.textContent = CSS;
    this.root.append(style, this.ib, this.tip);
    this.root.setAttribute('data-plugin-ui', ''); this.root.className = 'pso-root';
    this.ib.className = 'pso pso-ib'; this.ib.dataset.drag = INFOBOX_KEY;
    this.tip.className = 'pso-tip';
    stage.append(this.root);
    const listen = <K extends keyof WindowEventMap>(n: K, f: (e: WindowEventMap[K]) => void) => { window.addEventListener(n, f as EventListener, true); this.offs.push(() => window.removeEventListener(n, f as EventListener, true)); };
    const alt = (e: KeyboardEvent | MouseEvent) => this.root.classList.toggle('pso-drag', e.altKey || !!this.drag);
    listen('keydown', alt); listen('keyup', alt);
    listen('blur', () => this.root.classList.remove('pso-drag'));
    listen('mousemove', e => {
      const r = this.stage.getBoundingClientRect(); this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (this.drag) { this.drag.el.style.left = `${this.mouse.x - this.drag.dx}px`; this.drag.el.style.top = `${this.mouse.y - this.drag.dy}px`; }
      alt(e);
    });
    listen('mousedown', e => {
      const t = (e.target as Element | null)?.closest?.('[data-drag]') as HTMLElement | null;
      if (!t || !e.altKey || e.button !== 0 || !this.root.contains(t)) return;
      const r = t.getBoundingClientRect();
      this.drag = { key: t.dataset.drag!, el: t, dx: e.clientX - r.left, dy: e.clientY - r.top };
      e.preventDefault(); e.stopImmediatePropagation();
    });
    listen('mouseup', e => {
      if (!this.drag) return;
      const d = this.drag; this.drag = undefined;
      this.plugins.ui.setPosition(d.key, { x: parseFloat(d.el.style.left) - this.vp.x, y: parseFloat(d.el.style.top) - this.vp.y });
      e.preventDefault(); e.stopImmediatePropagation(); alt(e);
    });
  }

  layout(left: number, top: number, w: number, h: number) { this.vp = { x: left, y: top, w, h }; }

  frame() {
    const hub = this.plugins.ui, vp = this.vp, dpr = window.devicePixelRatio || 1;
    const cursor: Record<OverlayPosition, number> = { 'top-left': 22, 'top-right': 4, 'bottom-left': 4, 'bottom-right': 4, 'top-center': 4 };
    // ---- info boxes (top-left, first)
    const boxes = hub.sortedInfoBoxes();
    const seen = new Set<string>();
    for (const b of boxes) {
      seen.add(b.key);
      let v = this.boxes.get(b.key);
      if (!v) { const el = document.createElement('div'), icon = document.createElement('span'), text = document.createElement('b'); el.className = 'pso-box'; el.append(icon, text); el.dataset.box = b.key; v = { el, icon, text, iconKey: '' }; this.boxes.set(b.key, v); }
      if (v.el.parentElement !== this.ib || this.ib.children[boxes.indexOf(b)] !== v.el) this.ib.insertBefore(v.el, this.ib.children[boxes.indexOf(b)] ?? null);
      const text = this.plugins.guard(b.plugin, 'infobox', () => b.spec.text()) ?? '', color = this.plugins.guard(b.plugin, 'infobox', () => b.spec.color?.()) ?? '#ffffff';
      if (v.text.textContent !== text) v.text.textContent = text;
      if (v.text.style.color !== color) v.text.style.color = color;
      this.icon(v, b.spec.icon);
    }
    for (const [k, v] of this.boxes) if (!seen.has(k)) { v.el.remove(); this.boxes.delete(k); }
    if (boxes.length) {
      this.ib.style.display = '';
      const p = hub.position(INFOBOX_KEY), r = this.ib.getBoundingClientRect();
      if (!this.drag || this.drag.el !== this.ib) this.place(this.ib, p ? p.x : 4, p ? p.y : cursor['top-left'], r.width, r.height);
      if (!p) cursor['top-left'] += r.height + 4;
      // pointer over a box: its tooltip
      if (!this.drag) for (const b of boxes) { const el = this.boxes.get(b.key)!.el, q = el.getBoundingClientRect(), s = this.stage.getBoundingClientRect(), mx = this.mouse.x + s.left, my = this.mouse.y + s.top; if (mx >= q.left && mx < q.right && my >= q.top && my < q.bottom) { const t = this.plugins.guard(b.plugin, 'infobox', () => b.spec.tooltip?.()); if (t) hub.addTooltip(t); } }
    } else this.ib.style.display = 'none';
    // ---- overlays
    const live = new Set<string>();
    const ctx = this.sctx;
    for (const o of hub.overlays.values()) {
      live.add(o.key);
      if (o.spec.retained) { this.retained(o, dpr); continue; }
      if (this.scratch.width !== Math.ceil(600 * dpr)) { this.scratch.width = this.scratch.height = Math.ceil(600 * dpr); }
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, this.scratch.width, this.scratch.height); ctx.save(); ctx.scale(dpr, dpr);
      const size = this.plugins.guard(o.plugin, 'overlay ' + o.spec.id, () => o.spec.render(ctx)); ctx.restore();
      const el = this.element(o.key);
      if (o.spec.draggable !== false) el.dataset.drag = o.key; else delete el.dataset.drag;
      const w = Math.min(600, Math.ceil(size?.width ?? 0)), h = Math.min(600, Math.ceil(size?.height ?? 0));
      if (!w || !h) { el.style.display = 'none'; continue; }
      el.style.display = '';
      const pw = Math.ceil(w * dpr), ph = Math.ceil(h * dpr);
      if (el.width !== pw) el.width = pw; if (el.height !== ph) el.height = ph;
      el.style.width = `${w}px`; el.style.height = `${h}px`;
      const ec = el.getContext('2d')!; ec.clearRect(0, 0, pw, ph); ec.drawImage(this.scratch, 0, 0, pw, ph, 0, 0, pw, ph);
      if (this.drag?.el === el) continue;
      const saved = hub.position(o.key), pos = o.spec.position ?? 'top-left';
      if (saved) { this.place(el, saved.x, saved.y, w, h); continue; }
      let x = 4, y = 4;
      if (pos === 'top-left') { y = cursor[pos]; cursor[pos] += h + 4; }
      else if (pos === 'top-right') { x = vp.w - w - 4; y = cursor[pos]; cursor[pos] += h + 4; }
      else if (pos === 'top-center') { x = (vp.w - w) / 2; y = cursor[pos]; cursor[pos] += h + 4; }
      else if (pos === 'bottom-left') { y = vp.h - h - cursor[pos]; cursor[pos] += h + 4; }
      else { x = vp.w - w - 4; y = vp.h - h - cursor[pos]; cursor[pos] += h + 4; }
      this.place(el, x, y, w, h);
    }
    for (const [k, el] of this.els) if (!live.has(k)) { this.drawn.delete(el); el.remove(); this.els.delete(k); }
    // ---- tooltip (after everything that may add one)
    this.drawTooltip(hub.takeTooltips());
  }
  private element(key: string) {
    let el = this.els.get(key);
    if (!el) { el = document.createElement('canvas'); el.className = 'pso'; el.dataset.overlay = key; this.els.set(key, el); this.root.append(el); }
    return el;
  }
  private retained(o: OverlayItem, dpr: number) {
    const view = this.view; view.width = this.vp.w; view.height = this.vp.h;
    const r = view.width ? this.plugins.guard(o.plugin, 'overlay ' + o.spec.id, () => o.spec.retained!(view)) : undefined;
    const el = this.els.get(o.key);
    // hidden: drop the element so its backing store is freed
    if (!r || !r.width || !r.height) { if (el) { this.drawn.delete(el); el.remove(); this.els.delete(o.key); } return; }
    const c = el ?? this.element(o.key), key = `${dpr}|${r.width}x${r.height}|${r.key}`;
    if (this.drawn.get(c) !== key) {
      c.width = Math.ceil(r.width * dpr); c.height = Math.ceil(r.height * dpr); // also clears
      c.style.width = `${r.width}px`; c.style.height = `${r.height}px`;
      const ctx = c.getContext('2d')!; ctx.save(); ctx.scale(dpr, dpr);
      this.plugins.guard(o.plugin, 'overlay ' + o.spec.id, () => o.spec.render(ctx)); ctx.restore();
      this.drawn.set(c, key);
    }
    const left = `${this.vp.x + r.x}px`, top = `${this.vp.y + r.y}px`;
    if (c.style.left !== left) c.style.left = left;
    if (c.style.top !== top) c.style.top = top;
  }
  private obstacles(): OverlayRect[] {
    const out = (this.plugins.ui.services.obstacles?.() ?? []).map(q => ({ x: q.x - this.vp.x, y: q.y - this.vp.y, w: q.w, h: q.h }));
    const s = this.stage.getBoundingClientRect();
    for (const el of [this.ib, ...document.querySelectorAll<HTMLElement>('[data-mobile-shell]')]) {
      const q = el.getBoundingClientRect();
      if (q.width && q.height && q.width * q.height < this.vp.w * this.vp.h / 2) out.push({ x: q.left - s.left - this.vp.x, y: q.top - s.top - this.vp.y, w: q.width, h: q.height });
    }
    return out;
  }
  private place(el: HTMLElement, x: number, y: number, w: number, h: number) {
    const vp = this.vp, cx = Math.max(0, Math.min(vp.w - w, x)), cy = Math.max(0, Math.min(vp.h - h, y));
    el.style.left = `${vp.x + cx}px`; el.style.top = `${vp.y + cy}px`;
  }
  private icon(v: { icon: HTMLElement; iconKey: string }, icon: InfoBoxIcon) {
    const ui = this.plugins.ui.services;
    let img: CanvasImageSource | undefined, key: string;
    if ('item' in icon) { key = `i${icon.item}:${icon.amount ?? 1}`; img = ui.itemIcon?.(icon.item, icon.amount ?? 1); }
    else if ('sprite' in icon) { key = `s${icon.sprite}:${icon.frame ?? 0}`; img = ui.sprite?.(icon.sprite, icon.frame ?? 0); }
    else { key = `t${icon.text}`; if (v.iconKey !== key) { v.icon.textContent = icon.text; v.icon.style.color = icon.color ?? '#ffff00'; v.iconKey = key; } return; }
    if (v.iconKey === key || !img) return;
    const c = document.createElement('canvas'), w = (img as HTMLCanvasElement).width || 32, h = (img as HTMLCanvasElement).height || 32;
    c.width = w; c.height = h; c.getContext('2d')!.drawImage(img, 0, 0);
    v.icon.replaceChildren(c); v.iconKey = key;
  }
  private drawTooltip(lines: string[]) {
    const tip = this.tip, key = lines.join('\n');
    if (!lines.length || this.mouse.x < 0) { tip.style.display = 'none'; this.lastTip = ''; return; }
    if (key !== this.lastTip) {
      tip.replaceChildren(...lines.map(l => { const d = document.createElement('div'); for (const r of colourRuns(l)) { const s = document.createElement('span'); s.textContent = r.text; s.style.color = r.color; d.append(s); } return d; }));
      this.lastTip = key;
    }
    tip.style.display = 'block';
    const sw = this.stage.clientWidth, sh = this.stage.clientHeight, w = tip.offsetWidth, h = tip.offsetHeight;
    let x = this.mouse.x + 12, y = this.mouse.y + 18;
    if (x + w > sw) x = this.mouse.x - w - 4; if (y + h > sh) y = this.mouse.y - h - 4;
    tip.style.left = `${Math.max(0, x)}px`; tip.style.top = `${Math.max(0, y)}px`;
  }
  /** Tooltip text for tests. */
  get tooltipText() { return this.tip.style.display === 'none' ? '' : this.tip.textContent ?? ''; }
  dispose() { for (const f of this.offs) f(); this.root.remove(); }
}
