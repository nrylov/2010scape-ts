/** GPU side of the HD water (see water.ts): the 3D normal volume and the sky reflection cube of the current region environment. */
import type { TextureAtlas } from './textures.ts';
import { WATER_DEPTH, WATER_SIZE, waterHeightVolume, waterNormalVolume } from './water.ts';

/** Sky materials of the title scene's region record; the sky cube of regions without a record of their own uses them too (the client's world default `qga.G` comes from a cache table not decoded here). */
export const DEFAULT_SKY = [682, 683, 684, 685, 686, 687];
const CUBE = 128;

export class WaterResources {
  readonly normals: WebGLTexture;
  readonly sky: WebGLTexture;
  private ready = false;
  private skyKey = '';
  private building = '';
  private skyReady = false;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly atlas: TextureAtlas) {
    this.normals = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.normals);
    gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RGBA8, WATER_SIZE, WATER_SIZE, WATER_DEPTH);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
    this.sky = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.sky);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, gl.RGBA8, CUBE, CUBE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_CUBE_MAP, w, gl.CLAMP_TO_EDGE);
    // 80 ms of noise + 60 ms of normals, once, off the constructor's frame
    setTimeout(() => {
      const data = waterNormalVolume(waterHeightVolume());
      gl.bindTexture(gl.TEXTURE_3D, this.normals);
      gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, WATER_SIZE, WATER_SIZE, WATER_DEPTH, gl.RGBA, gl.UNSIGNED_BYTE, data);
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
