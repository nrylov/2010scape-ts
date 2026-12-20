import { describe, expect, test } from 'bun:test';
import { decodeJingle, decodeMusic, decodeSound } from '../src/audio/packets.ts';
import { ServerOp } from '../src/game/shared/protocol.ts';
import { Writer } from '../src/game/shared/binary.ts';

describe('server audio packets (623)', () => {
  test('Music 62: add8 delay, addLe16 track, sub8 volume', () => {
    const body = new Writer().add8(25).addLe16(1234).sub8(200).finish();
    expect(body.length).toBe(4);
    expect(decodeMusic(body)).toEqual({ delay: 25, track: 1234, volume: 200 });
  });
  test('Music 62: track 65535 means stop', () => {
    expect(decodeMusic(new Writer().add8(0).addLe16(65535).sub8(255).finish()).track).toBe(-1);
  });
  test('Jingle 85: le16 id, neg8 volume, u24 ignored', () => {
    const body = new Writer().le16(77).neg8(190).u8(0).u16(0).finish();
    expect(body.length).toBe(6);
    expect(decodeJingle(body)).toEqual({ id: 77, volume: 190 });
    expect(decodeJingle(new Writer().le16(65535).neg8(10).u8(0).u16(0).finish()).id).toBe(-1);
  });
  test('SoundEffect 92: id, repeat, delay, volume, rate', () => {
    const body = new Writer().u16(413).u8(2).u16(7).u8(180).u16(256).finish();
    expect(body.length).toBe(8);
    expect(decodeSound(ServerOp.SoundEffect, body)).toEqual({ vorbis: false, id: 413, repeat: 2, delay: 7, volume: 180, rate: 256 });
  });
  test('VorbisSound 37 has no rate (voice channel, 256)', () => {
    const body = new Writer().u16(9).u8(1).u16(0).u8(255).finish();
    expect(body.length).toBe(6);
    expect(decodeSound(ServerOp.VorbisSound, body)).toEqual({ vorbis: true, id: 9, repeat: 1, delay: 0, volume: 255, rate: 256 });
  });
});
