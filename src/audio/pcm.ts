/**
 * 8-bit PCM voice stream and mixing primitives of the revision-623 client (decompiled classes `ep` = RawSound and
 * `pp` = RawPcmStream, local reference 623-clean-cfr). Sample positions are 8.8 fixed point, volumes are the client's
 * integers (left/right derived from a 0..16384 pan with the sqrt law of pp.b/pp.d), accumulation is 32-bit integer.
 * Interpolation is linear between neighbouring samples exactly as the client's interpolating mixers do
 * (`((a << 8) + (b - a) * frac) * volume >> 6`).
 */
export class RawSound {
    constructor(
        /** Sample rate of `data` (ep.l). */
        readonly rate: number,
        readonly data: Int8Array,
        /** Loop start / end in samples (ep.n / ep.o). */
        readonly loopStart: number,
        readonly loopEnd: number,
        /** Ping-pong (bidirectional) loop (ep.m). */
        readonly pingPong = false,
    ) {}
}

const FADING = -2147483648;

/** pp.b / pp.d: left/right volume from the mono volume and a 0..16384 pan (negative pan = mono volume on the left only). */
export function leftVolume(volume: number, pan: number): number {
    return pan < 0 ? volume : Math.floor(volume * Math.sqrt((16384 - pan) * 1.220703125e-4) + 0.5);
}
export function rightVolume(volume: number, pan: number): number {
    return pan < 0 ? -volume : Math.floor(volume * Math.sqrt(pan * 1.220703125e-4) + 0.5);
}

export class PcmStream {
    /** Set once the stream finished or was removed from its mixer (mi.c(true)). */
    done = false;
    /** Position, 8.8 fixed point (w). */
    pos = 0;
    /** Speed in 8.8 samples per output frame; negative plays backwards (z). */
    speed: number;
    private vol: number; private left = 0; private right = 0;               // p, q, x
    private dVol = 0; private dLeft = 0; private dRight = 0;                 // u, r, n
    private ramp = 0;                                                        // v
    private targetVol: number; private pan: number;                          // s, B
    /** Loop count: -1 endless, 0 none (A). */
    private loops = 0;
    private readonly loopStart: number; private readonly loopEnd: number;    // t, o (samples)
    private readonly pingPong: boolean;                                      // y
    private readonly data: Int8Array;
    readonly sound: RawSound;

    constructor(sound: RawSound, speed: number, volume: number, pan: number) {
        this.sound = sound; this.data = sound.data;
        this.loopStart = sound.loopStart; this.loopEnd = sound.loopEnd; this.pingPong = sound.pingPong;
        this.speed = speed; this.targetVol = volume; this.pan = pan; this.vol = volume;
        this.snap();
    }
    static create(sound: RawSound, speed: number, volume: number, pan: number): PcmStream | null {
        return sound.data.length === 0 ? null : new PcmStream(sound, speed, volume, pan);
    }

