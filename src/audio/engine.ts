/**
 * The audio engine: music + jingles (MusicPlayer / MidiSynth), the effect queue (EffectsMixer), the WebAudio sink and the
 * server/CS2 entry points. One client cycle is 20 ms (setInterval); the PCM pump runs from the output.
 */
import { SoundBank, ARCHIVE_MUSIC, type AudioCache } from "./bank";
import { EffectsMixer, SoundType, type Positional } from "./effects";
import { AmbientSounds } from "./ambient";
import { MusicPlayer } from "./music";
import { AudioOutput } from "./output";
import { AUDIO_OPS, decodeJingle, decodeMusic, decodeSound } from "./packets";
import { frameSoundHook, resolveFrameSound, type FrameSoundActor, type SeqSoundDef } from "./frameSound";
import { ServerOp } from "../game/shared/protocol";

/** Original defaults (fp.java): everything 127. Ranges from ot.java setters 6018/6019/6020/6037/6038. */
export interface Volumes { effects: number; music: number; area: number; voice: number; login: number }
export const DEFAULT_VOLUMES: Readonly<Volumes> = { effects: 127, music: 127, area: 127, voice: 127, login: 127 };
const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v | 0));

/** kv.a(): the client plays the title music in game states 2..9 (title, login progress, lobby). */
export function isTitleMusicState(state: number): boolean { return state === 2 || (state >= 3 && state <= 9); }

export class AudioEngine {
    readonly bank: SoundBank;
    readonly music: MusicPlayer;
    readonly effects: EffectsMixer;
    /** Scenery and NPC ambience; the emitters come from src/audio/ambientScene.ts. */
    readonly ambient: AmbientSounds;
    readonly output: AudioOutput;
    readonly volumes: Volumes = { ...DEFAULT_VOLUMES };
    /** Client packet 52 hook: a requested track ran out (set by the game view). */
    onMusicFinished?: (track: number) => void;
    private cycleTimer = 0;
    private titleGroup: number | null | undefined;
    private titleActive = false;
    cycles = 0;
    /** Group of the title music ("scape main") once resolved; its end is not reported to the server. */
    get titleTrack(): number | null { return this.titleGroup ?? null; }

    constructor(cache: AudioCache, output?: AudioOutput) {
        this.bank = new SoundBank(cache);
        this.music = new MusicPlayer(this.bank);
        this.effects = new EffectsMixer(this.bank);
        this.ambient = new AmbientSounds((vorbis, id) => this.bank.ambient(vorbis, id));
        this.music.onFinished = t => this.onMusicFinished?.(t);
        this.output = output ?? new AudioOutput((out, frames) => this.render(out, frames));
        this.applyVolumes();
        this.cycleTimer = window.setInterval(() => this.cycle(), 20);
        frameSoundHook.sink = (seq, frame, actor) => this.playFrameSound(seq, frame, actor);
    }

    /** One client cycle: wda.a effect queue + music state machine. */
    cycle() { this.cycles++; this.effects.tick(); this.music.tick(); }

    /** One drawn frame of the ambient sounds (qs.a): listener in 1/512 tiles, client cycles since the last frame. Silent while no audio can be heard. */
    updateAmbient(x: number, y: number, plane: number, cycles: number) {
        if (this.output.running) this.ambient.update(x, y, plane, cycles, this.volumes.area); else this.ambient.silence();
    }

    /** Mix one chunk: music line + effects line (with the ambient sounds), summed (the client has two lines). */
    render(out: Int32Array, frames: number): boolean {
        const music = this.music.synth;
        const musicOn = music.playing || music.voiceCount > 0;
        const fxOn = this.effects.active > 0;
        const ambientOn = this.ambient.active > 0;
        if (!musicOn && !fxOn && !ambientOn) return false;
        if (musicOn) music.mix(out, 0, frames);
        if (fxOn) this.effects.mix(out, frames);
        if (ambientOn) this.ambient.mix(out, frames);
        return true;
    }

