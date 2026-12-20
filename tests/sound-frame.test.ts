import { describe, expect, test } from 'bun:test';
import { decodeSeq } from '../src/render/actors/anim.ts';
import { resolveFrameSound } from '../src/audio/frameSound.ts';
import { AudioEngine } from '../src/audio/engine.ts';
import { EffectsMixer, SoundType } from '../src/audio/effects.ts';

/** Sequence definition bytes: op 1 (3 frames), op 13 sounds, op 18 vorbis flag, op 19 volume, op 20 rate range. */
function seqBytes(opts: { vorbis?: boolean } = {}): Uint8Array {
  const b: number[] = [];
  const u16 = (v: number) => b.push((v >> 8) & 255, v & 255);
  b.push(1); u16(3); for (let i = 0; i < 3; i++) u16(5); for (let i = 0; i < 3; i++) u16(i); for (let i = 0; i < 3; i++) u16(0);
  b.push(13); u16(3);
  b.push(0); // frame 0: none
  const pack = (id: number, repeat: number, range: number) => (id << 8) | (repeat << 5) | range;
  const p1 = pack(2500, 1, 8);
  b.push(3, (p1 >> 16) & 255, (p1 >> 8) & 255, p1 & 255); u16(2501); u16(2502); // frame 1: three ids, range 8
  const p2 = pack(700, 2, 0);
  b.push(1, (p2 >> 16) & 255, (p2 >> 8) & 255, p2 & 255); // frame 2: own sound only
  if (opts.vorbis) b.push(18);
  b.push(19, 2, 100); // frame 2 volume 100
  b.push(20, 1); u16(200); u16(300); // frame 1 rate 200..300
  b.push(0);
  return Uint8Array.from(b);
}

describe('sequence frame sounds (wt op 13/18/19/20)', () => {
  test('decodeSeq reads per-frame entries, volume and rate ranges', () => {
    const s = decodeSeq(1, seqBytes({ vorbis: true }));
    expect(s.sounds?.length).toBe(3);
    expect(s.sounds![0]).toBeNull();
    expect(s.sounds![1]).toEqual([(2500 << 8) | (1 << 5) | 8, 2501, 2502]);
    expect(s.sounds![2]).toEqual([(700 << 8) | (2 << 5)]);
    expect(s.soundVorbis).toBe(true);
    expect(s.soundVolume).toEqual([255, 255, 100]);
    expect(s.soundRateMin).toEqual([256, 200, 256]);
    expect(s.soundRateMax).toEqual([256, 300, 256]);
  });
  test('resolveFrameSound: packed id/repeat/range, random alternative, rate and volume', () => {
    const s = decodeSeq(1, seqBytes());
    expect(resolveFrameSound(s, 0)).toBeNull();
    expect(resolveFrameSound(s, 1, () => 0)).toEqual({ id: 2500, repeat: 1, range: 8, volume: 255, rate: 200, vorbis: false });
    expect(resolveFrameSound(s, 1, () => 0.5)!.id).toBe(2501); // floor(0.5 * 3) = 1
    expect(resolveFrameSound(s, 1, () => 0.99)).toMatchObject({ id: 2502, rate: 299 });
    expect(resolveFrameSound(s, 2)).toEqual({ id: 700, repeat: 2, range: 0, volume: 100, rate: 256, vorbis: false });
  });
  test('engine routing: range 0 only for the local player, positional otherwise, area volume 0 drops positional', () => {
    const mixer = new EffectsMixer({ effect: async () => null, vorbis: async () => null });
    const engine: any = { effects: mixer, volumes: { area: 127 } };
    const play = (frame: number, self: boolean) => AudioEngine.prototype.playFrameSound.call(engine, decodeSeq(1, seqBytes()), frame, { self, x: 3200, y: 3200, plane: 0 }, () => 0);
    expect(play(2, false)).toBe(false); // range 0, someone else
    expect(play(2, true)).toBe(true);
    expect(mixer.requests.at(-1)).toMatchObject({ source: 'frame', type: SoundType.Synth, id: 700, repeat: 2, volume: 100, range: 0 });
    expect(play(1, false)).toBe(true);
    expect(mixer.requests.at(-1)).toMatchObject({ id: 2500, volume: 255, range: 8, x: 3200, y: 3200, plane: 0 });
    expect(play(1, true)).toBe(true); // own positional entry: unpositioned
    expect(mixer.requests.at(-1)).toMatchObject({ range: 0, x: -1 });
    engine.volumes.area = 0;
    expect(play(1, false)).toBe(false);
    expect(play(0, true)).toBe(false);
  });
});
