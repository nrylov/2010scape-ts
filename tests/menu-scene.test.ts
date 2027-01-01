import { expect, test } from 'bun:test';
import { MenuDefs, onMinimap, resolveTransforms, decodeNpcDef, transformTarget } from '../src/menu/defs.ts';
import { playerLabel } from '../src/menu/scene.ts';
import { CANCEL, display, itemDef, locDef, npcDef, rows } from './menu-helpers.ts';

const Y = '<col=ffff00>', W = '<col=ffffff>', O = '<col=ff9040>', L = '<col=00ffff>';
const WALK = 'Walk here |  | 60';
const npc = (index = 5, id = 1) => ({ kind: 'npc' as const, index });
const chickenT = `${Y}Chicken<col=c0ff00> (level: 1)`;
const chicken = npcDef({ id: 1, name: 'Chicken', level: 1, options: [null, 'Attack', null, null, null] });

test('F2 terrain only / F3 server Walk here text+cursor / F4 Face here', () => {
  expect(rows({}, [])).toEqual([WALK, CANCEL]);
  expect(rows({}, [], null)).toEqual([CANCEL]);
  expect(display({ walkText: 'Go here', walkCursor: 12 }, [], { x: 10, y: 20 })[0]).toMatchObject({ option: 'Go here', action: 60, cursor: 12 });
  expect(rows({ faceHere: true }, [])).toEqual([WALK, 'Face here |  | 17', CANCEL]);
});

