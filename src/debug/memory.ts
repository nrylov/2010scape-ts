/**
 * Approximate memory accounting (diagnostics, tests/mem-probe.ts, the crash breadcrumb): what this page holds on the GPU (per WebGL renderer:
 * vertex / index buffers, material atlas, MSAA target, back buffer, shadow maps) and on the CPU (canvas pixels, the main thread's decoded
 * cache groups). Every number is an estimate from sizes this code allocated; browsers add their own overheads, and there is no JS-heap API in
 * WebKit. `window.__memReport()` returns the full breakdown.
 */
export interface RendererMemory { caches?: unknown; name: string; running: boolean; canvas: [number, number]; vertexBytes: number; indexBytes: number; atlasBytes: number; msaaBytes: number; backbufferBytes: number; shadowBytes: number; squares: number; batches: number }
export interface MemoryReport { mb: { gpu: number; canvases2d: number; cacheGroups: number; total: number }; renderers: RendererMemory[]; canvases: number; cacheGroups: number; dpr: number; mobile: boolean }

/** Diagnostic events (WebGL context loss, ...) for src/debug/remote.ts, which sets the sink. */
export const diagHook: { event?: (kind: string, data: Record<string, unknown>) => void } = {};
/** Live renderers (SceneRenderer registers itself; disposed ones unregister). */
export const renderers = new Set<{ memoryDetail(): RendererMemory }>();
/** The main-thread CacheRepository's decoded-group byte count (set by it, to avoid an import cycle). */
export const cacheBytes = { groups: 0, bytes: 0 };

const MB = 1 / (1 << 20);
export function memoryReport(): MemoryReport {
  const rs = [...renderers].map(r => r.memoryDetail());
  const gpu = rs.reduce((s, r) => s + r.vertexBytes + r.indexBytes + r.atlasBytes + r.msaaBytes + r.backbufferBytes + r.shadowBytes, 0);
  let c2d = 0, n = 0;
  const gl = new Set(rs.map(r => r.canvas.join('x')));
  for (const c of document.querySelectorAll('canvas')) { n++; if (!gl.has(`${c.width}x${c.height}`)) c2d += c.width * c.height * 4; }
  const r1 = (v: number) => Math.round(v * MB * 10) / 10;
  return { mb: { gpu: r1(gpu), canvases2d: r1(c2d), cacheGroups: r1(cacheBytes.bytes), total: r1(gpu + c2d + cacheBytes.bytes) }, renderers: rs, canvases: n, cacheGroups: cacheBytes.groups,
    dpr: window.devicePixelRatio || 1, mobile: !!(window as any).__mobile };
}
/** Providers registered by modules memory.ts must not import (the scene-worker pool, the vertex pool): no import cycles, no worker chunks. */
export const memoryHooks: { workers?: () => Promise<unknown>; vertexPool?: () => unknown } = {};
/** memoryReport plus the scene workers' counters and the main thread's vertex pool (async: the workers answer by message). */
export async function memoryReportFull(): Promise<MemoryReport & { mainVertexPool: unknown; workers: unknown }> {
  return { ...memoryReport(), mainVertexPool: memoryHooks.vertexPool?.(), workers: await memoryHooks.workers?.() };
}
if (typeof window !== 'undefined') { (window as any).__memReport = memoryReport; (window as any).__memReportFull = memoryReportFull; }
