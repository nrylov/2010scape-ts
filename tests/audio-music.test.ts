import { describe, expect, test } from 'bun:test';
import { MusicPlayer, MUSIC_ARCHIVE, JINGLE_ARCHIVE, type MusicSource } from '../src/audio/music.ts';
import { EffectsMixer, SoundType } from '../src/audio/effects.ts';
import { RawSound } from '../src/audio/pcm.ts';
import type { MidiSynth } from '../src/audio/synth.ts';
import { flatPatch, noteOff, noteOn, smf, squareSound, peak16 } from './audio-helpers.ts';

/** Track `group` plays one long note; jingles one short note. */
function source(log: string[] = []): MusicSource {
  return {
    async track(archive, group) {
      log.push(`track ${archive}:${group}`);
      const length = archive === JINGLE_ARCHIVE ? 960 : 9600;
      return { midi: smf([noteOn(0, 0, 60), noteOff(length, 0, 60)]), patches: new Map([[0, new Uint8Array(128).fill(1)]]) };
    },
    async loadPatches(synth: MidiSynth) { synth.patches.set(0, flatPatch(squareSound(), true)); return true; },
  };
}
const flush = () => new Promise<void>(r => setTimeout(r, 0));
async function run(p: MusicPlayer, cycles: number) { for (let i = 0; i < cycles; i++) { p.tick(); await flush(); } }

describe('MusicPlayer (cga.g / cp.a / ok.a / bh.a)', () => {
  test('Music packet: volume scales by the preference (J * v >> 8) and the track starts after loading', async () => {
    const log: string[] = []; const p = new MusicPlayer(source(log)); p.prefVolume = 127;
    p.playTrack(0, 255, 7);
    await run(p, 6);
    expect(log).toEqual([`track ${MUSIC_ARCHIVE}:7`]);
    expect(p.synth.playing).toBe(true);
    expect(p.synth.getVolume()).toBe((127 * 255) >> 8);
    expect(p.requested).toBe(7);
  });
  test('same track while it plays is ignored; a new track fades the old one out by volume/delay per cycle', async () => {
    const log: string[] = []; const p = new MusicPlayer(source(log)); p.prefVolume = 255;
    p.playTrack(0, 200, 1); await run(p, 6);
    const v0 = p.synth.getVolume();
    p.playTrack(0, 200, 1); await run(p, 3);
    expect(log.length).toBe(1);
    p.playTrack(10, 200, 2);          // delay 10 cycles: fade step = volume / 10
    p.tick();
    expect(p.synth.getVolume()).toBe(v0 - Math.trunc(v0 / 10));
    await run(p, 40);
    expect(log).toEqual([`track ${MUSIC_ARCHIVE}:1`, `track ${MUSIC_ARCHIVE}:2`]);
    expect(p.synth.playing).toBe(true);
  });
  test('track -1 stops immediately; volume 0 preference stops and restores the requested track later', async () => {
    const p = new MusicPlayer(source()); p.prefVolume = 255;
    p.playTrack(0, 255, 3); await run(p, 6); expect(p.synth.playing).toBe(true);
    p.setPrefVolume(0); await run(p, 3); expect(p.synth.playing).toBe(false);
    p.setPrefVolume(100); await run(p, 8); expect(p.synth.playing).toBe(true);   // 6019 from 0: requested track restarts
    expect(p.synth.getVolume()).toBe(100);
    p.playTrack(0, 255, -1); await run(p, 3); expect(p.synth.playing).toBe(false);
  });
  test('jingle interrupts the track on a fresh synth and the track resumes from where it was', async () => {
    const p = new MusicPlayer(source()); p.prefVolume = 255;
    p.playTrack(0, 255, 4); await run(p, 6);
    const music = p.synth;
    // advance the music: 3000 frames
    const buf = new Int32Array(6000); music.mix(buf, 0, 3000);
    p.playJingle(255, 9);
    await run(p, 6);
    expect(p.jingle).toBe(true);
    expect(p.synth).not.toBe(music);
    expect(p.synth.playing).toBe(true);
    // let the jingle finish
    const jb = new Int32Array(2 * 256);
    for (let i = 0; i < 200 && p.synth.playing; i++) p.synth.mix(jb, 0, 256);
    expect(p.synth.playing).toBe(false);
    await run(p, 10);
    expect(p.jingle).toBe(false);
    expect(p.synth).toBe(music);          // saved synth resumes, not restarted
    expect(music.playing).toBe(true);
  });
  test('a finished (non-looping) requested track is reported once (client packet 52)', async () => {
    const p = new MusicPlayer(source()); p.prefVolume = 255;
    const finished: number[] = []; p.onFinished = t => finished.push(t);
    p.playTrack(0, 255, 5); await run(p, 6);
    const buf = new Int32Array(2 * 256);
    for (let i = 0; i < 3000 && p.synth.playing; i++) { buf.fill(0); p.synth.mix(buf, 0, 256); }
    await run(p, 4);
    expect(finished).toEqual([5]);
    await run(p, 4);
    expect(finished).toEqual([5]);
  });
});