    private applyVolumes() {
        this.effects.effectsVolume = this.volumes.effects; this.effects.voiceVolume = this.volumes.voice; this.effects.areaVolume = this.volumes.area;
        this.music.prefVolume = this.volumes.music;
    }

    // ---- preferences (6018/6019/6020/6037/6038; getters 6118/6119/6120/6142/6143) ---------------------------------
    setEffectsVolume(v: number) { this.volumes.effects = this.effects.effectsVolume = clamp(v, 127); }
    setMusicVolume(v: number) { v = clamp(v, 255); this.volumes.music = v; this.music.setPrefVolume(v); }
    setAreaVolume(v: number) { this.volumes.area = this.effects.areaVolume = clamp(v, 127); }
    /** Stereo (true) or mono output (ig.c.p). */
    setStereo(on: boolean) { this.output.stereo = on; }
    setVoiceVolume(v: number) { this.volumes.voice = this.effects.voiceVolume = clamp(v, 127); }
    setLoginVolume(v: number) { this.volumes.login = clamp(v, 127); if (this.titleActive) void this.startTitle(); }

    // ---- title/lobby music (kv.a state change) -----------------------------------------------------------------
    setGameState(state: number) {
        const title = isTitleMusicState(state);
        if (title === this.titleActive) return;
        this.titleActive = title;
        if (title) void this.startTitle(); else this.music.fadeOut(2);
    }
    private async startTitle() {
        if (this.titleGroup === undefined) this.titleGroup = (await this.bank.groupByName(ARCHIVE_MUSIC, "scape main").catch(() => undefined)) ?? null;
        if (!this.titleActive || this.titleGroup === null) return;
        this.music.playScreen(this.titleGroup, this.volumes.login);
    }

    // ---- server packets ----------------------------------------------------------------------------------------
    handlePacket(op: number, body: Uint8Array): boolean {
        if (!AUDIO_OPS.has(op)) return false;
        try {
            if (op === ServerOp.Music) { const p = decodeMusic(body); this.music.playTrack(p.delay, p.volume, p.track); }
            else if (op === ServerOp.Jingle) { const p = decodeJingle(body); this.music.playJingle(p.volume, p.id); }
            else { const p = decodeSound(op, body); this.effects.origin = 'packet'; this.effects.enqueue(p.vorbis ? SoundType.Voice : SoundType.Synth, p.id, p.volume, p.rate, p.delay, p.repeat); }
        } catch (e) { console.warn('[audio] bad packet', op, e); }
        return true;
    }

    // ---- CS2 3200-3209 (ot.java) --------------------------------------------------------------------------------
    runScriptCommand(op: number, a: readonly number[]): boolean {
        this.effects.origin = 'script';
        try { return this.runScript(op, a); } finally { this.effects.origin = 'packet'; }
    }
    private runScript(op: number, a: readonly number[]): boolean {
        const synth = (id: number, volume: number, rate: number, delay: number, repeat: number) => this.effects.enqueue(SoundType.Synth, id, volume, rate, delay, repeat);
        const vorbis = (id: number, volume: number, rate: number, delay: number, repeat: number, voice: boolean) => this.effects.enqueue(voice ? SoundType.Voice : SoundType.Vorbis, id, volume, rate, delay, repeat);
        switch (op) {
            case 3200: synth(a[0], 255, 256, a[2], a[1]); return true;
            case 3201: this.music.playTrack(50, 255, a[0]); return true;
            case 3202: this.music.playJingle(255, a[0]); return true;
            case 3203: synth(a[0], a[3], 256, a[2], a[1]); return true;
            case 3204: this.music.playTrack(a[2], a[1], a[0]); return true;
            case 3205: this.music.playJingle(a[2], a[0]); return true;
            case 3206: vorbis(a[0], a[3], 256, a[2], a[1], false); return true;
            case 3207: vorbis(a[0], a[3], 256, a[2], a[1], true); return true;
            case 3208: synth(a[0], a[3], a[4], a[2], a[1]); return true;
            case 3209: vorbis(a[0], a[3], a[4], a[2], a[1], false); return true;
        }
        return false;
    }

