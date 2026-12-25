/**
 * Mobile gameframe (docs/MOBILE-PLAN.md): Scorpia's approach for the OSRS mobile frame (toplevel_osm 601 plus its layout steps,
 * newserver packages/client-web/widgets/layout/mobile*.ts) applied to the original 623 resizable top level 746. The 3D view fills the
 * screen and the original 623 interfaces stay mounted where the server and the CS2 scripts put them; only their computed boxes are
 * moved (a presentation step after the native layout, src/ui/state.ts LayoutPresentation): the chat goes to a screen corner and can be
 * collapsed, the 16 original side stones become two columns on the right edge, the side panel opens beside them only while a tab is
 * open, the minimap and orbs stay top-right, main modals (bank, shop, ...) are centred in the free part of the screen, and nothing of
 * the desktop frame (stone strip backdrop) is drawn. Everything is kept inside the safe area. Raw script values are never touched.
 *
 * Component ids are the 623 cache's 746 children (dumped from the live cache, resizable frame):
 *   8 main modal host (512x334), 9 minimap/compass/orbs, 15 chat bar (751), 16 stone block (17 stone backgrounds 52..67,
 *   18 clickable stones 36..51 with the open-tab highlight, 19 icons 20..35; 2 rows x 8), 68 stone-strip backdrop, 69 chatbox (752),
 *   70 private-message split lines (754), 75 split-chat area, 76 side panel (200x271; hosts 82..104).
 */
import type { LayoutPresentation, WidgetInstance } from '../ui/state.ts';
import { layoutWidget } from '../ui/layout.ts';

export const TOP = 746;
export const C = { MODAL: 8, MINIMAP: 9, CHAT_BAR: 15, STONES: 16, STONE_BGS: 17, STONE_BTNS: 18, STONE_ICONS: 19, STRIP: 68, CHAT: 69, SPLIT: 70, SPLIT_AREA: 75, PANEL: 76 } as const;
/** First child id of each stone layer (index 0..15 = native order: row 1 Combat..Magic, row 2 Objectives..Notes). */
const LAYER_FIRST: Record<number, number> = { [C.STONE_BGS]: 52, [C.STONE_BTNS]: 36, [C.STONE_ICONS]: 20 };
/** The stone buttons' open-tab highlight, which the 623 scripts put on the selected tab. */
export const OPEN_STONE_SPRITE = 1836;
export const STONE_W = 30, STONE_H = 37, ROWS = 8;
export const PANEL_W = 200, PANEL_H = 271, MODAL_W = 512, MODAL_H = 334, CHAT_W = 519, CHAT_H = 142, BAR_H = 23;
const GAP = 3;

/**
 * Rail order, after Scorpia's mobile client (the two stone columns of OSRS toplevel_osm 601:50, read from its phone screenshots):
 * column 1 (nearest the panel) Inventory, Worn Equipment, Prayer, Magic, Combat, Quests, (collapse button: Achievements here);
 * column 2 Skills, Emotes, Music, Clan Chat, Friends, (account management: Ignore here), Settings. Objectives and Notes, which have no
 * counterpart, fill the eighth row. Values are the native stone indices (0 Combat Styles, 1 Stats, 2 Quest List, 3 Achievements,
 * 4 Inventory, 5 Worn Equipment, 6 Prayer, 7 Magic, 8 Objectives, 9 Friends, 10 Ignore, 11 Clan Chat, 12 Options, 13 Emotes,
 * 14 Music, 15 Notes).
 */
export const RAIL: readonly (readonly number[])[] = [[4, 5, 6, 7, 0, 2, 3, 8], [1, 13, 14, 11, 9, 10, 12, 15]];
/** Position of each stone in the two-column order: [column, row]. */
const SLOT = (() => { const m = new Map<number, { col: number; row: number }>(); RAIL.forEach((col, c) => col.forEach((i, r) => m.set(i, { col: c, row: r }))); return m; })();
/** Cell of stone `i` in a rail of `cols` columns (2: as listed; 4: rows 5..8 become a second pair of columns to the right). */
export function railCell(i: number, cols: 1 | 2 | 4, collapsed = false): { col: number; row: number } {
  const { col, row } = SLOT.get(i)!;
  // collapsed: only the first (high-intensity) column is shown; its 8 stones stand in one column, or in two columns of 4
  if (collapsed) return cols === 1 ? { col: 0, row } : { col: Math.floor(row / 4), row: row % 4 };
  return cols === 2 ? { col, row } : { col: col + 2 * Math.floor(row / 4), row: row % 4 };
}

