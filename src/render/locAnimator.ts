/**
 * Animated locs for renderers that have no game EffectSystem attached (the animated login title scenes): SceneData leaves every loc
 * with a default sequence (seqId >= 0) out of its baked meshes (`animLocs`), and only src/effects drew them, so in the title scenes
 * the NPC-like scenery (the camp's guards / archer of scene 3, animated banners, fires, ...) was missing. Same AnimatedLocs code path
 * as in game: loc sequence looped from its frame lengths, world-space vertices, both passes.
 */
import { AnimatedLocs } from '../effects/locs.ts';
import { Animations } from '../render/actors/anim.ts';
import type { SceneCache, SceneData } from '../scene/region.ts';
import type { TextureAtlas } from './textures.ts';

export class LocAnimator {
  private readonly locs: AnimatedLocs;
  constructor(gl: WebGL2RenderingContext, data: SceneData, textures: TextureAtlas, cache: SceneCache, private readonly focus: () => { x: number; z: number } | undefined, private readonly plane: () => number) {
    this.locs = new AnimatedLocs(gl, data, textures, new Animations(cache));
  }
  update(timeMs: number) { this.locs.update(timeMs, this.plane(), this.focus()); }
  draw(pass: number, setModel: (x: number, y: number, z: number, yaw: number) => void) {
    if (!this.locs.draws.length) return;
    setModel(0, 0, 0, 0);
    for (const d of this.locs.draws) if (d.inst.hasPass(pass)) d.inst.draw(pass);
  }
  dispose() { this.locs.dispose(); }
}
