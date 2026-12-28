/** Scene worker pool: overdue builds, dead workers and their replacements (fake workers, shortened limits). */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { ScenePool } from '../src/workers/pool.ts';
import type { BuildState } from '../src/workers/scene-wire.ts';

type Mode = 'build' | 'waiting' | 'dead';
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null; onerror: unknown; onmessageerror: unknown;
  constructor(public mode: Mode, starts = true) { if (starts) this.say({ t: 'hello' }); }
  say(m: unknown) { setTimeout(() => this.onmessage?.({ data: m }), 1); }
  held: number[] = [];
  postMessage(m: { t: string; id: number }) {
    if (this.mode === 'dead') return;
    if (m.t === 'probe') this.say({ t: 'probe', info: { quiet: true } });
    if (m.t === 'build') { if (this.mode === 'build') this.answer(m.id); else this.held.push(m.id); }
  }
  answer(id: number) { this.say({ t: 'built', id, result: { ms: 1 } }); }
}
const saved = [ScenePool.buildTimeoutMs, ScenePool.buildLimitMs, ScenePool.answerMs];
beforeAll(() => { ScenePool.buildTimeoutMs = 40; ScenePool.buildLimitMs = 400; ScenePool.answerMs = 30; });
afterAll(() => { [ScenePool.buildTimeoutMs, ScenePool.buildLimitMs, ScenePool.answerMs] = saved; });
const make = (first: FakeWorker, spare: () => FakeWorker) => new ScenePool({ source: { request: () => new Promise(() => {}) }, key: { modulus: '' } }, 1, () => first as unknown as Worker, undefined, spare as unknown as () => Worker);
const build = (p: ScenePool) => p.build(1, 50, 50, 0, {} as BuildState);

test('a worker that stops answering is replaced and later builds run in the replacement', async () => {
  const p = make(new FakeWorker('dead'), () => new FakeWorker('build'));
  await expect(build(p)).rejects.toThrow('does not answer');
  expect(p.stats.replaced).toBe(1); expect(p.size).toBe(1);
  expect((await build(p)).slot).toBe(1);
});
test('a build queued behind the dead one waits for the replacement', async () => {
  const p = make(new FakeWorker('dead'), () => new FakeWorker('build')), first = build(p).catch(() => 'failed'), second = build(p);
  expect(await first).toBe('failed'); expect((await second).slot).toBe(1);
});
test('a worker that still answers keeps an overdue build', async () => {
  const w = new FakeWorker('waiting'), p = make(w, () => { throw new Error('unexpected'); }), b = build(p);
  await new Promise(r => setTimeout(r, 200)); w.answer(w.held[0]);
  expect((await b).slot).toBe(0); expect(p.stats.replaced).toBe(0);
});
test('a build that never ends is given up at the limit', async () => {
  const p = make(new FakeWorker('waiting'), () => new FakeWorker('build'));
  await expect(build(p)).rejects.toThrow('timed out'); expect((await build(p)).slot).toBe(1);
});
test('replacements are bounded; then builds are refused (main-thread meshing)', async () => {
  const p = make(new FakeWorker('dead'), () => new FakeWorker('dead'));
  for (let i = 0; i <= ScenePool.maxReplacements; i++) await expect(build(p)).rejects.toThrow();
  expect(p.stats.replaced).toBe(ScenePool.maxReplacements); expect(p.size).toBe(0);
  await expect(build(p)).rejects.toThrow('no scene worker');
});