test('F5 chicken: Attack above Walk here above Examine (owner screenshot)', () => {
  const f = { npcs: [chicken], npcAt: [{ index: 5, id: 1 }], self: { combat: 3 } };
  expect(rows(f, [npc()])).toEqual([`Attack | ${chickenT} | 21`, WALK, `Examine | ${chickenT} | 1006`, CANCEL]);
});
test('F6 own level 30 -> green suffix', () => {
  const f = { npcs: [chicken], npcAt: [{ index: 5, id: 1 }], self: { combat: 30 } };
  expect(display(f, [npc()])[0].target).toBe(`${Y}Chicken<col=00ff00> (level: 1)`);
});
test('F7 Hans: Talk-to, Walk here, Examine; no level suffix', () => {
  const f = { npcs: [npcDef({ id: 0, name: 'Hans', options: ['Talk-to', null, null, null, null] })], npcAt: [{ index: 5, id: 0 }] };
  expect(rows(f, [npc()])).toEqual([`Talk-to | ${Y}Hans | 48`, WALK, `Examine | ${Y}Hans | 1006`, CANCEL]);
});
test('F15-F17 Attack on a higher level NPC is de-prioritised below Examine; J=0 and higher own level are ordinary', () => {
  const base = { id: 2, name: 'Guard', level: 50, options: ['Attack', null, null, null, null] };
  const t = `${Y}Guard<col=ff0000> (level: 50)`;
  const f = (priority: number, combat: number) => ({ npcs: [npcDef({ ...base, priority })], npcAt: [{ index: 5, id: 2 }], self: { combat } });
  expect(rows(f(1, 20), [npc()])).toEqual([WALK, `Examine | ${t} | 1006`, `Attack | ${t} | 2048`, CANCEL]);
  const own60 = `${Y}Guard<col=00ff00> (level: 50)`;
  expect(rows(f(1, 60), [npc()])).toEqual([`Attack | ${own60} | 48`, WALK, `Examine | ${own60} | 1006`, CANCEL]);
  expect(rows(f(0, 20), [npc()])).toEqual([`Attack | ${t} | 48`, WALK, `Examine | ${t} | 1006`, CANCEL]);
});
test('F18 option order: Attack, Talk-to, Pickpocket, Trade', () => {
  const d = npcDef({ id: 3, name: 'Man', options: ['Talk-to', 'Attack', 'Pickpocket', null, 'Trade'] });
  const r = rows({ npcs: [d], npcAt: [{ index: 5, id: 3 }], self: { combat: 30 } }, [npc()]).map(x => x.split(' | ')[0] + ' ' + x.split(' | ')[2]);
  expect(r).toEqual(['Attack 21', 'Talk-to 48', 'Pickpocket 30', 'Trade 18', 'Walk here 60', 'Examine 1006', 'Cancel 1003']);
});
test('F19/F21/F22 invisible, unclickable and option-less NPCs', () => {
  expect(rows({ npcs: [], npcAt: [{ index: 5, id: 9 }] }, [npc()])).toEqual([WALK, CANCEL]);
  expect(rows({ npcs: [npcDef({ id: 9, name: 'X', clickable: false, options: ['Talk-to', null, null, null, null] })], npcAt: [{ index: 5, id: 9 }] }, [npc()])).toEqual([WALK, CANCEL]);
  expect(rows({ npcs: [npcDef({ id: 9, name: 'Thing' })], npcAt: [{ index: 5, id: 9 }] }, [npc()])).toEqual([WALK, `Examine | ${Y}Thing | 1006`, CANCEL]);
});
test('F23 per-option cursor and attack cursor', () => {
  const d = npcDef({ id: 4, name: 'Hans', options: ['Talk-to', 'Attack', null, null, null], cursors: [7, -1, -1, -1, -1], attackCursor: 42 });
  const e = display({ npcs: [d], npcAt: [{ index: 5, id: 4 }] }, [npc()]);
  expect(e.find(x => x.option === 'Talk-to')!.cursor).toBe(7);
  expect(e.find(x => x.option === 'Attack')!.cursor).toBe(42);
});
test('F20/F82 multi-form NPC: transformed name/ops and Examine id', () => {
  const base = npcDef({ id: 10, name: 'Form', varbit: 100, transforms: [11, 12, -1] });
  const guard = npcDef({ id: 12, name: 'Guard', options: ['Talk-to', null, null, null, null] });
  const f = { npcs: [base, npcDef({ id: 11, name: 'Other' }), guard], npcAt: [{ index: 5, id: 10 }] };
  // The fixture defs do not resolve transforms by themselves: resolve like MenuDefs does and feed the result.
  const vars = { varbit: (id: number) => (id === 100 ? 1 : 0), varp: () => 0 };
  const get = (id: number) => f.npcs.find(d => d.id === id) ?? null;
  expect(resolveTransforms(base, get, vars)?.id).toBe(12);
  const e = display({ ...f, alias: { 10: 12 } }, [npc()]); // the lookup of raw id 10 returns the resolved definition
  expect(e.find(x => x.option === 'Examine')).toMatchObject({ target: `${Y}Guard`, aux: 12 });
});
test('R49 transform targets: out of range or -1 use the last entry; null last entry hides it', () => {
  const vars = (v: number) => ({ varbit: () => v, varp: () => v });
  const list = [5, -1, 7];
  expect(transformTarget(1, -1, list, vars(0))).toBe(5);
  expect(transformTarget(1, -1, list, vars(1))).toBe(7); // entry -1 -> default
  expect(transformTarget(1, -1, list, vars(2))).toBe(7); // >= length-1
  expect(transformTarget(1, -1, list, vars(-1))).toBe(7);
  expect(transformTarget(-1, 3, [4, -1], vars(0))).toBe(4); // varp when no varbit
  const a = { id: 1, transforms: [-1], varbit: 1, varp: -1 };
  expect(resolveTransforms(a, () => null, vars(0))).toBeNull();
});
test('F24 co-located actors: hit order decides; the later hit is higher', () => {
  const a = npcDef({ id: 1, name: 'A', options: ['Talk-to', null, null, null, null] }), b = npcDef({ id: 2, name: 'B', options: ['Talk-to', null, null, null, null] });
  const f = { npcs: [a, b], npcAt: [{ index: 5, id: 1 }, { index: 6, id: 2 }] };
  const r = rows(f, [{ kind: 'npc', index: 5 }, { kind: 'npc', index: 6 }]).map(x => x.split(' | ')[0] + x.split(' | ')[1]);
  expect(r.slice(0, 2)).toEqual([`Talk-to${Y}B`, `Talk-to${Y}A`]);
});
test('R49 NPCs on other planes get no entries', () => {
  expect(rows({ npcs: [chicken], npcAt: [{ index: 5, id: 1, plane: 1 }] }, [npc()])).toEqual([WALK, CANCEL]);
});

