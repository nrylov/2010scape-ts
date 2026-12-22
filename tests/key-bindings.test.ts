import { describe, expect, test } from 'bun:test';
import { createWidgetDefinition, decodeWidget } from '../src/ui/widget.ts';
import { WidgetCommands } from '../src/ui/widget-commands.ts';
import { Rs623Input } from '../src/ui/input.ts';
import { InterfaceState, drawOrder } from '../src/ui/state.ts';

/** A minimal type 3 (rectangle) component carrying the given raw key-binding bytes. */
function component(bindings: number[]) {
  const u16 = (v: number) => [v >> 8, v & 255], i32 = (v: number) => [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255];
  return Uint8Array.from([
    255, 3, ...u16(0), ...u16(0), ...u16(0), ...u16(10), ...u16(10), 0, 0, 0, 0, ...u16(65535), 0, // header, geometry, parent, flags
    ...i32(0), 0, 0,                       // colour, filled, transparency
    0, 0, 0,                               // settings
    ...bindings, 0,                        // key bindings
    0, 0, 0, 0, 0, 0, 0,                   // opBase, ops, pause text, drag zone / time / behaviour, target verb
    ...Array<number>(20).fill(0),          // hooks (slot 10 is absent in version -1)
    0, 0, 0, 0, 0,                         // transmit triggers
  ]);
}

describe('widget key bindings (n.java: rate, key code, modifier)', () => {
  test('decodes F1..F5 as key codes with their repeat rate', () => {
    // slot 1: rate 4095 (-1), key 1 (F1); slot 2: rate 50, key 5 (F5), modifier 4 (shift)
    const w = decodeWidget(1, 2, component([0x1f, 0xff, 1, 0, 0x20, 50, 5, 4]));
    expect(w.keyBindings.get(0)).toEqual({ key: 1, modifier: 0, rate: -1 });
    expect(w.keyBindings.get(1)).toEqual({ key: 5, modifier: 4, rate: 50 });
  });

  test('CS2 1312 takes (slot, key, modifier) and keeps the cache repeat rate', async () => {
    const w = createWidgetDefinition(1, 3) as any;
    w.keyBindings.set(0, { key: 1, modifier: 0, rate: 50 });
    const ints = [1, 5, 4];
    const commands = new WidgetCommands({ active: () => w, changed: () => {}, relayout: () => {} } as any);
    await commands.execute(1312, false, { popInt: () => ints.pop()!, pushInt: () => {}, popString: () => '', pushString: () => {} });
    expect(w.keyBindings.get(0)).toEqual({ key: 5, modifier: 4, rate: 50 });
  });

  test('a held bound key operates once when the rate is 0, again after the rate otherwise', () => {
    const run = (rate: number) => {
      const widget = { alive: true, keyBindings: new Map([[0, { key: 5, modifier: 0, rate }]]), listeners: new Map() };
      const input = new Rs623Input({ hits: () => [{ widget }] } as any) as any;
      let count = 0; input.keyOperate = () => count++;
      expect(input.bindsKey(116)).toBe(true); // AWT F5
      expect(input.bindsKey(112)).toBe(false);
      input.held.add(5);
      for (input.cycle = 1; input.cycle <= 10; input.cycle++) input.processKeys([{ widget }], []);
      return count;
    };
    expect(run(0)).toBe(1);
    expect(run(4)).toBe(3); // cycles 1, 5, 9
    expect(run(-1)).toBe(10);
  });

  test('a binding sends the click only when the op is enabled (bda.a), as on the arrow-key viewport widget', () => {
    const sent: number[] = [];
    const widget = { id: 1, alive: true, keyBindings: new Map(), listeners: new Map() };
    const input = new Rs623Input({ runtime: { settings: () => 1 << 2 }, out: { ifButton: (op: number) => sent.push(op) } } as any) as any;
    input.keyOperate(widget, 1); input.keyOperate(widget, 2);
    expect(sent).toEqual([2]);
  });
});

describe('CS2 202 / 203 (ot.b / ot.d)', () => {
  test('restacking moves a component above or below its siblings', async () => {
    const state = new InterfaceState(null as any);
    const widgets = [1, 2, 3].map(id => ({ id: 7 << 16 | id, alive: true, revision: 0 }) as any);
    (state as any).groups.set(7, new Map(widgets.map((w, i) => [i + 1, w])));
    const commands = new WidgetCommands(Object.assign(state, { require: async () => widgets[0] }));
    const run = (op: number) => commands.execute(op, false, { popInt: () => widgets[0].id, pushInt: () => {}, popString: () => '', pushString: () => {} });
    await run(202); expect(widgets.map(drawOrder)).toEqual([4, 2, 3]);
    await run(203); expect(widgets.map(drawOrder)).toEqual([1, 2, 3]);
  });
});
