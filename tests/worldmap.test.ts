import { describe, expect, test } from 'bun:test';
import { shapeMasks } from '../src/worldmap/shapeMasks.ts';
import { paletteIndex, clientPalette } from '../src/worldmap/palette.ts';
import { areaBounds, decodeArea, decodeAreaTiles, decodeElement, mapToWorld, worldToMap } from '../src/worldmap/format.ts';
import { ClientCommands } from '../src/ui/clientCommands.ts';

const str = (s: string) => [...s].map(c => c.charCodeAt(0)).concat(0);
const u16 = (v: number) => [v >> 8, v & 255], i32 = (v: number) => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];

describe('world map formats (623 client rj/hw/li/vc)', () => {
  test('tile shape masks follow qc.a', () => {
    const m = shapeMasks(4), row = (s: number, r: number, j: number) => [...m[s][r].slice(j * 4, j * 4 + 4)].map(v => (v ? '#' : '.')).join('');
    expect([0, 1, 2, 3].map(j => row(0, 0, j))).toEqual(['#...', '##..', '###.', '####']);
    expect([0, 1, 2, 3].map(j => row(5, 0, j))).toEqual(['###.', '###.', '###.', '###.']);
  });

  test('HSL to software-palette index (ev.a) and the HSV palette (ii.d)', () => {
    // l = 64, saturation step 7: chroma = 64 * 112 >> 7 = 56, value 120, HSV saturation 119 -> step 7
    expect(paletteIndex((10 << 10) | (7 << 7) | 64)).toBe((10 << 10) | (7 << 7) | 120);
    expect(paletteIndex((3 << 10) | 100)).toBe((3 << 10) | 100); // unsaturated: value = lightness
    const p = clientPalette();
    expect(p[0]).toBe(0); // lightness 0
    expect((p[(0 << 7) | 127] >> 16) & 255).toBe(Math.trunc(Math.fround(Math.pow(127 / 128, 0.7)) * 256)); // value channel of sector 0 (red) at hue step 0
  });

  test('area definition and coordinate mapping (sh.a / li)', () => {
    const rect = [0, ...u16(2816), ...u16(10048), ...u16(2879), ...u16(10111), ...u16(0), ...u16(0), ...u16(63), ...u16(63)];
    const bytes = new Uint8Array([...str('troll'), ...str('Troll Stronghold'), ...i32((2 << 28) | (2822 << 14) | 10087), ...i32(0), 1, 75, 0, 1, ...rect]);
    const a = decodeArea(2, bytes);
    expect(a.code).toBe('troll'); expect(a.zoom).toBe(75); expect(a.maxX).toBe(63);
    expect(worldToMap(a, 2830, 0, 10060)).toEqual({ plane: 0, x: 14, y: 12 });
    expect(worldToMap(a, 2830, 1, 10060)).toBeNull();
    expect(mapToWorld(a, 14, 12)).toEqual({ plane: 0, x: 2830, y: 10060 });
    expect(areaBounds(a)).toEqual({ originX: 0, originY: 0, width: 64, height: 64 });
  });

  test('area tiles: simple underlay square', () => {
    const rect = [0, ...u16(0), ...u16(0), ...u16(63), ...u16(63), ...u16(0), ...u16(0), ...u16(63), ...u16(63)];
    const a = decodeArea(0, new Uint8Array([...str('x'), ...str('X'), ...i32(0), ...i32(0), 1, 100, 0, 1, ...rect]));
    const data = new Uint8Array([1, 5, 0, /* full square */ 0, 0, 0, ...new Array(4096).fill(0)]);
    const t = decodeAreaTiles(a, data);
    expect(t.underlay[0]).toBe(5); expect(t.underlay[64 * 64 - 1]).toBe(5); expect(t.overlay[10]).toBe(0);
  });

  test('map element config (vc)', () => {
    const e = decodeElement(80, new Uint8Array([3, ...str('Entrance'), 6, 1, 4, 255, 255, 255, 8, 1, 19, 3, 0xb6, 0]));
    expect(e.text).toBe('Entrance'); expect(e.fontSize).toBe(1); expect(e.textColour).toBe(0xffffff); expect(e.group).toBe(950); expect(e.enabled).toBe(true);
  });

  test('script commands 5200-5237 are routed to the map before the host seam', async () => {
    const calls: string[] = [];
    const cc = new ClientCommands();
    cc.worldMap = { query: op => { calls.push('q' + op); return op === 5201 ? [75] : undefined; }, request: op => { calls.push('r' + op); return true; } };
    const stack: (number | string)[] = [];
    const s = { popInt: () => stack.pop() as number, popString: () => stack.pop() as string, pushInt: (v: number) => stack.push(v), pushString: (v: string) => stack.push(v) };
    await cc.execute(5201, false, s as never);
    expect(stack).toEqual([75]);
    stack.length = 0; stack.push(100);
    await cc.execute(5200, false, s as never);
    expect(calls).toEqual(['q5201', 'r5200']);
  });
});
