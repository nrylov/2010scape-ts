import { expect, test } from 'bun:test';
import { createWidgetDefinition } from '../src/ui/widget.ts';
import { Rs623Input, type InputHost } from '../src/ui/input.ts';
import { Rs623Menu } from '../src/ui/menu.ts';
import { dispatchEntry } from '../src/menu/dispatch.ts';
import { buildSceneEntries } from '../src/menu/scene.ts';
import { finalizeMenu, cancelEntry } from '../src/menu/model.ts';
import { Rs623Outgoing } from '../src/ui/outgoing.ts';
import { state, npcDef } from './menu-helpers.ts';

type W = any;
/** Events bits: op n = bit n, Continue = bit 0, target-select = bit 22, target mask = bits 11-17, drop target = bit 21. */
const ev = { op: (n: number) => 1 << n, cont: 1, useTarget: 1 << 22, mask: (m: number) => m << 11, dropTarget: 1 << 21, dragDepth: (d: number) => d << 18 };
let nextId = 1;
function widget(p: Record<string, unknown> = {}, settings = 0): W {
  const d = createWidgetDefinition(0x00950000 + nextId++, 5);
  return { ...d, childIndex: 0, children: [], listeners: new Map(), pauseCursor: -1, itemId: -1, alive: true, settingsOverride: settings, opBase: '<col=ff9040>Logs', ...p };
}
function setup(widgets: W[]) {
  const sent: { op: number; body: number[] }[] = [];
  const fired: number[] = [];
  const host = {
    runtime: { settings: (w: W) => w.settingsOverride, event: async (_w: W, c: number) => { fired.push(c); } },
    out: new Rs623Outgoing((op: number, body: Uint8Array) => { sent.push({ op, body: [...body] }); }),
    menu: new Rs623Menu(),
    hits: () => widgets.map(w => ({ widget: w, x: 0, y: 0, clip: [0, 0, 100, 100] })),
    invalidate() {}, frameSize: () => ({ width: 765, height: 503 }),
  } as unknown as InputHost;
  const input = new Rs623Input(host); input.move(5, 5);
  return { input, sent, fired, host };
}
const rows = (input: Rs623Input) => input.buildMenu(new Rs623Menu()).entries.map(e => `${e.option} | ${e.action} | ${e.key}`).reverse();

