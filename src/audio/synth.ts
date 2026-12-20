/**
 * The 623 client's software MIDI synthesiser: decompiled classes `mt` (sequencer + channel state, extends the stream
 * mixer), `hm` (voice mixer) and `sw` (voice), 623-clean-cfr. Every controller, envelope and rounding step follows the
 * decompiled integer arithmetic; names in comments give the original member (mt.xx / sw.xx / hc.xx).
 *
 * Output is interleaved stereo 32-bit sums at SAMPLE_RATE (the client's `kca.N`); the line converts with `>> 8` and a
 * 24-bit clamp (eda.b).
 */
import { PcmStream, RawSound } from "./pcm";
import { Sequencer } from "./sequencer";
import type { MusicPatch } from "./patch";
import type { MusicPatchNode2 } from "./patchNode";

export const SAMPLE_RATE = 22050;
const TICK = Math.trunc(SAMPLE_RATE / 100); // sw.C reload: envelopes update every 10 ms

const s8 = (v: number) => (v << 24) >> 24;

/** A patch with its decoded samples (tea: m/u/s/l/r/n/o). */
export class LoadedPatch {
    /** One sample per note, filled while loading (tea.u). */
    readonly samples: (RawSound | null)[] = new Array(128).fill(null);
    constructor(readonly patch: MusicPatch) {}
}

class Voice {
    patch!: LoadedPatch; sample!: RawSound; node!: MusicPatchNode2;
    stream: PcmStream | null = null;
    channel = 0; note = 0; exclusive = -1;
    /** sw.u volume, sw.o pan, sw.y base pitch */
    volume = 0; pan = 0; pitch = 0;
    /** portamento sw.t (4096..0) and offset sw.F */
    glide = 0; glideOffset = 0;
    /** vibrato sw.x ticks, sw.z phase */
    vibTicks = 0; vibPhase = 0;
    decay = 0;              // sw.q
    volEnvTime = 0; volEnvIdx = 0;   // sw.I, sw.p
    releaseTime = -1; releaseIdx = 0; // sw.D (-1 held), sw.A
    countdown = 0;           // sw.C
    retrigger = 0;           // sw.K
    removed = false;
}

export class MidiSynth {
    // --- channel state (16 channels), mt.* ---
    private readonly program = new Int32Array(16);        // o: initial program
    private readonly bankProgram = new Int32Array(16);    // Y: patch id in use
    private readonly bank = new Int32Array(16);           // yb
    private readonly volumeCc = new Int32Array(16);       // ab
    private readonly pan = new Int32Array(16);            // z
    private readonly expression = new Int32Array(16);     // ob
    private readonly bend = new Int32Array(16);           // M
    private readonly mod = new Int32Array(16);            // F
    private readonly glideTime = new Int32Array(16);      // p
    private readonly flags = new Int32Array(16);          // mb: 1 sustain, 2 portamento, 4 retrigger
    private readonly rpn = new Int32Array(16);            // vb
    private readonly bendRange = new Int32Array(16);      // q
    private readonly startOffset = new Int32Array(16);    // kb
    private readonly retrigRate = new Int32Array(16);     // s
    private readonly retrigStep = new Int32Array(16);     // P
    private readonly channelVolume = new Int32Array(16);  // bb (set by the client, 255 = full)
    private readonly mono: (Voice | null)[][] = Array.from({ length: 16 }, () => new Array(128).fill(null)); // V
    private readonly held: (Voice | null)[][] = Array.from({ length: 16 }, () => new Array(128).fill(null)); // wb
    private master = 256; // y

    private voices: Voice[] = [];       // hm.A
    private fading: PcmStream[] = [];   // hm.C
    private readonly seq = new Sequencer();
    private loop = false;               // Db
    private curTrack = 0; private curTick = 0; private nextTime = 0; private time = 0; // Eb, Bb, Fb, Hb
    /** Patches shared between synths (a jingle synth reuses the music's patch cache, mt(mt)). */
    readonly patches: Map<number, LoadedPatch>;
    private scratch = new Int32Array(0);
    /** Hard cap on live voices (the client has none; this bounds memory/CPU on pathological tracks). */
    static readonly MAX_VOICES = 160;

