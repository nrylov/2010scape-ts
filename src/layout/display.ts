/**
 * W14: display modes of the 623 client (hw/aba.f(3): 1 fixed, 2 resizable, 3 fullscreen) and the geometry of the
 * interface space for each. Pure functions only (unit tests: tests/layout-display.test.ts).
 *
 *  - fixed: the 765x503 frame at 1:1, horizontally centred and top-aligned (never magnified, like the original); only a
 *    window smaller than the frame shrinks it.
 *  - resizable / fullscreen: the interface space is the window itself (1 logical pixel = 1 CSS pixel, the original's
 *    1:1 canvas), clamped to the minimum 765x503 frame; the 3D viewport component (content type 1337, 746 top level)
 *    then covers the whole window, so the scene canvas fills it without letterboxing.
 */
export const FIXED_WIDTH = 765;
export const FIXED_HEIGHT = 503;
export type DisplayMode = 1 | 2 | 3;

export interface FrameLayout {
  mode: DisplayMode;
  /** interface-space size (the CS2 resize listeners and widget layout see this) */
  logicalWidth: number; logicalHeight: number;
  /** CSS pixels per logical pixel */
  scale: number;
  /** CSS offset of the interface canvas inside the stage */
  left: number; top: number;
  /** true when the canvas is magnified by a whole number of device pixels (use nearest-neighbour sampling) */
  crisp: boolean;
}

/** Mobile mode (docs/MOBILE-PLAN.md): resizable/fullscreen interface space fills a stage smaller than 765x503 at one uniform scale
 *  instead of letterboxing the minimum frame. Set by the mobile shell; desktop keeps the original rule. */
let layoutFill = false;
export function setLayoutFill(on: boolean) { layoutFill = on; }
export const isLayoutFill = () => layoutFill;

/** Logical (interface) pixels per CSS pixel of the mobile gameframe (src/mobile/frame.ts), after Scorpia's mobile UI scale
 *  (newserver render/render/quality.ts getMobileGameplayUiScale): a phone held upright gets a layout 534 wide (just wide enough for the
 *  519 px chatbox), otherwise the layout is 1.25 x 390 / shortest edge (capped at 1:1 on bigger screens), at least 820 wide, and here
 *  also at least 503 high (the minimap, the 8-row stone rail and the side panel must fit above each other). `size` multiplies it
 *  (interface size setting: > 1 draws the interface smaller). */
export function mobileUiDensity(w: number, h: number, size = 1): number {
  const k = w < h && w < 600 ? 534 / w : Math.max(1, 1.25 * 390 / Math.max(390, Math.min(w, h)), 820 / w, 503 / h);
  // a larger interface never goes below what fits: 519 px (chatbox) wide upright, 503 px (minimap above the side panel) high otherwise
  const least = w < h && w < 600 ? 519 / w : 503 / h;
  return size > 0 && size < 1 ? Math.max(Math.min(k, least), k * size) : k * (size > 0 ? size : 1);
}
let uiSize = 1;
/** Interface size of the mobile gameframe (1 = default; see mobileUiDensity). */
export function setMobileUiSize(size: number) { uiSize = size; }

interface ScreenRoot { id: number; parent: number; childIndex: number; widthMode: number; heightMode: number; rawWidth: number; rawHeight: number; hidden: boolean }
/** Size a full-screen top level needs: the largest of its roots with an absolute size (character design 1028: a 765x503 layer centred
 *  in the window). Roots sized from the window (world map) need nothing. */
export function fixedScreenSize(widgets: readonly ScreenRoot[], group: number): { width: number; height: number } {
  let width = 0, height = 0;
  for (const w of widgets) if (w.id >>> 16 === group && w.parent === -1 && w.childIndex < 0 && !w.hidden) {
    if (w.widthMode === 0) width = Math.max(width, w.rawWidth);
    if (w.heightMode === 0) height = Math.max(height, w.rawHeight);
  }
  return { width, height };
}
/** A top level that replaces the game frame (character design, world map, cutscenes); 746/548 are the frames themselves. */
export const isOwnScreen = (top: number) => top >= 0 && top !== 746 && top !== 548;

let mobileInsets = { top: 0, right: 0, bottom: 0, left: 0 };
/** Safe-area insets (CSS px) of the mobile shell. */
export function setMobileInsets(i: typeof mobileInsets) { mobileInsets = i; }

/** Mobile layout of a full-screen top level: the interface space covers the safe area only, at the gameframe's scale or, if the
 *  interface's fixed size `need` does not fit that way, scaled down uniformly until it does. Touches map through the canvas rect. */
