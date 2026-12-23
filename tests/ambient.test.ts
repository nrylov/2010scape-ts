/** Ambient sounds: definition fields, distance / volume rules, start and stop, scene bookkeeping (client qn / cc.a / kga.a / qs.a). */
import { describe, expect, test } from 'bun:test';
import { AmbientSounds, Gait, npcHasSound, npcSoundFor, randomRate } from '../src/audio/ambient.ts';
import { AmbientScene } from '../src/audio/ambientScene.ts';
import { SoundBank } from '../src/audio/bank.ts';
import { AudioEngine } from '../src/audio/engine.ts';
import { EffectsMixer } from '../src/audio/effects.ts';
import { RawSound } from '../src/audio/pcm.ts';
import { decodeNpcType } from '../src/defs/npc.ts';
import { decodeLocType, type LocSound, type LocType, type Placement } from '../src/scene/defs.ts';
import { gaitOf, NO_BAS } from '../src/render/actors/motion.ts';
import { openCache } from './audio-cache.ts';
import { peak16, render, squareSound } from './audio-helpers.ts';

const LOC: LocSound = { loop: 10, range: 5, random: null, minDelay: 0, maxDelay: 0, volume: 255, loopVorbis: false, randomVorbis: false, rateMin: 256, rateMax: 256 };
const sound = squareSound();
const system = (rnd: () => number = () => 0) => { const asked: string[] = []; const a = new AmbientSounds((v, id) => { asked.push(`${v ? 'v' : 's'}${id}`); return sound; }, rnd); return { a, asked }; };
/** Listener of a one-tile player standing on a tile: its centre plus half its size. */
const at = (tile: number) => tile * 512 + 512;
const hear = (a: AmbientSounds, x: number, y: number, o: { plane?: number; cycles?: number; area?: number } = {}) => a.update(at(x), at(y), o.plane ?? 0, o.cycles ?? 1, o.area ?? 127);
const level = (a: AmbientSounds) => peak16(render((o, _off, n) => a.mix(o, n), 512).slice());

describe('definition fields', () => {
  test('loc opcodes 78, 79, 104, 168, 169, 173', () => {
    const t = decodeLocType(1, Uint8Array.of(78, 1, 2, 7, 104, 90, 168, 173, 0, 200, 1, 44, 0));
    expect(t.sound).toEqual({ ...LOC, loop: 258, range: 7, volume: 90, loopVorbis: true, rateMin: 200, rateMax: 300 });
    const r = decodeLocType(1, Uint8Array.of(79, 0, 50, 0, 250, 9, 2, 0, 3, 1, 0, 169, 0));
    expect(r.sound).toEqual({ ...LOC, loop: -1, range: 9, random: [3, 256], minDelay: 50, maxDelay: 250, randomVorbis: true });
    expect(decodeLocType(1, Uint8Array.of(104, 90, 0)).sound).toBeNull();
  });
  test('NPC opcodes 134, 140, 162, 164 and the sound per gait', () => {
    const t = decodeNpcType(1, Uint8Array.of(134, 0, 1, 0, 2, 0, 3, 255, 255, 6, 140, 80, 162, 164, 0, 100, 1, 0, 0));
    expect([Gait.Stand, Gait.Crawl, Gait.Walk, Gait.Run].map(g => npcSoundFor(t, g))).toEqual([1, 2, 3, -1]);
    expect([t.soundRange, t.soundVolume, t.flag162, t.soundRate]).toEqual([6, 80, true, [100, 256]]);
    expect(npcHasSound(t)).toBe(true);
    expect(npcHasSound({ sounds: [-1, 4, -1, -1] })).toBe(false); // rb.a(98) does not look at the crawl sound
    expect(decodeNpcType(1, Uint8Array.of(0)).soundVolume).toBe(255);
  });
  test('gait of a render sequence', () => {
    const b = { ...NO_BAS, idle: 1, walk: 2, walkBack: 3, run: 4, runLeft: 5, crawl: 6, crawlRight: 7, standCw: 8 };
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(s => gaitOf(b, s, s === 1))).toEqual([Gait.Stand, Gait.Walk, Gait.Walk, Gait.Run, Gait.Run, Gait.Crawl, Gait.Crawl, Gait.Walk]);
    expect(gaitOf(NO_BAS, -1, false)).toBe(Gait.Stand);
  });
});