    constructor(share?: MidiSynth) {
        this.patches = share ? share.patches : new Map();
        this.program[9] = 128;
        this.channelVolume.fill(256); // mt ctor: a(256, 1, -1)
        this.resetAll(true);
    }

    // ---------------------------------------------------------------- public control (mt public methods)

    /** mt.a(1380416688, v): master volume (mt.y). */
    setVolume(v: number) { this.master = v; }
    /** mt.d(): master volume. */
    getVolume() { return this.master; }
    /** mt.a(v, 1, ch): per-channel volume (mt.bb), channel -1 = all. */
    setChannelVolume(ch: number, v: number) { if (ch >= 0) this.channelVolume[ch] = v; else this.channelVolume.fill(v); }
    /** mt.g(16): a sequence is loaded. */
    get playing() { return this.seq.loaded; }
    /** mt.e(ch, 31592, program): initial program of a channel. */
    setProgram(ch: number, program: number) { this.setProgramNow(ch, program); }

    /** mt.a(sfa, loop): start a track from the beginning (a(13849, loop, track, true)). */
    start(midi: Uint8Array, loop: boolean) {
        this.stop();
        this.seq.load(midi);
        this.time = 0; this.loop = loop;
        for (let t = 0; t < this.seq.trackCount; t++) { this.seq.select(t); this.seq.readDelta(t); this.seq.store(t); }
        this.curTrack = this.seq.earliest(); this.curTick = this.seq.ticks[this.curTrack]; this.nextTime = this.seq.timeOf(this.curTick);
    }
    /** mt.a(0, track, true, time, loop): start and fast-forward to `time` (events up to there apply, note-ons are skipped). */
    startAt(midi: Uint8Array, loop: boolean, time: number) {
        this.start(midi, loop);
        const target = this.seq.division * time;
        while (this.seq.loaded && target >= this.nextTime) { const t = this.nextTime; this.processEvents(true); this.time = t; }
    }
    /** mt.f(65280) / mt.b(true, -128): stop everything immediately. */
    stop() {
        this.seq.free();
        this.resetAll(true);
    }
    /** mt.b(int) in the client frees raw patch data; nothing to do here. mt.e(0) clears the patch cache. */
    clearPatches() { this.patches.clear(); }

    // ---------------------------------------------------------------- mixing

    /** mt.a(int[], off, len): render `frames` stereo frames into `out` at frame offset `off` (adds). */
    mix(out: Int32Array, off: number, frames: number) {
        if (this.seq.loaded) {
            const step = Math.floor(this.seq.division * 1000000 / SAMPLE_RATE);
            do {
                const end = this.time + step * frames;
                if (this.nextTime - end >= 0) { this.time = end; break; }
                const n = Math.floor((step - this.time + (this.nextTime - 1)) / step);
                this.time += step * n;
                this.mixVoices(out, off, n);
                off += n; frames -= n;
                this.processEvents(false);
            } while (this.seq.loaded);
        }
        this.mixVoices(out, off, frames);
    }

    private mixVoices(out: Int32Array, off: number, frames: number) {
        if (frames <= 0) return;
        const f = this.fading;
        for (let i = 0; i < f.length; i++) f[i].mix(out, off, frames);
        let w = 0;
        for (let i = 0; i < f.length; i++) if (!f[i].done) f[w++] = f[i];
        f.length = w;
        const list = this.voices;
        for (let i = 0; i < list.length; i++) {
            const v = list[i];
            if (this.dead(v)) continue;
            let o = off, n = frames;
            while (v.countdown < n) {
                this.render(v, out, o, v.countdown, off + frames);
                o += v.countdown; n -= v.countdown;
                if (this.update(v, out, o, n, false)) break;
            }
            if (v.removed || v.stream === null) continue;
            if (v.countdown >= n) { this.render(v, out, o, n, off + frames); v.countdown -= n; }
        }
        let keep = 0;
        for (let i = 0; i < list.length; i++) if (!list[i].removed) list[keep++] = list[i];
        list.length = keep;
    }