test('F60 ops 1 and 10: op1..5 as 59 (key n), op6..10 as 1007, Continue off, mask 0', () => {
  const w = widget({ options: [null, 'Wield', null, null, null, null, null, null, null, 'Examine'] }, ev.op(2) | ev.op(10));
  const { input } = setup([w]);
  expect(rows(input)).toEqual(['Wield | 59 | 2', 'Examine | 1007 | 10', 'Cancel | 1003 | 0']);
});
test('F61/F62 the Use entry (19) requires a target mask and a non-blank target verb Xc; no "Use" fallback', () => {
  const opts = ['Eat', null, null, null, 'Drop'];
  const withVerb = widget({ options: opts, targetVerb: 'Use' }, ev.op(1) | ev.op(5) | ev.mask(0x7f));
  const r = rows(setup([withVerb]).input);
  // R63 display order top -> bottom: op1..5 (ascending), Use, op6..10, Cancel
  expect(r).toEqual(['Eat | 59 | 1', 'Drop | 59 | 5', 'Use | 19 | 0', 'Cancel | 1003 | 0']);
  for (const blank of ['', '   ']) expect(rows(setup([widget({ options: opts, targetVerb: blank }, ev.op(1) | ev.op(5) | ev.mask(0x7f))]).input).some(x => x.includes('| 19 |'))).toBe(false);
  expect(rows(setup([widget({ targetVerb: 'Use' }, 0)]).input).some(x => x.includes('| 19 |'))).toBe(false); // mask 0
});
test('F63/F64/F65 op gating: events bit or onOp hook, non-blank text', () => {
  const o = ['Wield', '  ', 'Drop'];
  expect(rows(setup([widget({ options: o }, 0)]).input)).toEqual(['Cancel | 1003 | 0']);
  const bits = rows(setup([widget({ options: o }, ev.op(1) | ev.op(2) | ev.op(3))]).input);
  expect(bits).toEqual(['Wield | 59 | 1', 'Drop | 59 | 3', 'Cancel | 1003 | 0']);
  const hook = widget({ options: o }, 0); hook.listeners.set(1409, [1]);
  expect(rows(setup([hook]).input)).toEqual(['Wield | 59 | 1', 'Drop | 59 | 3', 'Cancel | 1003 | 0']);
});
test('F66 a widget whose only entries are ops 6-10 has 1007 on top (left click opens the menu, R10)', () => {
  const { input } = setup([widget({ options: [null, null, null, null, null, null, 'Use-x', null, null, 'Examine'] }, ev.op(7) | ev.op(10))]);
  const m = input.buildMenu(new Rs623Menu());
  expect(m.top?.action).toBe(1007);
});
test('F67 Continue: bit 0, K null -> "Continue" (11), custom K text; slot q and Lc s', () => {
  const w = widget({ childIndex: 3 }, ev.cont);
  const { input, sent } = setup([w]);
  const m = input.buildMenu(new Rs623Menu());
  expect(m.top).toMatchObject({ option: 'Continue', action: 11, q: 3, s: w.id });
  expect(widget({ pauseText: 'Click here to continue' }, ev.cont) && rows(setup([widget({ pauseText: 'Click here to continue' }, ev.cont)]).input)[0]).toContain('Click here to continue');
  input.perform(m.top!);
  expect(sent.map(s => s.op)).toEqual([11]);
});
test('F68 target on a widget (3): bit 22 + mask 0x20, verb/name, selected widget not excluded; sorts above everything', () => {
  const w = widget({ options: ['Eat'], targetVerb: 'Use' }, ev.op(1) | ev.useTarget | ev.mask(0x20) | ev.cont);
  const { input } = setup([w]);
  input.selectTarget(w);
  const m = input.buildMenu(new Rs623Menu());
  expect(m.top).toMatchObject({ option: 'Use', target: '<col=ff9040>Logs<col=ffffff> -> <col=ff9040>Logs', action: 3 });
  const noMask = widget({ targetVerb: 'Use' }, ev.useTarget | ev.mask(0x08));
  expect(rows(setup([noMask]).input).some(x => x.includes('| 3 |'))).toBe(false);
});
test('R70 entering target mode: verb Xc (blank -> "Null"), name kc + white, cursors ab/Jc, Use click does not leave, clears a previous target', () => {
  const a = widget({ targetVerb: 'Cast', opBase: '<col=00ff00>Wind Strike', targetOverCursor: 5, targetLeaveCursor: 6 }, ev.mask(0x0e));
  const b = widget({ targetVerb: '', opBase: 'Thing' }, ev.mask(0x02));
  const { input, fired } = setup([a, b]);
  a.listeners.set(1416, [1]); a.listeners.set(1406, [1]);
  input.selectTarget(a);
  expect(input.target).toMatchObject({ verb: 'Cast', name: '<col=00ff00>Wind Strike<col=ffffff>', mask: 0x0e, cursor: 5, leaveCursor: 6 });
  expect(fired).toEqual([1416]);
  input.selectTarget(b);
  expect(fired).toEqual([1416, 1406]); // onTargetLeave of the previous source
  expect(input.target).toMatchObject({ verb: 'Null', name: 'Thing<col=ffffff>' });
  // cursors: entries added without their own cursor take hba.b while a target is active
  input.selectTarget(a);
  const m = input.buildMenu(new Rs623Menu());
  expect(m.entries.every(e => e.cursor === 6)).toBe(true);
});
test('R60/F80 every dispatched action but "Use" leaves target mode; Cancel sends no packet', () => {
  const w = widget({ targetVerb: 'Use' }, ev.mask(0x0e));
  const { input, sent, fired } = setup([w]);
  w.listeners.set(1406, [1]);
  input.selectTarget(w);
  input.perform(cancelEntry());
  expect(input.target).toBeNull(); expect(sent).toEqual([]); expect(fired).toEqual([1406]);
});
test('widget -> widget (item on item) sends packet 70 with the selected source', () => {
  const src = widget({ itemId: 590, childIndex: 4, targetVerb: 'Use' }, ev.mask(0x2e) | ev.useTarget);
  const dst = widget({ itemId: 1511, childIndex: 7, targetVerb: 'Use' }, ev.useTarget | ev.mask(0x2e));
  const { input, sent } = setup([dst]);
  input.selectTarget(src);
  const top = input.buildMenu(new Rs623Menu()).top!;
  expect(top.action).toBe(3);
  input.perform(top);
  expect(sent).toHaveLength(1); expect(sent[0].op).toBe(70); expect(sent[0].body).toHaveLength(16);
  expect(input.target).toBeNull();
});
test('item/spell on scene entities goes through dispatch with the selected component (20/44/58/16/50/57)', () => {
  const sentS: { opcode: number; len: number }[] = [];
  const src = { hash: 0x00950000, slot: 4, item: 590 };
  const t = { verb: 'Use', name: 'Tinderbox<col=ffffff>', mask: 0x7e };
  const st = state({ npcs: [npcDef({ id: 1, name: 'Chicken' })], npcAt: [{ index: 5, id: 1 }], players: [{ index: 8 }], target: t });
  const built = finalizeMenu([cancelEntry(), ...buildSceneEntries(st, [{ kind: 'npc', index: 5 }, { kind: 'player', index: 8 }, { kind: 'self' }], { x: 10, y: 20 })]);
  const codes = built.map(e => e.action).filter(a => [3, 16, 20, 44, 50, 57, 58].includes(a)).sort((a, b) => a - b);
  expect(codes).toEqual([16, 20, 50, 57].filter(c => c !== 57 || t.mask & 0x40));
  for (const e of built) if ([16, 20, 50].includes(e.action)) {
    expect(dispatchEntry(e, { send: (opcode, body) => sentS.push({ opcode, len: body.length }), ctrl: () => false, source: () => src, selfIndex: () => 1 })).toBe(true);
  }
  expect(sentS.map(s => s.opcode).sort()).toEqual([48, 48, 60]);
  expect(dispatchEntry(built.find(e => e.action === 20)!, { send: () => { throw new Error('no source'); }, ctrl: () => false, source: () => undefined, selfIndex: () => 1 })).toBe(false);
});
test('drag completion leaves target mode (rm.a:83) and sends packet 46 for a valid drop target', () => {
  const src = widget({ itemId: 590, childIndex: 0, dragDeadZone: 0, dragDeadTime: 0, targetVerb: 'Use' }, ev.dragDepth(1) | ev.mask(0x2e));
  const dst = widget({ itemId: 1511, childIndex: 1 }, ev.dropTarget);
  const { input, sent } = setup([src, dst]);
  input.selectTarget(src);
  input.move(10, 10); input.press(10, 10); input.beginPress(10, 10);
  input.move(50, 50); input.pointer.down = true; input.step(); input.step();
  expect(input.drag?.active).toBe(true);
  input.release(50, 50); expect(input.endPress(50, 50)).toBe(true);
  expect(input.target).toBeNull();
  expect(sent.map(s => s.op)).toEqual([46]);
});

