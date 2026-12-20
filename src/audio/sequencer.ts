/**
 * Standard-MIDI event reader of the 623 client (decompiled class `ns`, 623-clean-cfr). It walks every MTrk chunk in
 * tick order, tracks the tempo (microseconds per quarter note) and returns channel events packed as
 * `status | data1 << 8 | data2 << 16`; meta events return 1 (end of track), 2 (tempo) or 3 (other).
 */
const EXTRA = new Uint8Array(128);
for (let i = 0; i < 64; i++) EXTRA[i] = 2;
for (let i = 64; i < 96; i++) EXTRA[i] = 1;
for (let i = 96; i < 112; i++) EXTRA[i] = 2;
EXTRA[113] = 1; EXTRA[114] = 2; EXTRA[115] = 1;

export class Sequencer {
    /** Division (ticks per quarter note). */
    division = 0;
    /** Tempo, microseconds per quarter note. */
    private tempo = 500000;
    /** Time accumulated before the current tempo segment. */
    private base = 0;
    private data: Uint8Array | null = null;
    private pos = 0;
    private starts: number[] = [];
    /** Per-track next-event position (-1 finished) and current tick. */
    private next: number[] = [];
    ticks: number[] = [];
    private running: number[] = [];

    get loaded() { return this.data !== null; }
    get trackCount() { return this.next.length; }

    load(bytes: Uint8Array) {
        this.data = bytes; this.pos = 10;
        const n = this.u16(); this.division = this.u16(); this.tempo = 500000;
        this.starts = [];
        while (this.starts.length < n) {
            const type = this.i32(), len = this.i32();
            if (type === 0x4d54726b) this.starts.push(this.pos);
            this.pos += len;
        }
        this.base = 0;
        this.next = this.starts.slice(); this.ticks = new Array(n).fill(0); this.running = new Array(n).fill(0);
    }
    free() { this.data = null; this.starts = []; this.next = []; this.ticks = []; this.running = []; }

    private u8() { return this.data![this.pos++]; }
    private u16() { const d = this.data!, p = this.pos; this.pos += 2; return (d[p] << 8) | d[p + 1]; }
    private i32() { const d = this.data!, p = this.pos; this.pos += 4; return (d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]; }
    private u24() { const d = this.data!, p = this.pos; this.pos += 3; return (d[p] << 16) | (d[p + 1] << 8) | d[p + 2]; }
    private varLen() { let v = 0; for (;;) { const b = this.u8(); if (b & 128) v = (v | (b & 127)) << 7; else return v | b; } }

    /** ns.a(long): rewind every track; `time` becomes the time of tick 0. */
    restart(time: number) {
        this.base = time;
        for (let t = 0; t < this.next.length; t++) {
            this.ticks[t] = 0; this.running[t] = 0; this.pos = this.starts[t];
            this.readDelta(t); this.next[t] = this.pos;
        }
    }
    select(track: number) { this.pos = this.next[track]; }
    readDelta(track: number) { this.ticks[track] += this.varLen(); }
    store(track: number) { this.next[track] = this.pos; }
    finishTrack(track: number) { this.pos = -1; this.next[track] = -1; }
    get done() { return this.next.every(p => p < 0); }
    /** ns.e(): the unfinished track with the smallest tick (-1 if none). */
    earliest(): number {
        let best = -1, min = 2147483647;
        for (let t = 0; t < this.next.length; t++) if (this.next[t] >= 0 && this.ticks[t] < min) { best = t; min = this.ticks[t]; }
        return best;
    }
    /** ns.f(tick): time of a tick in tempo units (microseconds * division scale). */
    timeOf(tick: number) { return this.base + tick * this.tempo; }

    /** ns.d(track): read the event at the current position of `track`. */
    readEvent(track: number): number {
        const d = this.data!;
        let status = d[this.pos];
        if (status >= 128) { this.running[track] = status; this.pos++; } else status = this.running[track];
        if (status === 240 || status === 247) {
            const len = this.varLen();
            if (status === 247 && len > 0) {
                const n = d[this.pos];
                if ((n >= 241 && n <= 243) || n === 246 || n === 248 || (n >= 250 && n <= 252) || n === 254) { this.pos++; this.running[track] = n; return this.channelEvent(track, n); }
            }
            this.pos += len; return 0;
        }
        return this.channelEvent(track, status);
    }
    private channelEvent(track: number, status: number): number {
        if (status === 255) {
            const type = this.u8(), len = this.varLen();
            if (type === 47) { this.pos += len; return 1; }
            if (type === 81) {
                const t = this.u24(); const tick = this.ticks[track];
                this.base += tick * (this.tempo - t); this.tempo = t; this.pos += len - 3; return 2;
            }
            this.pos += len; return 3;
        }
        let ev = status; const extra = EXTRA[status - 128];
        if (extra >= 1) ev |= this.u8() << 8;
        if (extra >= 2) ev |= this.u8() << 16;
        return ev;
    }
}