    /** mt.b(sw): drop a voice whose stream is gone. */
    private dead(v: Voice): boolean {
        if (v.removed) return true;
        if (v.stream === null) {
            if (v.releaseTime >= 0) this.unlink(v);
            return true;
        }
        return false;
    }
    private unlink(v: Voice) { v.removed = true; }

    /** hm.a(sw, frames): produce `frames` of one voice, with the retrigger (CC 81) mode. */
    private render(v: Voice, out: Int32Array, off: number, frames: number, end: number) {
        if (frames <= 0 || !v.stream) return;
        const ch = v.channel;
        let cur: PcmStream = v.stream;
        if ((this.flags[ch] & 4) !== 0 && v.releaseTime < 0) {
            const step = Math.trunc(this.retrigStep[ch] / SAMPLE_RATE);
            let n: number;
            while (frames >= (n = Math.trunc((-v.retrigger + (step + 1048575)) / step))) {
                cur.mix(out, off, n);
                frames -= n; v.retrigger += step * n - 1048576; off += n;
                let ramp = Math.trunc(SAMPLE_RATE / 100); const limit = Math.trunc(262144 / step); if (ramp > limit) ramp = limit;
                const old = cur;
                let ns: PcmStream | null;
                if (this.startOffset[ch] !== 0) {
                    ns = PcmStream.create(v.sample, old.absSpeed, 0, old.panning);
                    if (ns) { v.stream = ns; this.applyStart(v, v.patch.patch.pitchOffsets[v.note] < 0); ns.rampTo(ramp, old.volume, old.panning); }
                } else ns = v.stream = PcmStream.create(v.sample, old.absSpeed, old.volume, old.panning);
                if (ns && v.patch.patch.pitchOffsets[v.note] < 0) ns.setLoops(-1);
                old.fadeOut(ramp);
                old.mix(out, off, end - off);
                if (old.ramping) this.fading.push(old);
                if (!ns) { v.stream = null; return; }
                cur = ns;
            }
            v.retrigger += frames * step;
        }
        cur.mix(out, off, frames);
    }

    /** mt.a(int, boolean, sw): initial sample offset (CC 16/48). */
    private applyStart(v: Voice, backwards: boolean) {
        const len = v.sample.data.length;
        let pos: number;
        if (backwards && v.sample.pingPong) {
            const span = len + len - v.sample.loopStart;
            pos = Math.floor(this.startOffset[v.channel] * span / 64);
            if (pos >= len << 8) { v.stream!.reverse(true); pos = -pos - 1 + (len << 8) + (len << 8); }
        } else pos = Math.floor(len * this.startOffset[v.channel] / 64);
        v.stream!.setPosition(pos);
    }

    // ---------------------------------------------------------------- voice computations

    /** mt.a(sw, -1905889598): playback speed. */
    private pitchSpeed(v: Voice): number {
        const ch = v.channel, hc = v.node;
        let p = ((v.glide * v.glideOffset) >> 12) + v.pitch;
        p += (this.bendRange[ch] * (this.bend[ch] - 8192)) >> 12;
        if (hc.vibratoRate > 0 && (hc.vibratoDepth > 0 || this.mod[ch] > 0)) {
            let depth = hc.vibratoDepth << 2;
            const delay = hc.vibratoDelay << 1;
            if (delay > v.vibTicks) depth = Math.trunc(depth * v.vibTicks / delay);
            const sin = Math.sin(0.01227184630308513 * (v.vibPhase & 0x1FF));
            depth += this.mod[ch] >> 7;
            p += Math.trunc(sin * depth);
        }
        const speed = Math.trunc(256 * v.sample.rate * Math.pow(2, 3.255208333333333e-4 * p) / SAMPLE_RATE + 0.5);
        return speed >= 1 ? speed : 1;
    }

