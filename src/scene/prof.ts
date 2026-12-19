/** Optional main-thread timing hook: when a harness (tests/perf.ts) installs window.__perf, `time` attributes sync work to a named bucket. Free otherwise. */
export function time<T>(name: string, fn: () => T): T {
  const P = (globalThis as any).__perf;
  if (!P?.add) return fn();
  const t = performance.now();
  try { return fn(); } finally { P.add(name, performance.now() - t); }
}