describe('distance and volume (kga.a)', () => {
  test('full volume at the loc, linear fall-off, silent beyond the range', () => {
    const { a } = system(); a.addLoc(100, 100, 1, 1, 0, LOC);
    const levels = [100, 102, 104, 105].map(x => { hear(a, x, 100); return level(a); });
    expect(levels[0]).toBeGreaterThan(0);
    for (let i = 1; i < levels.length; i++) expect(levels[i]).toBeLessThan(levels[i - 1]);
    // 102: 2 tiles from the rectangle less half a tile -> (2560 - 512 * 1.5 + ...) / 2560 of the volume
    const d = at(102) - 101 * 512 - 256; expect(levels[1] / levels[0]).toBeCloseTo((2560 - d) / 2560, 1);
    hear(a, 107, 100); expect(a.active).toBe(0);
    hear(a, 104, 104); expect(a.active).toBe(0); // the axes add up
  });
  test('the whole footprint counts, other planes and area volume 0 are silent', () => {
    const { a, asked } = system(); a.addLoc(100, 100, 6, 1, 0, LOC);
    hear(a, 105, 100); const inside = level(a); hear(a, 100, 100); expect(level(a)).toBe(inside);
    hear(a, 100, 100, { plane: 1 }); expect(a.active).toBe(0);
    asked.length = 0; hear(a, 100, 100, { area: 0 }); expect([a.active, asked.length]).toEqual([0, 0]); // nothing is loaded either
    hear(a, 100, 100, { area: 64 }); expect(level(a) / inside).toBeCloseTo(0.5, 1);
  });
  test('loops keep playing; leaving and returning starts again', () => {
    const { a } = system(); a.addLoc(100, 100, 1, 1, 0, LOC);
    hear(a, 100, 100); render((o, _f, n) => a.mix(o, n), 22050); hear(a, 100, 100);
    expect([a.active, a.started]).toEqual([1, 1]);
    hear(a, 200, 100); hear(a, 100, 100); expect([a.active, a.started]).toEqual([1, 2]);
  });
  test('random sounds: one at a time, after a pause that only runs in range', () => {
    const { a, asked } = system(() => 0.5); a.addLoc(100, 100, 1, 1, 0, { ...LOC, loop: -1, random: [7, 8, 9], minDelay: 100, maxDelay: 200 });
    hear(a, 100, 100, { cycles: 149 }); hear(a, 300, 100, { cycles: 999 }); expect(a.started).toBe(0);
    hear(a, 100, 100); expect([a.started, asked.join()]).toEqual([1, 's8']);
    hear(a, 100, 100, { cycles: 999 }); expect(a.started).toBe(1); // still playing: the timer waits
    render((o, _f, n) => a.mix(o, n), 4096); expect(a.active).toBe(0);
    hear(a, 100, 100, { cycles: 999 }); hear(a, 100, 100, { cycles: 149 }); expect(a.started).toBe(1);
    hear(a, 100, 100); expect(a.started).toBe(2);
  });
  test('a sample that is still loading starts later; the stream count is bounded', () => {
    let ready = false; const a = new AmbientSounds(() => (ready ? sound : undefined));
    for (let i = 0; i < 80; i++) a.addLoc(100, 100, 1, 1, 0, LOC);
    hear(a, 100, 100); expect(a.active).toBe(0);
    ready = true; hear(a, 100, 100); expect(a.active).toBe(AmbientSounds.MAX_STREAMS);
    a.clear(); expect([a.active, a.emitters.size]).toEqual([0, 0]);
  });
  test('random rate lies between its limits (paa.a)', () => { expect([0, 0.5, 1].map(r => randomRate(128, 512, () => r))).toEqual([128, 256, 512]); });
});