    /** mt.a(sw, -34): volume. */
    private volumeOf(v: Voice): number {
        const ch = v.channel;
        if (this.channelVolume[ch] === 0) return 0;
        const hc = v.node;
        let n = (this.expression[ch] * this.volumeCc[ch] + 4096) >> 13;
        n = (16384 + Math.imul(n, n)) >> 15;
        n = (Math.imul(v.volume, n) + 16384) >> 15;
        n = (Math.imul(n, this.master) + 128) >> 8;
        n = (128 + Math.imul(this.channelVolume[ch], n)) >> 8;
        if (hc.decayRate > 0) n = Math.trunc(Math.pow(0.5, hc.decayRate * (1.953125e-5 * v.decay)) * n + 0.5);
        const env = hc.volumeEnvelope;
        if (env) {
            const p = v.volEnvIdx;
            let a = s8(env[1 + p]);
            if (p < env.length - 2) {
                const t0 = env[p] << 8, t1 = (env[p + 2] << 8) & 0xFF00;
                a += Math.trunc((s8(env[3 + p]) - a) * (v.volEnvTime - t0) / (t1 - t0));
            }
            n = (Math.imul(n, a) + 32) >> 6;
        }
        const rel = hc.releaseEnvelope;
        if (v.releaseTime > 0 && rel) {
            const t = v.releaseTime;
            let a = s8(rel[v.releaseIdx + 1]);
            if (rel.length - 2 > v.releaseIdx) {
                const t0 = rel[v.releaseIdx] << 8, t1 = rel[v.releaseIdx + 2] << 8;
                a += Math.trunc((t - t0) * (s8(rel[3 + v.releaseIdx]) - a) / (t1 - t0));
            }
            n = (32 + Math.imul(a, n)) >> 6;
        }
        return n;
    }

    /** mt.a(-78, sw): pan (0..16384). */
    private panOf(v: Voice): number {
        const p = this.pan[v.channel];
        if (p < 8192) return (32 + p * v.pan) >> 6;
        return 16384 - ((32 + (128 - v.pan) * (16384 - p)) >> 6);
    }

    /** mt.a(int, sw, int[], int, boolean): the 10 ms envelope update; true when the voice ended. */
    private update(v: Voice, out: Int32Array | null, off: number, remaining: number, forceEnd: boolean): boolean {
        const ch = v.channel;
        v.countdown = TICK;
        if (v.releaseTime >= 0 && (v.stream === null || v.stream.ended)) {
            this.clear(v); this.unlink(v);
            if (v.exclusive > 0 && this.mono[ch][v.exclusive] === v) this.mono[ch][v.exclusive] = null;
            return true;
        }
        let g = v.glide;
        if (g > 0) { g -= Math.trunc(Math.pow(2, this.glideTime[ch] * 4.921259842519685e-4) * 16 + 0.5); if (g < 0) g = 0; v.glide = g; }
        v.stream!.setSpeed(this.pitchSpeed(v));
        const hc = v.node;
        v.vibTicks++; v.vibPhase += hc.vibratoRate;
        let finished = forceEnd;
        const d2 = 5.086263020833333e-6 * (((v.glide * v.glideOffset) >> 12) + ((v.note - 60) << 8));
        if (hc.decayRate > 0) {
            v.decay += hc.decayModifier <= 0 ? 128 : Math.trunc(0.5 + Math.pow(2, hc.decayModifier * d2) * 128);
            if (v.decay * hc.decayRate >= 819200) finished = true;
        }
        const env = hc.volumeEnvelope;
        if (env) {
            v.volEnvTime += hc.volumeEnvelopeRate <= 0 ? 128 : Math.trunc(128 * Math.pow(2, d2 * hc.volumeEnvelopeRate) + 0.5);
            while (env.length - 2 > v.volEnvIdx && v.volEnvTime > ((env[2 + v.volEnvIdx] << 8) & 0xFF00)) v.volEnvIdx += 2;
            if (env.length - 2 === v.volEnvIdx && env[1 + v.volEnvIdx] === 0) finished = true;
        }
        const rel = hc.releaseEnvelope;
        if (v.releaseTime >= 0 && rel && (this.flags[ch] & 1) === 0 && (v.exclusive < 0 || v !== this.mono[ch][v.exclusive])) {
            v.releaseTime += hc.releaseEnvelopeRate <= 0 ? 128 : Math.trunc(128 * Math.pow(2, d2 * hc.releaseEnvelopeRate) + 0.5);
            while (rel.length - 2 > v.releaseIdx && v.releaseTime > (rel[v.releaseIdx + 2] << 8)) v.releaseIdx += 2;
            if (rel.length - 2 === v.releaseIdx) finished = true;
        }
        if (finished) {
            v.stream!.fadeOut(TICK);
            if (out === null) v.stream!.skip(remaining); else v.stream!.mix(out, off, remaining);
            if (v.stream!.ramping) this.fading.push(v.stream!);
            this.clear(v);
            if (v.releaseTime >= 0) {
                this.unlink(v);
                if (v.exclusive > 0 && this.mono[ch][v.exclusive] === v) this.mono[ch][v.exclusive] = null;
            }
            return true;
        }
        v.stream!.rampTo(TICK, this.volumeOf(v), this.panOf(v));
        return false;
    }
    /** sw.a(): drop the references (the client nulls patch/sample/node/stream). */
    private clear(v: Voice) { v.stream = null; }

