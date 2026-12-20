/**
 * Material table (cache index 26, 876 entries in 623): per-material flags used by the renderer.
 * Column layout from 2010scape-tsps `ProceduralTextureLoader.load` (BSD 2-Clause, Copyright (c) 2022-2026 dennisdev, xrsps),
 * verified there against the 623 cache (the columns consume the file exactly).
 */
import { SceneReader } from './binary.ts';

export interface Material {
  valid: boolean; alpha: boolean; small: boolean; disabled: boolean; brightness: number; blanch: number;
  shaderId: number; shaderParam: number; averageHsl: number; animU: number; animV: number;
  flipV: boolean; mipmap: number; repeatS: boolean; repeatT: boolean; floatTexture: boolean; combineMode: number; shaderParam2: number;
  /** last column (ah.s, tfa): keep the generated alpha even for shaders other than 1/7 (bj.a: otherwise the opaque RGB variant is used, black = transparent) */
  argb?: boolean;
}

export class MaterialTable {
  constructor(readonly materials: (Material | undefined)[]) {}
  has(id: number) { return !!this.materials[id]; }
  get(id: number) { return this.materials[id]; }
  /** Shader 2 (animated water; param 3 is fountain water that only appears on models) and shader 4 (water with per-overlay opacity). */
  isWater(id: number): boolean {
    const m = id >= 0 ? this.materials[id] : undefined;
    return !!m && ((m.shaderId === 2 && m.shaderParam !== 3) || m.shaderId === 4);
  }
  static decode(bytes: Uint8Array): MaterialTable {
    const r = new SceneReader(bytes);
    const count = r.u16();
    const mats: (Material | undefined)[] = new Array(count);
    for (let i = 0; i < count; i++) if (r.u8() === 1) mats[i] = { valid: false, alpha: false, small: false, disabled: false, brightness: 0, blanch: 0, shaderId: 0, shaderParam: 0, averageHsl: 0, animU: 0, animV: 0, flipV: false, mipmap: 0, repeatS: false, repeatT: false, floatTexture: false, combineMode: 0, shaderParam2: 0 };
    const col = (fn: (m: Material) => void) => { for (let i = 0; i < count; i++) { const m = mats[i]; if (m) fn(m); } };
    col(m => (m.valid = r.u8() === 1));
    col(m => (m.alpha = r.u8() === 1)); // 623 < 629: alpha column present
    col(m => (m.small = r.u8() === 1));
    col(m => (m.disabled = r.u8() === 1));
    col(m => (m.brightness = r.i8()));
    col(m => (m.blanch = r.i8()));
    col(m => (m.shaderId = r.i8()));
    col(m => (m.shaderParam = r.i8()));
    col(m => (m.averageHsl = r.u16()));
    if (r.remaining > 0) {
      col(m => (m.animU = r.i8())); col(m => (m.animV = r.i8())); col(() => r.i8());
      col(m => (m.flipV = r.u8() === 1)); col(m => (m.mipmap = r.i8()));
      col(m => (m.repeatS = r.u8() === 1)); col(m => (m.repeatT = r.u8() === 1)); col(m => (m.floatTexture = r.u8() === 1));
      col(m => (m.combineMode = r.u8())); col(m => (m.shaderParam2 = r.i32()));
      if (r.remaining > 0) col(m => (m.argb = r.u8() === 1));
    }
    return new MaterialTable(mats);
  }
}