test('F70 overlapping components: the later one in paint order is higher (R3)', () => {
  const a = widget({ options: ['Alpha'] }, ev.op(1)), b = widget({ options: ['Beta'] }, ev.op(1));
  expect(rows(setup([a, b]).input)).toEqual(['Beta | 59 | 1', 'Alpha | 59 | 1', 'Cancel | 1003 | 0']);
});
test('F69 a click-blocking component (cd) wipes the entries of everything below it (R4)', () => {
  const below = widget({ options: ['Below'] }, ev.op(1)), block = widget({ noClickThrough: true }, 0), above = widget({ options: ['Above'] }, ev.op(1));
  expect(rows(setup([below, block, above]).input)).toEqual(['Above | 59 | 1', 'Cancel | 1003 | 0']);
  expect(rows(setup([below, block]).input)).toEqual(['Cancel | 1003 | 0']);
});
test('client.java:1764 the selected component disappearing (interface closed) leaves target mode', () => {
  const w = widget({ targetVerb: 'Cast' }, ev.mask(0x0e));
  const { input } = setup([w]);
  input.selectTarget(w); expect(input.target).not.toBeNull();
  w.alive = false; input.step();
  expect(input.target).toBeNull();
});

// Content-type components add their entries inside the widget walk (client.java:1512-1558) and the world map's element ops after it
// (rba.a -> rw.a): a button painted above the minimap / map keeps its left click (regression: the world map's Close button did nothing on
// left click because the map view took the press before the walk).
test('content entries come in walk order: a button above the minimap wins the left click; Walk here stays below it', () => {
  const minimap = widget({ contentType: 1338 }), compass = widget({ options: ['Face North'] }, ev.op(1));
  const { input, host } = setup([minimap, compass]);
  (host as any).contentEntries = (m: Rs623Menu, h: any) => { if (h.widget.contentType === 1338) m.add({ ...cancelEntry(), option: 'Walk here', action: 60, key: 1 }); };
  expect(rows(input)).toEqual(['Face North | 59 | 1', 'Walk here | 60 | 1', 'Cancel | 1003 | 0']);
  const { input: alone, host: h2 } = setup([minimap]);
  (h2 as any).contentEntries = (host as any).contentEntries;
  expect(alone.buildMenu(new Rs623Menu()).top?.option).toBe('Walk here');
});
test('world-map element ops (after the walk, actions >= 1000) sort below an interface op such as Close', () => {
  const map = widget({ contentType: 1400 }), close = widget({ options: ['Close'] }, ev.op(1));
  const { input, host } = setup([map, close]);
  (host as any).afterWalk = (m: Rs623Menu) => { m.add({ ...cancelEntry(), option: 'Open', target: 'Map', action: 1002, key: 491 }); };
  expect(rows(input)).toEqual(['Close | 59 | 1', 'Open | 1002 | 491', 'Cancel | 1003 | 0']);
  const { input: mapOnly, host: h2 } = setup([map]);
  (h2 as any).afterWalk = (host as any).afterWalk;
  expect(mapOnly.buildMenu(new Rs623Menu()).top?.action).toBe(1002);
});

test('a dialog backdrop hides what is below it, and a caption without an onOp hook has no op (lobby "Ok" button)', () => {
  const below = widget({}, 0), backdrop = widget({ noClickThrough: true }, 0), button = widget({ options: ['Ok'], listeners: new Map([[1409, [3019, -1, '']]]) as never }, 0), caption = widget({ options: ['Ok'] }, 0);
  const { input } = setup([below, backdrop, button, caption]);
  expect(input.reachableAt(5, 5).map(h => h.widget)).toEqual([backdrop, button, caption] as never);
  expect([button, caption].map(w => input.opsOf(w).length)).toEqual([1, 0]);
  expect(setup([below, button]).input.reachableAt(5, 5)).toHaveLength(2);
});