// ---------------------------------------------------------------- players
const follow = { text: 'Follow', cursor: -1, priority: true }, trade = { text: 'Trade with', cursor: -1, priority: true };
const player = (extra = {}) => ({ index: 7, name: 'Bob', combat: 50, ...extra });
const ph = { kind: 'player' as const, index: 7 };
test('F26 player options from the server, Walk here named after the player', () => {
  const r = rows({ players: [player()], options: { 1: follow, 3: trade }, self: { combat: 50 } }, [ph]);
  expect(r).toEqual([`Follow | ${W}Bob${Y} (level: 50) | 15`, `Trade with | ${W}Bob${Y} (level: 50) | 9`, `Walk here | ${W}Bob | 60`, CANCEL]);
});
test('F27-F30 Attack priority: level rule and team override', () => {
  const o = { 1: follow, 3: trade, 2: { text: 'Attack', cursor: -1, priority: true } };
  const act = (self: object, p: object) => display({ players: [player(p)], options: o, self }, [ph]).find(e => e.option === 'Attack')!.action;
  expect(act({ combat: 40 }, {})).toBe(2049);
  expect(act({ combat: 60 }, {})).toBe(49);
  expect(act({ combat: 60, team: 3 }, { team: 3 })).toBe(2049);
  expect(act({ combat: 40, team: 3 }, { team: 4 })).toBe(49);
});
test('F31 priority byte 0 puts the option below Walk here; F32/F33 are in the packet handler (see menu-options)', () => {
  const r = rows({ players: [player()], options: { 5: { text: 'Challenge', cursor: 9, priority: false } }, self: { combat: 50 } }, [ph]);
  expect(r[r.length - 2]).toBe(`Challenge | ${W}Bob${Y} (level: 50) | 2022`);
  expect(display({ players: [player()], options: { 5: { text: 'Challenge', cursor: 9, priority: false } } }, [ph]).find(e => e.option === 'Challenge')!.cursor).toBe(9);
});
test('F34-F38 player label: skill, name only, summoning bonus and the ad colour rule', () => {
  const own = { index: 1, x: 0, y: 0, plane: 0, name: 'Me', combat: 60, ad: 5 };
  const p = (extra: object) => ({ index: 7, x: 0, y: 0, plane: 0, name: 'Bob', combat: 75, ad: 5, ...extra });
  expect(playerLabel(p({ skill: -1 }), own)).toBe('Bob');
  expect(playerLabel(p({ skill: 1200 }), own)).toBe('Bob (skill: 1200)');
  expect(playerLabel({ ...p({ combat: 100, combatTotal: 103 }), ad: -1 }, { ...own, combat: 100 })).toBe('Bob<col=ffff00> (level: 100+3)');
  expect(playerLabel(p({}), own)).toBe('Bob<col=ff0000> (level: 75)'); // diff 15 is not > 5+6+5: plain rn colour (MENUS.md F37 says ff7000, but rn.a gives ff0000 for d=-15)
  expect(playerLabel(p({ ad: 1 }), { ...own, ad: 1 })).toBe('Bob<col=ffffff> (level: 75)'); // 15 > 1+6+5
});
test('F39-F41 self and two players', () => {
  expect(rows({}, [{ kind: 'self' }])).toEqual([WALK, CANCEL]);
  const t = { verb: 'Cast', name: '<col=00ff00>Cure Me<col=ffffff>', mask: 0x10 };
  expect(rows({ target: t }, [{ kind: 'self' }])).toEqual([`Cast | <col=00ff00>Cure Me<col=ffffff> -> ${W}Self | 50`, WALK, CANCEL]);
  const r = rows({ players: [player(), player({ index: 8, name: 'Al' })], options: { 1: follow } }, [ph, { kind: 'player', index: 8 }]);
  expect(r.find(x => x.startsWith('Walk here'))).toBe(`Walk here | ${W}Al | 60`);
});
test('R52-R54 players on other planes and the use-on-player entry (F58)', () => {
  expect(rows({ players: [player({ plane: 1 })], options: { 1: follow } }, [ph])).toEqual([WALK, CANCEL]);
  const t = { verb: 'Use', name: 'Bronze dagger<col=ffffff>', mask: 8 };
  const r = rows({ players: [player()], options: { 1: follow }, target: t, self: { combat: 50 } }, [ph]);
  expect(r[0]).toBe(`Use | Bronze dagger<col=ffffff> -> ${W}Bob${Y} (level: 50) | 16`);
});