    // ---- positional sounds (animation frame sounds, ambient loops) ---------------------------------------------
    /** lj.a: a positional effect at a world tile (range in tiles; the local player's own sounds are not positional). */
    playAt(type: SoundType, id: number, repeat: number, rate: number, at: Positional, follow?: () => { x: number; y: number; plane: number } | null) {
        return this.effects.enqueue(type, id, 255, rate, 0, repeat, at, follow);
    }
    /** lj.a: the sound of a sequence frame for an actor (see frameSound.ts). Returns whether a request was queued. */
    playFrameSound(seq: SeqSoundDef, frame: number, actor: FrameSoundActor, rnd: () => number = Math.random): boolean {
        const s = resolveFrameSound(seq, frame, rnd);
        if (!s) return false;
        const type = s.vorbis ? SoundType.Vorbis : SoundType.Synth;
        this.effects.origin = 'frame';
        try {
            if (s.range === 0) return actor.self ? this.effects.enqueue(type, s.id, s.volume, s.rate, 0, s.repeat) : false;
            if (this.volumes.area === 0) return false;
            if (actor.self) return this.effects.enqueue(type, s.id, 255, s.rate, 0, s.repeat);
            return this.effects.enqueue(type, s.id, 255, s.rate, 0, s.repeat, { x: actor.x, y: actor.y, plane: actor.plane, range: s.range });
        } finally { this.effects.origin = 'packet'; }
    }
    /** Local player's tile (centre) so positional sounds attenuate with distance. */
    setListener(tileX: number, tileY: number, plane: number) { this.effects.listener = { x: tileX * 512 + 256, y: tileY * 512 + 256, plane }; }

    /** Misc server packets with audio effects (src/game/handlers/misc.ts): 6 cut voices, 31 MIDI channel volume, 59 effect vorbis, 43/71 area sounds. */
    handleMisc(p: { kind: string; [k: string]: any }) {
        this.effects.origin = 'packet';
        switch (p.kind) {
            case 'stopVoiceSounds': this.effects.cutVoices(); break;
            case 'musicChannelVolume': this.music.synth.setChannelVolume(p.channel, p.volume); break;
            case 'sound59': this.effects.enqueue(SoundType.Vorbis, p.id, p.volume, p.rate, p.delay, p.repeat); break;
            case 'areaSound': this.effects.enqueue(p.vorbis ? SoundType.Vorbis : SoundType.Synth, p.id, p.volume, p.rate, p.delay, p.repeat, { x: p.x, y: p.y, plane: p.plane, range: p.radius }); break;
        }
    }

    /** Region/scene rebuild (kfa.a): pending sounds are discarded. */
    clearPending() { this.effects.clear(); }

    unlock() { this.output.unlock(); }

    stats() {
        const o = this.output;
        return {
            context: o.state, running: o.running, requested: this.music.requested, musicState: this.music.stateId, playing: this.music.synth.playing,
            voices: this.music.synth.voiceCount, musicStarted: this.music.started, lastTrack: this.music.lastStarted, jingle: this.music.jingle,
            pendingFx: this.effects.pending, activeFx: this.effects.active, fxStarted: this.effects.started,
            emitters: this.ambient.emitters.size, activeAmbient: this.ambient.active, ambientStarted: this.ambient.started,
            pcmPeak: o.peak, analyserPeak: o.analyserPeak, frames: o.frames, underruns: o.underruns, volumes: { ...this.volumes }, failure: this.music.lastFailure || o.error,
        };
    }
    dispose() { clearInterval(this.cycleTimer); if (frameSoundHook.sink) frameSoundHook.sink = undefined; this.output.dispose(); }
}
