/**
 * Music/jingle state machine of the 623 client: ok.a (packet 62), bh.a (packet 85), hk.a/pu.a/bv.a (request), cga.g
 * (fade-out), cp.a (load + start), wda.a (jingle end / "track finished"), 6019 setter. 623-clean-cfr.
 *
 * States (nd.F): 0 idle, 1 fading the current track out then stopping, 2 loading the requested track, 3 fading in
 * (never entered in 623: ei.m is always 0). `tick()` runs once per client cycle (20 ms).
 */
import { MidiSynth } from "./synth";
import type { Track } from "./bank";

export interface MusicSource {
    track(archive: number, group: number): Promise<Track | null>;
    loadPatches(synth: MidiSynth, track: Track): Promise<boolean>;
}
export const MUSIC_ARCHIVE = 6, JINGLE_ARCHIVE = 11;

interface Request { archive: number; group: number; loop: boolean; volume: number; resume: MidiSynth | null; startTime: number }

export class MusicPlayer {
    /** Current synth (pl.w); the line mixes only this one. */
    synth = new MidiSynth();
    /** Music volume preference (ig.c.J, 0..255). */
    prefVolume = 127;
    /** am.b: the requested track (-1 none). */
    requested = -1;
    /** pc.f: a jingle owns the line. */
    jingle = false;
    private state = 0;
    private fadeStep = 1;
    private target = 0;              // nl.q
    private req: Request | null = null; // rf.g/sj.m/ut.m
    private saved: MidiSynth | null = null; // kq.D
    private resumeSynth: MidiSynth | null = null; // kq.B
    private loading: { track: Track; ready: boolean } | null = null;
    private loadToken = 0;
    /** Called when a requested track ran out without anything playing (client packet 52 in game). */
    onFinished?: (track: number) => void;
    /** Diagnostics. */
    started = 0; lastStarted = -1; lastFailure = '';

    constructor(private readonly source: MusicSource) {}

    get busy() { return this.state !== 0 || this.synth.playing; }                 // ac.a(n)
    get stateId() { return this.state; }

    // ---- requests -----------------------------------------------------------------------------------------

    /** bv.a/pu.a/is.a: queue a track; the current one fades out `fadeStep` per cycle first. */
    private request(archive: number, group: number, volume: number, fadeStep: number, loop = false, startTime = 0) {
        this.req = { archive, group, loop, volume, resume: null, startTime };
        this.target = volume; this.fadeStep = fadeStep; this.state = 1; this.resumeSynth = null;
        this.loading = null; this.loadToken++;
    }
    /** jt.g: stop everything now. */
    private stopNow() {
        this.synth.stop(); this.req = null; this.state = 1; this.resumeSynth = null; this.loading = null; this.loadToken++;
    }
    /** rh.b(-1, step): fade out and stop. */
    fadeOut(step: number) { this.req = null; this.target = 0; this.state = 1; this.fadeStep = step; this.resumeSynth = null; this.loading = null; this.loadToken++; }

