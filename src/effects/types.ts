import type { ContourSpec } from '../scene/contour.ts';
import type { Placement, LocType } from '../scene/defs.ts';

/** A loc the scene left out of its baked mesh because src/effects draws it animated (see SceneData.animLocs). */
export interface AnimLoc { p: Placement; lt: LocType; modelType: number; rotation: number; px: number; py: number; pz: number; contour: ContourSpec | null; level: number; /** loc of the underwater scene */ bed?: boolean; }
