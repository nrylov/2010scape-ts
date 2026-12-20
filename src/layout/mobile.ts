/**
 * Mobile shell geometry (docs/MOBILE-PLAN.md section 3). Pure: CSS-pixel rectangles for the stage, the hotkey rail, the side-stone rail
 * and the docked magnifier, for a window size and safe-area insets. The game frame inside the stage uses computeLayout(..., fill).
 */
import { FIXED_HEIGHT, FIXED_WIDTH } from './display.ts';

export interface Insets { top: number; right: number; bottom: number; left: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Orientation = 'portrait' | 'landscape';

export interface MobileLayout {
  orientation: Orientation;
  /** #stage rectangle (the original frame fills it) */
  stage: Rect;
  hotkeys: Rect; hotkeyAxis: 'row' | 'column'; hotkeySize: number;
  /** side-stone rail (zero-sized before login) */
  stones: Rect; stoneCols: number; stoneRows: number; stoneW: number; stoneH: number;
  /** docked magnifier area (portrait phones), else undefined: the magnifier then overlays the stage */
  dock?: Rect;
  /** expected UI scale of the frame inside the stage: min(1, w/765, h/503) */
  uiScale: number;
  /** enlarge panels by default (the frame is too small to tap comfortably) */
  magnify: boolean;
}

export const HOTKEY = 48, RAIL_PAD = 4, STONE_W = 48, STONES = 16;
/** Original panel container (746:77) and chat (752 + 751) sizes, used to size the dock before the interface exists. */
export const PANEL_W = 200, PANEL_H = 271;
const MAX_MAG = 1.6, TOUCH_OK = 0.9;

export const uiScaleFor = (w: number, h: number) => Math.min(1, w / FIXED_WIDTH, h / FIXED_HEIGHT);

export function computeMobileLayout(width: number, height: number, insets: Insets, opts: { inGame: boolean; collapsed?: boolean }): MobileLayout {
  const W = Math.max(1, Math.floor(width)), H = Math.max(1, Math.floor(height));
  const L = insets.left, R = insets.right, T = insets.top, B = insets.bottom;
  const aw = Math.max(1, W - L - R), ah = Math.max(1, H - T - B);
  if (W >= H) {
    // landscape: hotkeys left, stones right (OSRS Mobile), stage between
    const hk = HOTKEY + RAIL_PAD;
    const cols = opts.inGame ? (opts.collapsed ? 1 : 2) : 0, rows = cols ? Math.ceil(STONES / 2) : 0;
    const stoneH = rows ? Math.max(36, Math.min(56, Math.floor((ah - RAIL_PAD) / rows))) : 0;
    const sw = cols ? cols * STONE_W + RAIL_PAD : 0;
    const stage = { x: L + hk, y: T, w: Math.max(1, aw - hk - sw), h: ah };
    const s = uiScaleFor(stage.w, stage.h);
    return {
      orientation: 'landscape', stage,
      hotkeys: { x: L, y: T, w: hk, h: ah }, hotkeyAxis: 'column', hotkeySize: HOTKEY,
      stones: { x: W - R - sw, y: T, w: sw, h: ah }, stoneCols: cols, stoneRows: rows, stoneW: STONE_W, stoneH,
      uiScale: s, magnify: opts.inGame && s < TOUCH_OK,
    };
  }
  // portrait: stage on top, dock (phones), hotkey row, 2 x 8 stone grid at the bottom
  const rows = opts.inGame ? 2 : 0, cols = rows ? STONES / 2 : 0;
  const stoneW = cols ? Math.floor(aw / cols) : 0, stoneH = rows ? HOTKEY : 0;
  const stonesH = rows ? rows * stoneH + RAIL_PAD : 0, hkH = HOTKEY + RAIL_PAD;
  const avail = Math.max(1, ah - stonesH - hkH);
  const s = Math.min(1, aw / FIXED_WIDTH);
  let dockH = 0;
  if (opts.inGame && s < TOUCH_OK) {
    const gameMin = Math.ceil(FIXED_HEIGHT * s);
    const want = Math.floor(PANEL_H * Math.min(MAX_MAG, aw / PANEL_W));
    dockH = Math.max(0, Math.min(want, avail - gameMin));
    if (dockH < PANEL_H * 0.9) dockH = 0; // too little room: the magnifier overlays the stage instead
  }
  const stage = { x: L, y: T, w: aw, h: avail - dockH };
  const dock = dockH ? { x: L, y: T + stage.h, w: aw, h: dockH } : undefined;
  const hotkeys = { x: L, y: T + avail, w: aw, h: hkH };
  const stones = { x: L, y: T + avail + hkH, w: aw, h: stonesH };
  const us = uiScaleFor(stage.w, stage.h);
  return { orientation: 'portrait', stage, hotkeys, hotkeyAxis: 'row', hotkeySize: HOTKEY, stones, stoneCols: cols, stoneRows: rows, stoneW, stoneH, dock, uiScale: us, magnify: opts.inGame && us < TOUCH_OK };
}

/** Magnified placement of a source rectangle (logical px) inside a box: largest scale <= max that fits, centred (or right-anchored). */
export function fitInto(srcW: number, srcH: number, box: Rect, max = MAX_MAG, anchor: 'center' | 'right' | 'left-bottom' = 'center'): Rect & { scale: number } {
  const scale = Math.max(0.1, Math.min(max, box.w / Math.max(1, srcW), box.h / Math.max(1, srcH)));
  const w = Math.round(srcW * scale), h = Math.round(srcH * scale);
  const x = anchor === 'right' ? box.x + box.w - w : anchor === 'left-bottom' ? box.x : box.x + Math.round((box.w - w) / 2);
  const y = anchor === 'left-bottom' ? box.y + box.h - h : box.y + Math.round((box.h - h) / 2);
  return { x, y, w, h, scale };
}

/** Maps a client point inside a magnified copy back to the client point over the original interface canvas. */
export function unmagnify(px: number, py: number, dst: Rect, src: Rect, canvas: { left: number; top: number; cssScale: number }): { x: number; y: number } {
  const lx = src.x + (px - dst.x) * src.w / dst.w, ly = src.y + (py - dst.y) * src.h / dst.h;
  return { x: canvas.left + lx * canvas.cssScale, y: canvas.top + ly * canvas.cssScale };
}

/** Side-stone order (docs/MOBILE-PLAN.md): column 1 action panels, column 2 laid-back panels; names are the original stone options. */
export const STONE_ORDER = ['Combat Styles', 'Inventory', 'Worn Equipment', 'Prayer List', 'Magic Spellbook', 'Quest List', 'Stats', 'Objectives',
  'Achievement Diaries', 'Friends List', 'Ignore List', 'Clan Chat', 'Options', 'Emotes', 'Music Player', 'Notes'] as const;