    /** ok.a(delay, volume, _, track): server Music packet. */
    playTrack(delay: number, volume: number, track: number) {
        volume = (this.prefVolume * volume) >> 8;
        if (track === -1 && !this.jingle) this.stopNow();
        else if (track !== -1 && !(this.requested === track && this.busy) && volume !== 0 && !this.jingle) {
            // hk.a: delay <= 0 replaces at once, otherwise the old track fades out over `delay` cycles
            if (delay <= 0) this.request(MUSIC_ARCHIVE, track, volume, 10000);
            else {
                const fade = Math.max(1, Math.trunc(this.synth.getVolume() / delay));
                this.request(MUSIC_ARCHIVE, track, volume, fade);
            }
        }
        if (this.requested !== track) this.saved = null;
        this.requested = track;
    }
    /** Login screen music (kv.a state change): is.a(false, archive 6, 2, 0, group, volume N). */
    playScreen(group: number, volume: number) {
        this.requested = group;
        if (volume === 0) this.fadeOut(2); else this.request(MUSIC_ARCHIVE, group, volume, 2);
    }
    /** bh.a(_, volume, _, id): server Jingle packet. */
    playJingle(volume: number, id: number) {
        volume = (this.prefVolume * volume) >> 8;
        if (volume === 0 || id === -1) return;
        if (!this.jingle && this.requested !== -1 && this.busy) {
            this.saved = this.synth;
            const next = new MidiSynth(this.synth); // mt(mt): shares the patch cache
            next.setChannelVolume(-1, 255);
            this.synth = next;
        }
        this.request(JINGLE_ARCHIVE, id, volume, 10000);
        this.synth.setChannelVolume(-1, 255);
        this.jingle = true;
    }
    /** 6019 setter (ot.java): changes of the music volume preference. */
    setPrefVolume(v: number) {
        v = Math.min(255, Math.max(0, v | 0));
        if (v !== this.prefVolume) {
            if (this.prefVolume === 0 && this.requested !== -1) { this.request(MUSIC_ARCHIVE, this.requested, v, 10000); this.jingle = false; }
            else if (v === 0) { this.stopNow(); this.jingle = false; }
            else if (this.state === 0) this.synth.setVolume(v); else this.target = v; // bw.a
            this.prefVolume = v;
        }
    }

    // ---- the cycle ------------------------------------------------------------------------------------------

    /** cga.g + cp.a + wda.a (music part): one client cycle. */
    tick() {
        if (this.state === 1) {
            const v = this.synth.getVolume();
            if (v > 0 && this.synth.playing) { this.synth.setVolume(Math.max(0, v - this.fadeStep)); return; }
            this.synth.stop(); this.synth.clearPatches();
            this.state = this.req ? 2 : 0;
        }
        if (this.state === 2) this.load();
        // wda.a: jingle over -> resume or restart the requested track; track ended -> report it
        if (this.jingle && !this.busy) {
            if (this.prefVolume !== 0 && this.requested !== -1) {
                if (this.saved) { this.request(MUSIC_ARCHIVE, this.requested, this.prefVolume, 10000); this.resumeSynth = this.saved; }
                else this.request(MUSIC_ARCHIVE, this.requested, this.prefVolume, 10000);
            }
            this.saved = null; this.jingle = false;
        } else if (!this.jingle && this.prefVolume !== 0 && this.requested !== -1 && !this.busy) {
            const t = this.requested; this.requested = -1;
            this.onFinished?.(t);
        }
    }

    private load() {
        const req = this.req;
        if (!req) { this.state = 0; return; }
        if (!this.loading) {
            const token = this.loadToken, target = this.resumeSynth ?? this.synth;
            this.loading = { track: undefined as unknown as Track, ready: false };
            const slot = this.loading;
            void (async () => {
                const track = await this.source.track(req.archive, req.group);
                if (token !== this.loadToken) return;
                if (!track) { this.lastFailure = `track ${req.archive}:${req.group} missing`; this.req = null; this.state = 0; this.loading = null; return; }
                slot.track = track;
                await this.source.loadPatches(target, track); // missing samples are skipped (the track plays what exists)
                if (token === this.loadToken) slot.ready = true;
            })().catch(e => { if (token === this.loadToken) { this.lastFailure = String(e); this.req = null; this.state = 0; this.loading = null; } });
            return;
        }
        if (!this.loading.ready) return;
        // start (cp.a success branch)
        const track = this.loading.track, resume = this.resumeSynth;
        if (resume) { this.synth = resume; }
        this.synth.setVolume(this.target);
        this.synth.setChannelVolume(-1, 255);
        if (!resume) { if (req.startTime > 0) this.synth.startAt(track.midi, req.loop, req.startTime); else this.synth.start(track.midi, req.loop); }
        this.state = 0; this.req = null; this.loading = null; this.resumeSynth = null;
        this.started++; this.lastStarted = req.group;
    }
}