    // ---------------------------------------------------------------- sequencer

    /** mt.a(byte) (normal) and mt.a(long,int) (fast-forward: note-ons ignored): handle every event of the due tick. */
    private processEvents(skipNotes: boolean) {
        const seq = this.seq;
        let track = this.curTrack, tick = this.curTick, time = this.nextTime;
        for (;;) {
            for (;;) {
                if (seq.ticks[track] !== tick) break;
                seq.select(track);
                const ev = seq.readEvent(track);
                if (ev === 1) {
                    seq.finishTrack(track);
                    if (seq.done) {
                        if (this.loop && tick !== 0) { seq.restart(time); break; }
                        this.resetAll(true); seq.free(); return;
                    }
                    break;
                }
                if ((ev & 128) !== 0 && !(skipNotes && (ev & 240) === 144)) this.channelEvent(ev);
                seq.readDelta(track); seq.store(track);
            }
            track = seq.earliest();
            if (track < 0) { this.resetAll(true); seq.free(); return; }
            tick = seq.ticks[track]; time = seq.timeOf(tick);
            if (tick !== this.curTick) break;
        }
        this.curTick = tick; this.curTrack = track; this.nextTime = time;
    }

    /** mt.b(-9480, event): one packed channel message. */
    private channelEvent(ev: number) {
        const type = ev & 0xF0, ch = ev & 0xF, d1 = (ev >> 8) & 0x7F, d2 = (ev >> 16) & 0x7F;
        if (type === 128) { this.noteOff(d1, d2, ch); return; }
        if (type === 144) { if (d2 > 0) this.noteOn(d1, d2, ch); else this.noteOff(d1, 64, ch); return; }
        if (type === 160 || type === 208) return;
        if (type === 176) { this.controller(ch, d1, d2); return; }
        if (type === 192) { this.setProgramNow(ch, this.bank[ch] + d1); return; }
        if (type === 224) { this.bend[ch] = d1 + (d2 << 7); return; }
        if ((ev & 0xFF) === 255) this.resetAll(true);
    }