// ---------------------------------------------------------------- locs
const door = locDef({ id: 20, name: 'Door', actions: ['Open', null, null, null, null] });
test('F46 door: Open, Walk here, Examine in cyan', () => {
  const lh = { kind: 'loc' as const, id: 20, x: 10, y: 20, plane: 0 };
  expect(rows({ locs: [door] }, [lh])).toEqual([`Open | ${L}Door | 2`, WALK, `Examine | ${L}Door | 1011`, CANCEL]);
});
test('F47 op5 goes to the bottom group in insertion order', () => {
  const d = locDef({ id: 21, name: 'Thing', actions: ['Open', null, null, null, 'Inspect'] });
  const r = rows({ locs: [d] }, [{ kind: 'loc', id: 21, x: 1, y: 2, plane: 0 }]).map(x => x.split(' | ')[0] + ' ' + x.split(' | ')[2]);
  expect(r).toEqual(['Open 2', 'Walk here 60', 'Examine 1011', 'Inspect 1001', 'Cancel 1003']);
});
test('F48/F49 loc with null transform has no entries; transformed loc keys: op = base id, examine = transformed id', () => {
  expect(rows({ locs: [] }, [{ kind: 'loc', id: 99, x: 1, y: 2, plane: 0 }])).toEqual([WALK, CANCEL]);
  const base = 30, transformed = locDef({ id: 31, name: 'Open door', actions: ['Close', null, null, null, null] });
  const e = display({ locs: [transformed], alias: { 30: 31 } }, [{ kind: 'loc', id: base, x: 5, y: 6, plane: 0 }]);
  expect(e.find(x => x.option === 'Close')).toMatchObject({ key: base, q: 5, s: 6 });
  expect(e.find(x => x.option === 'Examine')).toMatchObject({ key: 31 });
});
test('R47 locs on other planes are ignored', () => {
  expect(rows({ locs: [door] }, [{ kind: 'loc', id: 20, x: 10, y: 20, plane: 2 }])).toEqual([WALK, CANCEL]);
});

// ---------------------------------------------------------------- ground items
test('F42 tile stack: most valuable item on top, no amounts in the target', () => {
  const a = itemDef({ id: 1, name: 'Sword', value: 10 }), b = itemDef({ id: 2, name: 'Coins', value: 1, stackable: true });
  const f = { items: [a, b], ground: [{ id: 1, amount: 1, x: 10, y: 20, plane: 0 }, { id: 2, amount: 99, x: 10, y: 20, plane: 0 }] };
  expect(rows(f, [{ kind: 'ground', x: 10, y: 20, plane: 0 }])).toEqual([
    `Take | ${O}Coins | 45`, `Take | ${O}Sword | 45`, WALK, `Examine | ${O}Coins | 1009`, `Examine | ${O}Sword | 1009`, CANCEL]);
});
test('F43-F45 default Take is op3 (45); other ops use their codes; tile mismatch hides items', () => {
  const d = itemDef({ id: 3, name: 'Thing', groundOptions: ['A', null, 'Take', null, 'Z'] });
  const e = display({ items: [d], ground: [{ id: 3, amount: 5, x: 10, y: 20, plane: 0 }] }, [{ kind: 'ground', x: 10, y: 20, plane: 0 }]);
  expect(e.filter(x => x.target).map(x => `${x.option}:${x.action}`)).toEqual(['A:6', 'Take:45', 'Z:25', 'Examine:1009']);
  expect(e.find(x => x.option === 'Take')!.target).toBe(`${O}Thing`);
  expect(rows({ items: [d], ground: [{ id: 3, amount: 1, x: 99, y: 20, plane: 0 }] }, [{ kind: 'ground', x: 10, y: 20, plane: 0 }])).toEqual([WALK, CANCEL]);
});
test('F51 hit list [loc, npc, tile item] ordering', () => {
  const it = itemDef({ id: 5, name: 'Bones' }), n = npcDef({ id: 6, name: 'Man', options: ['Talk-to', null, null, null, null] });
  const f = { locs: [door], npcs: [n], npcAt: [{ index: 5, id: 6 }], items: [it], ground: [{ id: 5, amount: 1, x: 10, y: 20, plane: 0 }] };
  const hits = [{ kind: 'loc' as const, id: 20, x: 10, y: 20, plane: 0 }, npc(5, 6), { kind: 'ground' as const, x: 10, y: 20, plane: 0 }];
  expect(rows(f, hits).map(x => x.split(' | ')[0] + ' ' + x.split(' | ')[2])).toEqual(['Take 45', 'Talk-to 48', 'Open 2', 'Walk here 60', 'Examine 1009', 'Examine 1006', 'Examine 1011', 'Cancel 1003']);
});

