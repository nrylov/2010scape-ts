/*
 * Minimap data for the rs623 painter: reads the live scene from the tsps client (player position, camera yaw,
 * per-map-square minimap images built from the map's underlays/overlays/walls, function icons, entity dots)
 * and exposes it as a plain snapshot the Canvas2D painter draws as the original does: 4 px per tile, rotated
 * by the camera yaw about the player, clipped by the widget's mask sprite, dots from the `mapdots` sprites.
 * AGPL-3.0-only (same project as the runtime it paints).
 */

export interface MinimapDot { x: number; y: number; kind: number; /** sprite group drawn instead of the dot (NPC definition opcode 142) */ spriteId?: number }
export interface MinimapIconRef { x: number; y: number; spriteId: number; /** map-scene sprite (trees, rocks, stairs): south-west tile of the loc, drawn inside the rotating map texture */ scene?: { rot: number; tilesW: number; tilesH: number; colour: number; scaled: boolean; flipped?: boolean } }
export interface MinimapTileRef { url: string; /** Pre-rendered tile image; used instead of loading `url` when present. */ canvas?: CanvasImageSource; baseX: number; baseY: number; size: number }
export interface MinimapSnapshot {
    /** Player position in tile units (fractional). */
    worldX: number; worldY: number; level: number;
    /** Camera yaw 0..2047. */
    yaw: number;
    zoom: number;
    tiles: MinimapTileRef[];
    icons: MinimapIconRef[];
    dots: MinimapDot[];
    /**
     * Hint arrows (server HintArrow slots, eu.java:473-500): world position in tiles (fractional), the sprite frame `wu.i` and the squared
     * range in minimap pixels at 4 px per tile (entities 600 px, tiles (radius << 7)^2). Drawn blinking: `hint_mapmarkers` inside the
     * minimap circle, else `hint_mapedge` rotated at the rim pointing at it (eq.a).
     */
    hints?: { x: number; y: number; frame: number; range2: number }[];
    /** A plugin route (shortest-path plugin) drawn as a line under the dots: world tiles, first step first. */
    path?: readonly { x: number; y: number }[];
    /** Sprite groups "hint_mapmarkers" / "hint_mapedge" (resolved by name). */
    hintSprites?: { marker: number; edge: number };
    /** Destination flag (tile coordinates) if a walk target is pending. */
    flag?: { x: number; y: number };
    /** MinimapState 13 == 2: the map is drawn black and cannot be clicked (client wb.b 2 or 5, eu.a). */
    blank?: boolean;
    /** MinimapState other than 0/3: clicks on the map are ignored (client.java:1527). */
    noClick?: boolean;
}
export interface MinimapSource { snapshot(): MinimapSnapshot | undefined }

/** mapdots sprite frames in the 623 cache: 0 item, 1 npc, 2 player, 3 friend, 4 team (5/6 chat/clan in later builds). */
export const DOT_ITEM = 0, DOT_NPC = 1, DOT_PLAYER = 2, DOT_FRIEND = 3;