    private snap() { // pp.j
        this.vol = this.targetVol; this.left = leftVolume(this.targetVol, this.pan); this.right = rightVolume(this.targetVol, this.pan);
    }
    get absSpeed() { return this.speed < 0 ? -this.speed : this.speed; }                       // pp.e
    setSpeed(v: number) { this.speed = this.speed < 0 ? -v : v; }                              // pp.f(int)
    /** pp.g(int): clamp and set the position (8.8). */
    setPosition(p: number) { const max = this.data.length << 8; this.pos = p < -1 ? -1 : p > max ? max : p; }
    /** pp.h: loop count (-1 = endless). */
    setLoops(n: number) { this.loops = n; }
    reverse(reversed: boolean) { this.speed = (this.speed ^ (this.speed >> 31)) + (this.speed >>> 31); if (reversed) this.speed = -this.speed; } // pp.a(boolean)
    get ramping() { return this.ramp !== 0; }                                                  // pp.f()
    get volume() { return this.targetVol === FADING ? 0 : this.targetVol; }                    // pp.h()
    get panning() { return this.pan < 0 ? -1 : this.pan; }                                     // pp.i()
    /** pp.l: the position left the sample. */
    get ended() { return this.pos < 0 || this.pos >= this.data.length << 8; }
    /** pp.d: audible. */
    get audible() { return !(this.targetVol === 0 && this.ramp === 0); }
    /** pp.j(int)/pp.e(int)/pp.a(int,int): immediate volume / pan changes. */
    setVolumeNow(vol: number) { this.targetVol = vol << 6; this.ramp = 0; this.snap(); }
    setPanNow(pan: number) { this.pan = pan; this.ramp = 0; this.snap(); }
    /** pp.b(len, vol, pan): ramp to a new volume and pan over `len` frames. */
    rampTo(len: number, vol: number, pan: number) {
        if (len === 0) { this.targetVol = vol; this.pan = pan; this.ramp = 0; this.snap(); return; }
        const nl = leftVolume(vol, pan), nr = rightVolume(vol, pan);
        if (this.left === nl && this.right === nr) { this.ramp = 0; return; }
        let m = vol - this.vol; if (this.vol - vol > m) m = this.vol - vol;
        if (nl - this.left > m) m = nl - this.left; if (this.left - nl > m) m = this.left - nl;
        if (nr - this.right > m) m = nr - this.right; if (this.right - nr > m) m = this.right - nr;
        if (len > m) len = m;
        this.ramp = len; this.targetVol = vol; this.pan = pan;
        this.dVol = ((vol - this.vol) / len) | 0; this.dLeft = ((nl - this.left) / len) | 0; this.dRight = ((nr - this.right) / len) | 0;
    }
    /** pp.b(int): fade to silence over `len` frames and remove the stream. */
    fadeOut(len: number) {
        if (len === 0) { this.targetVol = 0; this.ramp = 0; this.snap(); this.done = true; return; }
        if (this.left === 0 && this.right === 0) { this.ramp = 0; this.targetVol = 0; this.vol = 0; this.done = true; return; }
        let m = -this.vol; if (this.vol > m) m = this.vol;
        if (-this.left > m) m = -this.left; if (this.left > m) m = this.left;
        if (-this.right > m) m = -this.right; if (this.right > m) m = this.right;
        if (len > m) len = m;
        this.ramp = len; this.targetVol = FADING;
        this.dVol = (-this.vol / len) | 0; this.dLeft = (-this.left / len) | 0; this.dRight = (-this.right / len) | 0;
    }
    /** pp.g(): complete the ramp at once. */
    private finishRamp() { if (this.ramp !== 0) { if (this.targetVol === FADING) this.targetVol = 0; this.ramp = 0; this.snap(); } }
    /** pp.k(): after a ramp, close the rounding gap or finish a fade. Returns true if the stream was removed. */
    private afterRamp(): boolean {
        let tv = this.targetVol, tl: number, tr: number;
        if (tv === FADING) { tv = 0; tl = 0; tr = 0; } else { tl = leftVolume(tv, this.pan); tr = rightVolume(tv, this.pan); }
        if (this.vol !== tv || this.left !== tl || this.right !== tr) {
            let r = 0;
            if (this.vol < tv) { this.dVol = 1; r = tv - this.vol; } else if (this.vol > tv) { this.dVol = -1; r = this.vol - tv; } else this.dVol = 0;
            if (this.left < tl) { this.dLeft = 1; if (r === 0 || r > tl - this.left) r = tl - this.left; } else if (this.left > tl) { this.dLeft = -1; if (r === 0 || r > this.left - tl) r = this.left - tl; } else this.dLeft = 0;
            if (this.right < tr) { this.dRight = 1; if (r === 0 || r > tr - this.right) r = tr - this.right; } else if (this.right > tr) { this.dRight = -1; if (r === 0 || r > this.right - tr) r = this.right - tr; } else this.dRight = 0;
            this.ramp = r; return false;
        }
        if (this.targetVol === FADING) { this.targetVol = 0; this.vol = 0; this.left = 0; this.right = 0; this.done = true; return true; }
        this.snap(); return false;
    }

    /**
     * pp.a(int n2): advance `frames` output frames without producing audio (position, ramps, loops). Used when a voice is
     * released or the sequencer skips. Position handling mirrors the client's loop/end rules.
     */
    skip(frames: number) {
        if (this.ramp > 0) {
            if (frames >= this.ramp) {
                if (this.targetVol === FADING) { this.targetVol = 0; this.vol = 0; this.left = 0; this.right = 0; this.done = true; frames = this.ramp; }
                this.ramp = 0; this.snap();
            } else { this.vol += this.dVol * frames; this.left += this.dLeft * frames; this.right += this.dRight * frames; this.ramp -= frames; }
        }
        this.advance(frames);
    }

