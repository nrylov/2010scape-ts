/** Cache-backed definitions and lit model templates shared by every effect (spot animations, projectiles, ground items). */
import type { SceneData, SceneCache } from '../scene/region.ts';
import type { DecodedModel } from '../scene/model.ts';
import type { TextureAtlas } from '../render/textures.ts';
import { Animations, frameHasAlpha } from '../render/actors/anim.ts';
import { decodeGroundItem, decodeSpotAnim, stackVariant, type GroundItemDef, type SpotAnim } from './defs.ts';
import { ModelTemplate } from './gpu.ts';
import type { MaterialTable } from '../scene/materials.ts';

export interface SpotModel { def: SpotAnim; tpl: ModelTemplate | undefined }
export interface ItemModel { tpl: ModelTemplate | undefined }

export function cloneModel(m: DecodedModel): DecodedModel {
  return { ...m, x: m.x.slice(), y: m.y.slice(), z: m.z.slice(), a: m.a.slice(), b: m.b.slice(), c: m.c.slice(), colors: m.colors.slice(), ...(m.alphas ? { alphas: m.alphas.slice() } : {}), ...(m.textures ? { textures: m.textures.slice() } : {}) };
}

/** Rotates RS-axis vertex arrays about the vertical axis by `theta` (radians, the world shader's yaw convention: GL x = x, GL z = -z). */
export function rotateYaw(x: Int32Array, z: Int32Array, theta: number) {
  const c = Math.cos(theta), s = Math.sin(theta);
  for (let i = 0; i < x.length; i++) { const zg = -z[i], nx = x[i] * c + zg * s, nz = -x[i] * s + zg * c; x[i] = Math.round(nx); z[i] = Math.round(-nz); }
}

export class EffectLibrary {
  readonly anims: Animations;
  private spotDefs = new Map<number, Promise<SpotAnim | undefined>>();
  private spots = new Map<number, Promise<SpotModel | undefined>>();
  private items = new Map<number, Promise<GroundItemDef | undefined>>();
  private itemModels = new Map<string, Promise<ItemModel>>();
  private itemSync = new Map<number, GroundItemDef>();
  private spotSync = new Map<number, SpotModel>();
  constructor(private readonly cache: SceneCache, private readonly data: SceneData, private readonly textures: TextureAtlas, private readonly materials?: MaterialTable) { this.anims = new Animations(cache); }

  spotDef(id: number): Promise<SpotAnim | undefined> {
    let p = this.spotDefs.get(id);
    if (!p) { p = (async () => { try { const d = (await this.cache.files(21, id >>> 8)).get(id & 255); return d ? decodeSpotAnim(id, d) : undefined; } catch (e) { console.warn('spot animation', id, e); return undefined; } })(); this.spotDefs.set(id, p); }
    return p;
  }
  /** Definition plus lit model (recoloured, scaled, rotated as the client's `lca.a`) of a spot animation / projectile graphic. The sequence is loaded too. */
  spot(id: number): Promise<SpotModel | undefined> {
    let p = this.spots.get(id);
    if (!p) {
      p = (async () => {
        const def = await this.spotDef(id); if (!def) return undefined;
        let tpl: ModelTemplate | undefined;
        try {
          const seq0 = def.seq >= 0 ? await this.anims.ensure(def.seq) : undefined;
          const animAlpha = !!seq0 && seq0.frameIds.some(fid => { const fr = this.anims.frame(fid); return !!fr && frameHasAlpha(fr); });
          const model = def.model >= 0 ? await this.data.model(def.model) : undefined;
          if (model) {
            const m = cloneModel(model);
            for (const [from, to] of def.recolor) for (let i = 0; i < m.colors.length; i++) if (m.colors[i] === from) m.colors[i] = to;
            if (m.textures) for (const [from, to] of def.retexture) for (let i = 0; i < m.textures.length; i++) if (m.textures[i] === from) m.textures[i] = to;
            if (def.scaleXZ !== 128 || def.scaleY !== 128) for (let i = 0; i < m.x.length; i++) { m.x[i] = Math.trunc(m.x[i] * def.scaleXZ / 128); m.y[i] = Math.trunc(m.y[i] * def.scaleY / 128); m.z[i] = Math.trunc(m.z[i] * def.scaleXZ / 128); }
            if (def.rotation) rotateYaw(m.x, m.z, -def.rotation * Math.PI / 180);
            tpl = await ModelTemplate.build(this.textures, { mesh: m, animAlpha, ambient: 64 + def.ambient, contrast: 850 + def.contrast }, this.materials);
          }
          if (def.seq >= 0) await this.anims.ensure(def.seq);
        } catch (e) { console.warn('spot animation model', id, e); }
        const r = { def, tpl }; this.spotSync.set(id, r); return r;
      })();
      this.spots.set(id, p);
    }
    return p;
  }
  spotIfLoaded(id: number) { return this.spotSync.get(id); }

