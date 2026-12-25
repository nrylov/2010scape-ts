/**
 * Mobile shell geometry (docs/MOBILE-PLAN.md). Pure: CSS-pixel placement of the few shell buttons that float over the full-screen game
 * (the original 623 interfaces themselves are placed by src/mobile/frame.ts in interface pixels) and the frame configuration derived
 * from the window, the safe-area insets and the interface density.
 */
export interface Insets { top: number; right: number; bottom: number; left: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Orientation = 'portrait' | 'landscape';

/** Shell button size and gap (CSS px): 40 px buttons with a 4 px gap keep a 44 px pitch (touch-target floor). */
export const BUTTON = 40, BUTTON_GAP = 4;

export interface ShellButtons { orientation: Orientation; buttons: Rect[]; /** logical width the frame keeps free at the left (landscape) */ leftReserveCss: number }

/**
 * Button column at the left edge (Scorpia / OSRS Mobile: logout, chat and keyboard buttons left of the chat). Landscape: top-left, the
 * chat starts to their right. Portrait: bottom-left, stacked upward from `bottomCss` (the top of the chat, CSS px from the top).
 */
export function shellButtons(width: number, height: number, insets: Insets, count: number, bottomCss?: number): ShellButtons {
  const orientation: Orientation = width >= height ? 'landscape' : 'portrait';
  const x = insets.left + BUTTON_GAP, buttons: Rect[] = [];
  if (orientation === 'landscape') {
    for (let i = 0; i < count; i++) buttons.push({ x, y: insets.top + BUTTON_GAP + i * (BUTTON + BUTTON_GAP), w: BUTTON, h: BUTTON });
    return { orientation, buttons, leftReserveCss: BUTTON + 2 * BUTTON_GAP };
  }
  const bottom = Math.min(height - insets.bottom, bottomCss ?? height - insets.bottom) - BUTTON_GAP;
  for (let i = 0; i < count; i++) buttons.push({ x, y: bottom - (i + 1) * BUTTON - i * BUTTON_GAP, w: BUTTON, h: BUTTON });
  return { orientation, buttons, leftReserveCss: 0 };
}

/** Interface-pixel insets for CSS insets at `k` logical pixels per CSS pixel (rounded up: never under a notch). */
export const logicalInsets = (i: Insets, k: number): Insets => ({ top: Math.ceil(i.top * k), right: Math.ceil(i.right * k), bottom: Math.ceil(i.bottom * k), left: Math.ceil(i.left * k) });

/**
 * The left edge in OSRS Mobile's own sprite pixels (measured on the original: the logout, chat and keyboard stones, the rail's cap
 * over five 40 px hotkey stones, the Hotkeys button and the framed popout button). `u` CSS px per sprite pixel reproduces the
 * original's size on an iPhone Pro Max; lower screens scale the whole column down.
 */
export const OSM = {
  u: 0.85, minU: 0.65,
  top: { w: 58, h: 40 }, topGap: 1, cap: 10, frameInset: 5, slot: { w: 40, h: 40 }, railFoot: 3, rail: { w: 58, h: 213 },
  toggle: { w: 58, h: 33 }, popout: { w: 58, h: 46 }, popoutGap: 1,
};
export interface LeftColumn {
  orientation: Orientation;
  /** CSS px of a hotkey stone, and per sprite pixel */
  size: number; u: number;
  /** logout, chat, keyboard at the top-left */
  top: Rect[];
  /** the framed hotkey rail and its buttons (undefined / empty while collapsed) */
  rail?: Rect; slots: Rect[];
  /** the "Hotkeys" button that folds the rail, and the popout button below it */
  toggle: Rect; popout: Rect;
  leftReserveCss: number;
}
/**
 * OSRS Mobile's left edge: three buttons at the top, then (anchored to the bottom) the framed hotkey rail, the Hotkeys button and the
 * popout button. `bottomCss` is where the column ends (portrait: the top of the chat).
 */
export function leftColumn(width: number, height: number, insets: Insets, slots: number, open: boolean, bottomCss?: number): LeftColumn {
  const orientation: Orientation = width >= height ? 'landscape' : 'portrait';
  const bottom = Math.min(height - insets.bottom, bottomCss ?? height - insets.bottom);
  const railH = OSM.cap + slots * OSM.slot.h + OSM.railFoot;
  const total = 3 * OSM.top.h + 2 * OSM.topGap + 8 + railH + OSM.toggle.h + OSM.popoutGap + OSM.popout.h;
  const u = Math.max(OSM.minU, Math.min(OSM.u, (bottom - insets.top - 2 * BUTTON_GAP) / total));
  const x = insets.left + BUTTON_GAP, w = OSM.top.w * u, size = OSM.slot.h * u;
  const top = [0, 1, 2].map(i => ({ x, y: insets.top + BUTTON_GAP + i * (OSM.top.h + OSM.topGap) * u, w, h: OSM.top.h * u }));
  const popout = { x, y: bottom - BUTTON_GAP - OSM.popout.h * u, w, h: OSM.popout.h * u };
  const toggle = { x, y: popout.y - (OSM.popoutGap + OSM.toggle.h) * u, w, h: OSM.toggle.h * u };
  let rail: Rect | undefined; const out: Rect[] = [];
  if (open) {
    rail = { x, y: toggle.y - railH * u, w, h: railH * u };
    for (let i = 0; i < slots; i++) out.push({ x: x + (OSM.top.w - OSM.slot.w) / 2 * u, y: rail.y + (OSM.cap + i * OSM.slot.h) * u, w: size, h: size });
  }
  return { orientation, size, u, top, rail, slots: out, toggle, popout, leftReserveCss: w + 2 * BUTTON_GAP };
}
