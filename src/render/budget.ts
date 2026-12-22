/**
 * Memory budget of this page load. Desktop keeps the defaults; low-memory mode (mobile, docs/MOBILE-PLAN.md) bounds what stays resident:
 * iOS kills the WebContent process ("A problem repeatedly occurred") well before a desktop browser would notice, and the world used to
 * hold ~1.1-1.5 GB there in iPhone emulation (tests/mem-probe.ts). Nothing here changes what is drawn except `maxDpr` (the 3D canvas'
 * device-pixel ratio: 2 instead of 3 on a phone; the browser upscales) - the quality presets stay the user's choice.
 * The lean profile (?lean=2 default on iOS since the 2026-12-21 device crashes, ?lean=1 the first, Safe-preset level, ?lean=0 opts out) is a
 * survival setting: near squares only, static login background, DPR 1.5, smaller caches; level 1 also the Safe preset for the session (not
 * persisted), level 2 the user's preset with the draw distance capped at 22 tiles.
 */
import { setVertexPoolLimit } from '../scene/mesh.ts';

export interface MemoryBudget {
  lowMemory: boolean;
  /** square-build vertex store pool per thread (bytes) and idle release (ms, 0 = kept) */
  vertexPoolBytes: number; vertexPoolIdleMs: number;
  /** scene-worker decode caches (models, loc meshes) before they are dropped wholesale */
  workerModels: number; workerMeshes: number;
  /** main-thread loc meshes kept for picking before unreferenced ones are pruned */
  mainMeshes: number;
  /** device-pixel ratio cap of the 3D scene canvases */
  maxDpr: number;
  /** lean profile (?lean): only near squares stream in, the 3D world uses the Safe preset this session, no animated title scene */
  lean: boolean; nearOnly: boolean; forceQuality?: 'safe'; noTitle: boolean;
  /** lean level (0 = off; 1 = Safe preset, 2 = the user's preset with the draw distance capped) and the draw-distance cap in tiles */
  leanLevel: number; maxDrawTiles: number;
  /** per-colour glyph canvases the 2D painters cache (src/ui/painter.ts, overlays) before clearing: one canvas element each */
  glyphCanvases: number;
  /** cached animation-pose position buffers (render/poseCache.ts), GPU bytes */
  poseCacheBytes: number;
}
const DESKTOP: MemoryBudget = { lowMemory: false, vertexPoolBytes: 256 << 20, vertexPoolIdleMs: 0, workerModels: 6000, workerMeshes: 12000, mainMeshes: 6000, maxDpr: Infinity, lean: false, nearOnly: false, noTitle: false, leanLevel: 0, maxDrawTiles: Infinity, glyphCanvases: 6000, poseCacheBytes: 96 << 20 };
const LOW: MemoryBudget = { lowMemory: true, vertexPoolBytes: 64 << 20, vertexPoolIdleMs: 4000, workerModels: 1500, workerMeshes: 3000, mainMeshes: 3000, maxDpr: 2, lean: false, nearOnly: false, noTitle: false, leanLevel: 0, maxDrawTiles: Infinity, glyphCanvases: 1500, poseCacheBytes: 40 << 20 }; // idle Lumbridge needs ~41 MB of distinct poses (tests/mem-soak.ts counters)
const LEAN: MemoryBudget = { ...LOW, vertexPoolBytes: 32 << 20, vertexPoolIdleMs: 2000, workerModels: 800, workerMeshes: 1500, mainMeshes: 1500, maxDpr: 1.5, lean: true, nearOnly: true, forceQuality: 'safe', noTitle: true, leanLevel: 1 };
/**
 * Lean level 2 (iOS default since the 2026-12-21 retest, sid us47kzog: level 1 stayed in the world at 4 squares / GPU est. 252 MB): the same
 * square budget (draw distance capped at the Safe preset's 22 tiles, so the near radius and the squares stay the same) but the user's preset,
 * i.e. HD lighting, fog, water, particles, shadows and MSAA. Estimated +40-50 MB GPU (MSAA ~24 MB at DPR 1.5, shadows ~4 MB per square).
 */
const LEAN2: MemoryBudget = { ...LEAN, forceQuality: undefined, leanLevel: 2, maxDrawTiles: 22 };

export let budget: MemoryBudget = DESKTOP;
/** Selects the budget (main.ts: once per page load; scene workers: from their init message). */
export function setLowMemory(on: boolean, lean: boolean | number = false) {
  const level = lean === true ? 2 : lean === false ? 0 : lean;
  budget = { ...(level >= 2 ? LEAN2 : level === 1 ? LEAN : on ? LOW : DESKTOP) };
  const pc = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('posecache') ?? NaN) : NaN; // diagnostics: pose-cache MB
  if (pc >= 0) budget.poseCacheBytes = pc * 1048576;
  setVertexPoolLimit(budget.vertexPoolBytes, budget.vertexPoolIdleMs);
}
