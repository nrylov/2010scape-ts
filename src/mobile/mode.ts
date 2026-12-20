/** Mobile mode selection (docs/MOBILE-PLAN.md section 8): `?mobile=1|0` for one page load, else the stored choice
 *  (`rs623-mobile`: auto/on/off), where auto means a touch device with a coarse primary pointer. Pure apart from `detectTouchDevice`. */
export type MobileChoice = 'auto' | 'on' | 'off';
export const MOBILE_KEY = 'rs623-mobile';

export interface DeviceInfo { coarse: boolean; maxTouchPoints: number; touchEvents?: boolean }

export function resolveMobile(search: string, stored: string | null | undefined, device: DeviceInfo): boolean {
  const q = new URLSearchParams(search).get('mobile');
  if (q === '1' || q === 'on' || q === 'true') return true;
  if (q === '0' || q === 'off' || q === 'false') return false;
  const c = parseChoice(stored);
  if (c === 'on') return true;
  if (c === 'off') return false;
  return device.coarse && (device.maxTouchPoints > 0 || !!device.touchEvents);
}
export const parseChoice = (v: string | null | undefined): MobileChoice => (v === 'on' || v === 'off' ? v : 'auto');

export function detectTouchDevice(): DeviceInfo {
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return { coarse, maxTouchPoints: typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints ?? 0, touchEvents: typeof window !== 'undefined' && 'ontouchstart' in window };
}
export function storedChoice(): MobileChoice { try { return parseChoice(localStorage.getItem(MOBILE_KEY)); } catch { return 'auto'; } }
export function storeChoice(c: MobileChoice) { try { if (c === 'auto') localStorage.removeItem(MOBILE_KEY); else localStorage.setItem(MOBILE_KEY, c); } catch { /* storage unavailable */ } }
/** Whether this page load runs in mobile mode. */
export function mobileActive(search = typeof location === 'undefined' ? '' : location.search): boolean {
  let stored: string | null = null; try { stored = localStorage.getItem(MOBILE_KEY); } catch { /* none */ }
  return resolveMobile(search, stored, detectTouchDevice());
}
