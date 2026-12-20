/**
 * Sound asset loading for the 623 audio engine: tracks (archive 6) and jingles (archive 11) converted to standard MIDI
 * (sfa), patches (archive 15, tea), synthesised effects (archive 4, tu) and Vorbis samples (archive 14, uca; group 0 is
 * the shared setup). Decoding is time-sliced between Vorbis packets (src/scene/sched.ts) and everything is held in
 * byte-bounded LRU caches. Group/file addressing follows gd.java: one file per group, group = id.
 */
import { SoundEffect } from "./legacy/SoundEffect";
import { ByteBuffer } from "./ByteBuffer";
import { VorbisSample, initVorbisSetup, isSetupInitialized } from "./vorbis/VorbisSample";
import { MusicTrack } from "./track";
import { MusicPatch } from "./patch";
import { RawSound } from "./pcm";
import { Sequencer } from "./sequencer";
import { LoadedPatch, type MidiSynth } from "./synth";
import { slice } from "../scene/sched";
import { nameHash } from "../cache/reference";

export const ARCHIVE_EFFECTS = 4, ARCHIVE_MUSIC = 6, ARCHIVE_JINGLES = 11, ARCHIVE_VORBIS = 14, ARCHIVE_PATCHES = 15;

export interface AudioCache {
    files(archive: number, group: number): Promise<Map<number, Uint8Array>>;
    table(archive: number): Promise<{ names: Map<number, number> }>;
}

/** A converted track: standard MIDI bytes plus, per patch id, the notes that are actually played (sfa.b()). */
export interface Track { midi: Uint8Array; patches: Map<number, Uint8Array> }
export interface Effect { sound: RawSound; /** client cycles (20 ms) trimmed from the front (tu.b()) */ delay: number }

/** sfa.b(): scan a converted track for the patches (bank + program) and keys it uses. */
export function collectPatches(midi: Uint8Array): Map<number, Uint8Array> {
    const used = new Map<number, Uint8Array>();
    const seq = new Sequencer(); seq.load(midi);
    const bank = new Int32Array(16), program = new Int32Array(16);
    bank[9] = 128; program[9] = 128;
    for (let t = 0; t < seq.trackCount; t++) { seq.select(t); seq.readDelta(t); seq.store(t); }
    for (;;) {
        let track = seq.earliest(); if (track < 0) break;
        const tick = seq.ticks[track];
        for (;;) {
            if (seq.ticks[track] !== tick) break;
            seq.select(track);
            const ev = seq.readEvent(track);
            if (ev === 1) { seq.finishTrack(track); break; }
            const type = ev & 0xF0, ch = ev & 0xF, d1 = (ev >> 8) & 0x7F, d2 = (ev >> 16) & 0x7F;
            if (type === 176) {
                if (d1 === 0) bank[ch] = (bank[ch] & -2080769) + (d2 << 14);
                if (d1 === 32) bank[ch] = (bank[ch] & -16257) + (d2 << 7);
            }
            if (type === 192) program[ch] = bank[ch] + d1;
            if (type === 144 && d2 > 0) {
                const id = program[ch];
                let keys = used.get(id); if (!keys) { keys = new Uint8Array(128); used.set(id, keys); }
                keys[d1] = 1;
            }
            seq.readDelta(track); seq.store(track);
        }
        if (seq.done) break;
    }
    return used;
}

export class SoundBank {
    private readonly tracks = new Map<string, Track | null>();
    private readonly sounds = new Map<string, RawSound>();
    private readonly effects = new Map<number, Effect | null>();
    private soundBytes = 0;
    private readonly pending = new Map<string, Promise<unknown>>();
    private setup?: Promise<void>;
    /** Total bytes of decoded samples kept (LRU). */
    static readonly SAMPLE_BUDGET = 32 << 20;

    constructor(private readonly cache: AudioCache) {}

    private once<T>(key: string, make: () => Promise<T>): Promise<T> {
        let p = this.pending.get(key) as Promise<T> | undefined;
        if (!p) { p = make().finally(() => this.pending.delete(key)); this.pending.set(key, p); }
        return p;
    }
    private async file(archive: number, group: number): Promise<Uint8Array | undefined> {
        return (await this.cache.files(archive, group)).get(0);
    }

    /** Group of a named track (the login "scape main" track). */
    async groupByName(archive: number, name: string): Promise<number | undefined> {
        return (await this.cache.table(archive)).names.get(nameHash(name));
    }

