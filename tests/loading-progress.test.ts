import { expect, test } from 'bun:test';
import { BOOT_STAGES, BootProgress, CHECKING, FETCHING } from '../src/loading/progress.ts';

test('stage table follows fc.<clinit>: 11 Checking stages, 11 Fetching stages, interpolated fc.v and fc.y', () => {
  expect(BOOT_STAGES.length).toBe(22);
  expect(BOOT_STAGES.slice(0, 11).every(s => s[0] === CHECKING)).toBe(true);
  expect(BOOT_STAGES.slice(11).every(s => s[0] === FETCHING)).toBe(true);
  expect(BOOT_STAGES.filter(s => s[3]).map(s => [s[1], s[2]])).toEqual([[5, 98], [0, 92]]);
});

test('fp.g text rule: finished stage end %, interpolation, kept % on fixed stages, monotonic per phase', () => {
  let now = 0;
  const p = new BootProgress(() => now);
  expect(p.tick().text).toBe('Checking for updates - 0%');
  p.enter(1); expect(p.tick().text).toBe('Checking for updates - 1%'); // stage 0 done: its end %
  expect(p.tick().text).toBe('Checking for updates - 1%');           // fc.o is not interpolated: keeps the shown %
  p.enter(8); p.tick(); p.report(0.5); expect(p.tick().text).toBe('Checking for updates - 51%');
  p.report(0.2); expect(p.tick().percent).toBe(51);                  // never backwards within a stage
  p.enter(11); expect(p.tick().text).toBe('Checking for updates - 98%');
  p.report(0.25); expect(p.tick().text).toBe('Fetching Updates - 23%');
  p.enter(5); expect(p.current).toBe(11);                             // stages never go back
  p.enter(20); expect(p.tick().text).toBe('Fetching Updates - 92%'); // fc.y done: its end %
  p.enter(21); expect(p.tick().text).toBe('Fetching Updates - 100%');
  let last = -1, phase = '';
  const q = new BootProgress(() => now);
  for (let s = 0; s <= 21; s++) { q.enter(s); for (const f of [0, 0.3, 0.7, 1]) { q.report(f); const v = q.tick(); const ph = v.text.slice(0, 8); if (ph !== phase) { phase = ph; last = -1; } expect(v.percent).toBeGreaterThanOrEqual(last); last = v.percent; } }
});
