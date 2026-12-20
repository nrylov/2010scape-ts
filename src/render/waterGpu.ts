/** GPU side of the HD water (see water.ts): the 3D normal volume and the sky reflection cube of the current region environment. */
import type { TextureAtlas } from './textures.ts';
import { WATER_DEPTH, WATER_SIZE, waterHeightVolume, waterNormalVolume } from './water.ts';

/** Sky materials of the title scene's region record; the sky cube of regions without a record of their own uses them too (the client's world default `qga.G` comes from a cache table not decoded here). */
export const DEFAULT_SKY = [682, 683, 684, 685, 686, 687];
const CUBE = 128;
const NORMAL_LEVELS = Math.log2(WATER_SIZE) + 1;

/** 2x2 box filter of every slice of a (size x size x WATER_DEPTH) RGBA8 volume (rgb = normal: the averaged length < 1 drives the shader's glint falloff). */
function halveSlices(src: Uint8Array, size: number): Uint8Array {
  const n = size >> 1, out = new Uint8Array(n * n * WATER_DEPTH * 4);
  for (let s = 0; s < WATER_DEPTH; s++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = ((s * size + 2 * y) * size + 2 * x) * 4, b = a + 4, c = a + size * 4, d = c + 4, o = ((s * n + y) * n + x) * 4;
    for (let k = 0; k < 4; k++) out[o + k] = (src[a + k] + src[b + k] + src[c + k] + src[d + k] + 2) >> 2;
  }
  return out;
}

export class WaterResources {
  readonly normals: WebGLTexture;
  readonly sky: WebGLTexture;
  private ready = false;
  private skyKey = '';
  private building = '';
  private skyReady = false;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly atlas: TextureAtlas) {
    this.normals = gl.createTexture()!;
    // One layer per time slice (the shader interpolates two slices, = linear filtering along the volume's time axis with wrap) and a
    // spatial mip chain per slice: the unmipmapped volume aliased at a distance, so reflections and the sun glint sparkled while moving.
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.normals);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, NORMAL_LEVELS, gl.RGBA8, WATER_SIZE, WATER_SIZE, WATER_DEPTH);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, w, gl.REPEAT);
    this.sky = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.sky);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, gl.RGBA8, CUBE, CUBE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_CUBE_MAP, w, gl.CLAMP_TO_EDGE);
    // 80 ms of noise + 60 ms of normals, once, off the constructor's frame
    setTimeout(() => {
      const data = waterNormalVolume(waterHeightVolume());
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.normals);
      let level: Uint8Array = data;
      for (let l = 0, n = WATER_SIZE; l < NORMAL_LEVELS; l++, n >>= 1) {
        if (l) level = halveSlices(level, n * 2);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, 0, n, n, WATER_DEPTH, gl.RGBA, gl.UNSIGNED_BYTE, level);
      }
      this.ready = true;
    }, 0);
  }

  /** True once the normal volume and a sky cube are available; starts building the cube for `sky` (six material ids) when it changed. */
  update(sky: readonly number[] | null | undefined): boolean {
    const ids = sky ?? DEFAULT_SKY, key = ids.join(',');
    if (key !== this.skyKey && key !== this.building) {
      this.building = key;
      void this.atlas.pixels([...ids]).then(faces => {
        if (this.building !== key) return;
        const gl = this.gl; gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.sky);
        faces.forEach((px, i) => { if (px) gl.texSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, 0, 0, CUBE, CUBE, gl.RGBA, gl.UNSIGNED_BYTE, px); });
        this.skyKey = key; this.skyReady = true;
      });
    }
    return this.ready && this.skyReady;
  }
}