// ---------------------------------------------------------------- target mode
test('F52/F53/F54 item on NPC: the Use entry goes on top, only with the NPC mask bit', () => {
  const t = { verb: 'Use', name: `Bronze dagger${W}`, mask: 2 };
  const f = { npcs: [chicken], npcAt: [{ index: 5, id: 1 }], target: t };
  expect(rows(f, [npc()])).toEqual([`Use | Bronze dagger${W} -> ${chickenT} | 20`, `Attack | ${chickenT} | 21`, WALK, `Examine | ${chickenT} | 1006`, CANCEL]);
  expect(rows({ ...f, target: { ...t, mask: 4 } }, [npc()])).toEqual([`Attack | ${chickenT} | 21`, WALK, `Examine | ${chickenT} | 1006`, CANCEL]);
});
test('F55-F57 tile, loc and ground item targets', () => {
  const tile = { verb: 'Cast', name: `Fire Strike${W}`, mask: 0x40 };
  expect(rows({ target: tile }, [])).toEqual([`Cast |  -> | 57`, CANCEL]); // no Walk here
  const lt = { ...tile, mask: 4 };
  expect(rows({ locs: [door], target: lt }, [{ kind: 'loc', id: 20, x: 10, y: 20, plane: 0 }])[0]).toBe(`Cast | Fire Strike${W} -> ${L}Door | 44`);
  const gt = { ...tile, mask: 1 }, it = itemDef({ id: 5, name: 'Bones' });
  expect(rows({ items: [it], ground: [{ id: 5, amount: 1, x: 10, y: 20, plane: 0 }], target: gt }, [{ kind: 'ground', x: 10, y: 20, plane: 0 }])[0]).toBe(`Cast | Fire Strike${W} -> ${O}Bones | 58`);
});

test('NPC definition decoder reads level, ops, priority and cursors (client rb.a)', () => {
  // name "Chicken"(2), op 31 "Attack", op 95 level 1, op 137 attack cursor 42, op 12 size 2, end
  const bytes = Uint8Array.from([2, ...[...'Chicken'].map(c => c.charCodeAt(0)), 0, 31, ...[...'Attack'].map(c => c.charCodeAt(0)), 0, 95, 0, 1, 137, 0, 42, 12, 2, 0]);
  expect(decodeNpcDef(41, bytes, true)).toMatchObject({ name: 'Chicken', options: [null, 'Attack', null, null, null], level: 1, attackCursor: 42, size: 2, priority: 1, clickable: true });
  expect(decodeNpcDef(41, Uint8Array.from([158, 107, 0]), true)).toMatchObject({ priority: 1, clickable: false });
  expect(decodeNpcDef(41, Uint8Array.from([159, 0]), true).priority).toBe(0);
  // members-only options 150-154 are dropped on free worlds
  const m = Uint8Array.from([150, 65, 0, 0]);
  expect(decodeNpcDef(1, m, true).options[0]).toBe('A'); expect(decodeNpcDef(1, m, false).options[0]).toBeNull();
});

