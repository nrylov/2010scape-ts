import { describe, expect, test } from 'bun:test';
import { DevConsole, type ConsoleHost } from '../src/console/devConsole.ts';

const make = (rights = 2) => {
  const sent: [string, number, number][] = []; let t = Date.UTC(2020, 0, 1, 12, 0, 0);
  const host: ConsoleHost = { command: (x, a, b) => sent.push([x, a, b]), rights: () => rights, inGame: () => true, now: () => t };
  return { c: new DevConsole(host), sent };
};
const type = (c: DevConsole, s: string) => { for (const ch of s) c.type(ch); };

describe('developer console', () => {
  test('greeting, stamps and newest-first order', () => {
    const { c } = make(); c.toggle(); c.print('a\nb');
    expect(c.lines.length).toBe(3);
    expect(c.lines[0]).toMatch(/^\d\d:\d\d:\d\d: b$/); expect(c.lines[2]).toContain('developer console');
  });
  test('only the original character set is accepted', () => {
    const { c } = make(); type(c, 'a<>1 /_-+[]!?"'); expect(c.input).toBe('a1 /_-+[]');
  });
  test('server commands need rights >= 2, local ones do not', () => {
    const a = make(0); a.c.input = 'tele 1 2'; a.c.submit(false); expect(a.sent).toEqual([]);
    a.c.input = 'help'; a.c.submit(false); expect(a.c.lines.some(l => l.includes('cls - Clear console'))).toBe(true);
    const b = make(2); b.c.input = 'tele 1 2'; b.c.submit(false); b.c.input = 'pos'; b.c.submit(true);
    expect(b.sent).toEqual([['tele 1 2', 0, 0], ['pos', 0, 1]]);
  });
  test('history over echoed lines and cls', () => {
    const { c } = make(); for (const x of ['one', 'two']) { c.input = x; c.submit(false); }
    c.historyUp(); expect(c.input).toBe('two'); c.historyUp(); expect(c.input).toBe('one'); c.historyUp(); expect(c.input).toBe('one');
    c.historyDown(); c.historyDown(); expect(c.input).toBe('');
    c.input = 'cls'; c.submit(false); expect(c.lines.length).toBe(0);
  });
  test('wheel scrolls five lines and clamps; directlogin password is masked', () => {
    const { c } = make(); for (let i = 0; i < 30; i++) c.print('x' + i);
    c.wheel(-1); expect(c.scroll).toBe(5); c.wheel(1); c.wheel(1); expect(c.scroll).toBe(0);
    expect(DevConsole.mask('directlogin bob hunter2')).toBe('directlogin bob *******');
  });
  test('ring keeps at most 499 lines', () => { const { c } = make(); for (let i = 0; i < 700; i++) c.print('l' + i); expect(c.lines.length).toBe(499); });
});
