/**
 * Keeps the mobile layout on what is actually visible. An installed iOS web app rotates in steps: the resize event can come before
 * innerWidth/innerHeight and the safe-area insets have their new values (with none following), and rotating or closing the soft
 * keyboard can leave the page scrolled or panned, so what is painted and what is touched disagree. The shell therefore re-checks on
 * every related event, again a little later, and from its poll. No layout here: src/mobile/shell.ts does that.
 */
export interface ViewportWindow {
  scrollX: number; scrollY: number;
  scrollTo(x: number, y: number): void;
  visualViewport?: { offsetLeft: number; offsetTop: number; scale: number } | null;
  document: { activeElement: { tagName: string } | null; documentElement: { scrollTop: number; scrollLeft: number }; body: { scrollTop: number; scrollLeft: number; style: { minHeight: string } } };
}
export interface Origin { x: number; y: number }
/** Viewport size from two rulers: the window metrics and the live document measurement. */
export interface ViewportSize { w: number; h: number }
/**
 * Picks which ruler to lay out from. innerWidth/innerHeight can freeze mid-rotation on iOS (the resize event fires, the
 * delayed re-checks run, and the values never change), while documentElement.clientWidth/Height are measured from the
 * actual layout and cannot go stale. When the device orientation agrees with one ruler and not the other, that ruler wins.
 * `landscape` is null when matchMedia is unavailable: keep the window metrics. Square is not an orientation: keep them too.
 */
export function pickViewportSize(win: ViewportSize, doc: ViewportSize, landscape: boolean | null): ViewportSize {
  if (landscape === null) return win;
  const aspect = (s: ViewportSize) => (s.w === s.h ? 0 : s.w > s.h ? 1 : -1);
  const want = landscape ? 1 : -1;
  if (aspect(win) === want || !(doc.w > 0 && doc.h > 0)) return win;
  return aspect(doc) === want ? doc : win;
}
/** Events and then delays (ms) after which the metrics are read again; iOS finishes rotating within about half a second. */
export const SETTLE_DELAYS = [0, 100, 350, 800, 1500];

/** A focused field may have the soft keyboard up: iOS then pans the page on purpose. */
export const typingInField = (w: ViewportWindow) => /^(INPUT|TEXTAREA|SELECT)$/.test(w.document.activeElement?.tagName ?? '');

/**
 * Puts a scrolled page back and returns where the visible area starts in client coordinates: 0,0 normally, the visual viewport's
 * offset when the browser keeps the page panned. `nudge` (after a rotation or the keyboard) scrolls by a pixel and back, which makes
 * WebKit recompute where its fixed layers are hit-tested.
 */
export function settleViewport(w: ViewportWindow, nudge = false): Origin {
  if (typingInField(w)) return { x: 0, y: 0 };
  const { documentElement: root, body } = w.document;
  if (nudge) { const h = body.style.minHeight; body.style.minHeight = 'calc(100% + 1px)'; w.scrollTo(0, 1); w.scrollTo(0, 0); body.style.minHeight = h; }
  if (w.scrollX || w.scrollY || root.scrollTop || root.scrollLeft || body.scrollTop || body.scrollLeft) {
    w.scrollTo(0, 0); root.scrollTop = root.scrollLeft = 0; body.scrollTop = body.scrollLeft = 0;
  }
  const v = w.visualViewport;
  if (!v || Math.abs(v.scale - 1) > 0.01) return { x: 0, y: 0 }; // a pinch-zoomed page pans by design
  const off = (n: number) => (n > 0.5 ? Math.round(n) : 0);
  return { x: off(v.offsetLeft), y: off(v.offsetTop) };
}

/** Calls `check` at once and again after SETTLE_DELAYS on everything that can move or resize the visible area. */
export function watchViewport(check: (nudge: boolean) => void): () => void {
  const timers = new Set<number>(), offs: (() => void)[] = [];
  const later = (nudge: boolean) => () => {
    for (const t of timers) clearTimeout(t); timers.clear();
    for (const ms of SETTLE_DELAYS) timers.add(window.setTimeout(() => check(nudge && ms === SETTLE_DELAYS[2]), ms));
  };
  const on = (t: EventTarget | null | undefined, type: string, f: () => void) => { if (!t) return; t.addEventListener(type, f); offs.push(() => t.removeEventListener(type, f)); };
  const moved = later(false), settled = later(true);
  on(window, 'resize', () => { check(false); moved(); });
  on(window, 'orientationchange', settled); on(window, 'pageshow', settled); on(document, 'focusout', settled);
  on(document, 'visibilitychange', () => { if (!document.hidden) settled(); });
  on(window.screen?.orientation, 'change', settled);
  on(window.visualViewport, 'resize', moved); on(window.visualViewport, 'scroll', moved); on(window, 'scroll', moved);
  return () => { for (const t of timers) clearTimeout(t); for (const f of offs) f(); };
}
