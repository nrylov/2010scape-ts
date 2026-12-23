/**
 * The in-app "Install" entry (mobile More menu, plugin sidebar). Chromium (Android, desktop Chrome/Edge) offers installation through
 * `beforeinstallprompt`, which is kept until the player asks; iOS has no prompt, so there only the Share -> Add to Home Screen hint.
 */
export interface InstallPrompt extends Event { prompt(): Promise<unknown>; userChoice?: Promise<{ outcome: string }> }
export type InstallState = 'prompt' | 'ios' | 'none';
export interface InstallEnv { target: Pick<EventTarget, 'addEventListener'>; ios(): boolean; standalone(): boolean }

export function createInstaller(env: InstallEnv) {
  let deferred: InstallPrompt | undefined;
  const listeners = new Set<() => void>(), changed = () => { for (const f of listeners) f(); };
  env.target.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as InstallPrompt; changed(); });
  env.target.addEventListener('appinstalled', () => { deferred = undefined; changed(); });
  return {
    state: (): InstallState => deferred ? 'prompt' : env.ios() && !env.standalone() ? 'ios' : 'none',
    onChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
    /** Shows the browser's dialog; call from a click. A prompt event can be used once. */
    async prompt(): Promise<void> {
      const p = deferred; if (!p) return;
      deferred = undefined; changed();
      try { await p.prompt(); await p.userChoice; } catch { /* dismissed or no user gesture */ }
    },
  };
}
export type Installer = ReturnType<typeof createInstaller>;

/** Created when this module is first imported (early: the browser fires the event once, soon after load). Absent outside a page. */
export const installer: Installer = createInstaller({
  target: typeof window === 'undefined' ? new EventTarget() : window,
  ios: () => typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)),
  standalone: () => (typeof navigator !== 'undefined' && (navigator as { standalone?: boolean }).standalone === true) || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches),
});