/** Stone touch target (CSS px, Scorpia / OSRS Mobile size), independent of the interface size; smallest sizes accepted before the rail changes shape. */
export const STONE_CSS = 42, STONE_MIN_H_CSS = 38, STONE_MIN_W_CSS = 34;
/** Native size of the minimap block (746:9: minimap, compass, orbs, world map and Exit buttons), anchored top-right. */
export const MINIMAP_W = 239, MINIMAP_H = 186;

export interface Rail { cols: 1 | 2 | 4; rows: number; cw: number; ch: number }
/** Whether stone `i` is in the second ("laid back") column, which collapsing the right side hides. */
export const laidBack = (i: number) => SLOT.get(i)!.col === 1;
/** Height (CSS px) of the collapse toggle above the stones. */
export const TOGGLE_CSS = 24;

/**
 * Shape of the stone rail (all logical px; `k` = logical px per CSS px): two columns of 8 when the screen is high enough below the
 * minimap, else 4 x 4; cells are STONE_CSS square where there is room. `height` is what is free between minimap and the rail's floor,
 * `width` what the rail may take while a main modal still fits beside it (ignored when even STONE_MIN_W_CSS would not).
 */
export function railShape(height: number, width: number, k: number, collapsed = false): Rail {
  const t = Math.round(STONE_CSS * k);
  const tall = Math.min(t, Math.floor(height / ROWS)) >= Math.floor(STONE_MIN_H_CSS * k);
  const cols: 1 | 2 | 4 = collapsed ? (tall ? 1 : 2) : tall ? 2 : 4;
  // never negative: mid-rotation the insets and the canvas size can disagree for a frame
  const rows = (collapsed ? 8 : 16) / cols, ch = Math.max(1, Math.min(t, Math.floor(height / rows)));
  const fit = Math.floor(width / cols), cw = fit >= Math.floor(STONE_MIN_W_CSS * k) ? Math.min(t, fit) : t;
  return { cols, rows, cw, ch };
}

export interface FrameConfig {
  orientation: 'landscape' | 'portrait';
  /** logical (interface) pixels per CSS pixel: sizes the stones independently of the interface size */
  k?: number;
  /** safe-area insets in logical (interface) pixels */
  insets: { top: number; right: number; bottom: number; left: number };
  /** logical width kept free at the left edge for the shell buttons (landscape: left of the chat) */
  leftReserve: number;
  /** false: the side panel and the open-tab highlight are kept out of sight (before the first stone tap of a session); true: the scripts' own state shows */
  panelOpen: boolean;
  chatOpen: boolean;
  /** true: only the first stone column is shown (the second is hidden until expanded) */
  stonesCollapsed?: boolean;
}

export interface FrameBoxes { rail: Rail; modal: Box; stones: Box; toggle: Box; panel: Box; chat: Box; bar: Box; split: Box; panelShown: boolean; chatShown: boolean }
export interface Box { x: number; y: number; w: number; h: number }
export interface FrameState { modalOpen: boolean; chatModalOpen: boolean }

