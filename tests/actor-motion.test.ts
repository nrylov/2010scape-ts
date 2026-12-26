/**
 * Movement, turning and sequence choice of actors (src/render/actors/motion.ts, a port of the client's pu / eu / bs / cr / il per-cycle
 * code), the interleave-mask merge of poseModel, the render-animation / sequence decoding behind them and the movement events of the
 * player / NPC info decoder. The last block runs the actor system on real cache data (tests/audio-cache.ts; skips when unreachable).
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { decodeBas, decodeSeq, poseModel, skinLabels, type Bas, type Frame, type Seq } from '../src/render/actors/anim.ts';
import { ActorMotion, NO_BAS, TELEPORT, chooseBasSeq, pickIdle, readyAnim } from '../src/render/actors/motion.ts';
import { ActorModels } from '../src/render/actors/defs.ts';
import { Animations } from '../src/render/actors/anim.ts';
import { WidgetModels } from '../src/media/widgetModels.ts';
import { HostCommands } from '../src/ui/hostCommands.ts';
import { lazyModels, type WidgetModelRenderer } from '../src/ui/modelHost.ts';
import { ActorSystem, type ActorInput } from '../src/render/actors/index.ts';
import { ClientWorld, hiddenPlayer } from '../src/game/world.ts';
import { BitWriter, concat } from '../src/game/shared/binary.ts';
import { appearanceBlock } from './appearance-helpers.ts';
import { openCache } from './audio-cache.ts';

const seq = (id: number, frames: number, o: Partial<Seq> = {}): Seq => ({ id, frameLengths: new Array(frames).fill(4), frameIds: Array.from({ length: frames }, (_, i) => i), loopOffset: -1, maxLoops: 99, leftHand: -1, rightHand: -1, priority: 5, walkPrecedence: o.interleave ? 2 : 0, standPrecedence: o.interleave ? 2 : 0, replayMode: 2, ...o } as Seq);
const MASK = new Uint8Array(256);
// the human set 1426: idle 808, walk 819, run 824, turn 823, back 820, left 821, right 822
const HUMAN: Bas = { ...NO_BAS, idle: 808, walk: 819, run: 824, standCcw: 823, standCw: 823, walkBack: 820, walkLeft: 821, walkRight: 822 };
const seqs = new Map<number, Seq>([...[808, 819, 820, 821, 822, 823, 824].map(id => [id, seq(id, 8)] as const),
  [100, seq(100, 20, { interleave: MASK })], [101, seq(101, 20)], [102, seq(102, 20, { interleave: MASK, walkPrecedence: 1, standPrecedence: 1 })], [103, seq(103, 20, { interleave: MASK, walkPrecedence: 3 })]]);
const env = { seq: (id: number) => seqs.get(id) ?? null };
function actor(bas = HUMAN) {
  const m = new ActorMotion(10, 10); m.setBas(bas); let now = 0;
  return { m, get now() { return now; }, run(n: number, face?: { r: number; s: number }) { const seen: number[] = []; for (let i = 0; i < n; i++) { m.step(++now, env, face); seen.push(m.seq); } return seen; },
    go(x: number, y: number, type = 1) { m.move({ x, y, type, moved: true }, now, env.seq); }, play(id: number, delay = 0) { m.animate([id, id, id, id], delay, env.seq); } };
}
const centre = (tile: number) => tile * 512 + 256;

describe('path', () => {
  test('a walk step takes 32 cycles, half speed while the body turns into it, a run step half of that', () => {
    const a = actor(); a.go(10, 9); // south: already facing it
    expect(a.run(31)).toEqual(new Array(31).fill(819)); expect(a.m.still).toBe(false);
    a.run(1); expect([a.m.still, a.m.s]).toEqual([true, centre(9)]);
    expect(a.run(1)).toEqual([808]);
    a.go(11, 9); a.run(32); expect(a.m.still).toBe(false); // quarter turn = 17 cycles at speed 8
    a.run(9); expect(a.m.still).toBe(true); expect(a.m.h & 0x3fff).toBe(12288);
    a.go(12, 9, 2); expect(a.run(16)).toEqual(new Array(16).fill(824)); expect(a.m.still).toBe(true);
  });
  test('a longer queue is walked faster; a crawl step at half speed', () => {
    const a = actor(); a.go(10, 9); a.go(10, 8); a.go(10, 7); a.run(22); expect(a.m.steps).toBe(2); // 24 per cycle with three queued
    const b = actor(); b.go(10, 9, 0); b.run(63); expect(b.m.still).toBe(false); b.run(1); expect(b.m.still).toBe(true);
  });
  test('a run of a knight step passes its straight tile; far tiles and teleports are placed', () => {
    const a = actor(); a.go(11, 8, 2); expect(a.m.steps).toBe(2); a.run(8); expect([a.m.r, a.m.s < centre(10)]).toEqual([centre(10), true]);
    const b = actor(); b.go(10, 60, 1); b.run(1); expect([b.m.s, b.m.still]).toEqual([centre(60), true]);
    const c = actor(); c.go(11, 10, TELEPORT); expect([c.m.r, c.m.prevR, c.m.still]).toEqual([centre(11), centre(11), true]);
  });
  test('forced movement waits, moves between its tiles in the given cycles and faces its side', () => {
    const a = actor(); seqs.set(200, seq(200, 40, { tween: true }));
    a.m.move({ x: 10, y: 12, type: TELEPORT, moved: true, force: { startX: 10, startY: 10, endX: 10, endY: 12, start: 5, end: 25, direction: 0 } }, a.now, env.seq);
    a.run(5); expect(a.m.s).toBe(centre(10)); a.run(10); expect([a.m.s, a.m.h]).toEqual([centre(11), 8192]); a.run(10); expect(a.m.s).toBe(centre(12)); a.run(2); expect(a.m.still).toBe(true);
  });
});

describe('render sequence', () => {
  test('turning on the spot plays the turn sequence, then stands again', () => {
    const a = actor(); a.m.faceHeading(4096);
    expect(a.run(17)).toEqual([...new Array(16).fill(823), 808]);
    expect(a.m.h).toBe(4096);
  });
  test('facing an actor while moving picks backwards and sidestep walks by the direction relative to the body', () => {
    // body south (heading 0) towards a target south of it
    const steps: [number, number, number][] = [[10, 9, 819], [10, 11, 820], [9, 10, 822], [11, 10, 821]];
    for (const [x, y, want] of steps) { const a = actor(); a.m.facing = true; a.go(x, y); expect([x, y, a.run(10, { r: centre(10), s: centre(-200) })[5]]).toEqual([x, y, want]); expect(Math.abs(((a.m.h + 8192) & 0x3fff) - 8192)).toBeLessThan(200); }
  });
  test('run and crawl variants, and sets without them', () => {
    const full: Bas = { ...HUMAN, runBack: 1, runLeft: 2, runRight: 3, crawl: 4, crawlBack: 5, crawlLeft: 6, crawlRight: 7, runCcw: 8, runCw: 9, crawlCcw: 10, crawlCw: 11, walkCcw: 12, walkCw: 13 };
    const facing = (b: Bas, type: number, bits: number) => chooseBasSeq(b, type, 0, 0, 0, true, bits, 0);
    expect([1, 2, 4, 8].map(d => facing(full, 2, d))).toEqual([1, 824, 2, 3]);
    expect([1, 2, 4, 8].map(d => facing(full, 0, d))).toEqual([5, 4, 6, 7]);
    expect([1, 2, 4, 8].map(d => facing(HUMAN, 2, d))).toEqual([824, 824, 824, 824]);
    const turning = (b: Bas, type: number, turn: number) => chooseBasSeq(b, type, turn, 5000, 3, false, 1, 0);
    expect([turning(full, 2, -1), turning(full, 2, 1), turning(full, 0, -1), turning(full, 0, 1), turning(full, 1, -1), turning(full, 1, 1), turning(HUMAN, 1, 1)]).toEqual([8, 9, 10, 11, 12, 13, 819]);
  });
  test('weighted stand sequences', () => {
    const b: Bas = { ...NO_BAS, idles: [[50, 1], [51, 3]] };
    expect([0, 0.24, 0.26, 0.99].map(r => pickIdle(b, () => r))).toEqual([50, 50, 51, 51]); expect(pickIdle(NO_BAS)).toBe(-1);
  });
});

describe('actions and movement', () => {
  test('with an interleave mask the action goes on over the walk and the path is not held up', () => {
    const a = actor(); a.play(100); a.run(8); a.go(10, 9); const f = a.m.actionFrame; a.run(16);
    expect([a.m.acting, a.m.idle, a.m.seq]).toEqual([true, false, 819]); expect(a.m.actionFrame).toBe(f + 4); expect(a.m.s).toBe(centre(10) - 16 * 16);
  });
  test('without a mask (precedence 0) the actor stays until the action ends, then catches up at double speed', () => {
    const a = actor(); a.play(101); a.run(1); a.go(10, 9); a.go(10, 8); a.run(70); expect([a.m.acting, a.m.s, a.m.seq]).toEqual([true, centre(10), 808]);
    a.run(12); expect(a.m.acting).toBe(false); const s = a.m.s; a.run(1); expect(s - a.m.s).toBe(32);
  });
  test('precedence 1: a step ends an action begun standing; one begun while walking waits hidden for the end of the walk', () => {
    const a = actor(); a.play(102); a.run(4); expect(a.m.acting).toBe(true); a.go(10, 9); expect(a.m.playing).toBe(false);
    const b = actor(); b.go(10, 9); b.run(4); b.play(102); b.run(10); expect([b.m.acting, b.m.playing, b.m.actionFrame]).toEqual([false, true, 0]);
    b.run(18); expect(b.m.still).toBe(true); b.run(4); expect(b.m.acting).toBe(true);
  });
  test('walk precedence 3 drops an action begun while walking', () => { const a = actor(); a.go(10, 9); a.run(4); a.play(103); a.run(2); expect(a.m.playing).toBe(false); });
  test('priority: a lower one does not replace the running action, an equal one does', () => {
    seqs.set(110, seq(110, 10, { priority: 6 })); seqs.set(111, seq(111, 10));
    const a = actor(); a.play(110); a.run(2); a.play(111); a.run(1); expect(a.m.action).toBe(110); a.run(45); expect(a.m.playing).toBe(false);
    a.play(111); a.run(1); a.play(110); a.run(1); expect(a.m.action).toBe(110);
  });
  test('ids per movement type', () => { const a = actor(); a.m.animate([-1, -1, 100, 101], 0, env.seq); a.run(2); expect(a.m.acting).toBe(false); a.go(10, 9); a.run(2); expect(a.m.action).toBe(100); });
});

test('merged pose: unmasked groups from the action, masked groups from the render sequence, origins from both', () => {
  const base = { count: 3, types: [0, 1, 1], labels: [[1], [1], [2]] };
  const frame = (dx: number): Frame => ({ base, groups: [1, 2], x: [dx, dx], y: [0, 0], z: [0, 0], resetOrigin: [-1, -1] });
  const model = { x: Int32Array.of(0, 0), y: Int32Array.of(0, 0), z: Int32Array.of(0, 0), vertexSkins: [1, 2] } as any;
  const out = { x: new Int32Array(2), y: new Int32Array(2), z: new Int32Array(2) }, mask = new Uint8Array(256); mask[2] = 1;
  poseModel(model, frame(10), skinLabels(model), out, undefined, { frame: frame(3), mask }); expect([...out.x]).toEqual([10, 3]);
  poseModel(model, frame(10), skinLabels(model), out); expect([...out.x]).toEqual([10, 10]);
});

test('sequence opcode 3 / 15 and the precedence defaults; render-animation opcodes', () => {
  const frames = [1, 0, 1, 0, 4, 0, 7, 0, 2];
  const plain = decodeSeq(1, Uint8Array.from([...frames, 0])); expect([plain.interleave, plain.walkPrecedence, plain.standPrecedence, plain.tween]).toEqual([undefined, 0, 0, undefined]);
  const mask = decodeSeq(1, Uint8Array.from([...frames, 3, 2, 5, 9, 15, 0])); expect([mask.interleave![5], mask.interleave![9], mask.interleave![6], mask.walkPrecedence, mask.standPrecedence, mask.tween]).toEqual([1, 1, 0, 2, 2, true]);
  expect(decodeSeq(1, Uint8Array.from([...frames, 3, 1, 5, 9, 1, 10, 3, 0]))).toMatchObject({ walkPrecedence: 1, standPrecedence: 3 });
  const b = decodeBas(Uint8Array.from([28, ...new Array(12).fill(1), 1, 3, 40, 3, 51, 27, 0, ...new Array(12).fill(9), 40, 3, 52, 52, 1, 0, 7, 3, 29, 8, 30, 1, 0, 37, 5, 53, 6, 255, 255, 0]));
  expect(b).toMatchObject({ idle: 808, walk: 819, walkBack: 820, run: -1, idles: [[7, 3]], turnAccel: 8, turnMax: 256, moveAccel: 5 });
});

describe('info packets', () => {
  const world = () => { const w = new ClientWorld() as any; w.index = 1; w.x = 3200; w.y = 3200; w.localList.add(1); return w; };
  const info = (move: (b: BitWriter) => void, masks: number[] = []) => {
    const local = new BitWriter(); local.write(1, 1); move(local);
    return concat(local.finish(), new BitWriter().write(1, 0).write(2, 3).write(11, 2045).finish(), Uint8Array.from(masks));
  };
  test('player steps carry the persistent type, a temporary type and forced movement', () => {
    let w = world(); w.playerInfo(info(b => b.write(1, 0).write(2, 1).write(3, 4))); expect(w.moves).toMatchObject([{ x: 3201, y: 3200, type: 1 }]);
    w = world(); w.playerInfo(info(b => b.write(1, 1).write(2, 2).write(4, 8), [1, 2])); expect(w.moves).toMatchObject([{ x: 3202, y: 3200, type: 2, moved: true }]);
    w = world(); w.playerInfo(info(b => b.write(1, 1).write(2, 1).write(3, 4), [0x80, 4, 1])); expect(w.moves).toMatchObject([{ x: 3201, type: TELEPORT }]);
    w = world(); w.playerInfo(info(b => b.write(1, 1).write(2, 0), [0x80, 0x20, 0, 128, 2, 129, 0, 5, 0, 30, 129]));
    expect(w.moves).toMatchObject([{ x: 3200, moved: false, force: { startX: 3200, startY: 3200, endX: 3200 + 126, endY: 3200 - 1, start: 5, end: 30, direction: 1 } }]);
  });
  test('NPC walk, run and crawl steps', () => {
    const w = world(); for (const i of [3, 4, 5]) { w.npcs.set(i, { index: i, id: 1, x: 3200, y: 3200, plane: 0 }); w.npcOrder.push(i); }
    w.npcInfo(new BitWriter().write(8, 3).write(1, 1).write(2, 1).write(3, 0).write(1, 0).write(1, 1).write(2, 2).write(1, 1).write(3, 2).write(3, 2).write(1, 0).write(1, 1).write(2, 2).write(1, 0).write(3, 4).write(1, 0).write(15, 32767).finish());
    expect([3, 4, 5].map(i => w.npcs.get(i).moves.map((m: any) => [m.x - 3200, m.y - 3200, m.type]))).toEqual([[[0, 1, 1]], [[1, 0, 2], [2, 0, 2]], [[0, -1, 0]]]);
  });
});

const cache = await openCache(); const cached = cache ? test : test.skip; afterAll(() => cache?.close());
describe('actor system on cache data', () => {
  const uploads: number[] = [];
  const gl = new Proxy({}, { get: (_, k) => (k === 'bufferSubData' ? (_t: number, _o: number, d: ArrayBufferView) => { uploads.push(d.byteLength); } : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({})) }) as unknown as WebGL2RenderingContext;
  const until = async (f: () => boolean) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > 60_000) throw new Error('timeout'); await Bun.sleep(20); } };
  const look = appearanceBlock([null, null, null, null, 0x100 + 18, null, 0x100 + 26, 0x100 + 36, null, null, null, null], 1426);
  function stage(over: Partial<ActorInput> = {}) {
    const s = new ActorSystem(gl, cache as any, { groundHeight: () => 0, varbitValue: () => 0, varpValue: () => 0 } as any, { prepare: async () => {}, remap: () => {} } as any) as any;
    const input: ActorInput = { id: 'self', kind: 'player', x: 3200, y: 3200, appearance: look, animation: null, ...over }, other: ActorInput = { id: 'p2', kind: 'player', x: 3200, y: 3190, appearance: look, animation: null };
    let now = 0;
    return { s, input, get e() { return s.entries.get('self'); }, set(o: Partial<ActorInput>) { Object.assign(input, o); }, tick(ms: number) { const seen: string[] = []; for (let t = 0; t < ms; t += 20) { now += 20; s.setActors([input, other], now); s.update(now); const d = s.debugOf('self'); seen.push(d.under >= 0 ? `${d.seqKey}+${d.under}` : d.seqKey); } return seen; } };
  }
  cached('an attack is shown over the walk, streams its poses and leaves the pose cache alone', async () => {
    const t = stage(); t.tick(20); await until(() => t.e.ready); await t.s.anims.ensure(422);
    t.tick(200); t.set({ y: 3199 }); t.tick(200); const cachedPoses = () => t.s.poseOwner(t.e.gpu.mesh).poses.size;
    t.set({ animation: { id: 422, version: 1 } }); t.tick(20); const before = cachedPoses(); uploads.length = 0; const seen = t.tick(300);
    expect(seen.slice(-1)).toEqual(['422:a+819']); expect(t.e.y).toBeLessThan(3199.5); expect(cachedPoses()).toBe(before);
    expect(uploads.length).toBeGreaterThan(1); expect(uploads.length).toBeLessThanOrEqual(15); expect(new Set(uploads)).toEqual(new Set([t.e.gpu.pos.byteLength]));
    // the merged pose is neither of the two frames alone
    const g = t.e.gpu, merged = [...g.pose.x, ...g.pose.y], keep = g.wantMerge; g.wantMerge = undefined; t.s.poseNow(g); expect([...g.pose.x, ...g.pose.y]).not.toEqual(merged);
    g.wantFrame = keep.frame; t.s.poseNow(g); expect([...g.pose.x, ...g.pose.y]).not.toEqual(merged);
  }, 120_000);
  cached('a player whose appearance says hidden is left out of the scene, except for staff', async () => {
    const seen = look.slice(), gone = look.slice(); gone[4] = 1;
    expect([hiddenPlayer(seen, 0), hiddenPlayer(gone, 0), hiddenPlayer(gone, 1), hiddenPlayer(gone, 2), hiddenPlayer(undefined, 0)]).toEqual([false, true, true, false, false]);
    const t = stage(); t.tick(20); await until(() => t.e.ready);
    t.s.resolveStacks(0); expect(t.e.hidden).toBe(false);
    t.set({ invisible: true }); t.tick(20); t.s.resolveStacks(0); expect(t.e.hidden).toBe(true);
    t.set({ invisible: false }); t.tick(20); t.s.resolveStacks(0); expect(t.e.hidden).toBe(false);
  }, 120_000);
  cached('stepping back from and around a faced actor uses 820 / 821 / 822; turning on the spot 823', async () => {
    const t = stage(); t.tick(20); await until(() => t.e.ready);
    t.set({ faceTarget: 'p2' }); t.tick(200); expect(t.e.seqKey).toBe('808:l');
    t.set({ y: 3201 }); expect(t.tick(400).pop()).toBe('820:l'); t.tick(600);
    t.set({ x: 3199 }); expect(t.tick(400).pop()).toBe('822:l'); t.tick(600);
    t.set({ x: 3200 }); expect(t.tick(400).pop()).toBe('821:l'); t.tick(600);
    t.set({ faceTarget: null, faceDirection: 1024, faceDirectionV: 1 }); expect(t.tick(300).pop()).toBe('823:l'); expect(t.tick(1000).pop()).toBe('808:l');
  }, 120_000);
  cached('render sets that only list weighted stands (NPC 9640 Ilona, set 1704) stand again after a walk', async () => {
    const t = stage({ kind: 'npc', npcId: 9640, appearance: undefined }); t.tick(20); await until(() => t.e.ready);
    expect(t.e.motion.bas).toMatchObject({ idle: -1, walk: 12860, idles: [[12858, 80], [12859, 20]] });
    const stand = /^1285[89]:l$/; expect(t.tick(100).every(k => stand.test(k))).toBe(true);
    t.set({ y: 3199 }); expect(t.tick(200).pop()).toBe('12860:l'); t.tick(800); expect(t.tick(3000).every(k => stand.test(k))).toBe(true);
  }, 120_000);
  cached('without any stand sequence the model returns to its unposed shape when the animation ends', async () => {
    const t = stage(); t.tick(20); await until(() => t.e.ready); await t.s.anims.ensure(422); t.e.motion.setBas({ ...NO_BAS }); t.tick(40);
    const g = t.e.gpu, rest = () => g.pos.every((v: number, i: number) => v === (i % 3 ? -1 : 1) * [g.mesh.x, g.mesh.y, g.mesh.z][i % 3][g.lit.corner[Math.floor(i / 3)]] || v === 0);
    expect(rest()).toBe(true); t.set({ animation: { id: 422, version: 1 } }); t.tick(200); expect([t.e.seqKey, rest()]).toEqual(['422:a', false]);
    t.tick(2000); expect([t.e.seqKey, rest(), g.wantKey]).toEqual(['', true, -1]);
  }, 120_000);
});

describe('player models on interfaces', () => {
  test('the ready pose is the heaviest listed stand sequence, else idle', () => {
    expect(readyAnim(HUMAN)).toBe(808);
    expect(readyAnim({ ...HUMAN, idle: -1, idles: [[10, 1], [11, 5], [12, 2]] })).toBe(11);
  });

  test('a lazily created model host forwards every method, including the doll stand pose', () => {
    let real: WidgetModelRenderer | undefined;
    const host = lazyModels(() => real);
    expect(host.localStand()).toBeUndefined();
    real = { render: () => undefined, frameLengths: () => [3], revision: () => 7, localStand: () => 808 };
    expect([host.frameLengths(1), host.revision(), host.localStand()]).toEqual([[3], 7, 808]);
  });

  test.skipIf(!cache)('the content-type 328 doll stands as the worn weapon render set does', async () => {
    let renderAnim = 1426;
    const models = new WidgetModels({ actors: new ActorModels(cache as any), anims: new Animations(cache as any), appearance: () => appearanceBlock([], renderAnim), localIndex: () => 1 } as any, () => {});
    const stand = async (set: number) => {
      renderAnim = set;
      const want = readyAnim((await new Animations(cache as any).basFor(set))!);
      for (let i = 0; i < 500 && models.localStand() !== want; i++) await Bun.sleep(10);
      expect(models.localStand()).toBe(want);
      return want;
    };
    expect(await stand(1426)).toBe(808);
    expect(await stand(1582)).not.toBe(808); // Korasi's sword
  });

  test.skipIf(!cache)('CS2 4600 answers the stand pose of a render set (photo booth, scripts 1516 / 1608)', async () => {
    const host = new HostCommands(cache as any, () => null as any), ints = [1426];
    await host.execute(4600, false, { popInt: () => ints.pop()!, pushInt: (v: number) => { ints.push(v); } } as any);
    expect(ints).toEqual([808]);
  });
});