    private controller(ch: number, cc: number, v: number) {
        switch (cc) {
            case 0: this.bank[ch] = (v << 14) + (this.bank[ch] & -2080769); break;
            case 32: this.bank[ch] = (v << 7) + (this.bank[ch] & -16257); break;
            case 1: this.mod[ch] = (this.mod[ch] & -16257) + (v << 7); break;
            case 33: this.mod[ch] = (this.mod[ch] & -128) + v; break;
            case 5: this.glideTime[ch] = (v << 7) + (this.glideTime[ch] & -16257); break;
            case 37: this.glideTime[ch] = (this.glideTime[ch] & -128) + v; break;
            case 7: this.volumeCc[ch] = (this.volumeCc[ch] & -16257) + (v << 7); break;
            case 39: this.volumeCc[ch] = (this.volumeCc[ch] & -128) + v; break;
            case 10: this.pan[ch] = (v << 7) + (this.pan[ch] & -16257); break;
            case 42: this.pan[ch] = (this.pan[ch] & -128) + v; break;
            case 11: this.expression[ch] = (this.expression[ch] & -16257) + (v << 7); break;
            case 43: this.expression[ch] = (this.expression[ch] & -128) + v; break;
            case 64: this.flags[ch] = v >= 64 ? this.flags[ch] | 1 : this.flags[ch] & -2; break;
            case 65:
                if (v < 64) { this.releaseGlide(ch); this.flags[ch] &= -3; } else this.flags[ch] |= 2;
                break;
            case 99: this.rpn[ch] = (this.rpn[ch] & 127) + (v << 7); break;
            case 98: this.rpn[ch] = (this.rpn[ch] & 16256) + v; break;
            case 101: this.rpn[ch] = 16384 + (this.rpn[ch] & 127) + (v << 7); break;
            case 100: this.rpn[ch] = (this.rpn[ch] & 16256) + (16384 + v); break;
            case 120: this.killVoices(ch); break;
            case 121: this.resetChannel(ch); break;
            case 123: this.releaseAll(ch); break;
            case 6: if (this.rpn[ch] === 16384) this.bendRange[ch] = (this.bendRange[ch] & -16257) + (v << 7); break;
            case 38: if (this.rpn[ch] === 16384) this.bendRange[ch] = (this.bendRange[ch] & -128) + v; break;
            case 16: this.startOffset[ch] = (v << 7) + (this.startOffset[ch] & -16257); break;
            case 48: this.startOffset[ch] = (this.startOffset[ch] & -128) + v; break;
            case 81:
                if (v < 64) { this.clearRetrigger(ch); this.flags[ch] &= -5; } else this.flags[ch] |= 4;
                break;
            case 17: this.setRetrigRate(ch, (v << 7) + (this.retrigRate[ch] & -16257)); break;
            case 49: this.setRetrigRate(ch, (this.retrigRate[ch] & -128) + v); break;
        }
    }
    private setRetrigRate(ch: number, v: number) { // mt.b(int,int,int)
        this.retrigRate[ch] = v;
        this.retrigStep[ch] = Math.trunc(2097152 * Math.pow(2, v * 5.4931640625e-4) + 0.5);
    }
    /** mt.a(false, ch): stop retriggering. */
    private clearRetrigger(ch: number) {
        if ((this.flags[ch] & 4) === 0) return;
        for (const v of this.voices) if (v.channel === ch) v.retrigger = 0;
    }
    /** mt.a(26, ch): portamento off - release voices that were only kept for the glide. */
    private releaseGlide(ch: number) {
        if ((this.flags[ch] & 2) === 0) return;
        for (const v of this.voices) if (v.channel === ch && this.held[ch][v.note] === null && v.releaseTime < 0) v.releaseTime = 0;
    }
    /** mt.c(24913, ch): all notes off (release). */
    private releaseAll(ch: number) {
        for (const v of this.voices) if ((ch < 0 || ch === v.channel) && v.releaseTime < 0) { this.held[v.channel][v.note] = null; v.releaseTime = 0; }
    }
    /** mt.d(-23822, ch): all sound off (fade the streams out). */
    private killVoices(ch: number) {
        for (const v of this.voices) {
            if (ch >= 0 && v.channel !== ch) continue;
            if (v.stream) {
                v.stream.fadeOut(TICK);
                if (v.stream.ramping) this.fading.push(v.stream);
                this.clear(v);
            }
            if (v.releaseTime < 0) this.held[v.channel][v.note] = null;
            this.unlink(v);
        }
        this.voices = this.voices.filter(v => !v.removed);
    }
    /** mt.a(-1/ch, -115): reset controllers. */
    private resetChannel(ch: number) {
        if (ch < 0) { for (let c = 0; c < 16; c++) this.resetChannel(c); return; }
        this.volumeCc[ch] = 12800; this.pan[ch] = 8192; this.expression[ch] = 16383; this.bend[ch] = 8192; this.mod[ch] = 0; this.glideTime[ch] = 8192;
        this.releaseGlide(ch); this.clearRetrigger(ch);
        this.flags[ch] = 0; this.rpn[ch] = 32767; this.bendRange[ch] = 256; this.startOffset[ch] = 0;
        this.setRetrigRate(ch, 8192);
    }
    /** mt.a(boolean, byte): stop (kill all voices) or release, reset controllers, restore programs. */
    private resetAll(kill: boolean) {
        if (kill) this.killVoices(-1); else this.releaseAll(-1);
        this.resetChannel(-1);
        for (let c = 0; c < 16; c++) { this.bankProgram[c] = this.program[c]; this.bank[c] = this.program[c] & -128; }
    }
    private setProgramNow(ch: number, id: number) { // mt.a(ch, patch, 124)
        this.bankProgram[ch] = id;
        // mt.c(): the initial program (o) is set by setProgram; a program change only affects Y and clears mono slots
        for (let k = 0; k < 128; k++) this.mono[ch][k] = null;
    }