/** Pure geometry of the mobile frame for a canvas of `W` x `H` logical pixels (unit tested). */
export function frameBoxes(W: number, H: number, cfg: FrameConfig, st: FrameState): FrameBoxes {
  const I = cfg.insets, l = I.left, t = I.top, r = W - I.right, b = H - I.bottom, k = cfg.k ?? 1;
  // a main modal brings the side panel with it (bank, shop and trade put their own inventory into the panel)
  const panelShown = cfg.panelOpen || st.modalOpen;
  let chatShown = cfg.chatOpen || st.chatModalOpen;
  const mmBottom = t + MINIMAP_H + GAP, th = Math.round(TOGGLE_CSS * k), fold = !!cfg.stonesCollapsed;
  const toggleOver = (s: Box) => ({ x: s.x, y: s.y - th, w: s.w, h: th });
  const box = (rail: Rail) => ({ w: rail.cols * rail.cw, h: rail.rows * rail.ch });
  if (cfg.orientation === 'landscape') {
    const cx = l + cfg.leftReserve;
    // width left for the rail when a main modal and the side panel stand beside it
    const beside = r - cx - PANEL_W - MODAL_W - 3 * GAP;
    let rail = railShape(b - GAP - mmBottom - th, beside, k, fold);
    // a modal that does not fit beside the big rail gets the compact two-column one while it is open
    if (st.modalOpen && box(rail).w > beside) rail = { cols: fold ? 1 : 2, rows: ROWS, cw: STONE_W, ch: Math.max(1, Math.min(STONE_H, Math.floor((b - GAP - mmBottom - th) / ROWS))) };
    const { w: sw, h: sh } = box(rail);
    const stones = { x: r - sw - GAP, y: b - sh - GAP, w: sw, h: sh };
    const panel = { x: stones.x - PANEL_W - GAP, y: b - PANEL_H - GAP, w: PANEL_W, h: PANEL_H };
    const bar = { x: cx, y: t, w: CHAT_W, h: BAR_H };
    const chat = { x: cx, y: t + BAR_H, w: CHAT_W, h: CHAT_H };
    // the modal is painted under the chat (component order): the chat makes way for it unless a dialogue lives in the chat
    if (st.modalOpen && !st.chatModalOpen) chatShown = false;
    const right = (panelShown ? panel.x : stones.x) - GAP, left = cx;
    const mx = Math.max(l, Math.round(left + (right - left - MODAL_W) / 2)), my = Math.max(t, Math.round(t + (b - t - MODAL_H) / 2));
    const split = { x: cx, y: (chatShown ? chat.y + CHAT_H : t + BAR_H) + GAP, w: 512, h: 69 };
    return { rail, modal: { x: Math.min(mx, Math.max(l, r - MODAL_W)), y: my, w: MODAL_W, h: MODAL_H }, stones, toggle: toggleOver(stones), panel, chat, bar, split, panelShown, chatShown };
  }
  // portrait (Scorpia mobilePortraitFrame.ts): chat at the bottom, stones and panel right above it, modal resting on the panel
  const cx = Math.max(l, Math.round((W - CHAT_W) / 2));
  const bar = { x: cx, y: b - BAR_H, w: CHAT_W, h: BAR_H };
  const chat = { x: cx, y: bar.y - CHAT_H, w: CHAT_W, h: CHAT_H };
  const floor = () => (chatShown ? chat.y : bar.y) - GAP;
  // the rail is shaped for the chat open, so it does not change when the chat is toggled
  let rail = railShape(chat.y - GAP - mmBottom - th, r - l - PANEL_W - 2 * GAP, k, fold);
  const modalRoom = () => floor() - box(rail).h - th - GAP - mmBottom;
  if (st.modalOpen && modalRoom() < MODAL_H && !st.chatModalOpen) chatShown = false; // the chat makes way for the modal
  if (st.modalOpen && modalRoom() < MODAL_H && rail.rows === ROWS) rail = { ...rail, cols: fold ? 2 : 4, rows: 4 };
  const above = floor(), { w: sw, h: sh } = box(rail);
  const stones = { x: r - sw - GAP, y: above - sh, w: sw, h: sh };
  const panel = { x: stones.x - PANEL_W - GAP, y: above - PANEL_H, w: PANEL_W, h: PANEL_H };
  const centred = Math.round(t + (b - t - MODAL_H) / 2), rest = stones.y - th - GAP - MODAL_H;
  const my = rest >= t ? Math.min(centred, rest) : Math.max(t, centred);
  const split = { x: cx, y: (chatShown ? chat.y : bar.y) - 69 - GAP, w: 512, h: 69 };
  return { rail, modal: { x: Math.max(0, Math.round((W - MODAL_W) / 2)), y: my, w: MODAL_W, h: MODAL_H }, stones, toggle: toggleOver(stones), panel, chat, bar, split, panelShown, chatShown };
}


/**
 * Box of the main modal host (746:8) of native size `w` x `h`: centred in the free part of the screen (landscape: between the shell
 * buttons and the side panel; portrait: resting on the stone rail when it fits above it, as Scorpia's mobileMainModal), shrunk to that
 * part when the scripts made it larger (never below the fixed-mode 512x334 when the screen has room for it).
 */
