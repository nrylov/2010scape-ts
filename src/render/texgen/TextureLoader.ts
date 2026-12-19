import { TextureMaterial } from "./TextureMaterial";

export interface TextureLoader {
    getTextureIds(): number[];

    getTextureIndex(id: number): number;

    isSmall(id: number): boolean;

    isSd(id: number): boolean;

    /** Set on the 623 world loader: textured faces carry their face colour as a tint. */
    readonly faceTint?: boolean;

    /** Whether a floor (underlay/overlay) texture may be drawn; defaults to isSd. */
    isFloorSd?(id: number): boolean;

    /** 623 only: material blanch/brightness bytes applied to the face tint. */
    getFaceTintParams?(id: number): { blanch: number; brightness: number; mean: number };

    isTransparent(id: number): boolean;

    // TODO: move to TextureMaterial
    getAverageHsl(id: number): number;

    // TODO: remove
    getAnimationUv(id: number): [number, number];
    // getMoveU(id: number): number;
    // getMoveV(id: number): number;

    getMaterial(id: number): TextureMaterial;

    getFrameCount(id: number): number;

    getPixelsRgb(
        id: number,
        size: number,
        flipH: boolean,
        brightness: number,
        frame?: number,
    ): Int32Array;
    getPixelsArgb(
        id: number,
        size: number,
        flipH: boolean,
        brightness: number,
        frame?: number,
    ): Int32Array;
}