    /** Position/loop update for `frames` frames of travel (the tail of pp.a(int)). */
    private advance(frames: number) {
        const ls = this.loopStart << 8, le = this.loopEnd << 8, total = this.data.length << 8, len = le - ls;
        if (len <= 0) this.loops = 0;
        if (this.pos < 0) { if (this.speed <= 0) { this.finishNow(); return; } this.pos = 0; }
        if (this.pos >= total) { if (this.speed >= 0) { this.finishNow(); return; } this.pos = total - 1; }
        this.pos += this.speed * frames;
        if (this.loops < 0) {
            if (this.pingPong) {
                if (this.speed < 0) { if (this.pos >= ls) return; this.pos = ls + ls - 1 - this.pos; this.speed = -this.speed; }
                for (;;) {
                    if (this.pos < le) return;
                    this.pos = le + le - 1 - this.pos; this.speed = -this.speed;
                    if (this.pos >= ls) return;
                    this.pos = ls + ls - 1 - this.pos; this.speed = -this.speed;
                }
            }
            if (this.speed < 0) { if (this.pos >= ls) return; this.pos = le - 1 - ((le - 1 - this.pos) % len); return; }
            if (this.pos < le) return;
            this.pos = ls + ((this.pos - ls) % len); return;
        }
        if (this.loops > 0) {
            if (this.pingPong) {
                if (this.speed < 0) {
                    if (this.pos >= ls) return;
                    this.pos = ls + ls - 1 - this.pos; this.speed = -this.speed;
                    if (--this.loops === 0) { this.endCheck(total); return; }
                }
                do {
                    if (this.pos < le) return;
                    this.pos = le + le - 1 - this.pos; this.speed = -this.speed;
                    if (--this.loops === 0) break;
                    if (this.pos >= ls) return;
                    this.pos = ls + ls - 1 - this.pos; this.speed = -this.speed;
                } while (--this.loops !== 0);
            } else if (this.speed < 0) {
                if (this.pos >= ls) return;
                const k = ((le - 1 - this.pos) / len) | 0;
                if (k < this.loops) { this.pos += len * k; this.loops -= k; return; }
                this.pos += len * this.loops; this.loops = 0;
            } else {
                if (this.pos < le) return;
                const k = ((this.pos - ls) / len) | 0;
                if (k < this.loops) { this.pos -= len * k; this.loops -= k; return; }
                this.pos -= len * this.loops; this.loops = 0;
            }
        }
        this.endCheck(total);
    }
    private endCheck(total: number) {
        if (this.speed < 0) { if (this.pos >= 0) return; this.pos = -1; this.finishNow(); }
        else { if (this.pos < total) return; this.pos = total; this.finishNow(); }
    }
    private finishNow() { this.finishRamp(); this.done = true; }

    /**
     * pp.a(int[],int,int): add `frames` stereo frames at `off` (frame index) of the interleaved 32-bit mix buffer.
     */
    mix(out: Int32Array, off: number, frames: number) {
        const data = this.data, dlen = data.length;
        const ls = this.loopStart, le = this.loopEnd;
        let o = off * 2;
        for (let f = 0; f < frames; f++) {
            if (this.done) return;
            const p = this.pos;
            if (p < 0 || p >= dlen << 8) { this.advance(1); if (this.done) return; continue; }
            const idx = p >> 8, frac = p & 255;
            let value: number;
            if (frac === 0) value = data[idx] << 8;
            else {
                const a = data[idx];
                let b: number;
                const ni = idx + 1;
                if (this.loops !== 0 && ni >= le && this.speed > 0) b = data[ls];
                else b = ni < dlen ? data[ni] : 0;
                value = (a << 8) + (b - a) * frac;
            }
            out[o] += (value * this.left) >> 6;
            out[o + 1] += (value * this.right) >> 6;
            o += 2;
            if (this.ramp > 0) {
                this.vol += this.dVol; this.left += this.dLeft; this.right += this.dRight;
                if (--this.ramp === 0 && this.afterRamp()) return;
            }
            this.advance(1);
        }
    }
}
