/**
 * Sound-effect queue of the 623 client (qw entries, ie.a / hi.a / dh.a / du.a / lj.a producers, wda.a consumer, the
 * rba.b effect mixer; 623-clean-cfr). Synthesised effects (archive 4) are type 1, Vorbis effects type 2 and the separate
 * voice channel type 3. At most 50 entries wait (rn.d < 50). Volumes: `pref * volume >> 2` (preferences 0..127, packet
 * volume 0..255), positional entries use the area volume and a distance fall-off. The pan is always centred (8192).
 */
import { PcmStream, RawSound } from "./pcm";
import type { Effect } from "./bank";

export interface EffectSource {
    effect(id: number): Promise<Effect | null>;
    vorbis(id: number): Promise<RawSound | null>;
}

export const enum SoundType { Synth = 1, Vorbis = 2, Voice = 3 }

interface Entry {
    type: SoundType; id: number; repeat: number; delay: number; volume: number; rate: number;
    /** Positional entries (lj.a): world tile, plane and audible range in tiles; null = not positional. */
    at: Positional | null;
    effect: Effect | null; sound: RawSound | null; loading: boolean; failed: boolean; age: number;
    stream: PcmStream | null;
    /** Positional entries may follow an entity (ub p): its current world tile (null = gone). */
    follow?: () => { x: number; y: number; plane: number } | null;
}
export interface SoundRequest { source: string; type: SoundType; id: number; volume: number; rate: number; delay: number; repeat: number; range: number; x: number; y: number; plane: number }
/** x / y in tiles. */
export interface Positional { x: number; y: number; plane: number; range: number }

export class EffectsMixer {
    /** Preferences: ig.c.G effects, ig.c.bb voice, ig.c.l area (0..127). */
    effectsVolume = 127; voiceVolume = 127; areaVolume = 127;
    /** Listener (the local player). */
    listener = { x: 0, y: 0, plane: 0 }; // x/y: world position in 1/512 tile units (tile * 512 + 256 = tile centre)
    private queue: Entry[] = [];
    private streams: PcmStream[] = [];
    static readonly MAX_QUEUE = 50;
    static readonly MAX_STREAMS = 96;
    /** Diagnostics */
    started = 0; dropped = 0; played = 0;
    /** Every accepted request (bounded), for automated checks: where it came from and what was asked. */
    readonly requests: SoundRequest[] = [];
    /** Set by the engine around enqueue calls: 'packet' (92/37), 'script' (CS2 32xx), 'frame' (sequence frame sound). */
    origin = 'packet';
    static readonly MAX_LOG = 2000;

    constructor(private readonly source: EffectSource) {}

    get pending() { return this.queue.length; }
    get active() { return this.streams.length; }

    /** ie.a(_, id, volume, rate, delay, repeat) / hi.a(volume, delay, id, _, voice, rate, repeat) / lj.a. */
    enqueue(type: SoundType, id: number, volume: number, rate: number, delay: number, repeat: number, at: Positional | null = null, follow?: Entry['follow']): boolean {
        if (id === -1 || repeat === 0 || this.queue.length >= EffectsMixer.MAX_QUEUE) return false;
        if (!at) {
            if (type === SoundType.Voice ? this.voiceVolume === 0 : this.effectsVolume === 0) return false;
            if (volume === 0) return false;
        }
        const log = this.requests; if (log.length >= EffectsMixer.MAX_LOG) log.shift();
        log.push({ source: this.origin, type, id, volume, rate, delay, repeat, range: at ? at.range : 0, x: at?.x ?? -1, y: at?.y ?? -1, plane: at?.plane ?? -1 });
        this.queue.push({ type, id, repeat, delay, volume, rate, at, effect: null, sound: null, loading: false, failed: false, age: 0, stream: null, follow });
        return true;
    }

    /** ha.e: the voice channel is cut (e.g. voice volume changed). */
    cutVoices() {
        for (const e of this.queue) if (e.type === SoundType.Voice) { if (e.stream) e.stream.fadeOut(0); else e.delay = -2147483648; }
    }
    clear() { this.queue.length = 0; for (const s of this.streams) s.fadeOut(0); }

    private volumeFor(e: Entry): number {
        if (!e.at) return ((e.type !== SoundType.Voice ? this.effectsVolume : this.voiceVolume) * e.volume) >> 2;
        let at = e.at;
        if (e.follow) { const p = e.follow(); if (!p) return -1; at = { x: p.x, y: p.y, plane: p.plane, range: at.range }; }
        if (at.plane !== this.listener.plane) return 0;
        const range = at.range << 9;
        const dx = at.x * 512 + 512 - this.listener.x, dy = at.y * 512 + 512 - this.listener.y;
        let d = -512 + Math.abs(dx) + Math.abs(dy);
        if (range >= d) { if (d < 0) d = 0; return (((range - d) * (this.areaVolume * e.volume) / range) | 0) >> 2; }
        return -1; // out of range: the entry is dropped (d = -99999)
    }

    /** wda.a: one client cycle (20 ms). */
    tick() {
        const q = this.queue;
        for (let i = 0; i < q.length; i++) {
            const e = q[i];
            let remove = false;
            if (e.stream) { if (e.stream.done) remove = true; }
            else {
                // load the sample first; the delay counts down only once it is available (the client decodes synchronously)
                if (!e.effect && !e.sound && !e.failed) {
                    if (!e.loading) {
                        e.loading = true;
                        const done = (): void => { e.loading = false; };
                        if (e.type === SoundType.Synth) void this.source.effect(e.id).then(r => { if (r) { e.effect = r; e.delay += r.delay; } else e.failed = true; }, () => { e.failed = true; }).finally(done);
                        else void this.source.vorbis(e.id).then(r => { if (r) e.sound = r; else e.failed = true; }, () => { e.failed = true; }).finally(done);
                    }
                    if (++e.age > 1500) remove = true; // 30 s
                } else if (e.failed) remove = true;
                else {
                    e.delay--;
                    if (e.delay < (e.type === SoundType.Synth ? -10 : -1500)) remove = true; // wda.a: too late to play
                    else if (e.delay < 0) {
                        const vol = this.volumeFor(e);
                        if (vol < 0) remove = true;
                        else if (vol > 0 && this.streams.length < EffectsMixer.MAX_STREAMS) {
                            const sound = e.effect ? e.effect.sound : e.sound!;
                            const s = PcmStream.create(sound, e.rate, vol, 8192);
                            if (s) { s.setLoops(e.repeat - 1); this.streams.push(s); e.stream = s; this.started++; }
                            else remove = true;
                        }
                    }
                }
            }
            if (remove) { this.dropped++; q.splice(i, 1); i--; }
        }
    }

    mix(out: Int32Array, frames: number) {
        const s = this.streams;
        if (!s.length) return;
        for (let i = 0; i < s.length; i++) s[i].mix(out, 0, frames);
        let w = 0;
        for (let i = 0; i < s.length; i++) if (!s[i].done) s[w++] = s[i];
        s.length = w;
    }
}
