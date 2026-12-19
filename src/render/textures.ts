import type { SceneCache } from '../scene/region.ts';
import type { MaterialTable } from '../scene/materials.ts';

/** Texture array of procedural 623 materials (filled lazily; see docs/RENDERER.md). Phase 1 stub: no textures. */
export class TextureAtlas {
  ready = false;
  texture: WebGLTexture | null = null;
  constructor(readonly gl: WebGL2RenderingContext, readonly cache: SceneCache, readonly materials?: MaterialTable) {}
  /** Rewrites the per-vertex material ids (+1) of a vertex buffer to atlas layers (+1); unknown ids become 0. */
  remap(data: Uint8Array) {
    const u16 = new Uint16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
    for (let i = 16; i < u16.length; i += 18) u16[i] = 0;
  }
}
