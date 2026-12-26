/**
 * Mobile shell (docs/MOBILE-PLAN.md): a genuine mobile gameframe after Scorpia's OSRS mobile client. The game (3D view plus the original
 * 623 interfaces) fills the whole screen; src/mobile/frame.ts places the original interfaces (chat in a corner and collapsible, the 16
 * original stones as two columns on the right, the side panel beside them only while a tab is open, minimap top-right, modals fitted)
 * inside the safe area. The shell itself adds OSRS Mobile's left edge (logout, chat, keyboard, five hotkeys, popout) over the game, runs the touch
 * layer (tap, long-press menu, camera drag, pinch zoom, list scrolling, touch hit-slop) and the keyboard bridge, and turns the plugin
 * sidebar into a drawer. There are no rails, magnifiers or copies of interface pixels any more.
 */
import { toggleCachePanel } from '../cache/panel.ts';
import type { Login623 } from '../login/Login623.ts';
import type { SessionFlow } from '../lobby/flow.ts';
import type { PluginManager } from '../plugins/manager.ts';
import type { PluginSidebar } from '../plugins/sidebar.ts';
import { SHOW_SIDE_PANEL } from '../plugins/interfaces.ts';
import type { Rs623Ui } from '../ui/Rs623Ui.ts';
import type { PaintHit } from '../ui/painter.ts';
import { shellButtons, leftColumn, logicalInsets, BUTTON, type Insets, type Rect } from '../layout/mobile.ts';
import { HotkeyModes, parseHotkeys, hotkeyDef, stoneIndexOf, HOTKEYS, HOTKEY_KEY, SLOTS, LAYOUTS, type HotkeyId, type HotkeyPrefs, type ModeId } from './hotkeys.ts';
import { setMobileUiSize, setMobileInsets } from '../layout/display.ts';
import { TouchInput, SHELL_ATTR, type TouchSurface } from './touch.ts';
import { VirtualKeyboard, pressKey } from './keyboard.ts';
import { drawGlyph, type Glyph, STONE_BG, STONE_EDGE, STONE_HI, GOLD, PARCH } from './icons.ts';
import { overlaySprites } from '../cache/overlaySprites.ts';
import { PackFeedback } from './feedback.ts';
import { storeChoice, storedChoice, type MobileChoice } from './mode.ts';
import { MobileFrame, OPEN_STONE_SPRITE, TOP, C } from './frame.ts';
import { installer } from '../pwa/install.ts';
import { snapToHits } from './hitslop.ts';
import { textFieldAt, type TextFieldTap } from './textFields.ts';
import { pickViewportSize, settleViewport, watchViewport, type Origin } from './viewport.ts';
import { paintFace, type Face } from './skin.ts';
import { isPressable } from '../ui/state.ts';

export interface ShellDeps { stage: HTMLElement; login: Login623; flow: SessionFlow; plugins: PluginManager; sidebar: PluginSidebar }
interface UiPrefs { chat: boolean; invertX: boolean; invertY: boolean; drag: boolean; size: number; stonesCollapsed: boolean }
const PREFS_KEY = 'rs623-mobile-ui';
/** Interface sizes offered in More (logical px per CSS px multiplier: larger value = smaller interface). */
const SIZES: { label: string; v: number }[] = [{ label: 'Large', v: 0.85 }, { label: 'Normal', v: 1 }, { label: 'Small', v: 1.15 }];
/** Overlay-pack icon for a button glyph (docs/MOBILE-PLAN.md section 9): the dedicated sprite, else a generic pack icon, else the code-drawn glyph. */
const PACK_FALLBACK: Partial<Record<Glyph, string>> = { plugins: 'plugin-config' };
export function packGlyph(g: Glyph): HTMLCanvasElement | undefined {
  return overlaySprites.canvas(`hotkey-${g}`) ?? (overlaySprites.hasName(`hotkey-${g}`) || !PACK_FALLBACK[g] ? undefined : overlaySprites.canvas(PACK_FALLBACK[g]!));
}
/** Original widgets the hotkeys operate: the run orb (750), quick prayers (749), the special attack bar (884) and the Exit button (746). */
const RUN_ORB = (750 << 16) | 1, QUICK_PRAYER = (749 << 16) | 1, SPECIAL_BAR = (884 << 16) | 4, EXIT_BUTTON = (TOP << 16) | 170, EXIT_HOST = (TOP << 16) | 104;
/** varp 173: movement mode (1 = run, 3/4 = resting); varp 301: special attack armed. */
const VARP_RUN = 173, VARP_SPECIAL = 301;
/** Hold on "Hotkeys" for the next layout; hold on the popout button for More. */
const HOLD_MS = 500;
const STONE_FIRST = 36; // 746:36..51, the clickable stones (options[0] is the tab name; sprite 1836 while that tab is open)

