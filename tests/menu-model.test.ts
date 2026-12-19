import { expect, test } from 'bun:test';
import { Action, TARGET_ACTIONS } from '../src/menu/actions.ts';
import { cancelEntry, defaultEntry, finalizeMenu, makeEntry, entryText } from '../src/menu/model.ts';
import { hoverText, levelColour, npcName } from '../src/menu/text.ts';
import { Rs623Menu, MenuOp } from '../src/ui/menu.ts';

const e = (option: string, action: number, target = '') => makeEntry({ option, action, target });
const order = (list: ReturnType<typeof makeEntry>[]) => finalizeMenu(list).reverse().map(x => `${x.option}:${x.action}`);

test('R1 Cancel is code 1003, bottom row, empty target', () => {
  const c = cancelEntry();
  expect(c).toMatchObject({ option: 'Cancel', target: '', action: 1003, key: 0, q: 0, s: 0, item: -1, selectable: true, otherPlane: false });
  expect(MenuOp.Cancel).toBe(1003);
  const m = new Rs623Menu(); m.reset();
  expect(m.entries.map(x => x.action)).toEqual([1003]);
});

test('R2 entries are refused at 500', () => {
  const m = new Rs623Menu(); m.reset();
  for (let i = 0; i < 600; i++) m.add(e('x', 60));
  expect(m.count).toBe(500);
});

test('R5 reorder: >=1000 stay at the bottom in insertion order, Use/Cast X -> Y on top', () => {
  const list = [cancelEntry(), e('Examine', 1006), e('Walk here', 60), e('Take', 45), e('Use', 20), e('Inspect', 1001), e('Attack', 2021), e('Cast', 57), e('Open', 2)];
  // display top -> bottom: B reversed (57, 20), A reversed (Open, Take, Walk), low reversed (2021, 1001, 1006, 1003)
  expect(order(list)).toEqual(['Cast:57', 'Use:20', 'Open:2', 'Take:45', 'Walk here:60', 'Attack:2021', 'Inspect:1001', 'Examine:1006', 'Cancel:1003']);
  expect([...TARGET_ACTIONS].sort((a, b) => a - b)).toEqual([3, 16, 20, 44, 50, 57, 58]);
});

test('R5 reorder is idempotent and R6 default is the last entry', () => {
  const list = [cancelEntry(), e('Examine', 1006), e('Walk here', 60), e('Talk-to', 48)];
  const once = finalizeMenu(list);
  expect(finalizeMenu(once).map(x => x.option)).toEqual(once.map(x => x.option));
  expect(defaultEntry(once)?.option).toBe('Talk-to');
  expect(defaultEntry([cancelEntry()])).toBeUndefined();
});

test('F1 nothing under pointer: only Cancel, no default (R6)', () => {
  expect(order([cancelEntry()])).toEqual(['Cancel:1003']);
  expect(hoverText([cancelEntry()])).toBeUndefined();
});

test('R51 level colours with exact boundaries (F8-F14)', () => {
  const own = 10;
  const at = (d: number) => levelColour(own - d, own); // d = own - other
  expect(at(0)).toBe('<col=ffff00>');
  expect(at(-1)).toBe('<col=ffb000>'); expect(at(-3)).toBe('<col=ffb000>'); expect(at(-4)).toBe('<col=ff7000>');
  expect(at(-6)).toBe('<col=ff7000>'); expect(at(-7)).toBe('<col=ff3000>');
  expect(at(-9)).toBe('<col=ff3000>'); expect(at(-10)).toBe('<col=ff0000>');
  expect(at(1)).toBe('<col=c0ff00>'); expect(at(3)).toBe('<col=c0ff00>'); expect(at(4)).toBe('<col=80ff00>');
  expect(at(6)).toBe('<col=80ff00>'); expect(at(7)).toBe('<col=40ff00>');
  expect(at(9)).toBe('<col=40ff00>'); expect(at(10)).toBe('<col=00ff00>');
});

test('F5/F6 NPC name with level suffix', () => {
  expect(npcName('Chicken', 1, 3)).toBe('Chicken<col=c0ff00> (level: 1)');
  expect(npcName('Chicken', 1, 30)).toBe('Chicken<col=00ff00> (level: 1)');
  expect(npcName('Hans', 0, 30)).toBe('Hans');
});

test('F73/F74 hover text: "N more options" counts entries minus Cancel and the default', () => {
  const chicken = '<col=ffff00>Chicken<col=00ff00> (level: 1)';
  const four = [cancelEntry(), makeEntry({ option: 'Examine', target: chicken, action: 1006 }), makeEntry({ option: 'Walk here', action: 60 }), makeEntry({ option: 'Attack', target: chicken, action: 21 })];
  expect(hoverText(four)).toBe(`Attack ${chicken}<col=ffffff> / 2 more options`);
  expect(hoverText(four.slice(0, 3))).toBe('Walk here<col=ffffff> / 1 more options');
  expect(hoverText([cancelEntry(), makeEntry({ option: 'Walk here', action: 60 })])).toBe('Walk here');
  expect(entryText({ option: 'Cancel', target: '' })).toBe('Cancel');
});

test('R16/R10 menu helper actions are the client numbers', () => {
  expect(Action.NpcExamine).toBe(1006); expect(Action.GroundExamine).toBe(1009); expect(Action.LocExamine).toBe(1011);
});

test.todo('R7 shift-click variant (debug only, off by default)');
test.todo('R10 left click on a menu whose top entry is 1007 opens the menu');
test.todo('R12 pending drag / release executes or opens (M6)');
test.todo('R13-R16 open menu click/close semantics (M6)');
test.todo('R20-R29 menu geometry and drawing: F75 width, F76/F77 clamping, F78 skinned hit test (M6)');
test.todo('R30-R34 hover text drawing: target-mode idle text R31, jitter alpha R34 (M4/M6)');
