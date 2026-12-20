import { describe, expect, test } from 'bun:test';
import { PcmStream, RawSound, leftVolume, rightVolume } from '../src/audio/pcm.ts';
import { Sequencer } from '../src/audio/sequencer.ts';
import { MidiSynth } from '../src/audio/synth.ts';
import { collectPatches } from '../src/audio/bank.ts';
import { cc, flatPatch, noteOff, noteOn, peak16, program, render, smf, squareSound } from './audio-helpers.ts';

describe('PcmStream (pp)', () => {
  test('centre pan keeps full volume on both sides; hard pans follow the sqrt law', () => {
    expect(leftVolume(1000, 8192)).toBe(1000); expect(rightVolume(1000, 8192)).toBe(1000);
    expect(leftVolume(1000, 0)).toBe(1414); expect(rightVolume(1000, 0)).toBe(0);
    expect(leftVolume(1000, 16384)).toBe(0); expect(rightVolume(1000, 16384)).toBe(1414);
  });
  test('unity speed adds sample * volume * 4 (integer mixer scale)', () => {
    const s = PcmStream.create(new RawSound(22050, Int8Array.of(10, -20, 30), 0, 0), 256, 100, 8192)!;
    const out = new Int32Array(8); s.mix(out, 0, 3);
    expect(Array.from(out.slice(0, 6))).toEqual([4000, 4000, -8000, -8000, 12000, 12000]);
    expect(s.done).toBe(true); // ran off the end of a non-looping sample
  });
  test('half speed interpolates linearly', () => {
    const s = PcmStream.create(new RawSound(22050, Int8Array.of(0, 64, 0, 0), 0, 0), 128, 64, 8192)!;
    const out = new Int32Array(8); s.mix(out, 0, 3);
    expect(out[0]).toBe(0); expect(out[2]).toBe((32 * 256 * 64) >> 6); expect(out[4]).toBe(64 * 256);
  });
  test('endless loop wraps inside [start, end)', () => {
    const s = PcmStream.create(new RawSound(22050, Int8Array.of(1, 2, 3, 4), 1, 3), 256, 16, 8192)!;
    s.setLoops(-1);
    const out = new Int32Array(16); s.mix(out, 0, 8);
    expect(Array.from(out.filter((_, i) => i % 2 === 0))).toEqual([1, 2, 3, 2, 3, 2, 3, 2].map(v => v * 64));
    expect(s.done).toBe(false);
  });
  test('loop count plays the region count more times then runs to the end', () => {
    const s = PcmStream.create(new RawSound(22050, Int8Array.of(1, 2, 3, 4), 1, 3), 256, 16, 8192)!;
    s.setLoops(1);
    const out = new Int32Array(40); s.mix(out, 0, 10);
    expect(Array.from(out.filter((_, i) => i % 2 === 0).slice(0, 7))).toEqual([1, 2, 3, 2, 3, 4, 0].map(v => v * 64));
    expect(s.done).toBe(true);
  });
  test('fadeOut ramps to silence and removes the stream', () => {
    const s = PcmStream.create(new RawSound(22050, new Int8Array(1000).fill(50), 0, 0), 256, 400, 8192)!;
    s.fadeOut(100);
    const out = new Int32Array(400); s.mix(out, 0, 200);
    expect(out[0]).toBe(50 * 400 * 4);
    expect(Math.abs(out[2 * 150])).toBe(0);
    expect(s.done).toBe(true);
  });
  test('rampTo moves volume in equal steps and ends exactly on target', () => {
    const s = PcmStream.create(new RawSound(22050, new Int8Array(1000).fill(16), 0, 0), 256, 0, 8192)!;
    s.rampTo(10, 100, 8192);
    const out = new Int32Array(60); s.mix(out, 0, 30);
    expect(out[2 * 29]).toBe(16 * 100 * 4); expect(out[2 * 5]).toBeGreaterThan(0); expect(out[2 * 5]).toBeLessThan(16 * 100 * 4);
  });
});

describe('Sequencer (ns)', () => {
  test('reads events in tick order across tempo changes', () => {
    const seq = new Sequencer(); seq.load(smf([noteOn(0, 0, 60), noteOff(480, 0, 60), noteOn(960, 0, 62)]));
    expect(seq.division).toBe(480); expect(seq.trackCount).toBe(1);
    seq.select(0); seq.readDelta(0); seq.store(0);
    const got: number[] = [];
    seq.select(0); expect(seq.readEvent(0)).toBe(2); seq.readDelta(0); seq.store(0); // the tempo meta event
    for (let i = 0; i < 3; i++) {
      seq.select(0); const ev = seq.readEvent(0); got.push(ev & 0xF0, (ev >> 8) & 127, seq.ticks[0]); seq.readDelta(0); seq.store(0);
    }
    expect(got).toEqual([0x90, 60, 0, 0x80, 60, 480, 0x90, 62, 960]);
    seq.select(0); expect(seq.readEvent(0)).toBe(1);
  });
  test('time of a tick follows the tempo (500000 us per quarter)', () => {
    const seq = new Sequencer(); seq.load(smf([noteOn(0, 0, 60)], 500000, 480));
    expect(seq.timeOf(480)).toBe(480 * 500000);
  });
});

