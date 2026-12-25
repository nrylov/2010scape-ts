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

/** Gap inside the framed hotkey rail and between its buttons (CSS px). */
export const RAIL_PAD = 3, RAIL_GAP = 1;
export interface LeftColumn {
  orientation: Orientation; size: number;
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
 * popout button. `bottomCss` is where the column ends (portrait: the top of the chat). Button size shrinks to fit low screens.
 */
export function leftColumn(width: number, height: number, insets: Insets, slots: number, open: boolean, bottomCss?: number): LeftColumn {
  const orientation: Orientation = width >= height ? 'landscape' : 'portrait';
  const bottom = Math.min(height - insets.bottom, bottomCss ?? height - insets.bottom);
  // 3 top buttons + the rail's slots + the Hotkeys button (0.85) + the popout, plus their gaps and the rail frame
  const fixed = 3 * BUTTON_GAP + 2 * RAIL_PAD + (slots - 1) * RAIL_GAP + 5 * BUTTON_GAP;
  const size = Math.max(26, Math.min(BUTTON, Math.floor((bottom - insets.top - fixed) / (3 + slots + 0.85 + 1))));
  const w = size + 2 * RAIL_PAD, x = insets.left + BUTTON_GAP;
  const top = [0, 1, 2].map(i => ({ x, y: insets.top + BUTTON_GAP + i * (size + BUTTON_GAP), w, h: size }));
  const popout = { x, y: bottom - BUTTON_GAP - size, w, h: size };
  const th = Math.round(size * 0.85), toggle = { x, y: popout.y - BUTTON_GAP - th, w, h: th };
  let rail: Rect | undefined; const out: Rect[] = [];
  if (open) {
    const h = slots * size + (slots - 1) * RAIL_GAP + 2 * RAIL_PAD;
    rail = { x, y: toggle.y - BUTTON_GAP - h, w, h };
    for (let i = 0; i < slots; i++) out.push({ x: x + RAIL_PAD, y: rail.y + RAIL_PAD + i * (size + RAIL_GAP), w: size, h: size });
  }
  return { orientation, size, top, rail, slots: out, toggle, popout, leftReserveCss: w + 2 * BUTTON_GAP };
}
