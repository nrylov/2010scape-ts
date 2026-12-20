/** Builders for synthetic MIDI / patch / sound fixtures used by the audio unit tests (no cache needed). */
import { LoadedPatch } from '../src/audio/synth.ts';
import { MusicPatch } from '../src/audio/patch.ts';
import { MusicPatchNode2 } from '../src/audio/patchNode.ts';
import { RawSound } from '../src/audio/pcm.ts';

export type Ev = { tick: number; bytes: number[] };
const vlq = (v: number) => { const out = [v & 127]; while ((v >>= 7) > 0) out.unshift((v & 127) | 128); return out; };

/** Standard MIDI file, format 1, one track, division 480; tempo in microseconds per quarter. */
export function smf(events: Ev[], tempo = 500000, division = 480): Uint8Array {
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  const body: number[] = [0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255];
  let last = 0;
  for (const e of sorted) { body.push(...vlq(e.tick - last), ...e.bytes); last = e.tick; }
  body.push(0, 0xff, 0x2f, 0);
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 1, 0, 1, division >> 8, division & 255, 0x4d, 0x54, 0x72, 0x6b, ...u32(body.length), ...body]);
}
export const noteOn = (tick: number, ch: number, key: number, vel = 100): Ev => ({ tick, bytes: [0x90 | ch, key, vel] });
export const noteOff = (tick: number, ch: number, key: number): Ev => ({ tick, bytes: [0x80 | ch, key, 64] });
export const program = (tick: number, ch: number, p: number): Ev => ({ tick, bytes: [0xc0 | ch, p] });
export const cc = (tick: number, ch: number, c: number, v: number): Ev => ({ tick, bytes: [0xb0 | ch, c, v] });

/** A patch whose every key plays `sound` with a flat (non-enveloped) node. */
export function flatPatch(sound: RawSound, loop = false): LoadedPatch {
  const p = Object.create(MusicPatch.prototype) as MusicPatch;
  const node = new MusicPatchNode2();
  node.releaseEnvelope = Uint8Array.of(0, 64, 5, 0); // fade 64 -> 0 over (5 << 8) release units (100 ms at the default rate)
  p.pitchOffsets = new Int16Array(128).fill(loop ? (60 * 256) | -32768 : 60 * 256); // sample recorded at middle C; bit 15 = endless loop
  p.volumes = new Int8Array(128).fill(64); p.pans = new Uint8Array(128).fill(64);
  p.envelopes = new Array(128).fill(node); p.exclusiveClasses = new Int16Array(128).fill(-1);
  p.sampleIds = new Int32Array(128).fill(1); p.globalVolume = 64; p.rawSounds = new Array(128).fill(null);
  const lp = new LoadedPatch(p);
  for (let k = 0; k < 128; k++) lp.samples[k] = sound;
  return lp;
}
/** One cycle of a square wave at `rate`, looped. */
export function squareSound(rate = 22050, period = 100, amp = 100): RawSound {
  const d = new Int8Array(period * 8);
  for (let i = 0; i < d.length; i++) d[i] = (i % period) < period / 2 ? amp : -amp;
  return new RawSound(rate, d, 0, d.length);
}
export function render(mix: (out: Int32Array, off: number, n: number) => void, frames: number): Int32Array {
  const out = new Int32Array(frames * 2);
  for (let f = 0; f < frames; f += 256) mix(out, f, Math.min(256, frames - f));
  return out;
}
export const peak16 = (out: Int32Array, from = 0, to = out.length / 2) => { let p = 0; for (let i = from * 2; i < to * 2; i++) p = Math.max(p, Math.abs(out[i] >> 8)); return p; };
