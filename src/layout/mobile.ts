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
