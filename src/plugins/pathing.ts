/**
 * Bridge between the game view and the shortest-path plugin (src/plugins/samples/shortest-path.ts): collision of any map square (from the
 * scene's cache data), one ordinary Walk here packet per user click, the world-map destination marker, and the route the minimap and the
 * world map draw. Kept outside the general plugin API (api.ts) on purpose: it is the one built-in plugin that needs scene collision.
 */
import type { CollisionGrid } from '../scene/collision.ts';

export interface PathingHost {
  /**
   * Makes sure the squares covering the rectangle are in `grid` (built on first use from the cache: terrain always; walls/objects for the
   * squares the client can read, i.e. the loaded scene window and unencrypted squares). Resolves when done.
   */
  ensure(grid: CollisionGrid, x0: number, y0: number, x1: number, y1: number): Promise<void>;
  /** Revision that changes whenever server loc changes (doors opening...) may have changed collision. */
  revision(): number;
  /** Sends one Walk here (packet 39) to a tile of the loaded scene, with the destination flag, as a scene left click would. */
  walkTo(x: number, y: number): boolean;
  /** Tiles from the player covered by the loaded scene (a walk target must lie in it). */
  sceneBounds(): { x0: number; y0: number; x1: number; y1: number } | undefined;
}

export interface DrawnPath { plane: number; tiles: readonly { x: number; y: number }[]; destination: { x: number; y: number } }

let host: PathingHost | undefined;
let drawn: DrawnPath | undefined;
export const setPathingHost = (h: PathingHost | undefined) => { host = h; };
export const pathingHost = () => host;
/** The route the minimap / world map draw (set by the plugin, cleared on stop). */
export const setDrawnPath = (p: DrawnPath | undefined) => { drawn = p; };
export const drawnPath = () => drawn;