export function fitModal(w: number, h: number, W: number, H: number, cfg: FrameConfig, B: FrameBoxes, minimapBottom = cfg.insets.top + 186): Box {
  const I = cfg.insets, t = I.top, b = H - I.bottom;
  if (cfg.orientation === 'landscape') {
    const left = I.left + cfg.leftReserve, right = (B.panelShown ? B.panel.x : B.stones.x) - GAP;
    const fw = Math.min(w, Math.max(MODAL_W, right - left), W - I.left - I.right), fh = Math.min(h, b - t);
    const x = Math.max(I.left, Math.min(W - I.right - fw, Math.round(left + (right - left - fw) / 2)));
    return { x, y: Math.max(t, Math.round(t + (b - t - fh) / 2)), w: fw, h: fh };
  }
  // below the minimap when there is room for the fixed-mode height there (the minimap is painted above the modal)
  const above = B.toggle.y - GAP, top = above - minimapBottom - GAP >= Math.min(h, MODAL_H) ? minimapBottom + GAP : t;
  const fw = Math.min(w, W - I.left - I.right), fh = Math.min(h, Math.max(Math.min(MODAL_H, b - t), above - top));
  const centred = Math.round(t + (b - t - fh) / 2), rest = above - fh;
  return { x: Math.max(I.left, Math.round((W - fw) / 2)), y: rest >= top ? Math.max(top, Math.min(centred, rest)) : Math.max(t, centred), w: fw, h: fh };
}

export class MobileFrame implements LayoutPresentation {
  cfg: FrameConfig = { orientation: 'landscape', insets: { top: 0, right: 0, bottom: 0, left: 0 }, leftReserve: 0, panelOpen: false, chatOpen: true };
  st: FrameState = { modalOpen: false, chatModalOpen: false };
  /** canvas size seen by the last top-level adjust */
  W = 0; H = 0;
  private boxes?: FrameBoxes;
  /** native size of the stone block (746:16) before it became the rail */
  private block = { w: 240, h: 74 };
  /** bottom of the minimap block (746:9) in the last layout pass (the modal host is laid out before it) */
  private minimapBottom: number | undefined;
  private key = '';
  constructor(private readonly attachments: ReadonlyMap<number, number>) {}

  private cfgRev = 0;
  /** Changes the configuration (orientation, insets, panel/chat toggles); the host relayouts afterwards. */
  configure(patch: Partial<FrameConfig>): boolean {
    const next = { ...this.cfg, ...patch };
    if (JSON.stringify(next) === JSON.stringify(this.cfg)) return false;
    this.cfg = next; this.cfgRev++; return true;
  }
  /** Recomputes the boxes when the canvas, the configuration or the open modals changed; returns true when it did. */
  update(W: number, H: number): boolean {
    const modalOpen = this.attachments.has((TOP << 16) | C.MODAL);
    let chatModalOpen = false;
    for (const [parent, group] of this.attachments) if (parent >>> 16 === 752 && group !== 137) { chatModalOpen = true; break; }
    const key = `${W},${H},${modalOpen},${chatModalOpen},${this.cfgRev}`;
    if (key === this.key && this.boxes) return false;
    this.key = key; this.st = { modalOpen, chatModalOpen }; this.W = W; this.H = H;
    this.boxes = frameBoxes(W, H, this.cfg, this.st);
    return true;
  }
  get current() { return this.boxes; }

