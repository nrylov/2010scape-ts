/*
 * Browser side of the 623 fullscreen commands (ot.java 5300-5305, ds.a mode 3), shared by the title / lobby and the world so that
 * fullscreen chosen in the lobby survives entering the world and logging out again. AGPL-3.0-only.
 */
import type { ScriptStacks } from '../ui/vm.ts';

/** Fullscreen was asked for by the interface's own option (display mode 3), not by the browser or the mobile menu. */
let chosen = false;
if (typeof document !== 'undefined') document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) chosen = false; });

/** False on an iPhone, where Safari has no element fullscreen. */
export const fullscreenAvailable = () => !!document.fullscreenEnabled;
/** The page is in fullscreen because of display mode 3. */
export const inFullscreenMode = () => chosen && !!document.fullscreenElement;
/** Asks the browser for fullscreen; false when it has none. `refused` runs if the browser turns the request down. */
export function enterFullscreen(refused: () => void): boolean {
  if (!fullscreenAvailable()) return false;
  chosen = true;
  document.documentElement.requestFullscreen().catch(() => { chosen = false; refused(); });
  return true;
}
export function leaveFullscreen() {
  chosen = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

export interface FullscreenHost { enter(): boolean; leave(): void }
/** 5300-5303 and 5305. The mode list (ve.f) has one entry, this screen; without fullscreen it is empty and the options page shows "N/A". */
export function fullscreenCommand(op: number, s: ScriptStacks, host: FullscreenHost): boolean {
  switch (op) {
    case 5300: s.popInt(); s.popInt(); s.pushInt(host.enter() ? 1 : 0); return true;
    case 5301: host.leave(); return true;
    case 5302: s.pushInt(fullscreenAvailable() ? 1 : 0); return true;
    case 5303: s.popInt(); s.pushInt(window.screen.width); s.pushInt(window.screen.height); return true;
    case 5305: s.pushInt(fullscreenAvailable() ? 0 : -1); return true;
    default: return false;
  }
}
