/**
 * Ambient sounds of revision 623: scenery that hums, crackles or chirps and NPCs with stand / walk / run / crawl sounds (client `qn`, created by
 * `cc.a`, updated once per drawn frame by `qs.a` -> `kga.a`; 623-clean-cfr). No cache, scene or WebAudio access here.
 *
 * An emitter is a rectangle on one plane. The distance is |dx| + |dy| from the listener to the rectangle, less half a tile; within range the volume is
 * `(area volume * emitter volume >> 8) * (range - distance) / range`, always centred. Out of range, on another plane or at area volume 0 its
 * sounds are removed at once and their samples released, so only what can be heard is held. An emitter has up to two sounds at a time:
 *  - a loop (loc opcode 78, NPC opcode 134) that starts when the listener comes into range;
 *  - a random one (loc opcode 79): one of a list, played once, then a pause of [minDelay, maxDelay) cycles that runs only in range.
 */
import { PcmStream, type RawSound } from "./pcm";
import type { LocSound } from "../scene/defs";
import type { NpcType } from "../defs/npc";

/** A decoded sample: null = the cache has none, undefined = not loaded yet (asking starts the load). */
export type AmbientSource = (vorbis: boolean, id: number) => RawSound | null | undefined;

const CENTRE = 8192;
/** paa.a: a random playback rate between two rates, evenly on a logarithmic scale. */
export function randomRate(lo: number, hi: number, rnd: () => number): number {
    const a = Math.log(lo) / Math.log(2), b = Math.log(hi) / Math.log(2);
    return Math.trunc(0.5 + Math.pow(2, a + rnd() * (b - a)));
}

/** What an NPC is doing, as ug.a tells from its render sequence. */
export const enum Gait { Stand = 0, Walk = 1, Run = 2, Crawl = 3 }
/** ug.a: opcode 134 lists the sounds as stand, crawl, walk, run. */
export function npcSoundFor(t: Pick<NpcType, "sounds">, gait: Gait): number {
    return t.sounds[gait === Gait.Stand ? 0 : gait === Gait.Crawl ? 1 : gait === Gait.Walk ? 2 : 3];
}
/** rb.a(98): the definition has a stand, walk or run sound. */
export const npcHasSound = (t: Pick<NpcType, "sounds">) => t.sounds[0] !== -1 || t.sounds[2] !== -1 || t.sounds[3] !== -1;

export class AmbientEmitter {
    /** Rectangle in 1/512 tiles (qn.J, l, M, t). */
    x0 = 0; x1 = 0; y0 = 0; y1 = 0;
    plane = 0;
    /** Audible range in 1/512 tiles (qn.y). */
    range = 0;
    volume = 0;
    loop = -1; loopVorbis = false;
    random: readonly number[] | null = null; randomVorbis = false; minDelay = 0; maxDelay = 0;
    rateMin = 256; rateMax = 256;
    /** Cycles until the next random sound (qn.D). */
    private timer = 0;
    private loopStream: PcmStream | null = null;
    private shot: PcmStream | null = null;
    private shotId = -1;

    constructor(private readonly owner: AmbientSounds) {}

    /** cc.a / qn.b: takes the sound fields of a loc type; null = the current form of a multi-state loc is silent. */
    setLoc(s: LocSound | null, first = false) {
        const loop = s ? s.loop : -1, vorbis = !!s?.loopVorbis;
        if (loop !== this.loop || vorbis !== this.loopVorbis) this.stopLoop();
        this.loop = loop; this.loopVorbis = vorbis;
        this.range = s ? s.range << 9 : 0; this.volume = s ? s.volume : 0;
        this.random = s ? s.random : null; this.randomVorbis = !!s?.randomVorbis; this.minDelay = s?.minDelay ?? 0; this.maxDelay = s?.maxDelay ?? 0;
        this.rateMin = s?.rateMin ?? 256; this.rateMax = s?.rateMax ?? 256;
        if (first && this.random) this.timer = this.pause();
    }
    /** cc.a / qn.b / qs.a: the sound for what the NPC is doing now; null = invisible form. */
    setNpc(t: NpcType | null, gait: Gait) {
        const loop = t ? npcSoundFor(t, gait) : -1, vorbis = !!t?.flag162;
        if (loop === this.loop && vorbis === this.loopVorbis) return;
        this.stopLoop();
        this.loop = loop; this.loopVorbis = vorbis;
        this.range = t ? t.soundRange << 9 : 0; this.volume = t ? t.soundVolume : 0;
        this.rateMin = t?.soundRate[0] ?? 256; this.rateMax = t?.soundRate[1] ?? 256;
    }

