/**
 * Mobile shell (docs/MOBILE-PLAN.md): OSRS Mobile style rails around the original 623 frame. It owns the #stage insets (the frame
 * fills the stage through computeLayout's fill rule), shows the 16 original side stones as large buttons (pixels copied live from the
 * interface canvas, taps go to the original stone), magnifies the open side panel and the chat (original pixels, touches mapped back),
 * runs the touch layer and the keyboard bridge, and turns the plugin sidebar into a drawer.
 */
import type { Login623 } from '../login/Login623.ts';
import type { SessionFlow } from '../lobby/flow.ts';
import type { PluginManager } from '../plugins/manager.ts';
import type { PluginSidebar } from '../plugins/sidebar.ts';
import type { Rs623Ui } from '../ui/Rs623Ui.ts';
import { computeMobileLayout, fitInto, unmagnify, STONE_ORDER, type Insets, type MobileLayout, type Rect } from '../layout/mobile.ts';
import { TouchInput, SHELL_ATTR, type TouchSurface } from './touch.ts';
import { VirtualKeyboard, pressKey } from './keyboard.ts';
import { drawGlyph, type Glyph, STONE_BG, STONE_EDGE, STONE_HI, GOLD, PARCH } from './icons.ts';
import { overlaySprites } from '../cache/overlaySprites.ts';
import { PackFeedback } from './feedback.ts';
import { storeChoice, storedChoice, type MobileChoice } from './mode.ts';

export interface ShellDeps { stage: HTMLElement; login: Login623; flow: SessionFlow; plugins: PluginManager; sidebar: PluginSidebar }
interface UiPrefs { collapsed: boolean; magnify: boolean | null; chat: boolean; invertX: boolean; invertY: boolean; drag: boolean }
const PREFS_KEY = 'rs623-mobile-ui';
/** Overlay-pack icon for a hotkey glyph (docs/MOBILE-PLAN.md section 9): the dedicated hotkey sprite, else a generic pack icon; undefined -> the code-drawn glyph. */
const PACK_FALLBACK: Partial<Record<Glyph, string>> = { plugins: 'plugin-config', panel: 'plugin-search' };
/** The original stone widget (the clickable one) shows a highlight sprite only while its panel is open (746:36..51 in the cache: sprite -1 idle, 1836 open). */
export function selectedStones(list: { name: string; sprite: number }[]): Set<string> {
  return new Set(list.filter(s => s.sprite > 0).map(s => s.name));
}
export function packGlyph(g: Glyph): HTMLCanvasElement | undefined {
  return overlaySprites.canvas(`hotkey-${g}`) ?? (overlaySprites.hasName(`hotkey-${g}`) || !PACK_FALLBACK[g] ? undefined : overlaySprites.canvas(PACK_FALLBACK[g]!));
}
type Hit = { widget: { id: number; childIndex: number; parent: number; options: readonly (string | null)[]; listeners: Map<number, unknown[]> }; x: number; y: number; w: number; h: number; clip: [number, number, number, number] };

const CSS = `
html.rs-mobile,html.rs-mobile body{overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
html.rs-mobile #stage{touch-action:none}
.rsm-rail{position:fixed;z-index:50;display:flex;gap:4px;box-sizing:border-box;padding:2px;background:#000;touch-action:manipulation}
.rsm-rail.col{flex-direction:column}.rsm-rail.row{flex-direction:row}
.rsm-stones{display:grid;gap:0;align-content:start}
.rsm-btn{border:2px solid ${STONE_EDGE};border-radius:6px;background:linear-gradient(${STONE_HI},${STONE_BG});padding:0;display:flex;align-items:center;justify-content:center;touch-action:manipulation;cursor:pointer}
.rsm-btn[aria-pressed=true]{border-color:${GOLD}}
.rsm-btn canvas{pointer-events:none}
.rsm-stone{border:0;background:#000;padding:0;display:flex;align-items:center;justify-content:center;touch-action:manipulation}
.rsm-stone canvas{image-rendering:pixelated;pointer-events:none}
.rsm-mag{position:fixed;z-index:40;touch-action:none;image-rendering:auto;border:2px solid ${STONE_EDGE};box-sizing:content-box;background:#000;display:none}
.rsm-dock{position:fixed;z-index:39;background:#000}
.rsm-more{position:fixed;z-index:70;display:none;flex-direction:column;gap:6px;padding:10px;background:${STONE_BG};border:2px solid ${STONE_EDGE};border-radius:6px;font:14px Verdana,Arial,sans-serif;color:${PARCH};min-width:220px;max-height:calc(100% - 12px);max-height:calc(100dvh - 12px);overflow-y:auto;box-sizing:border-box}
.rsm-more.open{display:flex}.rsm-more button{min-height:44px;flex:none;font:inherit;color:${PARCH};background:${STONE_HI};border:2px solid ${STONE_EDGE};border-radius:5px;text-align:left;padding:0 10px}
.rsm-quick{display:flex;gap:8px}.rsm-quick button{width:52px;min-height:44px;padding:0;display:flex;align-items:center;justify-content:center;text-align:center}.rsm-quick button:disabled{opacity:.4}.rsm-quick canvas{pointer-events:none}
.rsm-more b{color:${GOLD};font-size:13px}
`;