    /** sfa.a(): load and convert a track. */
    track(archive: number, group: number): Promise<Track | null> {
        const key = `${archive}:${group}`;
        if (this.tracks.has(key)) return Promise.resolve(this.tracks.get(key)!);
        return this.once(`t${key}`, async () => {
            const raw = await this.file(archive, group).catch(() => undefined);
            if (!raw) return null;
            const midi = MusicTrack.toMidi(raw);
            if (!midi) return null;
            const track = { midi, patches: collectPatches(midi) };
            if (this.tracks.size >= 8) this.tracks.delete(this.tracks.keys().next().value!);
            this.tracks.set(key, track);
            return track;
        });
    }

    private remember(key: string, s: RawSound) {
        this.sounds.delete(key); this.sounds.set(key, s); this.soundBytes += s.data.length;
        while (this.soundBytes > SoundBank.SAMPLE_BUDGET && this.sounds.size > 1) {
            const k = this.sounds.keys().next().value!; this.soundBytes -= this.sounds.get(k)!.data.length; this.sounds.delete(k);
        }
    }

    /** Archive 4: a synthesised effect (tu.c()), trimmed by its start delay (tu.b()). */
    effect(id: number): Promise<Effect | null> {
        if (this.effects.has(id)) { const e = this.effects.get(id)!; this.effects.delete(id); this.effects.set(id, e); return Promise.resolve(e); }
        return this.once(`e${id}`, async () => {
            const raw = await this.file(ARCHIVE_EFFECTS, id).catch(() => undefined);
            let result: Effect | null = null;
            if (raw) {
                try {
                    const fx = SoundEffect.decode(new ByteBuffer(raw));
                    const delay = fx.calculateDelay();
                    const r = fx.toRawSound();
                    result = { sound: new RawSound(22050, r.samples, r.start, r.end), delay };
                } catch (e) { console.warn('[audio] effect', id, e); }
            }
            if (this.effects.size >= 256) this.effects.delete(this.effects.keys().next().value!);
            this.effects.set(id, result);
            return result;
        });
    }

    private vorbisSetup(): Promise<void> {
        return this.setup ??= (async () => {
            if (isSetupInitialized()) return;
            const raw = await this.file(ARCHIVE_VORBIS, 0);
            if (!raw) throw new Error('Vorbis setup (archive 14, group 0) missing');
            initVorbisSetup(raw);
        })();
    }

    /** Archive 14: a Vorbis sample decoded to 8-bit PCM (uca.a(int[])), time-sliced between packets. */
    vorbis(id: number): Promise<RawSound | null> {
        const key = `v${id}`;
        const have = this.sounds.get(key);
        if (have) { this.remember(key, have); return Promise.resolve(have); }
        return this.once(key, async () => {
            await this.vorbisSetup();
            const raw = await this.file(ARCHIVE_VORBIS, id).catch(() => undefined);
            if (!raw) return null;
            try {
                const steps = new VorbisSample(raw).toRawSoundSteps();
                let step = steps.next();
                while (!step.done) { await slice(); step = steps.next(); }
                const r = step.value;
                const sound = new RawSound(r.sampleRate, r.samples, r.start, r.end, r.looped);
                this.remember(key, sound);
                return sound;
            } catch (e) { console.warn('[audio] vorbis', id, e); return null; }
        });
    }

    /** gd.a(): sample for a patch sample reference (id - 1: bit 0 selects Vorbis, id >> 2 the group). */
    sample(ref: number): Promise<RawSound | null> {
        const id = ref - 1;
        return (id & 1) === 0 ? this.effect(id >> 2).then(e => e?.sound ?? null) : this.vorbis(id >> 2);
    }

    /** tea: parse a patch (archive 15) once. */
    async patch(id: number): Promise<MusicPatch | null> {
        const raw = await this.file(ARCHIVE_PATCHES, id).catch(() => undefined);
        if (!raw) return null;
        try { return new MusicPatch(raw); } catch (e) { console.warn('[audio] patch', id, e); return null; }
    }

    /**
     * mt.a(gd, ..., sfa, ...): make sure every patch and sample a track plays is loaded into the synth. Returns false if
     * something could not be loaded (the client then retries; here the track plays with what exists).
     */
    async loadPatches(synth: MidiSynth, track: Track): Promise<boolean> {
        let ok = true;
        for (const [id, keys] of track.patches) {
            let lp = synth.patches.get(id);
            if (!lp) {
                const patch = await this.patch(id);
                if (!patch) { ok = false; continue; }
                lp = new LoadedPatch(patch); synth.patches.set(id, lp);
            }
            for (let k = 0; k < 128; k++) {
                if (!keys[k] || lp.samples[k]) continue;
                const ref = lp.patch.sampleIds[k];
                if (ref === 0) continue;
                const sound = await this.sample(ref);
                if (sound) lp.samples[k] = sound; else ok = false;
                await slice();
            }
        }
        return ok;
    }
}