describe('scene bookkeeping', () => {
  const type = (id: number, o: Partial<LocType>) => ({ id, sizeX: 1, sizeY: 1, transforms: null, sound: null, ...o }) as LocType;
  function scene() {
    const { a, asked } = system(), types = new Map<number, LocType>(), squares = new Map<string, Placement[]>(), state = { form: 0, gait: Gait.Stand as Gait, listener: [0, 0], cycles: 0 };
    types.set(1, type(1, { sound: LOC, sizeX: 3 })); types.set(2, type(2, {})); types.set(3, type(3, { transforms: [1, 2, -1] }));
    const world = { x: 3200, y: 3200, plane: 0, npcs: new Map<number, any>() };
    const npc = decodeNpcType(5, Uint8Array.of(134, 0, 21, 0, 22, 0, 23, 0, 24, 5, 0));
    const engine = { ambient: a, updateAmbient(x: number, y: number, p: number, c: number) { state.listener = [x, y]; state.cycles = c; a.update(x, y, p, c, 127); } };
    const s = new AmbientScene(engine, {
      effectivePlacements: async (x, y) => squares.get(`${x},${y}`) ?? [], locType: async id => types.get(id), resolveLoc: async id => types.get(id)?.transforms ? types.get(types.get(id)!.transforms![state.form]) : types.get(id),
    }, { resolveNpcType: async () => ({ type: npc, multi: false }), soundPose: (id, o) => { const n = id === 'self' ? world : world.npcs.get(Number(String(id).slice(1))); o.r = n.x * 512 + 256; o.s = n.y * 512 + 256; o.size = 256; o.gait = id === 'self' ? Gait.Stand : state.gait; return true; } }, world);
    return { a, asked, s, squares, state, world };
  }
  const put = (id: number, x: number, rotation = 0): Placement => ({ id, x, y: 3200, plane: 0, shape: 10, rotation });
  const settle = () => new Promise(r => setTimeout(r, 5));

  test('locs: load, change, unload; unchanged ones keep playing; rotation turns the footprint', async () => {
    const { a, s, squares } = scene(); squares.set('50,50', [put(1, 3200), put(2, 3201), put(1, 3204, 1)]);
    await s.refreshSquare(50, 50); expect(a.emitters.size).toBe(2);
    expect([...a.emitters].map(e => [(e.x1 - e.x0) >> 9, (e.y1 - e.y0) >> 9])).toEqual([[3, 1], [1, 3]]);
    s.frame(1000); expect(a.started).toBe(2);
    squares.set('50,50', [put(1, 3200)]); s.changed(3204, 3200); s.frame(1020); await settle(); s.frame(1040);
    expect([a.emitters.size, a.active, a.started]).toEqual([1, 1, 2]);
    s.removeSquare(50, 50); s.frame(1060); expect([a.emitters.size, a.active]).toEqual([0, 0]);
    s.changed(3204, 3200); s.frame(1080); await settle(); expect(a.emitters.size).toBe(0); // not a loaded square
  });
  test('a square unloaded while its locs load adds nothing', async () => {
    const { a, s, squares } = scene(); squares.set('50,50', [put(1, 3200)]);
    const p = s.refreshSquare(50, 50); s.removeSquare(50, 50); await p; expect(a.emitters.size).toBe(0);
  });
  test('multi-state locs follow their variable', async () => {
    const { a, s, squares, state } = scene(); squares.set('50,50', [put(3, 3200)]); state.form = 1;
    await s.refreshSquare(50, 50); s.frame(1000); expect([a.emitters.size, a.active]).toEqual([1, 0]);
    state.form = 0; s.varChanged(); s.frame(1020); await settle(); s.frame(1040); expect(a.active).toBe(1);
    state.form = 2; s.varChanged(); s.frame(1060); await settle(); s.frame(1080); expect(a.active).toBe(0);
  });
  test('NPCs: sound per gait, moves with the NPC, stops when it is gone', async () => {
    const { a, asked, s, world, state } = scene(); world.npcs.set(4, { index: 4, id: 5, x: 3202, y: 3200, plane: 0 });
    s.frame(1000); await settle(); s.frame(1020); expect([a.active, asked.at(-1)]).toEqual([1, 's21']);
    state.gait = Gait.Walk; s.frame(1040); expect([a.active, asked.at(-1)]).toEqual([1, 's23']);
    world.npcs.get(4).x = 3230; s.frame(1060); expect(a.active).toBe(0);
    world.npcs.get(4).x = 3200; s.frame(1080); expect(a.active).toBe(1);
    world.npcs.clear(); s.frame(1100); expect([a.active, a.emitters.size]).toEqual([0, 0]);
  });
  test('teleport silences at once, a long pause counts as a short one, logout clears', async () => {
    const { a, s, squares, world, state } = scene(); squares.set('50,50', [put(1, 3200)]);
    await s.refreshSquare(50, 50); s.frame(1000); expect(a.active).toBe(1); expect(state.listener).toEqual([at(3200), at(3200)]);
    world.x = 2900; s.frame(1020); expect(a.active).toBe(0);
    s.frame(600000); expect(state.cycles).toBe(25);
    world.x = 3200; s.frame(600020); expect(a.active).toBe(1);
    s.dispose(); expect([a.active, a.emitters.size]).toEqual([0, 0]);
  });
});