export class MobileShell {
  readonly touch: TouchInput;
  readonly keyboard = new VirtualKeyboard();
  private readonly feedback = new PackFeedback();
  layout?: MobileLayout;
  private prefs: UiPrefs = { collapsed: false, magnify: null, chat: false, invertX: false, invertY: false, drag: false };
  private readonly style = document.createElement('style');
  private readonly hotRail = this.el('div', 'rsm-rail');
  private readonly stoneRail = this.el('div', 'rsm-rail');
  private readonly stoneGrid = this.el('div', 'rsm-stones');
  private readonly dockBg = this.el('div', 'rsm-dock');
  private readonly panelMag = this.el('canvas', 'rsm-mag');
  private readonly chatMag = this.el('canvas', 'rsm-mag');
  private readonly more = this.el('div', 'rsm-more');
  private readonly hot = new Map<string, HTMLButtonElement>();
  private readonly stones: { name: string; btn: HTMLButtonElement; canvas: HTMLCanvasElement; rect?: Rect }[] = [];
  private readonly mags = new Map<HTMLCanvasElement, { src?: Rect; dst?: Rect }>();
  private key = '';
  private inGameState = false;
  private raf = 0; private poll = 0;
  private readonly offs: (() => void)[] = [];

  constructor(private readonly d: ShellDeps) {
    try { Object.assign(this.prefs, JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')); } catch { /* defaults */ }
    document.documentElement.classList.add('rs-mobile');
    this.style.textContent = CSS; document.head.append(this.style);
    this.meta();
    this.hotRail.setAttribute('aria-label', 'Mobile hotkeys'); this.stoneRail.setAttribute('aria-label', 'Side stones');
    this.stoneRail.append(this.stoneGrid);
    document.body.append(this.dockBg, this.hotRail, this.stoneRail, this.panelMag, this.chatMag, this.more);
    this.mags.set(this.panelMag, {}); this.mags.set(this.chatMag, {});
    this.touch = new TouchInput({ stage: d.stage, surface: () => this.surface(), camera: (y, p, z) => d.plugins.nudgeCamera(y, p, z), invert: () => ({ x: this.prefs.invertX, y: this.prefs.invertY }), feedback: this.feedback });
    for (const m of this.mags.keys()) this.touch.setRemap(m, () => this.mapper(m));
    d.sidebar.setDrawer(true);
    this.buildHotkeys(); this.buildStones(); this.buildMore();
    this.offs.push(overlaySprites.onChange(() => { this.paintHotkeys(); this.feedback.reset(); this.renderMore(); })); // the optional icon pack arrives after the shell is built
    const onResize = () => this.apply();
    window.addEventListener('resize', onResize); window.addEventListener('orientationchange', onResize);
    this.offs.push(() => { window.removeEventListener('resize', onResize); window.removeEventListener('orientationchange', onResize); });
    // close the drawer / more menu when the game is touched
    const outside = (e: PointerEvent) => { const t = e.target as Element | null; if (!t) return;
      if (d.sidebar.drawerOpen && !t.closest('.rsb') && !t.closest('[data-hot="plugins"]')) d.sidebar.drawerOpen = false;
      if (this.more.classList.contains('open') && !t.closest('.rsm-more') && !t.closest('[data-hot="more"]')) this.more.classList.remove('open'); };
    window.addEventListener('pointerdown', outside, true); this.offs.push(() => window.removeEventListener('pointerdown', outside, true));
    this.poll = window.setInterval(() => this.refresh(), 200);
    const frame = () => { this.drawMags(); this.raf = requestAnimationFrame(frame); }; this.raf = requestAnimationFrame(frame);
    this.apply();
  }

  // ---- surfaces ----
  /** The interface the player currently sees: the world's, or the title/lobby screens'. */
  private ui(): Rs623Ui | undefined {
    const v = this.d.flow.active()?.view;
    if (v && v.ui.canvas.style.display !== 'none' && v.ui.isActive) return v.ui;
    return this.d.login.ui;
  }
  get inGame() { const v = this.d.flow.active()?.view; return !!v && v.ui.canvas.style.display !== 'none' && v.ui.isActive; }
  private logical(ui: Rs623Ui, x: number, y: number) { const r = ui.canvas.getBoundingClientRect(); return { x: (x - r.left) * ui.canvas.width / Math.max(1, r.width), y: (y - r.top) * ui.canvas.height / Math.max(1, r.height) }; }
  private surface(): TouchSurface | undefined {
    const ui = this.ui(); if (!ui) return undefined;
    const game = this.inGame, stage = this.d.stage;
    return {
      classify: (x, y) => {
        if (!game) return 'ui';
        if (ui.menu.open) { const p = this.logical(ui, x, y); return ui.menu.outside(p.x, p.y) ? 'dismiss' : 'menu'; }
        if (!ui.eventOverUi({ clientX: x, clientY: y } as MouseEvent)) return 'scene';
        if (this.prefs.drag) return 'ui';
        const p = this.logical(ui, x, y);
        const scroll = (ui.painter.hits as unknown as Hit[]).some(h => p.x >= h.clip[0] && p.y >= h.clip[1] && p.x < h.clip[2] && p.y < h.clip[3] && (h.widget.listeners.get(1417)?.[0] ?? -1) !== -1);
        return scroll ? 'scroll' : 'ui';
      },
      outsideOpenMenu: (x, y) => { if (!ui.menu.open) return false; const p = this.logical(ui, x, y); return ui.menu.outside(p.x, p.y); },
      menuOpen: () => ui.menu.open,
      viewSize: () => ({ w: stage.clientWidth, h: stage.clientHeight }),
    };
  }

  // ---- layout ----
  private insets(): Insets {
    const q = new URLSearchParams(location.search).get('mobilesafe');
    if (q) { const [t, r, b, l] = q.split(',').map(n => Number(n) || 0); return { top: t, right: r ?? 0, bottom: b ?? 0, left: l ?? 0 }; }
    const p = document.createElement('div');
    p.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.append(p); const cs = getComputedStyle(p);
    const v = { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 };
    p.remove(); return v;
  }
  /** Recomputes the shell geometry; the stage change reaches the game and login views through a resize event. */
  apply(force = false) {
    const W = innerWidth, H = innerHeight;
    // the soft keyboard shrinks the window height on some phones: keep the layout fixed while it is open (no jumping frame)
    if (!force && this.keyboard.open && this.layout && W === this.lastW && H < this.lastH) return;
    const inGame = this.inGame; this.inGameState = inGame;
    const L = this.layout = computeMobileLayout(W, H, this.insets(), { inGame, collapsed: this.prefs.collapsed });
    this.lastW = W; this.lastH = H;
    const key = JSON.stringify([L.stage, L.hotkeys, L.stones, L.dock, L.stoneCols]);
    this.placeRails(L);
    if (key === this.key && !force) return;
    this.key = key;
    const s = this.d.stage.style;
    Object.assign(s, { left: `${L.stage.x}px`, top: `${L.stage.y}px`, width: `${L.stage.w}px`, height: `${L.stage.h}px`, right: 'auto', bottom: 'auto' });
    window.dispatchEvent(new Event('resize'));
  }
  private lastW = 0; private lastH = 0;
  private placeRails(L: MobileLayout) {
    const put = (e: HTMLElement, r: Rect) => Object.assign(e.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, display: r.w > 0 && r.h > 0 ? '' : 'none' });
    put(this.hotRail, L.hotkeys); this.hotRail.className = `rsm-rail ${L.hotkeyAxis === 'column' ? 'col' : 'row'}`;
    put(this.stoneRail, L.stones);
    const g = this.stoneGrid.style;
    if (L.orientation === 'landscape') { g.gridTemplateColumns = `repeat(${L.stoneCols}, ${L.stoneW}px)`; g.gridAutoFlow = 'column'; g.gridTemplateRows = `repeat(${L.stoneRows}, ${L.stoneH}px)`; }
    else { g.gridTemplateColumns = `repeat(${L.stoneCols}, ${L.stoneW}px)`; g.gridAutoFlow = 'row'; g.gridTemplateRows = `repeat(${L.stoneRows}, ${L.stoneH}px)`; }
    // collapsed landscape rail: only column 1 (the first 8 stones) stays
    this.stones.forEach((st, i) => { st.btn.style.display = L.stoneCols && (L.orientation === 'portrait' || L.stoneCols === 2 || i < 8) ? '' : 'none'; st.btn.style.width = `${L.stoneW}px`; st.btn.style.height = `${L.stoneH}px`; });
    if (L.dock) put(this.dockBg, L.dock); else this.dockBg.style.display = 'none';
    for (const b of this.hot.values()) { b.style.width = `${L.hotkeySize}px`; b.style.height = `${L.hotkeySize}px`; }
    this.hot.get('collapse')!.style.display = L.orientation === 'landscape' && this.inGameState ? '' : 'none';
    for (const k of ['chat', 'panel', 'drag']) this.hot.get(k)!.style.display = this.inGameState ? '' : 'none';
  }

  // ---- hotkeys ----
  private buildHotkeys() {
    const add = (k: string, glyph: Glyph, label: string, act: () => void) => {
      const b = this.el('button', 'rsm-btn'); b.type = 'button'; b.dataset.hot = k; b.title = label; b.setAttribute('aria-label', label);
      const c = document.createElement('canvas'); b.append(c); b.addEventListener('click', e => { e.preventDefault(); act(); this.paintHotkeys(); });
      (b as unknown as { glyph: Glyph }).glyph = glyph;
      this.hot.set(k, b); this.hotRail.append(b);
    };
    add('keyboard', 'keyboard', 'Keyboard', () => this.keyboard.toggle());
    add('chat', 'chat', 'Chat', () => this.openChat());
    add('panel', 'panel', 'Enlarge panels', () => { this.prefs.magnify = !this.magnifyOn; this.save(); });
    add('drag', 'drag', 'Drag items (instead of scrolling lists)', () => { this.prefs.drag = !this.prefs.drag; this.save(); });
    add('plugins', 'plugins', 'Plugins', () => { this.more.classList.remove('open'); this.d.sidebar.drawerOpen = !this.d.sidebar.drawerOpen; });
    add('collapse', 'collapse', 'Collapse side stones', () => { this.prefs.collapsed = !this.prefs.collapsed; this.save(); this.apply(); });
    add('more', 'more', 'More', () => { this.d.sidebar.drawerOpen = false; this.renderMore(); this.more.classList.toggle('open'); this.placeMore(); });
    this.paintHotkeys();
  }
  private paintHotkeys() {
    const dpr = devicePixelRatio || 1, size = 28;
    const on: Record<string, boolean> = { keyboard: this.keyboard.open, chat: this.prefs.chat, panel: this.magnifyOn, drag: this.prefs.drag, plugins: this.d.sidebar.drawerOpen, more: this.more.classList.contains('open'), collapse: this.prefs.collapsed };
    for (const [k, b] of this.hot) {
      const c = b.firstChild as HTMLCanvasElement, g = (b as unknown as { glyph: Glyph }).glyph;
      c.width = c.height = Math.round(size * dpr); c.style.width = c.style.height = `${size}px`;
      const x = c.getContext('2d')!; x.setTransform(dpr, 0, 0, dpr, 0, 0);
      const glyph = k === 'collapse' && this.prefs.collapsed ? 'expand' : g, pack = packGlyph(glyph);
      if (pack) { x.clearRect(0, 0, size, size); x.imageSmoothingEnabled = pack.width * 2 > size * dpr; const s = Math.min(size / pack.width, size / pack.height, Math.max(1, Math.floor(size / Math.max(pack.width, pack.height)))), w = pack.width * s, h = pack.height * s; x.drawImage(pack, (size - w) / 2, (size - h) / 2, w, h); }
      else drawGlyph(x, glyph, size, on[k]);
      b.setAttribute('aria-pressed', String(!!on[k]));
    }
  }
  /** Chat: enter the chat typing mode (the Enter the chat gate expects), show the enlarged chat and raise the keyboard. */
  private openChat() {
    if (!this.inGame) { this.keyboard.show(); return; }
    const opening = !this.prefs.chat || !this.keyboard.open;
    this.prefs.chat = opening; this.save();
    if (opening) { if (!this.d.plugins.typing) pressKey('Enter'); this.keyboard.show(); } else this.keyboard.hide();
  }
  get magnifyOn() { return this.prefs.magnify ?? this.layout?.magnify ?? false; }

  // ---- side stones ----
  private buildStones() {
    for (const name of STONE_ORDER) {
      const btn = this.el('button', 'rsm-stone'); btn.type = 'button'; btn.title = name; btn.setAttribute('aria-label', name); btn.dataset.stone = name;
      const canvas = document.createElement('canvas'); canvas.width = 30; canvas.height = 37; btn.append(canvas);
      btn.addEventListener('click', e => { e.preventDefault(); this.tapStone(name); });
      this.stones.push({ name, btn, canvas }); this.stoneGrid.append(btn);
    }
  }
  /** Taps the original stone: the 623 scripts switch (or close) the panel exactly as a click on the frame would. */
  tapStone(name: string) {
    const ui = this.ui(), st = this.stones.find(s => s.name === name); if (!ui || !st?.rect) return false;
    const r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
    this.touch.tapAt(r.left + (st.rect.x + st.rect.w / 2) * k, r.top + (st.rect.y + st.rect.h / 2) * k);
    return true;
  }
  /** Copies the original stone pixels (background, selection highlight and icon) into the rail buttons. */
  private refreshStones(ui: Rs623Ui) {
    const top = ui.runtime.state.top, hits = ui.painter.hits as unknown as Hit[];
    const selected = selectedStones(this.stones.map(st => ({ name: st.name, sprite: (hits.find(q => q.widget.id >>> 16 === top && q.widget.childIndex < 0 && q.widget.options?.[0] === st.name)?.widget as { sprite?: number } | undefined)?.sprite ?? -1 })));
    for (const st of this.stones) {
      const h = hits.find(q => q.widget.id >>> 16 === top && q.widget.childIndex < 0 && q.widget.options?.[0] === st.name);
      st.rect = h ? { x: h.x, y: h.y, w: h.w, h: h.h } : undefined;
      const c = st.canvas, L = this.layout;
      if (!h || !L) { st.btn.style.visibility = h ? '' : 'hidden'; continue; }
      st.btn.style.visibility = '';
      if (c.width !== h.w || c.height !== h.h) { c.width = h.w; c.height = h.h; }
      const fit = Math.max(1, Math.min((L.stoneW - 2) / h.w, (L.stoneH - 2) / h.h));
      c.style.width = `${Math.floor(h.w * fit)}px`; c.style.height = `${Math.floor(h.h * fit)}px`;
      const bg = overlaySprites.canvas(selected.has(st.name) && overlaySprites.hasName('stone-bg-selected') ? 'stone-bg-selected' : 'stone-bg');
      if (bg) { this.paintPackStone(ui, st.canvas, bg, h, hits); continue; }
      const x = c.getContext('2d')!; x.clearRect(0, 0, c.width, c.height); x.drawImage(ui.canvas, h.x, h.y, h.w, h.h, 0, 0, h.w, h.h);
    }
  }

  /** Pack stone: the pack's stone background (selected variant for the open panel) with the original stone's icon drawn centred on it. */
  private paintPackStone(ui: Rs623Ui, c: HTMLCanvasElement, bg: HTMLCanvasElement, stone: Hit, hits: Hit[]) {
    if (c.width !== bg.width || c.height !== bg.height) { c.width = bg.width; c.height = bg.height; }
    const L = this.layout!, fit = Math.max(1, Math.min((L.stoneW - 2) / bg.width, (L.stoneH - 2) / bg.height));
    c.style.width = `${Math.floor(bg.width * fit)}px`; c.style.height = `${Math.floor(bg.height * fit)}px`;
    const x = c.getContext('2d')!; x.clearRect(0, 0, c.width, c.height); x.drawImage(bg, 0, 0);
    // the stone's icon is the sprite widget wholly inside the stone rectangle (746:20..35 in the cache), not the stone itself
    const icon = hits.find(q => q.widget !== stone.widget && q.w < stone.w && q.h < stone.h && q.x >= stone.x && q.y >= stone.y && q.x + q.w <= stone.x + stone.w && q.y + q.h <= stone.y + stone.h && ((q.widget as { sprite?: number }).sprite ?? 0) > 0);
    if (icon) { const s = Math.max(1, Math.floor(Math.min(bg.width / stone.w, bg.height / stone.h))); x.imageSmoothingEnabled = false; x.drawImage(ui.canvas, icon.x, icon.y, icon.w, icon.h, Math.round((bg.width - icon.w * s) / 2), Math.round((bg.height - icon.h * s) / 2), icon.w * s, icon.h * s); }
  }

  // ---- magnifiers (original panel / chat pixels, touches mapped back) ----
  /** Open side-panel rectangle: the attached panel host above the stones, widened to its container (746:77 in the cache). */
  panelRect(ui: Rs623Ui): Rect | undefined {
    const st = ui.runtime.state, hits = ui.painter.hits as unknown as Hit[], top = st.top;
    const stoneRects = this.stones.map(s => s.rect).filter((r): r is Rect => !!r); if (!stoneRects.length) return undefined;
    const sx0 = Math.min(...stoneRects.map(r => r.x)), sx1 = Math.max(...stoneRects.map(r => r.x + r.w)), sy0 = Math.min(...stoneRects.map(r => r.y));
    const hitOf = (id: number) => hits.find(h => h.widget.id === id && h.widget.childIndex < 0);
    for (const parent of st.attachments.keys()) {
      if (parent >>> 16 !== top) continue;
      const h = hitOf(parent); if (!h || h.w < 100 || h.h < 100) continue;
      if (h.x + h.w <= sx0 || h.x >= sx1 || h.y + h.h > sy0 + 2 || h.y + h.h < sy0 - 60) continue;
      const c = hitOf(h.widget.parent);
      return c && c.w <= h.w * 1.5 && c.h <= h.h * 1.5 && c.w >= h.w ? { x: c.x, y: c.y, w: c.w, h: c.h } : { x: h.x, y: h.y, w: h.w, h: h.h };
    }
    return undefined;
  }
  /** Chat rectangle: the attached hosts stacked at the bottom-left of the frame (chat bar 751 + chatbox 752 in the cache). */
  chatRect(ui: Rs623Ui): Rect | undefined {
    const st = ui.runtime.state, hits = ui.painter.hits as unknown as Hit[], top = st.top, H = ui.canvas.height;
    const hosts = [...st.attachments.keys()].filter(p => p >>> 16 === top).map(p => hits.find(h => h.widget.id === p && h.widget.childIndex < 0)).filter((h): h is Hit => !!h && h.x <= 10 && h.w >= 200 && h.w < ui.canvas.width * 0.9);
    hosts.sort((a, b) => (b.y + b.h) - (a.y + a.h));
    const first = hosts[0]; if (!first || first.y + first.h < H - 40) return undefined;
    let r = { x: first.x, y: first.y, w: first.w, h: first.h };
    for (const h of hosts.slice(1)) {
      if (Math.abs(h.y + h.h - r.y) > 3 || r.h + h.h > 190) continue;
      const x0 = Math.min(r.x, h.x), x1 = Math.max(r.x + r.w, h.x + h.w); r = { x: x0, y: h.y, w: x1 - x0, h: r.h + h.h };
    }
    return r;
  }
  private drawMags() {
    const ui = this.ui(), L = this.layout;
    const game = !!ui && this.inGame && !!L;
    const menu = !!ui && ui.menu.open && !L?.dock; // the open menu is drawn at the original place: overlays step aside
    const panel = game && this.magnifyOn && !menu ? this.panelRect(ui!) : undefined;
    const chat = game && this.prefs.chat && !menu ? this.chatRect(ui!) : undefined;
    const st = L?.stage;
    if (st && L) {
      const dockPanel = L.dock && !chat ? L.dock : undefined, dockChat = L.dock && chat ? L.dock : undefined;
      this.drawMag(this.panelMag, ui!, panel && (dockPanel || !L.dock) ? panel : undefined, dockPanel ?? (panel ? this.panelBox(ui!, panel, st) : st), dockPanel ? 'center' : 'right');
      this.drawMag(this.chatMag, ui!, chat, dockChat ?? { x: st.x + 2, y: st.y + st.h * 0.4, w: st.w - 4, h: st.h * 0.6 - 2 }, dockChat ? 'center' : 'left-bottom');
    }
  }
  /** Overlay box for the enlarged panel: right-anchored under the minimap when that still enlarges it by >= 25 %, else full height. */
  private panelBox(ui: Rs623Ui, panel: Rect, st: Rect): Rect {
    const r = ui.canvas.getBoundingClientRect(), k = r.width / Math.max(1, ui.canvas.width);
    const map = (ui.painter.hits as unknown as (Hit & { widget: { contentType: number } })[]).find(h => h.widget.contentType === 1338);
    const full = { x: st.x + st.w * 0.4, y: st.y + 2, w: st.w * 0.6 - 2, h: st.h - 4 };
    if (!map) return full;
    const below = r.top + (map.y + map.h) * k + 2, under = { ...full, y: below, h: st.y + st.h - 2 - below };
    return under.h > 0 && Math.min(under.w / panel.w, under.h / panel.h) >= k * 1.25 ? under : full;
  }
  private drawMag(c: HTMLCanvasElement, ui: Rs623Ui, src: Rect | undefined, box: Rect, anchor: 'center' | 'right' | 'left-bottom') {
    const m = this.mags.get(c)!;
    if (!src) { if (c.style.display !== 'none') c.style.display = 'none'; m.src = m.dst = undefined; return; }
    const dst = fitInto(src.w, src.h, box, 1.6, anchor), dpr = devicePixelRatio || 1;
    const pw = Math.round(dst.w * dpr), ph = Math.round(dst.h * dpr);
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
    Object.assign(c.style, { display: 'block', left: `${dst.x - 2}px`, top: `${dst.y - 2}px`, width: `${dst.w}px`, height: `${dst.h}px` });
    const x = c.getContext('2d')!; x.imageSmoothingEnabled = dst.scale < 1.5; x.fillStyle = '#000'; x.fillRect(0, 0, pw, ph);
    x.drawImage(ui.canvas, src.x, src.y, src.w, src.h, 0, 0, pw, ph);
    m.src = src; m.dst = { x: dst.x, y: dst.y, w: dst.w, h: dst.h };
  }
  /** The magnifier's current point mapping, frozen (the copy may hide while the gesture runs, e.g. when a menu opens). */
  private mapper(c: HTMLCanvasElement) {
    const m = this.mags.get(c), ui = this.ui(); if (!m?.src || !m.dst || !ui) return null;
    const r = ui.canvas.getBoundingClientRect(), src = { ...m.src }, dst = { ...m.dst }, k = { left: r.left, top: r.top, cssScale: r.width / ui.canvas.width };
    return (x: number, y: number) => unmagnify(x, y, dst, src, k);
  }

  // ---- more menu ----
  private buildMore() {
    this.more.setAttribute('role', 'menu');
    this.renderMore();
  }
  private renderMore() {
    const m = this.more; m.replaceChildren();
    const title = document.createElement('b'); title.textContent = 'Mobile'; m.append(title);
    m.append(this.quickRow());
    const item = (label: string, act: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => { act(); this.renderMore(); this.paintHotkeys(); }; m.append(b); };
    item(`Invert camera X: ${this.prefs.invertX ? 'on' : 'off'}`, () => { this.prefs.invertX = !this.prefs.invertX; this.save(); });
    item(`Invert camera Y: ${this.prefs.invertY ? 'on' : 'off'}`, () => { this.prefs.invertY = !this.prefs.invertY; this.save(); });
    item(`Enlarge panels: ${this.magnifyOn ? 'on' : 'off'}`, () => { this.prefs.magnify = !this.magnifyOn; this.save(); });
    if (document.fullscreenEnabled) item('Fullscreen', () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); });
    const next: Record<MobileChoice, MobileChoice> = { auto: 'on', on: 'off', off: 'auto' };
    const cur = storedChoice();
    item(`Mobile mode: ${cur} (applies on reload)`, () => storeChoice(next[cur]));
    item('Reset layout', () => { this.key = ''; this.apply(true); });
    item('Close', () => m.classList.remove('open'));
  }
  /** Icon row (OSRS Mobile style): fullscreen, settings and logout. The icons come from the overlay pack (hotkey-<name>) else the code-drawn glyphs.
   *  Settings opens the original Options stone, Logout the original Exit panel (Exit to Lobby / Login, where the lobby offers the world list). */
  private quickRow(): HTMLElement {
    const row = document.createElement('div'); row.className = 'rsm-quick';
    const add = (g: Glyph, label: string, enabled: boolean, act: () => void) => {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.quick = g; b.title = label; b.setAttribute('aria-label', label); b.disabled = !enabled;
      const size = 28, dpr = devicePixelRatio || 1, c = document.createElement('canvas'); c.width = c.height = Math.round(size * dpr); c.style.width = c.style.height = `${size}px`;
      const x = c.getContext('2d')!; x.setTransform(dpr, 0, 0, dpr, 0, 0); const pack = packGlyph(g);
      if (pack) { x.imageSmoothingEnabled = pack.width * 2 > size * dpr; const s = Math.min(size / pack.width, size / pack.height, Math.max(1, Math.floor(size / Math.max(pack.width, pack.height)))), w = pack.width * s, h = pack.height * s; x.drawImage(pack, (size - w) / 2, (size - h) / 2, w, h); }
      else drawGlyph(x, g, size);
      b.append(c); b.onclick = () => { act(); this.more.classList.remove('open'); }; row.append(b);
    };
    if (document.fullscreenEnabled) add('fullscreen', 'Fullscreen', true, () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); });
    add('settings', 'Settings', this.inGame, () => this.tapStone('Options'));
    add('logout', 'Logout', this.inGame, () => this.tapOption('Exit'));
    return row;
  }
  /** Taps the original widget whose first option is `name` (e.g. the frame's Exit button). */
  tapOption(name: string) {
    const ui = this.ui(); if (!ui) return false;
    const h = (ui.painter.hits as unknown as Hit[]).find(q => q.widget.id >>> 16 === ui.runtime.state.top && q.widget.childIndex < 0 && q.widget.options?.[0] === name); if (!h) return false;
    const r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
    this.touch.tapAt(r.left + (h.x + h.w / 2) * k, r.top + (h.y + h.h / 2) * k); return true;
  }
  private placeMore() {
    const b = this.hot.get('more')!.getBoundingClientRect(), m = this.more.style;
    if (this.layout?.orientation === 'landscape') { m.left = `${b.right + 6}px`; m.top = ''; m.bottom = `${Math.max(6, innerHeight - b.bottom)}px`; }
    else { m.left = `${Math.max(6, Math.min(innerWidth - 240, b.left - 180))}px`; m.bottom = `${innerHeight - b.top + 6}px`; m.top = ''; }
  }

  private refresh() {
    const ui = this.ui();
    if (this.inGame !== this.inGameState) this.apply(true);
    if (ui && this.inGame) this.refreshStones(ui); else for (const s of this.stones) s.rect = undefined;
    this.paintHotkeys();
  }
  private save() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)); } catch { /* storage unavailable */ } }
  private meta() {
    let v = document.querySelector('meta[name=viewport]') as HTMLMetaElement | null;
    if (!v) { v = document.createElement('meta'); v.name = 'viewport'; document.head.append(v); }
    v.content = 'width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover';
  }
  private el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] { const e = document.createElement(tag); e.className = cls; e.setAttribute(SHELL_ATTR, ''); return e; }
  dispose() {
    cancelAnimationFrame(this.raf); clearInterval(this.poll); for (const f of this.offs) f();
    this.touch.dispose(); this.feedback.dispose(); this.keyboard.dispose(); this.d.sidebar.setDrawer(false);
    for (const e of [this.style, this.hotRail, this.stoneRail, this.dockBg, this.panelMag, this.chatMag, this.more]) e.remove();
    document.documentElement.classList.remove('rs-mobile');
    Object.assign(this.d.stage.style, { left: '', top: '', width: '', height: '', right: '', bottom: '' });
  }
}