const CSS = `
html.rs-mobile,html.rs-mobile body{overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;background:#000}
html.rs-mobile #stage{touch-action:none}
html.rsm-world #status{visibility:hidden}
.rsm-btn{position:fixed;z-index:50;box-sizing:border-box;border:2px solid ${STONE_EDGE};border-radius:8px;background:linear-gradient(${STONE_HI},${STONE_BG});padding:0;display:flex;align-items:center;justify-content:center;touch-action:manipulation;cursor:pointer;opacity:.92}
.rsm-btn[aria-pressed=true]{border-color:${GOLD}}
.rsm-btn canvas{pointer-events:none}
.rsm-more{position:fixed;z-index:70;display:none;flex-direction:column;gap:6px;padding:10px;background:${STONE_BG};border:2px solid ${STONE_EDGE};border-radius:6px;font:14px Verdana,Arial,sans-serif;color:${PARCH};min-width:220px;max-height:calc(100% - 12px);max-height:calc(100dvh - 12px);overflow-y:auto;box-sizing:border-box}
.rsm-more.open{display:flex}.rsm-more button{min-height:44px;flex:none;font:inherit;color:${PARCH};background:${STONE_HI};border:2px solid ${STONE_EDGE};border-radius:5px;text-align:left;padding:0 10px}
.rsm-quick{display:flex;gap:8px}.rsm-quick button{width:52px;min-height:44px;padding:0;display:flex;align-items:center;justify-content:center;text-align:center}.rsm-quick button:disabled{opacity:.4}.rsm-quick canvas{pointer-events:none}
.rsm-more b{color:${GOLD};font-size:13px}
.rsm-btn.rsm-osm{border:0;border-radius:0;background:none;opacity:1;overflow:hidden}
.rsm-btn.rsm-osm:active{filter:brightness(1.15)}
.rsm-rail{position:fixed;z-index:49;pointer-events:none}
.rsm-rail canvas{display:block}
.rsm-tint{position:fixed;z-index:48;display:none;pointer-events:none;background:rgba(220,30,20,.26);border:2px solid rgba(255,70,50,.9);box-sizing:border-box}
.rsm-toast{position:fixed;z-index:71;display:none;left:50%;top:40%;transform:translate(-50%,-50%);padding:8px 14px;background:${STONE_BG};border:2px solid ${STONE_EDGE};border-radius:6px;font:14px Verdana,Arial,sans-serif;color:${PARCH};pointer-events:none}
.rsm-slot{display:flex;gap:6px;align-items:center}.rsm-slot select{flex:1;min-height:44px;font:inherit;color:${PARCH};background:${STONE_HI};border:2px solid ${STONE_EDGE};border-radius:5px}
`;

export class MobileShell {
  readonly touch: TouchInput;
  readonly keyboard = new VirtualKeyboard(k => { if (k === 'Enter' && !this.inGame && this.d.login.ui.runtime.varcs.get(174) === 4) this.keyboard.hide(); });
  private readonly feedback = new PackFeedback();
  private prefs: UiPrefs = { chat: true, invertX: false, invertY: false, drag: false, size: 1, stonesCollapsed: false };
  private hotkeys: HotkeyPrefs = parseHotkeys(null);
  readonly modes: HotkeyModes;
  private readonly rail = this.el('div', 'rsm-rail');
  private readonly tint = this.el('div', 'rsm-tint');
  private readonly toast = this.el('div', 'rsm-toast');
  private toastTimer = 0; private holdTimer = 0; private closeTimer = 0; private held = false;
  private moreButton!: HTMLButtonElement;
  /** counts pack sprites arriving: a face painted before all of its pictures were decoded is painted again */
  private skinRev = 0;
  /** the scripts' open side tab (stone index or 'exit') when last looked at; a change opens the side panel */
  private scriptTab?: string; private armed = false; private wasInGame = false;
  private readonly style = document.createElement('style');
  private readonly more = this.el('div', 'rsm-more');
  private readonly hot = new Map<string, HTMLButtonElement>();
  /** the presentation installed on the current game interface */
  frame?: MobileFrame;
  private frameUi?: Rs623Ui;
  private panelOpen = false;
  /** the text field under the finger that just lifted: the keyboard is raised from its touchend (iOS only does so inside the gesture) */
  private wanted?: TextFieldTap;
  private context = ''; private wasTyping = false;
  private inGameState = false;
  private poll = 0;
  private readonly offs: (() => void)[] = [];