describe('engine', () => {
  test('nothing plays or loads while the output is not running', () => {
    const { a, asked } = system(); a.addLoc(100, 100, 1, 1, 0, LOC);
    const engine: any = { ambient: a, volumes: { area: 127 }, output: { running: true } }, run = () => AudioEngine.prototype.updateAmbient.call(engine, at(100), at(100), 0, 1);
    run(); expect(a.active).toBe(1);
    engine.output.running = false; asked.length = 0; run(); expect([a.active, asked.length]).toEqual([0, 0]);
    engine.output.running = true; run(); expect(a.active).toBe(1);
  });
  test('area sound packets (43 / 71) are positioned in tiles', async () => {
    const mixer = new EffectsMixer({ effect: async () => ({ sound, delay: 0 }), vorbis: async () => null }); mixer.listener = { x: 3200 * 512 + 256, y: 3200 * 512 + 256, plane: 0 };
    AudioEngine.prototype.handleMisc.call({ effects: mixer } as any, { kind: 'areaSound', vorbis: false, id: 1, volume: 255, rate: 256, delay: 0, repeat: 1, x: 3202, y: 3200, plane: 0, radius: 6 });
    mixer.tick(); await Promise.resolve(); await new Promise(r => setTimeout(r, 1)); mixer.tick(); mixer.tick();
    expect(mixer.started).toBe(1);
  });
  test('the bank loads two ambient samples at a time and re-used samples do not count twice against the budget', async () => {
    let open = 0, most = 0;
    const bank = new SoundBank({ files: async () => { most = Math.max(most, ++open); await new Promise(r => setTimeout(r, 2)); open--; return new Map(); }, table: async () => ({ names: new Map() }) });
    for (let i = 0; i < 6; i++) bank.ambient(false, i);
    await new Promise(r => setTimeout(r, 10)); expect(most).toBe(2); expect(bank.ambient(false, 0)).toBeNull();
    const b = bank as any, s = new RawSound(22050, new Int8Array(1000), 0, 0); for (let i = 0; i < 5; i++) b.remember('r1', s); expect(b.soundBytes).toBe(1000);
  });
});

const cache = await openCache();
(cache ? describe : describe.skip)('623 cache', () => {
  test('a Varrock fountain (24265) loops sound 2151 within 5 tiles, audibly', async () => {
    const t = decodeLocType(24265, (await cache!.files(16, 24265 >> 8)).get(24265 & 255)!);
    expect(t.sound).toMatchObject({ loop: 2151, range: 5, volume: 255 });
    const bank = new SoundBank(cache!), a = new AmbientSounds((v, id) => bank.ambient(v, id)); a.addLoc(3210, 3426, t.sizeX, t.sizeY, 0, t.sound);
    for (let i = 0; i < 200 && !a.active; i++) { hear(a, 3209, 3426); await new Promise(r => setTimeout(r, 10)); }
    expect(a.active).toBe(1); expect(level(a)).toBeGreaterThan(50);
    render((o, _f, n) => a.mix(o, n), 22050 * 12); expect(a.active).toBe(1); // still looping
  });
  test('NPC 1028 (baby impling) has sound 8642 for every gait', async () => {
    const t = decodeNpcType(1028, (await cache!.files(18, 1028 >> 7)).get(1028 & 127)!);
    expect([t.sounds, t.soundRange]).toEqual([[8642, 8642, 8642, 8642], 5]);
  });
});
