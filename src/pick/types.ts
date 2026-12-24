import type { LocMesh } from '../scene/region.ts';
import type { ContourSpec } from '../scene/contour.ts';
import type { Placement } from '../scene/defs.ts';

/** One drawn loc mesh as recorded by `SceneData.buildSquare` (RS-axis mesh placed at px/py/pz, py = RS ground height of the loc). */
export interface PickLocRaw { p: Placement; mesh: LocMesh; px: number; py: number; pz: number; contour: ContourSpec | null; level: number; /** casts a scenery shadow */ shadow?: boolean }
