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

describe('world map element menus and triggers (rw.a, ib.a, vt.a)', () => {
  test('script keys: by element id, then category + 65536, then the trigger default', async () => {
    const { triggerKeys } = await import('../src/worldmap/WorldMap.ts');
    expect(triggerKeys(10, 491, 948)).toEqual([10 | (491 << 10), ((948 + 65536) << 10) | 10, 0x3fffc00 | 10]);
  });
  test('element entries: op5..op1 (1004, 1010, 1012, 1008, 1002) for the boxes under the pointer; op triggers run the element script', async () => {
    const { WorldMap, boxHit } = await import('../src/worldmap/WorldMap.ts');
    const ran: [number, number[]][] = [];
    const names = new Map<number, number>([[10 | (491 << 10), 316], [((948 + 65536) << 10) | 17, 2008]]);
    const host = { files: async () => new Map(), table: async () => ({ names }), varp: () => 0, varbitDef: async () => ({ varp: 0, lsb: 0, msb: 0 }), sprites: () => ({ get: () => undefined }),
      player: () => null, invalidate() {}, members: () => false, sendClick() {}, runScript: (id: number, ints: readonly number[]) => ran.push([id, [...ints]]) } as never;
    const wm = new WorldMap(host) as any;
    const def = decodeElement(491, new Uint8Array([10, ...str('Open'), 12, ...str('Look'), 17, ...str('Map'), 19, ...u16(948), 0]));
    wm.progress = 100;
    wm.boxes = [{ e: { n: 491, flag: false }, def, ix0: 10, ix1: 20, iy0: 10, iy1: 20, lx0: 30, lx1: 40, ly0: 30, ly1: 34 }];
    expect(boxHit(wm.boxes[0], 35, 32)).toBe(true);
    expect(wm.elementEntries(15, 15)).toEqual([
      { option: 'Look', target: 'Map', action: 1012, key: 491, s: 948 },
      { option: 'Open', target: 'Map', action: 1002, key: 491, s: 948 },
    ]);
    expect(wm.elementEntries(25, 25)).toEqual([]);
    wm.elementOp(1002, 491, 948); await new Promise(r => setTimeout(r, 0));
    expect(ran).toEqual([[316, []]]);
    // hover: enter (15, no script) then repeat (17, by category) with the pointer relative to the map component
    wm.origin = { x: 5, y: 5 }; wm.pointerAt(12, 14); wm.hoverCycle(12, 14); await new Promise(r => setTimeout(r, 0));
    expect(wm.boxes[0].e.flag).toBe(true);
    expect(ran.at(-1)).toEqual([2008, [7, 9]]);
  });
});