export function computeScreenLayout(stageWidth: number, stageHeight: number, dpr: number, need: { width: number; height: number }, insets = mobileInsets): FrameLayout {
  const w = Math.max(1, stageWidth - insets.left - insets.right), h = Math.max(1, stageHeight - insets.top - insets.bottom);
  const usual = computeLayout(2, stageWidth, stageHeight, dpr, true).scale;
  const s = Math.min(usual, need.width ? w / need.width : usual, need.height ? h / need.height : usual);
  const fw = Math.max(1, Math.floor(w / s + 1e-6)), fh = Math.max(1, Math.floor(h / s + 1e-6)), scale = Math.min(w / fw, h / fh);
  return { mode: 2, logicalWidth: fw, logicalHeight: fh, scale, left: insets.left + Math.floor((w - fw * scale) / 2), top: insets.top + Math.floor((h - fh * scale) / 2), crisp: scale === 1 && dpr > 1 && Number.isInteger(dpr) };
}

/** `fill`: true = the mobile gameframe (game view), 'classic' = the mobile login/lobby screens (the 765x503 frame fills the stage). */
export function computeLayout(mode: DisplayMode, stageWidth: number, stageHeight: number, dpr = 1, fill: boolean | 'classic' = layoutFill): FrameLayout {
  const w = Math.max(1, stageWidth), h = Math.max(1, stageHeight), d = dpr > 0 ? dpr : 1;
  if (mode === 1) {
    // The original never magnifies the fixed canvas: it sits 1:1 at the top of the window, horizontally centred
    // (decompile la/uf: x = (window width - canvas width) / 2, y = 0; observed in the reference at 1400x900). Only a window
    // smaller than the frame shrinks it (the original would clip).
    const scale = Math.min(1, w / FIXED_WIDTH, h / FIXED_HEIGHT);
    return { mode, logicalWidth: FIXED_WIDTH, logicalHeight: FIXED_HEIGHT, scale, left: Math.floor((w - FIXED_WIDTH * scale) / 2 * d) / d, top: 0, crisp: false };
  }
  if (fill === true) {
    const k = mobileUiDensity(w, h, uiSize);
    const fw = Math.max(1, Math.floor(w * k + 1e-6)), fh = Math.max(1, Math.floor(h * k + 1e-6));
    const scale = Math.min(w / fw, h / fh);
    return { mode, logicalWidth: fw, logicalHeight: fh, scale, left: Math.floor((w - fw * scale) / 2), top: Math.floor((h - fh * scale) / 2), crisp: scale === 1 && d > 1 && Number.isInteger(d) };
  }
  if (fill) {
    // s = min(1, w/765, h/503): the logical space is stage / s, so the frame covers the whole stage and keeps the original minimum
    const s = Math.min(1, w / FIXED_WIDTH, h / FIXED_HEIGHT);
    const fw = Math.max(FIXED_WIDTH, Math.floor(w / s + 1e-6)), fh = Math.max(FIXED_HEIGHT, Math.floor(h / s + 1e-6));
    const scale = Math.min(w / fw, h / fh, 1);
    return { mode, logicalWidth: fw, logicalHeight: fh, scale, left: Math.floor((w - fw * scale) / 2), top: Math.floor((h - fh * scale) / 2), crisp: scale === 1 && d > 1 && Number.isInteger(d) };
  }
  const lw = Math.max(FIXED_WIDTH, Math.floor(w)), lh = Math.max(FIXED_HEIGHT, Math.floor(h));
  const scale = Math.min(1, w / lw, h / lh);
  return { mode, logicalWidth: lw, logicalHeight: lh, scale, left: Math.floor((w - lw * scale) / 2), top: Math.floor((h - lh * scale) / 2), crisp: scale === 1 && d > 1 && Number.isInteger(d) };
}

/** Which top-level interface the server opens for a display mode (packages/engine game/gameframe.ts frameFor). */
export const topLevelFor = (mode: DisplayMode) => (mode >= 2 ? 746 : 548);

/** `?mode=fixed|resizable` for tests/tools; otherwise the stored screen-size preference (5308: 1 fixed, 2 resizable). */
export function initialMode(stored: number | undefined, search = typeof location === 'undefined' ? '' : location.search): DisplayMode {
  if (layoutFill && !new URLSearchParams(search).get('mode')) return 2; // mobile mode plays in the resizable frame
  const q = new URLSearchParams(search).get('mode');
  if (q === 'resizable' || q === '2') return 2;
  if (q === 'fixed' || q === '1') return 1;
  return stored === 2 ? 2 : 1;
}
