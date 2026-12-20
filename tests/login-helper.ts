/**
 * Login clicks for WebKit flows. The login interface is centred on the login canvas (Fixed mode: the 765x503 frame is horizontally centred
 * and top-aligned, 244c1d1; Resizable: the stage), so the field/button positions are taken from the canvas rect, not the window size.
 * 765x503 frame: username field centre + 56 px, Log In button + 149 px below the canvas centre.
 */
import type { Page } from 'playwright-core';

export async function loginCentre(p: Page): Promise<{ cx: number; cy: number }> {
  return p.evaluate(() => {
    const cs = [...document.querySelectorAll('canvas')].filter(c => c.getBoundingClientRect().width > 0);
    const r = (cs[cs.length - 1] ?? document.body).getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  });
}
/** Types a fresh account name + password and returns a function that clicks Log In (so callers can timestamp the click). */
export async function fillLogin(p: Page, name: string, password = 'secret12'): Promise<() => Promise<void>> {
  // the panel's interface must have painted (clicks before that land on nothing)
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(500);
  const { cx, cy } = await loginCentre(p);
  await p.mouse.click(cx, cy + 56); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type(password);
  return () => p.mouse.click(cx, cy + 149);
}