describe('MidiSynth (mt/hm/sw)', () => {
  const synthWith = (events: ReturnType<typeof noteOn>[], tempo = 500000) => {
    const s = new MidiSynth(); s.patches.set(0, flatPatch(squareSound(), true));
    s.setVolume(200); s.setChannelVolume(-1, 255);
    return { s, midi: smf(events, tempo) };
  };
  test('a note plays after its onset and the track ends silently', () => {
    const { s, midi } = synthWith([noteOn(480, 0, 60), noteOff(960, 0, 60)]);
    s.start(midi, false);
    const out = render((o, off, n) => s.mix(o, off, n), 22050 * 2);
    expect(peak16(out, 0, 10000)).toBe(0);                  // first beat (0.5 s) is silent
    expect(peak16(out, 11500, 22000)).toBeGreaterThan(200);  // note sounds
    expect(peak16(out, 40000, 44100)).toBe(0);              // released and stopped
    expect(s.playing).toBe(false);
  });
  test('note on at tick 0 starts within the first control block (10 ms)', () => {
    const { s, midi } = synthWith([noteOn(0, 0, 60), noteOff(960, 0, 60)]);
    s.start(midi, false);
    const out = render((o, off, n) => s.mix(o, off, n), 2000);
    expect(peak16(out, 0, 220)).toBeGreaterThan(0);
  });
  test('pitch: key 72 plays an octave above key 60 (zero crossings double)', () => {
    const crossings = (key: number) => {
      const { s, midi } = synthWith([noteOn(0, 0, key), noteOff(2000, 0, key)]);
      s.start(midi, false);
      const out = render((o, off, n) => s.mix(o, off, n), 11025);
      let c = 0; for (let i = 1; i < 11025; i++) if ((out[(i - 1) * 2] >= 0) !== (out[i * 2] >= 0)) c++;
      return c;
    };
    const lo = crossings(60), hi = crossings(72);
    expect(hi / lo).toBeGreaterThan(1.9); expect(hi / lo).toBeLessThan(2.1);
  });
  test('channel volume (CC7) scales the output and master volume 0 mutes', () => {
    const run = (events: ReturnType<typeof noteOn>[], master = 200) => {
      const { s, midi } = synthWith(events); s.setVolume(master); s.start(midi, false);
      return peak16(render((o, off, n) => s.mix(o, off, n), 8000), 2000, 8000);
    };
    const loud = run([noteOn(0, 0, 60), noteOff(4000, 0, 60)]);
    const quiet = run([cc(0, 0, 7, 40), noteOn(0, 0, 60), noteOff(4000, 0, 60)]);
    expect(quiet).toBeLessThan(loud / 2);
    expect(run([noteOn(0, 0, 60), noteOff(4000, 0, 60)], 0)).toBe(0);
  });
  test('program change selects a patch by bank + program; missing patches are silent', () => {
    const s = new MidiSynth(); s.patches.set(5, flatPatch(squareSound(), true)); s.setVolume(200);
    s.start(smf([program(0, 0, 5), noteOn(10, 0, 60), noteOff(4000, 0, 60), program(0, 1, 9), noteOn(10, 1, 60), noteOff(4000, 1, 60)]), false);
    const out = render((o, off, n) => s.mix(o, off, n), 6000);
    expect(peak16(out, 1000, 6000)).toBeGreaterThan(0);
    const s2 = new MidiSynth(); s2.patches.set(5, flatPatch(squareSound(), true)); s2.setVolume(200);
    s2.start(smf([program(0, 0, 9), noteOn(10, 0, 60), noteOff(4000, 0, 60)]), false);
    expect(peak16(render((o, off, n) => s2.mix(o, off, n), 6000))).toBe(0);
  });
  test('loop flag restarts the track; stop() frees all voices', () => {
    const { s, midi } = synthWith([noteOn(0, 0, 60), noteOff(240, 0, 60)]);
    s.start(midi, true);
    const out = render((o, off, n) => s.mix(o, off, n), 22050 * 3);
    expect(s.playing).toBe(true);
    expect(peak16(out, 22050 * 2, 22050 * 2 + 1000)).toBeGreaterThan(0);
    s.stop(); expect(s.playing).toBe(false);
    const after = render((o, off, n) => s.mix(o, off, n), 22050);
    expect(peak16(after, 5000)).toBe(0);                    // fade tail (10 ms) only
  });
  test('collectPatches lists the patch and the keys a track plays (sfa.b)', () => {
    const used = collectPatches(smf([program(0, 0, 5), noteOn(0, 0, 60), noteOn(0, 0, 64), noteOn(0, 9, 36), cc(0, 2, 0, 1), program(0, 2, 3), noteOn(0, 2, 40)]));
    expect([...used.keys()].sort((a, b) => a - b)).toEqual([5, 128, 16384 + 3]);
    expect(used.get(5)![60]).toBe(1); expect(used.get(5)![64]).toBe(1); expect(used.get(5)![61]).toBe(0);
    expect(used.get(128)![36]).toBe(1);
  });
});
