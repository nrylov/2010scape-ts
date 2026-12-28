/**
 * Message formats between the main thread and the scene workers (src/workers/scene-worker.ts), and the two halves of the build transport:
 * the worker packs what SceneData.buildSquare produced besides the vertex buffer (multi-state loc deps, animated locs, picking entries,
 * loc meshes), the main thread installs it into its own SceneData exactly where the main-thread build would have written it.
 * Contour specs carry height closures, so they travel as their numbers plus the height plane and get the main thread's heights back.
 */
import type { StorageIn, StorageOut } from '../cache/storage-wire.ts';
import type { PublicKey } from '../cache/repository.ts';
import type { Placement, Terrain } from '../scene/defs.ts';
import type { LevelSide, LiveLoc, LocDep, LocMesh, SceneData } from '../scene/region.ts';
import type { MeshCell, SquareMesh } from '../scene/mesh.ts';
import type { ContourSpec } from '../scene/contour.ts';
import type { AnimLoc } from '../effects/types.ts';
import type { PickLocRaw } from '../pick/types.ts';

/** Main-thread state one build reads (everything else the worker derives from the cache itself). */
export interface BuildState {
  key?: readonly number[];
  live: [string, LiveLoc][];
  /** locs of the neighbouring squares that darken this one's ground (SceneData.borderOccluders) */
  border: Placement[];
  dyn?: { terrains: [number, Terrain][]; placements?: Placement[] };
  varps: ReadonlyMap<number, number>;
  varbits: ReadonlyMap<number, number>;
  animForce: string[];
  shadows: boolean;
  groundDecor: boolean;
  underwaterScene: boolean;
  shadowLight: [number, number, number];
  materials: boolean;
}

/** ints per picking entry (WireBuild.pick) */
export const PICK_INTS = 11;

/** Contour spec without its height closures: `hp` = plane of the heights, `bed` = the underwater scene's heights. */
export interface WireContour { type: number; param: number; px: number; py: number; pz: number; hp: number; bed: boolean }
export interface WireAnim { p: Placement; lt: AnimLoc['lt']; modelType: number; rotation: number; px: number; py: number; pz: number; contour: WireContour | null; level: number; bed?: boolean }

/** Everything a build produced. `mesh` is absent when nothing is drawn (side outputs still apply). */
export interface WireBuild {
  sx: number; sy: number; level: number;
  mesh?: Omit<SquareMesh, 'data' | 'tags'> & { data: Uint8Array };
  cells?: MeshCell[];
  triTags?: Uint16Array;
  /** material ids the vertices reference (TextureAtlas.prepare's scan, done in the worker) */
  wanted?: number[];
  deps: LocDep[];
  /** animated locs of the level (null: none, the entry is deleted) */
  anim: WireAnim[] | null;
  /** picking entries, PICK_INTS ints each: id x y plane shape rotation px py pz meshIndex castsShadow; contour per entry in `pickContours` (sparse) */
  pick: Int32Array;
  pickKeys: string[];
  pickContours: [number, WireContour][];
  diagnostics: string[];
  /** worker wall time of the build, and the part spent fetching / decoding its inputs before meshing */
  ms: number; ioMs?: number;
  /** the worker's cumulative prof.ts buckets (ms) at the end of this build */
  prof?: Record<string, number>;
}

export type ToWorker =
  | { t: 'storage'; m: StorageIn } // WebKit: this worker also owns the persistent store (src/workers/shared.ts)
  | { t: 'init'; key: PublicKey; nocache: boolean; socket?: string; store: boolean; lowMemory?: boolean; lean?: number }
  | { t: 'raw'; id: number; raw?: Uint8Array; err?: string }
  | { t: 'build'; id: number; client: number; sx: number; sy: number; level: number; state: BuildState }
  | { t: 'evict'; client: number; sx: number; sy: number }
  | { t: 'dispose'; client: number }
  | { t: 'forget'; client: number; keys: string[] }
  | { t: 'probe'; quiet?: boolean }
  | { t: 'sget'; id: number; raw?: Uint8Array }
  | { t: 'recycle'; buf: ArrayBuffer }
  | { t: 'tex'; id: number; tex: number; size: number; flipV?: boolean; brightness: number }
  | { t: 'bunzip'; id: number; payload: Uint8Array; length: number };
export type FromWorker =
  | { t: 'storage'; m: StorageOut }
  | { t: 'hello' }
  | { t: 'sget'; id: number; archive: number; group: number; crc: number; version?: number }
  | { t: 'sput'; archive: number; group: number; crc: number; version?: number; raw: Uint8Array }
  | { t: 'probe'; info: Record<string, unknown> }
  | { t: 'raw'; id: number; archive: number; group: number }
  | { t: 'meshes'; client: number; list: [string, LocMesh][] }
  | { t: 'built'; id: number; result?: WireBuild; err?: string }
  | { t: 'tex'; id: number; argb: Int32Array | null }
  | { t: 'bunzip'; id: number; out?: Uint8Array; err?: string };

export function wireContour(c: ContourSpec | null, hp: number, bed: boolean): WireContour | null {
  return c ? { type: c.type, param: c.param, px: c.px, py: c.py, pz: c.pz, hp, bed } : null;
}

/** Main thread: installs a worker build's side outputs into `data` (what buildSquare writes on the main thread). */
export function installBuild(data: SceneData, w: WireBuild, limbo?: ReadonlyMap<string, LocMesh>) {
  data.installSide((w.level << 16) | (w.sx << 8) | w.sy, unpackBuild(data, w, limbo));
}
/** The side outputs of a worker build, for installSide once its mesh is uploaded (what is picked and animated then always matches what is drawn). */
export function unpackBuild(data: SceneData, w: WireBuild, limbo?: ReadonlyMap<string, LocMesh>): LevelSide {
  const contour = (c: WireContour | null): ContourSpec | null => c ? { type: c.type, param: c.param, px: c.px, py: c.py, pz: c.pz, heights: (c.bed ? data.bedScene() : data).contourHeights(c.hp) } : null;
  const n = w.pick.length / PICK_INTS, list: PickLocRaw[] = new Array(n), cont = new Map(w.pickContours), meshes = w.pickKeys.map(key => { let m = data.locMeshByKey(key); if (!m && (m = limbo?.get(key))) data.adoptLocMesh(key, m); return m; });
  let j = 0;
  for (let i = 0; i < n; i++) {
    const o = i * PICK_INTS, mesh = meshes[w.pick[o + 9]]; if (!mesh) continue;
    list[j++] = { p: { id: w.pick[o], x: w.pick[o + 1], y: w.pick[o + 2], plane: w.pick[o + 3], shape: w.pick[o + 4], rotation: w.pick[o + 5] }, mesh, px: w.pick[o + 6], py: w.pick[o + 7], pz: w.pick[o + 8], contour: contour(cont.get(i) ?? null), level: w.level, ...(w.pick[o + 10] ? { shadow: true } : {}) };
  }
  list.length = j;
  for (const d of w.diagnostics) if (!data.diagnostics.includes(d)) data.diagnostics.push(d);
  if (data.diagnostics.length > 200) data.diagnostics.splice(0, data.diagnostics.length - 200);
  return { deps: w.deps, anim: (w.anim ?? []).map(a => ({ ...a, contour: contour(a.contour) }) as AnimLoc), pick: list };
}