  adjust(w: WidgetInstance, pw: number, ph: number): void {
    if (w.id >>> 16 !== TOP || w.childIndex >= 0) return;
    const c = w.id & 0xffff, L = w.layout;
    if (w.parent === -1) {
      this.update(pw, ph);
      const B = this.boxes!;
      const put = (r: Box) => { L.x = r.x; L.y = r.y; L.width = r.w; L.height = r.h; };
      switch (c) {
        case C.MODAL: { // fitted to the free part of the screen (the 623 bank grows with the window height: keep it above the rail)
          const m = fitModal(L.width, L.height, pw, ph, this.cfg, B, this.minimapBottom);
          L.x = m.x; L.y = m.y; L.width = m.w; L.height = m.h; return;
        }
        case C.STONES: this.block = { w: L.width, h: L.height }; put(B.stones); return;
        case C.PANEL: L.x = B.panel.x; L.y = B.panel.y; return;
        case C.CHAT: L.x = B.chat.x; L.y = B.chat.y; return;
        case C.CHAT_BAR: L.x = B.bar.x; L.y = B.bar.y; return;
        case C.SPLIT: case C.SPLIT_AREA: L.x = B.split.x; L.y = B.split.y; return;
      }
      // everything else small (minimap, orbs, XP counter, overlays) stays where the scripts put it, pulled inside the safe area
      if (c === C.MINIMAP) queueMicrotask(() => { this.minimapBottom = L.y + L.height; });
      if (L.width >= pw - 1 && L.height >= ph - 1) return;
      if (L.x >= pw || L.y >= ph || L.x + L.width <= 0 || L.y + L.height <= 0) return; // parked off screen by design (text measures)
      const I = this.cfg.insets;
      if (L.x + L.width > pw - I.right) L.x = Math.max(I.left, pw - I.right - L.width);
      else if (L.x < I.left) L.x = I.left;
      if (L.y < I.top) L.y = I.top;
      else if (L.y + L.height > ph - I.bottom) L.y = Math.max(I.top, ph - I.bottom - L.height);
      return;
    }
    // stones: the three parallel layers (background, clickable stone, icon) move to the same rail cell
    const i = this.stoneIndex(w);
    if (i >= 0) {
      const { rail } = this.boxes!, fold = !!this.cfg.stonesCollapsed;
      if (fold && laidBack(i)) return; // hidden while collapsed
      const slot = railCell(i, rail.cols, fold);
      // the layer is laid out against the rail now: lay the widget out again against the native block (2 x 8 at 240x74, or one row
      // of 16 when the scripts chose the wide layout) and keep only its offset inside its 30x37 cell (icons sit about 4,8 into the stone)
      const nat = layoutWidget(w, this.block.w, this.block.h);
      const ox = ((nat.x % STONE_W) + STONE_W) % STONE_W, oy = ((nat.y % STONE_H) + STONE_H) % STONE_H;
      const x = slot.col * rail.cw, y = slot.row * rail.ch;
      if ((w.parent & 0xffff) === C.STONE_ICONS) { // icons keep their shape, scaled about the cell's centre
        const s = Math.min(rail.cw / STONE_W, rail.ch / STONE_H);
        L.width = Math.round(nat.width * s); L.height = Math.round(nat.height * s);
        L.x = x + Math.round(rail.cw / 2 + (ox + nat.width / 2 - STONE_W / 2) * s - L.width / 2);
        L.y = y + Math.round(rail.ch / 2 + (oy + nat.height / 2 - STONE_H / 2) * s - L.height / 2);
      } else { // background and clickable stone fill the cell: the whole cell is the touch target
        L.x = x; L.y = y; L.width = rail.cw; L.height = rail.ch;
      }
    }
  }

  /** Native stone index (0..15) of a background, button or icon widget of the stone block, else -1. */
  private stoneIndex(w: WidgetInstance): number {
    const first = LAYER_FIRST[w.parent & 0xffff], c = w.id & 0xffff;
    return w.parent >>> 16 === TOP && w.id >>> 16 === TOP && w.childIndex < 0 && first !== undefined && c >= first && c < first + 16 ? c - first : -1;
  }
  /** The open-tab highlight is a tiled sprite: stretch it over its (larger) cell instead of repeating it. */
  stretch(w: WidgetInstance): boolean { return this.stoneIndex(w) >= 0; }
  /** No stone looks selected while the side panel is out of sight (the scripts start a session with Inventory selected). */
  blankSprite(w: WidgetInstance): boolean {
    return !!this.boxes && !this.boxes.panelShown && w.sprite === OPEN_STONE_SPRITE && this.stoneIndex(w) >= 0;
  }

  hidden(w: WidgetInstance): boolean {
    if (w.id >>> 16 !== TOP || w.childIndex >= 0 || !this.boxes) return false;
    const stone = this.stoneIndex(w);
    if (stone >= 0) return !!this.cfg.stonesCollapsed && laidBack(stone);
    if (w.parent !== -1) return false;
    const c = w.id & 0xffff;
    if (c === C.STRIP) return true;
    if (c === C.PANEL) return !this.boxes.panelShown;
    if (c === C.CHAT) return !this.boxes.chatShown;
    return false;
  }
}