    // ---------------------------------------------------------------- notes

    private noteOff(key: number, _vel: number, ch: number) {
        const v = this.held[ch][key];
        if (!v) return;
        this.held[ch][key] = null;
        if ((this.flags[ch] & 2) === 0) { v.releaseTime = 0; return; }
        // portamento (legato): release only if another note of the channel still sounds (mt.a(int,int,int,int))
        for (const o of this.voices) {
            if (v.channel === o.channel && o.releaseTime < 0 && o !== v) { v.releaseTime = 0; return; }
        }
    }

    private noteOn(key: number, vel: number, ch: number) {
        this.noteOff(key, 64, ch);
        if ((this.flags[ch] & 2) !== 0) { // portamento: glide an already sounding voice to the new key
            for (let i = this.voices.length - 1; i >= 0; i--) {
                const o = this.voices[i];
                if (ch === o.channel && o.releaseTime < 0 && !o.removed) {
                    this.held[ch][o.note] = null; this.held[ch][key] = o;
                    const cur = o.pitch + ((o.glideOffset * o.glide) >> 12);
                    o.pitch += (key - o.note) << 8;
                    o.glideOffset = cur - o.pitch; o.glide = 4096; o.note = key;
                    return;
                }
            }
        }
        const lp = this.patches.get(this.bankProgram[ch]);
        if (!lp) return;
        const sample = lp.samples[key];
        if (!sample) return;
        const patch = lp.patch;
        const v = new Voice();
        v.patch = lp; v.sample = sample; v.channel = ch;
        v.node = patch.envelopes[key]; v.exclusive = patch.exclusiveClasses[key]; v.note = key;
        v.volume = (Math.imul(vel, Math.imul(vel, patch.globalVolume)) * patch.volumes[key] + 1024) >> 11;
        v.pan = patch.pans[key] & 0xFF;
        v.pitch = (key << 8) - (patch.pitchOffsets[key] & 0x7FFF);
        v.releaseTime = -1;
        const loops = patch.pitchOffsets[key] < 0;
        if (this.startOffset[ch] === 0) v.stream = PcmStream.create(sample, this.pitchSpeed(v), this.volumeOf(v), this.panOf(v));
        else { v.stream = PcmStream.create(sample, this.pitchSpeed(v), 0, this.panOf(v)); if (v.stream) this.applyStart(v, loops); }
        if (!v.stream) return;
        if (loops) v.stream.setLoops(-1);
        if (v.exclusive >= 0) {
            const prev = this.mono[ch][v.exclusive];
            if (prev && prev.releaseTime < 0) { this.held[ch][prev.note] = null; prev.releaseTime = 0; }
            this.mono[ch][v.exclusive] = v;
        }
        if (this.voices.length >= MidiSynth.MAX_VOICES) {
            const oldest = this.voices.find(o => !o.removed);
            if (oldest) { if (oldest.releaseTime < 0) this.held[oldest.channel][oldest.note] = null; oldest.releaseTime = 0; }
        }
        v.countdown = 0;
        this.voices.push(v);
        this.held[ch][key] = v;
    }

    /** Active voice count (diagnostics). */
    get voiceCount() { return this.voices.length; }
}