  constructor(private readonly d: ShellDeps) {
    try { Object.assign(this.prefs, JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')); } catch { /* defaults */ }
    if (!SIZES.some(s => s.v === this.prefs.size)) this.prefs.size = 1;
    try { this.hotkeys = parseHotkeys(localStorage.getItem(HOTKEY_KEY)); } catch { /* defaults */ }
    this.modes = new HotkeyModes(d.plugins);
    setMobileUiSize(this.prefs.size);
    document.documentElement.classList.add('rs-mobile');
    this.style.textContent = CSS; document.head.append(this.style);
    this.meta();
    this.rail.append(document.createElement('canvas'));
    document.body.append(this.more, this.rail, this.tint, this.toast);
    this.touch = new TouchInput({ stage: d.stage, surface: () => this.surface(), camera: (y, p, z) => d.plugins.nudgeCamera(y, p, z), invert: () => ({ x: this.prefs.invertX, y: this.prefs.invertY }), feedback: this.feedback, press: (x, y, kind) => this.onPress(x, y, kind) });
    const touchEnd = () => this.raiseKeyboard();
    window.addEventListener('touchend', touchEnd, true); this.offs.push(() => window.removeEventListener('touchend', touchEnd, true));
    d.sidebar.setDrawer(true);
    this.buildButtons(); this.renderMore();
    this.offs.push(overlaySprites.onChange(() => { this.skinRev++; this.paintButtons(); this.feedback.reset(); this.renderMore(); }));
    this.offs.push(watchViewport(nudge => this.check(nudge)));
    const outside = (e: PointerEvent) => { const t = e.target as Element | null; if (!t) return;
      this.armTabs();
      if (d.sidebar.drawerOpen && !t.closest('.rsb') && !t.closest('[data-hot="plugins"]')) d.sidebar.drawerOpen = false;
      if (this.more.classList.contains('open') && !t.closest('.rsm-more') && !t.closest('[data-hot="more"]')) this.more.classList.remove('open'); };
    window.addEventListener('pointerdown', outside, true); this.offs.push(() => window.removeEventListener('pointerdown', outside, true));
    // a press on an original side stone: the tab opens the side panel; pressing the open tab's stone again closes it (OSRS Mobile)
    const stonePress = (e: MouseEvent) => this.onStonePress(e);
    window.addEventListener('mousedown', stonePress, true); this.offs.push(() => window.removeEventListener('mousedown', stonePress, true));
    const showPanel = () => this.setPanel(true); // a plugin opened a side tab
    window.addEventListener(SHOW_SIDE_PANEL, showPanel); this.offs.push(() => window.removeEventListener(SHOW_SIDE_PANEL, showPanel));
    this.poll = window.setInterval(() => this.refresh(), 200);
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
  private client(ui: Rs623Ui, x: number, y: number) { const r = ui.canvas.getBoundingClientRect(), k = r.width / Math.max(1, ui.canvas.width); return { x: r.left + x * k, y: r.top + y * k }; }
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
        if (ui.input.overScriptDragArea(p.x, p.y)) return 'ui'; // scrollbar thumb / track: drag, not flick
        const scroll = ui.painter.hits.some(h => p.x >= h.clip[0] && p.y >= h.clip[1] && p.x < h.clip[2] && p.y < h.clip[3] && (h.widget.listeners.get(1417)?.[0] ?? -1) !== -1);
        return scroll ? 'scroll' : 'ui';
      },
      outsideOpenMenu: (x, y) => { if (!ui.menu.open) return false; const p = this.logical(ui, x, y); return ui.menu.outside(p.x, p.y); },
      menuOpen: () => ui.menu.open,
      viewSize: () => ({ w: stage.clientWidth, h: stage.clientHeight }),
      snap: (x, y) => ui.menu.open ? null : this.snap(ui, x, y, game ? actionable : h => isPressable(h.widget)), // title/lobby: whatever a click there would press
    };
  }
  /** Touch hit-slop (Scorpia touchHitSlop.ts): a tap just outside a small actionable widget lands on it; layout and drawing stay native. */
  private snap(ui: Rs623Ui, x: number, y: number, target: (h: PaintHit) => boolean): { x: number; y: number } | null {
    const p = this.logical(ui, x, y), r = ui.canvas.getBoundingClientRect(), k = ui.canvas.width / Math.max(1, r.width);
    const q = snapToHits(p.x, p.y, ui.painter.hits, target, ui.canvas.width * ui.canvas.height, k);
    return q ? this.client(ui, q.x, q.y) : null;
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
  private lastW = 0; private lastH = 0; private stageKey = '';
  /** where the visible area starts in client coordinates (not 0,0 only while the browser keeps the page panned) */
  private origin: Origin = { x: 0, y: 0 };
  /** The stage is the whole window (the 3D view fills the screen, notch areas included); the frame keeps the interfaces in the safe area. */
  apply(force = false) {
    // innerWidth/innerHeight can freeze mid-rotation on iOS while the document measures live: lay out from
    // whichever ruler agrees with the device orientation (src/mobile/viewport.ts pickViewportSize).
    const landscape = typeof matchMedia === 'function' ? matchMedia('(orientation: landscape)').matches : null;
    const root = document.documentElement;
    const { w: W, h: H } = pickViewportSize(
      { w: innerWidth, h: innerHeight },
      { w: root?.clientWidth ?? 0, h: root?.clientHeight ?? 0 },
      landscape,
    );
    // the soft keyboard shrinks the window height on some phones: keep the layout while it is open (no jumping frame)
    if (!force && this.keyboard.open && W === this.lastW && H < this.lastH) return;
    this.lastW = W; this.lastH = H;
    const ins = this.insets(); setMobileInsets(ins);
    this.trackWorld();
    const { x, y } = this.origin, key = `${W}x${H}@${x},${y}|${ins.top},${ins.right},${ins.bottom},${ins.left}`;
    if (key !== this.stageKey || force) {
      this.stageKey = key;
      Object.assign(this.d.stage.style, { left: `${x}px`, top: `${y}px`, width: `${W}px`, height: `${H}px`, right: 'auto', bottom: 'auto' });
      window.dispatchEvent(new Event('resize'));
    }
    this.layoutFrame();
  }
  /** Re-reads the viewport (src/mobile/viewport.ts): the window, the insets or the page offset may have changed without an event. */
  private check(nudge = false) {
    this.origin = settleViewport(window, nudge);
    this.apply();
  }
  /** Installs/refreshes the frame on the game interface and places the shell buttons. */
  private layoutFrame() {
    const v = this.d.flow.active()?.view, ui = v?.ui, game = this.inGame;
    if (this.frameUi && this.frameUi !== ui) { this.frameUi.runtime.state.setPresentation(null); this.frameUi = this.frame = undefined; }
    const ins = this.insets(), W = innerWidth, H = innerHeight;
    if (ui && game && ui.runtime.state.top === TOP) {
      if (!this.frame) { this.frame = new MobileFrame(ui.runtime.state.attachments); this.frameUi = ui; this.frame.configure({ panelOpen: this.panelOpen }); }
      const r = ui.canvas.getBoundingClientRect(), k = ui.canvas.width / Math.max(1, r.width);
      const lay = leftColumn(W, H, ins, SLOTS, this.hotkeys.open);
      const changed = this.frame.configure({ k, orientation: lay.orientation, insets: logicalInsets(ins, k), leftReserve: Math.ceil(lay.leftReserveCss * k), panelOpen: this.panelOpen, chatOpen: this.prefs.chat, stonesCollapsed: this.prefs.stonesCollapsed });
      if (ui.runtime.state.presentation !== this.frame) { ui.runtime.state.setPresentation(this.frame); ui.repaint(); }
      else if (changed) { ui.runtime.state.relayout(); ui.repaint(); }
      const B = this.frame.current;
      const chatTop = B && lay.orientation === 'portrait' ? this.client(ui, 0, B.chatShown ? B.chat.y : B.bar.y).y : undefined;
      this.placeColumn(ui, leftColumn(W, H, ins, SLOTS, this.hotkeys.open, chatTop === undefined ? undefined : chatTop - this.origin.y));
    } else {
      this.hideColumn();
      if (this.frameUi) { this.frameUi.runtime.state.setPresentation(null); this.frameUi = this.frame = undefined; }
      this.placeButtons(shellButtons(Math.max(W, H + 1), H, ins, this.visibleButtons().length).buttons); // title/lobby: a column top-left
    }
  }
  /** On a full-screen top level of its own (world map): keyboard, more; title/lobby: keyboard, plugins, more. (In the world frame see placeColumn.) */
  private visibleButtons(): string[] { return this.inGameState ? ['keyboard', 'more'] : ['keyboard', 'plugins', 'more']; }
  /** A rect computed for the window, moved onto the visible area. */
  private shift(r: Rect | undefined): Rect | undefined { return r && { ...r, x: r.x + this.origin.x, y: r.y + this.origin.y }; }
  private set(b: HTMLElement, r: Rect | undefined) { if (!r) { b.style.display = 'none'; return; } Object.assign(b.style, { display: '', left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` }); }
  /** The world frame's left edge (logout, chat, keyboard; the hotkey rail; Hotkeys; popout), the side-stone collapse button and the
   *  tap-to-drop tint. Whatever an open modal covers is hidden. */
  private placeColumn(ui: Rs623Ui, col: ReturnType<typeof leftColumn>) {
    const B = this.frame!.current;
    if (!B) { this.hideColumn(); return; }
    const css = (b: { x: number; y: number; w: number; h: number }): Rect => { const a = this.client(ui, b.x, b.y), z = this.client(ui, b.x + b.w, b.y + b.h); return { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y }; };
    const modal = this.frame!.st.modalOpen ? this.modalRect(ui) : undefined, m = modal && css(modal);
    const free = (r: Rect) => !m || r.x >= m.x + m.w || r.x + r.w <= m.x || r.y >= m.y + m.h || r.y + r.h <= m.y;
    const place = (k: string, r: Rect | undefined) => this.set(this.hot.get(k)!, r && free(r) ? r : undefined);
    col = { ...col, top: col.top.map(r => this.shift(r)!), slots: col.slots.map(r => this.shift(r)!), rail: this.shift(col.rail), toggle: this.shift(col.toggle)!, popout: this.shift(col.popout)! };
    place('logout', col.top[0]); place('chat', col.top[1]); place('keyboard', col.top[2]);
    const railFree = free(col.toggle) && (!col.rail || free(col.rail));
    for (let i = 0; i < SLOTS; i++) this.set(this.hot.get(`hk${i}`)!, railFree ? col.slots[i] : undefined);
    this.set(this.rail, railFree ? col.rail : undefined);
    this.set(this.hot.get('hotkeys')!, railFree ? col.toggle : undefined);
    place('plugins', col.popout); this.set(this.moreButton, undefined);
    for (const k of ['logout', 'chat', 'keyboard', 'plugins', 'hotkeys', ...Array.from({ length: SLOTS }, (_, i) => `hk${i}`)]) this.hot.get(k)!.classList.add('rsm-osm');
    if (railFree && col.rail) this.paintRail(col.rail);
    const fold = css(B.toggle); place('stones', fold);
    this.placeTint(ui, css);
  }
  private hideColumn() {
    for (const k of ['logout', 'chat', 'hotkeys', 'stones', ...Array.from({ length: SLOTS }, (_, i) => `hk${i}`)]) this.set(this.hot.get(k)!, undefined);
    this.set(this.rail, undefined); this.tint.style.display = 'none';
  }
  /** The painted extent of the open main modal (logical px). */
  private modalRect(ui: Rs623Ui) {
    const group = ui.runtime.state.attachments.get((TOP << 16) | C.MODAL);
    const hits = ui.painter.hits.filter(h => h.widget.id >>> 16 === group && h.w > 0 && h.h > 0);
    if (!hits.length) return this.frame?.current?.modal;
    const x = Math.min(...hits.map(h => h.clip[0])), y = Math.min(...hits.map(h => h.clip[1]));
    return { x, y, w: Math.max(...hits.map(h => h.clip[2])) - x, h: Math.max(...hits.map(h => h.clip[3])) - y };
  }
  private placeTint(ui: Rs623Ui, css: (b: { x: number; y: number; w: number; h: number }) => Rect) {
    const hits = this.modes.on('tapdrop') ? ui.painter.hits.filter(h => h.widget.id >>> 16 === 149) : [];
    if (!hits.length) { this.tint.style.display = 'none'; return; }
    const x = Math.min(...hits.map(h => h.clip[0])), y = Math.min(...hits.map(h => h.clip[1]));
    const r = css({ x, y, w: Math.max(...hits.map(h => h.clip[2])) - x, h: Math.max(...hits.map(h => h.clip[3])) - y });
    this.set(this.tint, r); this.tint.style.display = 'block';
  }
  private placeButtons(rects: { x: number; y: number; w: number; h: number }[]) {
    const vis = this.visibleButtons();
    for (const k of ['keyboard', 'plugins', 'more']) { const i = vis.indexOf(k), r = i < 0 ? undefined : rects[i]; this.hot.get(k)!.classList.remove('rsm-osm'); this.set(this.hot.get(k)!, this.shift(r)); }
  }

  // ---- buttons ----
  private paintRail(r: Rect) {
    const c = this.rail.firstChild as HTMLCanvasElement, dpr = devicePixelRatio || 1, key = `${r.w}x${r.h}@${dpr}|${this.skinRev}`;
    if (c.dataset.key === key) return;
    c.dataset.key = key; paintFace(c, { part: 'rail' }, r.w, r.h, dpr);
  }
  /** A button of the world's left edge: the whole face (stone, icon, caption) is one canvas (src/mobile/skin.ts). */
  private paintOsm(b: HTMLButtonElement, k: string, id: HotkeyId | undefined, g: Glyph, lit: boolean, tab: HTMLCanvasElement | undefined) {
    const w = parseFloat(b.style.width), h = parseFloat(b.style.height), dpr = devicePixelRatio || 1, c = b.firstChild as HTMLCanvasElement;
    const face: Face = id ? { part: 'slot', tone: lit ? 'red' : 'dark' } : k === 'hotkeys' ? { part: 'toggle' } : k === 'plugins' ? { part: 'popout' }
      : { part: 'top', tone: k === 'logout' ? 'dark' : k === 'keyboard' ? (this.keyboard.open ? 'red' : 'light') : this.prefs.chat ? 'light' : 'dark' };
    face.glyph = g;
    face.icon = tab ?? (id === 'run' && lit ? overlaySprites.canvas('hotkey-run-on') : undefined) ?? packGlyph(g);
    const key = `osm|${w}x${h}@${dpr}|${face.part}|${face.tone}|${g}|${id ?? ''}|${this.skinRev}|${lit}`;
    if (c.dataset.key === key) return;
    c.dataset.key = key; paintFace(c, face, w, h, dpr);
  }
  private buildButtons() {
    const add = (k: string, glyph: Glyph, label: string, act: () => void) => {
      const b = this.el('button', 'rsm-btn'); b.type = 'button'; b.dataset.hot = k; b.title = label; b.setAttribute('aria-label', label);
      const c = document.createElement('canvas'); b.append(c); b.addEventListener('click', e => { e.preventDefault(); if (k !== 'keyboard') this.keyboard.hide(); act(); this.paintButtons(); });
      (b as unknown as { glyph: Glyph }).glyph = glyph;
      b.style.display = 'none';
      this.hot.set(k, b); document.body.append(b);
    };
    add('logout', 'logout', 'Logout', () => this.logout());
    add('chat', 'chat', 'Show or hide the chat', () => { this.prefs.chat = !this.prefs.chat; this.save(); this.layoutFrame(); });
    add('keyboard', 'keyboard', 'Keyboard', () => this.openKeyboard());
    add('plugins', 'plugins', 'Plugins', () => { if (this.held) return; this.more.classList.remove('open'); this.d.sidebar.drawerOpen = !this.d.sidebar.drawerOpen; });
    add('more', 'more', 'More', () => this.toggleMore());
    for (let i = 0; i < SLOTS; i++) add(`hk${i}`, 'more', `Hotkey ${i + 1}`, () => this.hotkey(this.slot(i)));
    add('hotkeys', 'up', 'Hotkeys (hold: next layout)', () => { if (this.held) return; this.hotkeys.open = !this.hotkeys.open; this.saveHotkeys(); this.layoutFrame(); });
    add('stones', 'collapse', 'Show or hide the second stone column', () => { this.prefs.stonesCollapsed = !this.prefs.stonesCollapsed; this.save(); this.layoutFrame(); });
    this.holdAction(this.hot.get('hotkeys')!, () => this.nextLayout());
    this.holdAction(this.hot.get('plugins')!, () => this.toggleMore(true));
    this.moreButton = this.hot.get('more')!;
    const drawerMore = document.createElement('button'); drawerMore.type = 'button'; drawerMore.textContent = '⋯'; drawerMore.title = 'More'; drawerMore.setAttribute('aria-label', 'More'); drawerMore.dataset.hot = 'drawer-more';
    drawerMore.onclick = () => this.toggleMore(true); this.d.sidebar.addDrawerButton(drawerMore); this.offs.push(() => drawerMore.remove());
    this.paintButtons();
  }
  private toggleMore(open = !this.more.classList.contains('open')) { this.d.sidebar.drawerOpen = false; this.renderMore(); this.more.classList.toggle('open', open); this.placeMore(); }
  /** A long press on a shell button (its click is then ignored). */
  private holdAction(b: HTMLButtonElement, act: () => void) {
    const stop = () => clearTimeout(this.holdTimer);
    b.addEventListener('pointerdown', () => { this.held = false; stop(); this.holdTimer = window.setTimeout(() => { this.held = true; act(); this.paintButtons(); try { navigator.vibrate?.(12); } catch { /* no haptics */ } }, HOLD_MS); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, stop);
    b.addEventListener('contextmenu', e => e.preventDefault());
  }

  // ---- hotkeys ----
  private slot(i: number): HotkeyId { return this.hotkeys.layouts[this.hotkeys.active][i]; }
  private saveHotkeys() { try { localStorage.setItem(HOTKEY_KEY, JSON.stringify(this.hotkeys)); } catch { /* storage unavailable */ } }
  private nextLayout() {
    this.hotkeys.active = (this.hotkeys.active + 1) % LAYOUTS; this.hotkeys.open = true; this.saveHotkeys(); this.layoutFrame();
    this.toast.textContent = `Hotkeys layout ${this.hotkeys.active + 1}`; this.toast.style.display = 'block';
    clearTimeout(this.toastTimer); this.toastTimer = window.setTimeout(() => { this.toast.style.display = 'none'; }, 1200);
  }
  /** The scripts' own widget `id` (top component, not a dynamic child). */
  private widget(id: number) { return this.ui()?.runtime.state.all().find(w => w.id === id && w.childIndex < 0); }
  /** Exactly what a click on the original widget does (option 1), also when something of ours covers it. */
  private operate(id: number) { const ui = this.ui(), w = this.widget(id); if (!ui || !w) return false; ui.menu.close(); ui.input.operate(w, 1); ui.repaint(); return true; }
  private varp(id: number) { return this.d.plugins.services.world?.varps.get(id) ?? 0; }
  private tabOpen(tab: string) { const i = stoneIndexOf(tab); return this.panelShown && i >= 0 && this.widget((TOP << 16) | (STONE_FIRST + i))?.sprite === OPEN_STONE_SPRITE; }
  /** A side-panel hotkey is a press on that stone: opens the tab, or closes it when it is the open one. */
  private toggleTab(tab: string) {
    const i = stoneIndexOf(tab); if (i < 0 || !this.inGame) return;
    const open = this.widget((TOP << 16) | (STONE_FIRST + i))?.sprite === OPEN_STONE_SPRITE;
    if (!this.panelShown && open) { this.setPanel(true); return; } // selected but never shown: reveal it
    if (this.operate((TOP << 16) | (STONE_FIRST + i))) this.setPanel(!open);
  }
  private logout() { if (this.operate(EXIT_BUTTON)) this.setPanel(true); }
  private hotkey(id: HotkeyId) {
    if (id !== 'keyboard') this.keyboard.hide();
    if (id.startsWith('tab:')) { this.toggleTab(id.slice(4)); return; }
    switch (id) {
      case 'run': this.operate(RUN_ORB); break;
      case 'quickprayer': this.operate(QUICK_PRAYER); break;
      case 'special': this.operate(SPECIAL_BAR); break;
      case 'logout': this.logout(); break;
      case 'keyboard': this.openKeyboard(); break;
      case 'ground-items': case 'tile-highlight': this.modes.switch(id); break;
      default: {
        this.modes.toggle(id as ModeId);
        // tap to drop works on the inventory: show it
        if (id === 'tapdrop' && this.modes.on('tapdrop') && !this.tabOpen('Inventory')) this.toggleTab('Inventory');
      }
    }
    this.layoutFrame();
  }
  private lit(id: HotkeyId): boolean {
    if (id.startsWith('tab:')) return this.tabOpen(id.slice(4));
    switch (id) {
      case 'run': return this.varp(VARP_RUN) === 1;
      case 'special': return this.varp(VARP_SPECIAL) === 1;
      case 'quickprayer': return !!this.widget(QUICK_PRAYER)?.options[0]?.startsWith('Turn quick prayers off');
      case 'keyboard': return this.keyboard.open;
      case 'logout': return false;
      case 'ground-items': case 'tile-highlight': return this.modes.enabled(id);
      default: return this.modes.on(id as ModeId);
    }
  }
  /** The icon of a side-panel hotkey: the original 623 stone icon. */
  private tabIcon(tab: string): CanvasImageSource | undefined {
    const w = this.widget((TOP << 16) | (20 + stoneIndexOf(tab)));
    return w && w.sprite > 0 ? this.d.plugins.ui.services.sprite?.(w.sprite, 0) : undefined;
  }
  private paintButtons() {
    const dpr = devicePixelRatio || 1;
    const on: Record<string, boolean> = { keyboard: this.keyboard.open, chat: this.prefs.chat, plugins: this.d.sidebar.drawerOpen, more: this.more.classList.contains('open') };
    for (const [k, b] of this.hot) {
      if (b.style.display === 'none') continue;
      const hk = /^hk(\d)$/.exec(k), id = hk ? this.slot(Number(hk[1])) : undefined, def = id && hotkeyDef(id);
      const box = Math.min(parseFloat(b.style.width) || BUTTON, parseFloat(b.style.height) || BUTTON), size = Math.round(box * (k === 'stones' ? 0.7 : 0.65));
      const c = b.firstChild as HTMLCanvasElement;
      const g: Glyph = k === 'hotkeys' ? (this.hotkeys.open ? 'up' : 'down') // as the original: up while the rail is out
         : k === 'stones' ? (this.prefs.stonesCollapsed ? 'expand' : 'collapse') : def?.glyph ?? (b as unknown as { glyph: Glyph }).glyph;
      const tab = id?.startsWith('tab:') ? this.tabIcon(id.slice(4)) as HTMLCanvasElement | undefined : undefined;
      const lit = id ? this.lit(id) : false, pressed = id ? lit : !!on[k];
      if (def) { b.title = def.label; b.setAttribute('aria-label', def.label); b.dataset.hotkey = id; }
      b.classList.toggle('lit', lit);
      b.setAttribute('aria-pressed', String(pressed));
      if (b.classList.contains('rsm-osm')) { this.paintOsm(b, k, id, g, lit, tab); continue; }
      const pack = packGlyph(g), key = `${size}|${g}|${pack ? `${pack.width}x${pack.height}` : ''}|${id ?? ''}|${pressed}`;
      if (c.dataset.key === key) continue;
      c.dataset.key = key;
      if (c.width !== Math.round(size * dpr) || c.height !== c.width) { c.width = c.height = Math.round(size * dpr); c.style.width = c.style.height = `${size}px`; }
      const x = c.getContext('2d')!; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, size, size);
      if (pack) { x.imageSmoothingEnabled = pack.width * 2 > size * dpr; const sc = Math.min(size / pack.width, size / pack.height), w = pack.width * sc, h = pack.height * sc; x.drawImage(pack, (size - w) / 2, (size - h) / 2, w, h); }
      else drawGlyph(x, g, size, pressed);
    }
  }
  /** Keyboard: in the world, enter the chat typing mode (the Enter the chat gate expects) and show the chat; then raise the OS keyboard. */
  private openKeyboard() {
    if (this.keyboard.open) { this.keyboard.hide(); return; }
    if (this.inGame) {
      if (!this.prefs.chat) { this.prefs.chat = true; this.save(); this.layoutFrame(); }
      if (!this.d.plugins.typing) pressKey('Enter');
    }
    this.trackContext(); // the screen as it is now is what the keyboard belongs to
    this.keyboard.show();
  }

  // ---- keyboard context ----
  /** A tap on a text field or the chat line asks for the keyboard; a tap anywhere else in the game puts it away. */
  private onPress(x: number, y: number, kind: 'click' | 'menu'): { x: number; y: number } | undefined {
    const ui = this.ui(); this.wanted = undefined;
    if (ui && kind === 'click' && !ui.menu.open) {
      const p = this.logical(ui, x, y), k = ui.canvas.width / Math.max(1, ui.canvas.getBoundingClientRect().width);
      const field = textFieldAt(ui.painter.hits, p.x, p.y, { promptOpen: this.inGame && (ui.runtime.varcs.get(5) ?? 0) !== 0, minHeight: 32 * k, pressable: h => isPressable(h.widget) || (this.inGame && actionable(h)) });
      if (field) { this.wanted = field; return this.client(ui, field.x, field.y); }
    }
    this.keyboard.hide();
    return undefined;
  }
  private raiseKeyboard() {
    const field = this.wanted; this.wanted = undefined;
    if (!field || this.keyboard.open) return;
    if (field.kind === 'chat' && !this.d.plugins.typing) pressKey('Enter');
    this.keyboard.show(); this.paintButtons();
  }
  /** The keyboard closes with what it was typing into: another screen or interface, or the chat line / prompt being sent or cancelled. */
  private trackContext() {
    const ui = this.ui(), context = `${this.d.login.session.state}|${this.inGame}|${ui?.runtime.state.top}`, typing = this.inGame && this.d.plugins.typing;
    if ((this.context && context !== this.context) || (this.wasTyping && !typing)) this.keyboard.hide();
    this.context = context; this.wasTyping = typing;
  }

  // ---- side panel ----
  /**
   * The 623 scripts already open a tab's panel on a stone click and close it when the open tab's stone is clicked again (746:82 backdrop
   * and the tab host hidden). The frame only keeps the panel out of sight until the player first taps a stone in a session (the world
   * starts with the inventory selected, OSRS Mobile starts with no panel; the highlight is hidden with it, MobileFrame.blankSprite): that first tap on the already selected stone just reveals it.
   */
  private onStonePress(e: MouseEvent) {
    if (!this.frame || !this.frameUi || e.button !== 0 || (e.target as Element | null)?.closest?.(`[${SHELL_ATTR}]`)) return;
    const ui = this.frameUi, p = this.logical(ui, e.clientX, e.clientY);
    if (ui.menu.open) return;
    const under = (h: PaintHit) => p.x >= h.clip[0] && p.y >= h.clip[1] && p.x < h.clip[2] && p.y < h.clip[3];
    if (ui.painter.hits.some(h => h.widget.id === EXIT_BUTTON && under(h))) { this.setPanel(true); return; } // the minimap's own Exit button
    const stone = ui.painter.hits.find(h => h.widget.id >>> 16 === TOP && h.widget.childIndex < 0 && h.widget.parent === ((TOP << 16) | C.STONE_BTNS)
      && (h.widget.id & 0xffff) >= STONE_FIRST && (h.widget.id & 0xffff) < STONE_FIRST + 16 && under(h));
    if (!stone) return;
    const open = stone.widget.sprite === OPEN_STONE_SPRITE;
    if (!this.panelShown) {
      this.setPanel(true);
      if (open) { e.stopImmediatePropagation(); e.preventDefault(); } // already open in the scripts: keep it open
    } else if (open) {
      // Pressing the open tab's stone closes it: the 623 scripts drop the highlight, we put the panel away (also if they left it open).
      const index = (stone.widget.id & 0xffff) - STONE_FIRST;
      clearTimeout(this.closeTimer);
      this.closeTimer = window.setTimeout(() => { const now = this.openStone(); if (now === undefined || now === index) { this.setPanel(false); this.layoutFrame(); } }, 300);
    } else clearTimeout(this.closeTimer);
  }
  /** Lets the frame draw the side panel (false: kept out of sight, the scripts' own open/closed state is untouched). */
  setPanel(open: boolean) { if (this.panelOpen === open) return; this.panelOpen = open; this.layoutFrame(); }
  get panelShown() { return !!this.frame?.current?.panelShown; }
  /** The safe-area insets in use (CSS px; `?mobilesafe=` overrides them for tests). */
  get safeInsets() { return this.insets(); }
  /** The scripts may open a side tab themselves (logout, a plugin or game script): show the panel when the open tab changes. */
  private openStone() { for (let i = 0; i < 16; i++) if (this.widget((TOP << 16) | (STONE_FIRST + i))?.sprite === OPEN_STONE_SPRITE) return i; return undefined; }
  private currentTab(): string | undefined {
    const exit = this.widget(EXIT_HOST); if (exit && !exit.hidden) return 'exit';
    const i = this.openStone(); return i === undefined ? undefined : String(i);
  }
  /** Armed by the first touch in the world: the tab the login scripts select must not pop the panel up by itself. */
  private armTabs() { if (this.armed || !this.frame) return; this.armed = true; this.scriptTab = this.currentTab(); }
  private watchTabs() {
    if (!this.frame) { this.scriptTab = undefined; return; }
    const tab = this.currentTab();
    if (!this.armed || !tab) return; // closed: keep the last one, a re-open of the same tab is a stone press
    if (this.scriptTab !== undefined && this.scriptTab !== tab) this.setPanel(true);
    this.scriptTab = tab;
  }
  /** Taps the original stone named `name` (its first option), e.g. 'Inventory'. */
  tapStone(name: string) {
    const ui = this.ui(); if (!ui) return false;
    const h = ui.painter.hits.find(q => q.widget.id >>> 16 === TOP && q.widget.childIndex < 0 && q.widget.options?.[0] === name); if (!h) return false;
    const c = this.client(ui, h.x + h.w / 2, h.y + h.h / 2); this.touch.tapAt(c.x, c.y); return true;
  }

  // ---- more menu ----
  private renderMore() {
    const m = this.more; m.replaceChildren(); m.setAttribute('role', 'menu');
    const title = document.createElement('b'); title.textContent = 'Mobile'; m.append(title);
    m.append(this.quickRow());
    const item = (label: string, act: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => { act(); this.renderMore(); this.paintButtons(); }; m.append(b); };
    const size = SIZES.find(s => s.v === this.prefs.size) ?? SIZES[1];
    item(`Interface size: ${size.label}`, () => { const i = SIZES.indexOf(size); this.prefs.size = SIZES[(i + 1) % SIZES.length].v; this.save(); setMobileUiSize(this.prefs.size); this.apply(true); });
    item(`Drag items in lists: ${this.prefs.drag ? 'on' : 'off'}`, () => { this.prefs.drag = !this.prefs.drag; this.save(); });
    item(`Invert camera X: ${this.prefs.invertX ? 'on' : 'off'}`, () => { this.prefs.invertX = !this.prefs.invertX; this.save(); });
    item(`Invert camera Y: ${this.prefs.invertY ? 'on' : 'off'}`, () => { this.prefs.invertY = !this.prefs.invertY; this.save(); });
    const head = document.createElement('b'); head.textContent = `Hotkeys (layout ${this.hotkeys.active + 1} of ${LAYOUTS})`; m.append(head);
    for (let i = 0; i < SLOTS; i++) {
      const row = document.createElement('label'); row.className = 'rsm-slot'; row.append(`${i + 1}`);
      const pick = document.createElement('select'); pick.dataset.slot = String(i);
      for (const h of HOTKEYS) pick.append(new Option(h.label, h.id, false, h.id === this.slot(i)));
      pick.onchange = () => { this.hotkeys.layouts[this.hotkeys.active][i] = pick.value as HotkeyId; this.saveHotkeys(); this.paintButtons(); };
      row.append(pick); m.append(row);
    }
    item(`Next hotkey layout`, () => this.nextLayout());
    const next: Record<MobileChoice, MobileChoice> = { auto: 'on', on: 'off', off: 'auto' };
    const cur = storedChoice();
    item(`Mobile mode: ${cur} (applies on reload)`, () => storeChoice(next[cur]));
    item('Cache storage…', () => { m.classList.remove('open'); toggleCachePanel(true); });
    item('Reset layout', () => { this.stageKey = ''; this.apply(true); });
    const install = installer.state();
    if (install === 'prompt') item('Install app', () => { m.classList.remove('open'); void installer.prompt(); });
    else if (install === 'ios') { const hint = document.createElement('span'); hint.textContent = 'Install: Safari Share → Add to Home Screen'; m.append(hint); }
    item('Close', () => m.classList.remove('open'));
  }
  /** Icon row (OSRS Mobile style): fullscreen, settings and logout; settings opens the original Options tab, logout the original Exit panel. */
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
    add('settings', 'Settings', this.inGame, () => { if (this.tapStone('Options')) this.setPanel(true); });
    add('logout', 'Logout', this.inGame, () => this.logout());
    return row;
  }
  /** Taps the original widget whose first option is `name` (e.g. the frame's Exit button). */
  tapOption(name: string) {
    const ui = this.ui(); if (!ui) return false;
    const h = ui.painter.hits.find(q => q.widget.id >>> 16 === ui.runtime.state.top && q.widget.childIndex < 0 && q.widget.options?.[0] === name); if (!h) return false;
    const c = this.client(ui, h.x + h.w / 2, h.y + h.h / 2); this.touch.tapAt(c.x, c.y); return true;
  }
  private placeMore() {
    const anchor = this.moreButton.style.display === 'none' ? this.hot.get('plugins')! : this.moreButton;
    const b = anchor.getBoundingClientRect(), m = this.more.style;
    m.left = `${Math.min(innerWidth - 240, b.right + 6)}px`;
    if (b.top < innerHeight / 2) { m.top = `${Math.max(6, Math.min(b.top, innerHeight - this.more.offsetHeight - 6))}px`; m.bottom = ''; } else { m.bottom = `${Math.max(6, innerHeight - b.bottom)}px`; m.top = ''; }
  }

  /** Leaving the world (logout, lobby, world hop) closes the side panel again, whether a resize or the poll sees it first. */
  private trackWorld() {
    this.inGameState = this.inGame; if (!this.inGameState) { this.panelOpen = false; this.scriptTab = undefined; this.armed = false; }
    if (this.inGameState !== this.wasInGame) { this.wasInGame = this.inGameState; if (this.inGameState) this.modes.enter(); else this.modes.leave(); }
  }

  private refresh() {
    this.check();
    this.trackWorld();
    this.trackContext();
    document.documentElement.classList.toggle('rsm-world', this.inGameState); // the host status line would sit on the chat bar
    this.modes.sync();
    this.layoutFrame();
    this.watchTabs();
    this.paintButtons();
  }
  private save() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs)); } catch { /* storage unavailable */ } }
  private meta() {
    let v = document.querySelector('meta[name=viewport]') as HTMLMetaElement | null;
    if (!v) { v = document.createElement('meta'); v.name = 'viewport'; document.head.append(v); }
    v.content = 'width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover';
  }
  private el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string): HTMLElementTagNameMap[K] { const e = document.createElement(tag); e.className = cls; e.setAttribute(SHELL_ATTR, ''); return e; }
  dispose() {
    clearInterval(this.poll); clearTimeout(this.holdTimer); clearTimeout(this.closeTimer); clearTimeout(this.toastTimer); this.modes.leave(); for (const f of this.offs) f();
    this.frameUi?.runtime.state.setPresentation(null);
    this.touch.dispose(); this.feedback.dispose(); this.keyboard.dispose(); this.d.sidebar.setDrawer(false);
    for (const e of [this.style, this.more, this.rail, this.tint, this.toast, ...this.hot.values()]) e.remove();
    document.documentElement.classList.remove('rs-mobile', 'rsm-world');
    Object.assign(this.d.stage.style, { left: '', top: '', width: '', height: '', right: '', bottom: '' });
  }
}

/** A widget a tap can act on: an op/option, the pause (Continue) bit or a click listener. */
function actionable(h: PaintHit): boolean {
  const w = h.widget;
  if (w.id >>> 16 === TOP && w.parent === -1) return false; // frame containers (the 3D viewport host)
  return (w.settings & 0x7ff) !== 0 || w.options.some(o => !!o) || !!w.listeners.get(1403);
}
