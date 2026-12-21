/**
 * Memory budget of this page load. Desktop keeps the defaults; low-memory mode (mobile, docs/MOBILE-PLAN.md) bounds what stays resident:
 * iOS kills the WebContent process ("A problem repeatedly occurred") well before a desktop browser would notice, and the world used to
 * hold ~1.1-1.5 GB there in iPhone emulation (tests/mem-probe.ts). Nothing here changes what is drawn except `maxDpr` (the 3D canvas'
 * device-pixel ratio: 2 instead of 3 on a phone; the browser upscales) - the quality presets stay the user's choice.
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
}
const DESKTOP: MemoryBudget = { lowMemory: false, vertexPoolBytes: 256 << 20, vertexPoolIdleMs: 0, workerModels: 6000, workerMeshes: 12000, mainMeshes: 6000, maxDpr: Infinity };
const LOW: MemoryBudget = { lowMemory: true, vertexPoolBytes: 64 << 20, vertexPoolIdleMs: 4000, workerModels: 1500, workerMeshes: 3000, mainMeshes: 3000, maxDpr: 2 };

export let budget: MemoryBudget = DESKTOP;
/** Selects the budget (main.ts: once per page load; scene workers: from their init message). */
export function setLowMemory(on: boolean) {
  budget = on ? LOW : DESKTOP;
  setVertexPoolLimit(budget.vertexPoolBytes, budget.vertexPoolIdleMs);
}