    private pause() { return Math.trunc(this.owner.rnd() * (this.maxDelay - this.minDelay)) + this.minDelay; }
    private stopLoop() { if (this.loopStream) { this.loopStream.done = true; this.loopStream = null; } }
    stop() { this.stopLoop(); if (this.shot) { this.shot.done = true; this.shot = null; } this.shotId = -1; }

    /** kga.a: one drawn frame, `cycles` client cycles after the last one; x / y = the listener. */
    update(x: number, y: number, plane: number, cycles: number, areaVolume: number) {
        if (this.loop === -1 && !this.random) return;
        let d = (x > this.x1 ? x - this.x1 : x < this.x0 ? this.x0 - x : 0) + (y > this.y1 ? y - this.y1 : y < this.y0 ? this.y0 - y : 0) - 256;
        if (this.range === 0 || this.range < d || areaVolume === 0 || this.plane !== plane) { this.stop(); return; }
        if (d < 0) d = 0;
        const { owner } = this, vol = Math.trunc(((areaVolume * this.volume) >> 8) * (this.range - d) / this.range);
        if (this.loopStream) this.loopStream.setVolumeNow(vol); // a sample without a loop section ends and stays silent until the listener comes back
        else if (this.loop !== -1) {
            const s = owner.source(this.loopVorbis, this.loop);
            if (s) this.loopStream = owner.play(s, this.rateMin === 256 && this.rateMax === 256 ? 256 : randomRate(this.rateMin, this.rateMax, owner.rnd), vol, -1);
        }
        if (this.shot) { this.shot.setVolumeNow(vol); if (this.shot.done) this.shot = null; return; }
        if (!this.random?.length || (this.timer -= cycles) > 0) return;
        if (this.shotId === -1) this.shotId = this.random[Math.trunc(this.random.length * owner.rnd())];
        const s = owner.source(this.randomVorbis, this.shotId);
        if (s === undefined) return;
        this.shotId = -1;
        if (!s) return;
        const rate = this.rateMin === 256 && this.rateMax === 256 ? 256 : this.rateMin + Math.trunc(owner.rnd() * (this.rateMax - this.rateMin));
        this.shot = owner.play(s, rate, vol, 0);
        this.timer = this.pause();
    }
}

/** Every emitter of the scene plus the streams they play. */
export class AmbientSounds {
    readonly emitters = new Set<AmbientEmitter>();
    private readonly streams: PcmStream[] = [];
    /** Streams at once. The original has no limit; at most 14 loc emitters overlap anywhere on the 623 map, the rest is room for NPCs. */
    static readonly MAX_STREAMS = 48;
    /** Diagnostics */
    started = 0;

    constructor(readonly source: AmbientSource, readonly rnd: () => number = Math.random) {}

    get active() { return this.streams.length; }

    /** Rectangle in tiles. */
    addLoc(x: number, y: number, width: number, height: number, plane: number, sound: LocSound | null): AmbientEmitter {
        const e = new AmbientEmitter(this);
        e.x0 = x << 9; e.y0 = y << 9; e.x1 = (x + width) << 9; e.y1 = (y + height) << 9; e.plane = plane;
        e.setLoc(sound, true); this.emitters.add(e);
        return e;
    }
    addNpc(): AmbientEmitter { const e = new AmbientEmitter(this); this.emitters.add(e); return e; }
    remove(e: AmbientEmitter) { e.stop(); this.emitters.delete(e); }
    /** gt.a: logout. */
    clear() { for (const e of this.emitters) e.stop(); this.emitters.clear(); this.streams.length = 0; }
    /** Silences everything and keeps the emitters (audio output not running). */
    silence() { if (this.streams.length) { for (const e of this.emitters) e.stop(); this.streams.length = 0; } }

    play(s: RawSound, rate: number, volume: number, loops: number): PcmStream | null {
        if (this.streams.length >= AmbientSounds.MAX_STREAMS) this.sweep();
        if (this.streams.length >= AmbientSounds.MAX_STREAMS) return null;
        const p = PcmStream.create(s, rate, volume << 6, CENTRE);
        if (p) { p.setLoops(loops); this.streams.push(p); this.started++; }
        return p;
    }
    /** Listener position in 1/512 tiles: the player's centre plus half its size (ada.a). */
    update(x: number, y: number, plane: number, cycles: number, areaVolume: number) {
        for (const e of this.emitters) e.update(x, y, plane, cycles, areaVolume);
        this.sweep();
    }
    mix(out: Int32Array, frames: number) {
        for (const s of this.streams) if (!s.done) s.mix(out, 0, frames);
        this.sweep();
    }
    private sweep() {
        const s = this.streams; let w = 0;
        for (let i = 0; i < s.length; i++) if (!s[i].done) s[w++] = s[i];
        s.length = w;
    }
}