describe('EffectsMixer (wda.a)', () => {
  const sound = new RawSound(22050, new Int8Array(2000).fill(40), 0, 2000); // loop region = whole sample (repeat counts need one)
  const src = (delay = 0) => ({ effect: async () => ({ sound, delay }), vorbis: async () => sound });
  const cycle = async (m: EffectsMixer, n = 1) => { for (let i = 0; i < n; i++) { m.tick(); await flush(); } };
  test('volume is pref * packet volume >> 2 on a centred pan; repeat plays the sample again', async () => {
    const m = new EffectsMixer(src());
    expect(m.enqueue(SoundType.Synth, 5, 200, 256, 0, 2)).toBe(true);
    await cycle(m, 3);
    expect(m.active).toBe(1);
    const out = new Int32Array(8); m.mix(out, 1);
    expect(out[0]).toBe(40 * ((127 * 200) >> 2) * 4); expect(out[1]).toBe(out[0]);
    const tail = new Int32Array(2 * 4100); m.mix(tail, 4100);
    expect(m.active).toBe(0);                                   // two plays of 2000 samples have finished
    expect(tail[2 * 3998]).not.toBe(0);                         // second repetition was audible
  });
  test('effect volume 0 and sound id -1 are not queued; the queue holds at most 50', () => {
    const m = new EffectsMixer(src());
    m.effectsVolume = 0; expect(m.enqueue(SoundType.Synth, 1, 255, 256, 0, 1)).toBe(false);
    m.effectsVolume = 127; expect(m.enqueue(SoundType.Synth, -1, 255, 256, 0, 1)).toBe(false);
    for (let i = 0; i < 60; i++) m.enqueue(SoundType.Synth, 1, 255, 256, 100, 1);
    expect(m.pending).toBe(50);
  });
  test('delay counts client cycles and the trimmed start offset of the effect is added', async () => {
    const m = new EffectsMixer(src(3));
    m.enqueue(SoundType.Synth, 5, 255, 256, 2, 1);
    await cycle(m, 5);
    expect(m.active).toBe(0);                                   // 2 + 3 cycles of delay
    await cycle(m, 3);
    expect(m.active).toBe(1);
  });
  test('the voice channel uses its own preference', async () => {
    const m = new EffectsMixer(src()); m.voiceVolume = 0; m.effectsVolume = 127;
    expect(m.enqueue(SoundType.Voice, 5, 255, 256, 0, 1)).toBe(false);
    m.voiceVolume = 100; expect(m.enqueue(SoundType.Voice, 5, 255, 256, 0, 1)).toBe(true);
    await cycle(m, 3);
    const out = new Int32Array(4); m.mix(out, 1); expect(out[0]).toBe(40 * ((100 * 255) >> 2) * 4);
  });
  test('positional sounds fade with distance, use the area volume and drop out of range or on another plane', async () => {
    const m = new EffectsMixer(src()); m.areaVolume = 127; m.listener = { x: 10 * 512 + 256, y: 10 * 512 + 256, plane: 0 };
    m.enqueue(SoundType.Synth, 5, 255, 256, 0, 1, { x: 10, y: 10, plane: 0, range: 10 });
    m.enqueue(SoundType.Synth, 5, 255, 256, 0, 1, { x: 14, y: 10, plane: 0, range: 10 });
    m.enqueue(SoundType.Synth, 5, 255, 256, 0, 1, { x: 40, y: 10, plane: 0, range: 10 });
    m.enqueue(SoundType.Synth, 5, 255, 256, 0, 1, { x: 10, y: 10, plane: 1, range: 10 });
    await cycle(m, 4);
    expect(m.active).toBe(2);                                    // far and other-plane sounds produced no stream
    expect(m.pending).toBe(3);                                   // two playing entries + the other-plane one waiting; the far one was dropped
  });
});
