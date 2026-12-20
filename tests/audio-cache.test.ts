/** Loader tests against the real 623 cache (scratch server JS5 on 59310 / AUDIO_JS5_PORT); skipped when unreachable. */
import { describe, expect, test } from 'bun:test';
import { openCache } from './audio-cache.ts';
import { SoundBank, ARCHIVE_MUSIC } from '../src/audio/bank.ts';
import { MidiSynth } from '../src/audio/synth.ts';
import { MusicPatch } from '../src/audio/patch.ts';
import { peak16, render } from './audio-helpers.ts';

const cache = await openCache();
const t = cache ? test : test.skip;

describe('623 cache audio loaders', () => {
  t('synthesised effect 413 decodes to 100 ms at 22050 Hz (matches the original tu decoder, docs/protocol-623.md)', async () => {
    const fx = await new SoundBank(cache!).effect(413);
    expect(fx!.sound.data.length).toBe(2205); expect(fx!.sound.rate).toBe(22050);
  });
  t('Vorbis sample 413 decodes to 21,015 samples at 22050 Hz (matches the original uca decoder)', async () => {
    const v = await new SoundBank(cache!).vorbis(413);
    expect(v!.data.length).toBe(21015); expect(v!.rate).toBe(22050);
    expect(Math.max(...v!.data.map(Math.abs))).toBeGreaterThan(50);
  });
  t('every patch in archive 15 parses', async () => {
    const table = await cache!.table(15) as unknown as { groups: Map<number, unknown> };
    let n = 0;
    for (const id of table.groups.keys()) { new MusicPatch((await cache!.files(15, id)).get(0)!); n++; }
    expect(n).toBe(table.groups.size);
  }, 60000);
  t('the title track converts to MIDI, its patches/samples load and it renders audible PCM with a bounded voice count', async () => {
    const bank = new SoundBank(cache!);
    const group = await bank.groupByName(ARCHIVE_MUSIC, 'scape main');
    expect(group).toBeDefined();
    const track = (await bank.track(ARCHIVE_MUSIC, group!))!;
    expect(String.fromCharCode(...track.midi.slice(0, 4))).toBe('MThd');
    expect(track.patches.size).toBeGreaterThan(3);
    const synth = new MidiSynth();
    expect(await bank.loadPatches(synth, track)).toBe(true);
    synth.setVolume(127); synth.setChannelVolume(-1, 255); synth.start(track.midi, false);
    let maxVoices = 0;
    const out = render((o, off, n) => { synth.mix(o, off, n); maxVoices = Math.max(maxVoices, synth.voiceCount); }, 22050 * 8);
    expect(peak16(out)).toBeGreaterThan(1000); expect(peak16(out)).toBeLessThan(32768);
    expect(maxVoices).toBeLessThanOrEqual(MidiSynth.MAX_VOICES);
  }, 60000);
  t('jingles (archive 11) convert and play', async () => {
    const bank = new SoundBank(cache!);
    const track = (await bank.track(11, 0))!;
    expect(track).not.toBeNull();
    const synth = new MidiSynth();
    await bank.loadPatches(synth, track);
    synth.setVolume(127); synth.start(track.midi, false);
    expect(peak16(render((o, off, n) => synth.mix(o, off, n), 22050 * 4))).toBeGreaterThan(0);
  }, 60000);
});
