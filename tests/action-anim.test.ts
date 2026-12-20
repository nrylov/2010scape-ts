/**
 * Server (action) animation state machine, ported from the 623 client (il.java per-cycle advance, jfa.a replay handling): sequences
 * loop `maxLoops` passes from frame n - loopOffset, a re-sent id keeps playing (replay mode 2) or restarts (mode 1), never dropping to
 * the stand pose in between. Seq values below are the real cache values (chop 867/879, fishing 619/621).
 */
import { describe, expect, test } from 'bun:test';
import { actionCycles, actionFrameAt, replayStart, type Seq } from '../src/render/actors/anim.ts';

const mk = (lengths: number[], o: Partial<Seq>): Seq => ({ id: 1, frameLengths: lengths, frameIds: lengths.map((_, i) => i), loopOffset: -1, maxLoops: 99, leftHand: -1, rightHand: -1, priority: 5, walkPrecedence: 1, standPrecedence: 1, replayMode: 2, ...o });
const chop = mk([3, 3, 3, 3, 3, 3, 3, 3, 3, 4], { loopOffset: 10, maxLoops: 4, replayMode: 1, priority: 0 });
const net = mk([...Array(38).fill(4), 5, 5, 5, 5, 5, 5], { loopOffset: 44, maxLoops: 3, replayMode: 2, priority: 0 });
const once = mk([2, 2, 2], {});

describe('action timeline', () => {
  test('chop: 31-cycle pass repeated for 4 passes, then done', () => {
    expect(actionCycles(chop)).toEqual({ first: 31, loop: 31, total: 124 });
    expect(actionFrameAt(chop, 0).frame).toBe(0);
    expect(actionFrameAt(chop, 30 * 20).frame).toBe(9);
    const second = actionFrameAt(chop, 31 * 20); expect(second).toEqual({ frame: 0, done: false, loop: 1 });
    expect(actionFrameAt(chop, 123 * 20).done).toBe(false);
    expect(actionFrameAt(chop, 124 * 20).done).toBe(true);
  });
  test('a sequence without loop offset plays exactly once', () => {
    expect(actionFrameAt(once, 5 * 20).done).toBe(false);
    expect(actionFrameAt(once, 6 * 20).done).toBe(true);
  });
  test('fishing: 3 passes of 182 cycles, continuous (no done before 546 cycles)', () => {
    expect(actionCycles(net).total).toBe(546);
    for (let c = 0; c < 546; c += 7) expect(actionFrameAt(net, c * 20).done).toBe(false);
    expect(actionFrameAt(net, 546 * 20).done).toBe(true);
  });
});

describe('same id re-sent while playing (jfa.a)', () => {
  test('replay mode 1 restarts at frame 0 with the new delay', () => {
    const s = replayStart(chop, 0, 40 * 20, 0)!; expect(s).toBe(800);
    expect(actionFrameAt(chop, 800 - s).frame).toBe(0);
    expect(replayStart(chop, 0, 40 * 20, 5)).toBe(800 + 100);
  });
  test('replay mode 2 only resets the loop counter: the frame position carries on', () => {
    // 3 passes + 10 cycles into the 4th: frame stays, loop count back to 0 so it can run 3 more passes
    const now = (176 * 2 + 40) * 20, start = replayStart(net, 0, now, 0)!;
    const before = actionFrameAt(net, now).frame, after = actionFrameAt(net, now - start + 0);
    expect(after.frame).toBe(before);
    expect(after.loop).toBe(0);
    // would have stopped at 546 cycles; after the reset it runs a full 3 passes from the reset point instead
    expect(actionFrameAt(net, 600 * 20 - start).done).toBe(false);
  });
  test('mode 2 before the first pass has completed changes nothing; mode 0 ignores', () => {
    expect(replayStart(net, 0, 100 * 20, 0)).toBeNull();
    expect(replayStart(mk([3, 3], { replayMode: 0, loopOffset: 2 }), 0, 100, 0)).toBeNull();
  });
  test('server cadence: 4-tick chop resend and 10 s fishing resend keep the sequence active', () => {
    // chop: resent every 2400 ms; 4 passes last 2480 ms, so the stand pose never shows
    expect(actionFrameAt(chop, 2400 / 1).done).toBe(false);
    // fishing: mode 2 resends reset the loop count, so playback never ends while the server keeps sending it
    let start = 0;
    for (let t = 2400; t <= 60000; t += 2400) { const ns = replayStart(net, start, t, 0); if (ns !== null) start = ns; expect(actionFrameAt(net, t - start).done).toBe(false); }
  });
});