test('minimap dot rule (client eu.a): current form, opcode 93, opcode 107; opcode 142 replaces the dot', async () => {
  const at = (...b: number[]) => decodeNpcDef(1, Uint8Array.from([...b, 0]), true);
  expect(onMinimap(at())).toBe(true); expect(onMinimap(at(93))).toBe(false); expect(onMinimap(at(107))).toBe(false); expect(onMinimap(null)).toBe(false); expect(onMinimap(undefined)).toBe(false);
  expect(at().mapFunction).toBe(-1); expect(at(142, 1, 2).mapFunction).toBe(258);
  // The Blood Pact: 9633 (Xenia) and 9632 (Ilona) are multi-form spawns on varbit 7238 (here varp 1, bits 0-6): Xenia 0 -> 100, else none; Ilona 2 -> 101, else none
  const multi = (list: number[]) => Uint8Array.from([106, 7238 >> 8, 7238 & 255, 255, 255, list.length - 1, ...list.flatMap(v => [(v >> 8) & 255, v & 255]), 0]);
  const npcs = new Map([[33, multi([100 + 9600, -1, -1])], [32, multi([-1, -1, 101 + 9600])]]), forms = new Map([[(9700 & 127), Uint8Array.from([2, 88, 0, 0])], [(9701 & 127), Uint8Array.from([2, 73, 0, 0])]]);
  const cache = { files: async (a: number, g: number) => a === 22 ? new Map([[7238 & 1023, Uint8Array.from([1, 0, 1, 0, 6, 0])]]) : g === (9632 >>> 7) ? new Map([...[...npcs].map(([k, v]) => [(9600 + k) & 127, v] as const), ...(9700 >>> 7 === 9632 >>> 7 ? forms : [])]) : forms };
  let quest = 0, sent: number | undefined; const defs = new MenuDefs(cache, () => undefined, () => quest, undefined, () => sent);
  const shown = async () => { for (let i = 0; i < 6; i++) { defs.npc(9632); defs.npc(9633); await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); } return [onMinimap(defs.npc(9633)), onMinimap(defs.npc(9632))]; };
  quest = 1; expect(defs.npc(9633)).toBeUndefined(); expect(await shown()).toEqual([false, false]);
  quest = 0; expect(await shown()).toEqual([true, false]);
  quest = 2; expect(await shown()).toEqual([false, true]);
  sent = 1; expect(await shown()).toEqual([false, false]); // a varbit packet wins over the varp
});

test.todo('R44 co-located actors are added before the primary actor (F24/F25) - needs M3 model picking');
test.todo('R43 hit list order by draw depth - needs M3 model picking');
test.todo('R48 loc ops 150-154 only on members worlds - src/scene/defs.ts decodes them unconditionally');
test.todo('R50 NPC J default for non-RuneScape games - not applicable in 623 RuneScape');
test.todo('R55 greyed other-plane player line - unreachable in game=0 (R43)');
test.todo('R58 minimap entries (F71/F72) - minimap walk still handled in src/ui/Rs623Ui.ts via onMinimapWalk');
test.todo('R71 target param check (NPC/loc/item/widget params vs the param type default) - needs param-type defaults and loc/NPC param decoding');
// R3/R4/R61c/F62-F70 widget builders: tests/menu-widget.test.ts

test('noted ground item takes its name and value from the item it stands for', async () => {
  // Item 2: name "Logs", value 4. Item 3: a note (noteId 2, noteTemplate 799) with no name of its own.
  const files = new Map([[2, new Uint8Array([2, ...new TextEncoder().encode('Logs'), 0, 12, 0, 0, 0, 4, 0])], [3, new Uint8Array([97, 0, 2, 98, 3, 31, 0])]]);
  const defs = new MenuDefs({ files: async () => files } as never, () => undefined, () => 0);
  defs.item(3); await Bun.sleep(0);
  expect(defs.item(3)).toMatchObject({ name: 'Logs', value: 4, stackable: true });
});