  itemDef(id: number): Promise<GroundItemDef | undefined> {
    let p = this.items.get(id);
    if (!p) { p = (async () => { try { const d = (await this.cache.files(19, id >>> 8)).get(id & 255); const r = d ? decodeGroundItem(id, d) : undefined; if (r) this.itemSync.set(id, r); return r; } catch (e) { console.warn('item', id, e); return undefined; } })(); this.items.set(id, p); }
    return p;
  }
  itemIfLoaded(id: number) { return this.itemSync.get(id); }

  /** Pile sort key of the client (`nj.a`): the item value, multiplied by (amount + 1) for stackables. */
  async pileValue(id: number, amount: number): Promise<number> {
    const d = await this.itemDef(id); if (!d) return 0;
    const base = d.noteId >= 0 && d.noteTemplate >= 0 ? (await this.itemDef(d.noteId)) ?? d : d;
    return base.stackable ? base.value * (1 + amount) : base.value;
  }

  /** Ground model of `amount` of an item (`oba.a(int, r, ...)`): stack variant item, note paper model for notes, resize + recolour. */
  itemModel(id: number, amount: number): Promise<ItemModel> {
    const key = `${id}:${amount > 1 ? amount : 1}`;
    let p = this.itemModels.get(key);
    if (!p) {
      p = (async (): Promise<ItemModel> => {
        let d = await this.itemDef(id); if (!d) return { tpl: undefined };
        const variant = stackVariant(d, amount);
        if (variant >= 0) d = (await this.itemDef(variant)) ?? d;
        let src = d, resize = true;
        if (d.noteTemplate >= 0) { const t = await this.itemDef(d.noteTemplate); if (t) { src = t; resize = false; } }
        if (src.model < 0) return { tpl: undefined };
        const model = await this.data.model(src.model); if (!model) return { tpl: undefined };
        const m = cloneModel(model);
        for (const [from, to] of src.recolor) for (let i = 0; i < m.colors.length; i++) if (m.colors[i] === from) m.colors[i] = to;
        if (m.textures) for (const [from, to] of src.retexture) for (let i = 0; i < m.textures.length; i++) if (m.textures[i] === from) m.textures[i] = to;
        if (resize && (src.resizeX !== 128 || src.resizeY !== 128 || src.resizeZ !== 128)) for (let i = 0; i < m.x.length; i++) { m.x[i] = Math.trunc(m.x[i] * src.resizeX / 128); m.y[i] = Math.trunc(m.y[i] * src.resizeY / 128); m.z[i] = Math.trunc(m.z[i] * src.resizeZ / 128); }
        const tpl = await ModelTemplate.build(this.textures, { mesh: m, ambient: 64 + (resize ? src.ambient : 0), contrast: 850 + (resize ? src.contrast : 0) }, this.materials);
        return { tpl };
      })().catch(e => { console.warn('item model', id, e); return { tpl: undefined }; });
      this.itemModels.set(key, p);
    }
    return p;
  }
}
