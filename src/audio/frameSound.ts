/**
 * Animation frame sounds of revision 623 (client lj.a(wt, ub, frame), called whenever a sequence reaches a frame: wt.r holds, per frame,
 * `[id << 8 | repeat << 5 | range, alternative ids...]`). Pure resolution plus the sink the actor system calls; the engine implements it.
 *  - one of the listed ids is picked at random (index 0 = the packed entry's own id), the rate is random in [wt.B, wt.A] (256 default),
 *    the volume is wt.F[frame] (255 default; positional entries always use 255);
 *  - range 0: only the local player's own sounds play (ie.a, or hi.a when wt.d is set = Vorbis), as plain effects;
 *  - range > 0: positional (qw with the actor's tile) for everyone, dropped when the area volume (ig.c.l) is 0; the local player's own
 *    entry carries no position (full volume at the effects preference).
 */
export interface SeqSoundDef {
    sounds?: (number[] | null)[]; soundVorbis?: boolean; soundVolume?: number[]; soundRateMin?: number[]; soundRateMax?: number[];
}
export interface FrameSound { id: number; repeat: number; range: number; volume: number; rate: number; vorbis: boolean }

export function resolveFrameSound(seq: SeqSoundDef, frame: number, rnd: () => number = Math.random): FrameSound | null {
    const list = seq.sounds?.[frame];
    if (!list) return null;
    const packed = list[0];
    let id = packed >> 8;
    const repeat = (packed >> 5) & 7, range = packed & 0x1f;
    if (list.length > 1) { const k = Math.floor(rnd() * list.length); if (k > 0) id = list[k]; }
    let rate = 256;
    if (seq.soundRateMin && seq.soundRateMax) { const lo = seq.soundRateMin[frame] ?? 256, hi = seq.soundRateMax[frame] ?? 256; rate = lo + Math.trunc((hi - lo) * rnd()); }
    const volume = seq.soundVolume?.[frame] ?? 255;
    return { id, repeat, range, volume, rate, vorbis: !!seq.soundVorbis };
}

/** The animated actor a frame sound belongs to: tile of its footprint centre ((r - 256) >> 9), plane, whether it is the local player. */
export interface FrameSoundActor { self: boolean; x: number; y: number; plane: number }
export type FrameSoundSink = (seq: SeqSoundDef, frame: number, actor: FrameSoundActor) => void;
/** Installed by the audio engine; the actor system calls it for every frame a sequence enters. */
export const frameSoundHook: { sink?: FrameSoundSink } = {};
