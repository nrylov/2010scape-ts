/**
 * WebAudio sink for the integer mixer. The context is created on the first user gesture (autoplay policy), PCM is
 * rendered in small chunks into a pool of reusable AudioBuffers and scheduled back to back with AudioBufferSourceNode
 * (no AudioWorklet, no ScriptProcessor, no SharedArrayBuffer: works in WebKit). Conversion mirrors eda.b: 24-bit clamp,
 * then `>> 8` to 16-bit. Page visibility suspends/resumes the context.
 */
import { SAMPLE_RATE } from "./synth";

const CHUNK = 1024;           // frames per buffer (46 ms)
const LOOKAHEAD = 0.18;       // seconds scheduled ahead
const POOL = 8;

export type Renderer = (out: Int32Array, frames: number) => boolean; // returns false when it produced nothing (silence)

export class AudioOutput {
    ctx: AudioContext | null = null;
    private analyser: AnalyserNode | null = null;
    private readonly mix = new Int32Array(CHUNK * 2);
    private readonly left = new Float32Array(CHUNK);
    private readonly right = new Float32Array(CHUNK);
    private readonly free: AudioBuffer[] = [];
    private inFlight = 0;
    private scheduledUntil = 0;
    private timer = 0;
    private tap = new Float32Array(256);
    /** Diagnostics: peak of the PCM handed to WebAudio (16-bit units), frames submitted, analyser peak. */
    /** Options > Audio > Stereo / Mono (ig.c.p, cs2 6017/6117): mono sends the average of both channels to both ears. */
    stereo = true;
    peak = 0; frames = 0; chunks = 0; underruns = 0; analyserPeak = 0; error = '';

    constructor(private readonly render: Renderer, private readonly doc: Document = document) {
        const unlock = () => this.unlock();
        for (const type of ['pointerdown', 'touchend', 'keydown', 'mousedown']) this.doc.addEventListener(type, unlock, { capture: true, passive: true });
        this.doc.addEventListener('visibilitychange', () => {
            const ctx = this.ctx; if (!ctx) return;
            if (this.doc.hidden) void ctx.suspend().catch(() => {}); else void ctx.resume().catch(() => {});
        });
    }

    get state(): string { return this.ctx?.state ?? 'none'; }
    get running(): boolean { return this.ctx?.state === 'running' && !this.doc.hidden; }

    /** Create/resume the context; call from a user gesture. */
    unlock() {
        try {
            if (!this.ctx) {
                const Ctx: typeof AudioContext = (window as any).AudioContext ?? (window as any).webkitAudioContext;
                if (!Ctx) { this.error = 'no AudioContext'; return; }
                this.ctx = new Ctx({ latencyHint: 'interactive' } as AudioContextOptions);
                this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 256;
                this.analyser.connect(this.ctx.destination);
                this.scheduledUntil = 0;
                this.timer = window.setInterval(() => this.pump(), 25);
            }
            if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
        } catch (e) { this.error = String(e); }
    }

    /** Render and schedule chunks until LOOKAHEAD seconds are queued. */
    pump() {
        const ctx = this.ctx;
        if (!ctx || ctx.state !== 'running' || this.doc.hidden) return;
        const now = ctx.currentTime;
        if (this.scheduledUntil < now) { if (this.scheduledUntil > 0 && this.inFlight > 0) this.underruns++; this.scheduledUntil = now + 0.02; }
        let guard = 0;
        while (this.scheduledUntil - now < LOOKAHEAD && this.inFlight < POOL && guard++ < 6) {
            this.mix.fill(0);
            if (!this.render(this.mix, CHUNK)) { this.scheduledUntil = Math.max(this.scheduledUntil, now + 0.02); this.sample(); return; }
            this.submit(ctx);
        }
        this.sample();
    }

    private submit(ctx: AudioContext) {
        const mix = this.mix, l = this.left, r = this.right;
        let peak = this.peak;
        for (let i = 0; i < CHUNK; i++) {
            let a = mix[i * 2], b = mix[i * 2 + 1];
            if (((a + 0x800000) & 0xFF000000) !== 0) a = 0x7FFFFF ^ (a >> 31);
            if (((b + 0x800000) & 0xFF000000) !== 0) b = 0x7FFFFF ^ (b >> 31);
            a >>= 8; b >>= 8;
            if (!this.stereo) a = b = (a + b) >> 1;
            const pa = a < 0 ? -a : a, pb = b < 0 ? -b : b;
            if (pa > peak) peak = pa; if (pb > peak) peak = pb;
            l[i] = a / 32768; r[i] = b / 32768;
        }
        this.peak = peak;
        let buffer = this.free.pop();
        if (!buffer) buffer = ctx.createBuffer(2, CHUNK, SAMPLE_RATE);
        buffer.copyToChannel(l, 0); buffer.copyToChannel(r, 1);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(this.analyser ?? ctx.destination);
        const at = Math.max(this.scheduledUntil, ctx.currentTime + 0.005);
        src.start(at);
        this.scheduledUntil = at + CHUNK / SAMPLE_RATE;
        this.inFlight++; this.frames += CHUNK; this.chunks++;
        src.onended = () => { this.inFlight--; src.disconnect(); this.free.push(buffer!); };
    }

    /** Peak of what the audio graph actually carries (AnalyserNode time-domain tap). */
    private sample() {
        const a = this.analyser; if (!a) return;
        a.getFloatTimeDomainData(this.tap);
        let p = 0; for (let i = 0; i < this.tap.length; i++) { const v = Math.abs(this.tap[i]); if (v > p) p = v; }
        if (p > this.analyserPeak) this.analyserPeak = p;
    }

    dispose() { if (this.timer) clearInterval(this.timer); void this.ctx?.close().catch(() => {}); this.ctx = null; }
}
