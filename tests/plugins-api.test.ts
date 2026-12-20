import { beforeEach, expect, test } from 'bun:test';
import { ServerOp } from '../src/game/shared/protocol.ts';
import type { MenuEntry } from '../src/plugins/api.ts';
import { evaluateSandboxed, loadPlugin, addDynamicPlugin, removeDynamicPlugin, restoreDynamicPlugins } from '../src/plugins/loader.ts';
import { PluginManager } from '../src/plugins/manager.ts';
import { entryView, menuApi, menuEntryId, targetName } from '../src/plugins/menu-api.ts';
import { WorldObserver } from '../src/plugins/observer.ts';
import { actorId, makeGraphics } from '../src/plugins/overlay.ts';
import { fakeWorld, resetStorage, services, widget } from './plugins-helpers.ts';

beforeEach(resetStorage);
const mgr = (w = fakeWorld(), widgets = [] as ReturnType<typeof widget>[]) => { const m = new PluginManager(); m.services = services(w, widgets); return m; };
const ctxOf = (m: PluginManager) => { let c: any; m.register({ id: 'probe', name: 'probe', enabledByDefault: true, start(x) { c = x; } }); return c; };

test('actor queries filter by range, name, id and carry definitions', () => {
  const w = fakeWorld();
  w.npcs.set(5, { index: 5, id: 1, x: 3202, y: 3200, plane: 0 }); w.npcs.set(6, { index: 6, id: 2, x: 3230, y: 3200, plane: 0 }); w.npcs.set(7, { index: 7, id: 1, x: 3201, y: 3205, plane: 0, animation: { id: 422, version: 1 } });
  w.players.set(9, { index: 9, x: 3203, y: 3203, plane: 0, name: 'Zezima', combat: 126 }); w.players.set(1, { index: 1, x: 3200, y: 3200, plane: 0, name: 'Me', combat: 3 });
  w.groundItems.push({ id: 995, amount: 50, x: 3201, y: 3200, plane: 0 }, { id: 1511, amount: 1, x: 3210, y: 3200, plane: 0 });
  w.objects.set('a', { id: 10, x: 3204, y: 3200, plane: 0, shape: 10, rotation: 0, removed: false }); w.objects.set('b', { id: 10, x: 3205, y: 3200, plane: 0, shape: 10, rotation: 0, removed: true });
  const m = mgr(w); m.services.staticLocs = () => [{ id: 10, x: 3204, y: 3200, plane: 0, shape: 10, rotation: 0 }, { id: 10, x: 3206, y: 3200, plane: 0, shape: 10, rotation: 0 }, { id: 10, x: 3205, y: 3200, plane: 0, shape: 10, rotation: 0 }];
  const world = ctxOf(m).world;
  expect(world.npcs({ within: 10 }).map((n: any) => n.index)).toEqual([5, 7]);
  expect(world.npcs({ name: 'banker' })[0]).toMatchObject({ index: 6, name: 'Banker', distance: 30 });
  expect(world.npcs({ id: 1 })[0]).toMatchObject({ name: 'Man', combatLevel: 2, options: ['Talk-to', null, 'Pickpocket'] });
  expect(world.npcs({ id: 1 }).find((n: any) => n.index === 7).animation).toBe(422);
  expect(world.players().map((p: any) => p.name)).toEqual(['Zezima']); // the local player is not in players()
  expect(world.player()).toMatchObject({ index: 1, name: 'Me', x: 3200, loggedIn: true });
  expect(world.groundItems({ within: 5 })).toEqual([{ id: 995, name: 'Coins', amount: 50, x: 3201, y: 3200, plane: 0, distance: 1 }]);
  expect(world.locs().map((l: any) => `${l.x}:${l.name}`)).toEqual(['3204:Oak', '3206:Oak']); // removed server loc + static duplicates hidden
  expect(world.npcDef(1)).toMatchObject({ name: 'Man', level: 2 }); expect(world.npcDef(999)).toBeUndefined();
  expect(world.skillName(3)).toBe('Hitpoints');
});
test('world state accessors read varps, varbits, inventory and skills', () => {
  const w = fakeWorld(); w.varps.set(173, 1); w.varbits.set(10, 4); w.levels[0] = 50; w.xp[0] = 101333; w.inventories.set(93, [{ id: 995, amount: 7 }, null]);
  const world = ctxOf(mgr(w)).world;
  expect([world.varp(173), world.varp(1), world.varbit(10), world.level(0), world.xp(0)]).toEqual([1, undefined, 4, 50, 101333]);
  const inv = world.inventory(); inv[0].amount = 1; expect(w.inventories.get(93)![0]!.amount).toBe(7); // copies
  expect(inv).toHaveLength(2);
});
test('widget tree is readable: find by group, content type, text and visibility; children and hidden state', () => {
  const kid = widget({ id: (320 << 16) | 3, childIndex: 0, type: 4, text: 'Attack 50' });
  const root = widget({ id: (320 << 16) | 3, type: 0, children: [kid] });
  const list = [
    widget({ id: (320 << 16) | 1, contentType: 7, text: 'Skills', layout: { x: 5, y: 6, width: 7, height: 8 } }), root,
    widget({ id: (320 << 16) | 2, hidden: true, text: 'secret', sprite: 77 }), widget({ id: (149 << 16) | 0, text: 'Backpack', options: ['', 'Use'] }),
  ];
  const w = ctxOf(mgr(fakeWorld(), list)).widgets;
  expect(w.get(320, 1)).toMatchObject({ group: 320, component: 1, text: 'Skills', contentType: 7, x: 5, y: 6, width: 7, height: 8, hidden: false, visible: true });
  expect(w.get(320, 2)).toMatchObject({ hidden: true, visible: false, sprite: 77 });
  expect(w.find({ group: 320, visibleOnly: true }).map((x: any) => x.component)).toEqual([1, 3, 3]);
  expect(w.find({ text: /^Attack/ })).toHaveLength(1); expect(w.find({ contentType: 7 })).toHaveLength(1);
  expect(w.children((320 << 16) | 3)).toEqual([expect.objectContaining({ text: 'Attack 50', childIndex: 0 })]);
  expect(w.isOpen(149)).toBe(true); expect(w.isOpen(1)).toBe(false);
  expect(w.get(149, 0)!.options).toEqual(['Use']);
  const v = w.get(320, 1); v.text = 'changed'; expect(list[0].text).toBe('Skills'); // views are copies
});

function observed() {
  const w = fakeWorld(), m = mgr(w), seen: [string, any][] = [];
  const obs = new WorldObserver(m, () => m.services);
  let ctx: any; m.register({ id: 'spy', name: 'spy', enabledByDefault: true, start(c) { ctx = c; for (const e of ['gameTick', 'skill', 'inventory', 'chat', 'npcSpawn', 'npcDespawn', 'playerSpawn', 'playerDespawn', 'groundItemSpawn', 'groundItemDespawn', 'animation', 'hitsplat', 'locSpawn', 'locDespawn', 'varp', 'varbit', 'script', 'widgetChanged'] as const) c.on(e, (p: any) => seen.push([e, p])); } });
  return { w, m, obs, seen, ctx, names: () => seen.map(s => s[0]) };
}
test('events: skill, inventory, chat, game tick', () => {
  const { w, obs, seen } = observed();
  w.levels[2] = 10; w.xp[2] = 1154; w.xp[0] = 0; obs.packet(ServerOp.Skill, Uint8Array.of(2)); obs.packet(ServerOp.Skill, Uint8Array.of(0)); // the first packet per skill is only a baseline
  expect(seen).toHaveLength(0);
  w.xp[2] = 1254; w.xp[0] = 83; w.levels[0] = 2; obs.packet(ServerOp.Skill, Uint8Array.of(0)); obs.packet(ServerOp.Skill, Uint8Array.of(2));
  expect(seen.map(s => s[1])).toEqual([
    { skill: 0, name: 'Attack', level: 2, prevLevel: 1, xp: 83, prevXp: 0, gained: 83 },
    { skill: 2, name: 'Strength', level: 10, prevLevel: 10, xp: 1254, prevXp: 1154, gained: 100 },
  ]);
  seen.length = 0;
  w.inventories.set(93, [{ id: 995, amount: 5 }, null]); obs.packet(ServerOp.UpdateInvFull, Uint8Array.of(0, 93));
  expect(seen).toEqual([['inventory', { key: 93, slot: 0, before: null, after: { id: 995, amount: 5 } }]]);
  seen.length = 0;
  w.inventories.get(93)![0]!.amount = 9; w.inventories.get(93)![1] = { id: 1511, amount: 1 }; obs.packet(ServerOp.UpdateInvPartial, Uint8Array.of(0, 93));
  expect(seen.map(s => [s[1].slot, s[1].before?.amount ?? null, s[1].after.amount])).toEqual([[0, 5, 9], [1, null, 1]]);
  seen.length = 0;
  w.messages.push({ type: 0, text: 'You chop down a tree.' }, { type: 99, text: 'x', from: 'bob' }); obs.packet(ServerOp.Message, new Uint8Array(0)); obs.publicChat('Zezima', 'hello');
  expect(seen.map(s => s[1])).toEqual([{ type: 0, kind: 'game', text: 'You chop down a tree.', from: undefined }, { type: 99, kind: 'other', text: 'x', from: 'bob' }, { type: 2, kind: 'public', text: 'hello', from: 'Zezima' }]);
  seen.length = 0; obs.packet(ServerOp.PlayerInfo, new Uint8Array(0)); obs.packet(ServerOp.PlayerInfo, new Uint8Array(0));
  expect(seen.map(s => s[1].tick)).toEqual([1, 2]);
});
test('events: npc/player/ground spawn and despawn, animation changes', () => {
  const { w, obs, seen, names } = observed();
  w.npcs.set(5, { index: 5, id: 1, x: 3201, y: 3200, plane: 0 }); obs.packet(ServerOp.NpcInfo, new Uint8Array(0));
  expect(seen[0]).toMatchObject(['npcSpawn', { npc: { index: 5, name: 'Man', combatLevel: 2, distance: 1 } }]);
  seen.length = 0;
  w.npcs.get(5)!.animation = { id: 422, version: 1 }; obs.packet(ServerOp.NpcInfo, new Uint8Array(0));
  expect(seen).toEqual([['animation', { actor: { kind: 'npc', index: 5, local: false }, animation: 422 }]]);
  seen.length = 0; w.npcs.delete(5); obs.packet(ServerOp.NpcInfo, new Uint8Array(0));
  expect(names()).toEqual(['npcDespawn']); expect(seen[0][1].npc.index).toBe(5);
  seen.length = 0;
  w.players.set(9, { index: 9, x: 3202, y: 3200, plane: 0, name: 'Zezima', combat: 126 }); w.playerAnimation = { id: 711, version: 3 };
  obs.packet(ServerOp.PlayerInfo, new Uint8Array(0));
  expect(names()).toEqual(['playerSpawn', 'animation', 'gameTick']);
  expect(seen[1][1]).toEqual({ actor: { kind: 'player', index: 1, local: true }, animation: 711 });
  seen.length = 0; w.players.delete(9); obs.packet(ServerOp.PlayerInfo, new Uint8Array(0)); expect(names()).toEqual(['playerDespawn', 'gameTick']);
  seen.length = 0;
  w.groundItems.push({ id: 995, amount: 5, x: 3201, y: 3201, plane: 0 }); w.groundRev++; obs.packet(ServerOp.GroundItemAdd, new Uint8Array(0));
  expect(seen).toEqual([['groundItemSpawn', { item: { id: 995, name: 'Coins', amount: 5, x: 3201, y: 3201, plane: 0, distance: 1 } }]]);
  seen.length = 0; w.groundItems[0].amount = 8; w.groundRev++; obs.packet(ServerOp.GroundItemUpdate, new Uint8Array(0));
  expect(names()).toEqual(['groundItemDespawn', 'groundItemSpawn']);
  seen.length = 0; w.groundItems.length = 0; w.groundRev++; obs.packet(ServerOp.GroundItemRemove, new Uint8Array(0)); expect(names()).toEqual(['groundItemDespawn']);
});
test('events: hitsplat, loc, varp/varbit with previous value, script and widget changes', () => {
  const kid = widget({ id: 5 << 16, text: 'a' }); const w = fakeWorld(); const m = mgr(w, [kid]);
  const seen: [string, any][] = []; const obs = new WorldObserver(m, () => m.services);
  m.register({ id: 'spy', name: 'spy', enabledByDefault: true, start(c) { for (const e of ['hitsplat', 'locSpawn', 'locDespawn', 'varp', 'varbit', 'script', 'widgetChanged'] as const) c.on(e, (p: any) => seen.push([e, p])); } });
  obs.hit(true, 5, { damage: 7, type: 1, ratio: 100 }); obs.hit(false, 1, { damage: 0, type: 0, ratio: -1 });
  expect(seen.map(s => s[1].actor)).toEqual([{ kind: 'npc', index: 5, local: false }, { kind: 'player', index: 1, local: true }]);
  seen.length = 0;
  obs.loc({ id: 10, x: 3204, y: 3200, plane: 0, shape: 10, rotation: 0, removed: false }); obs.loc({ id: 10, x: 3204, y: 3200, plane: 0, shape: 10, rotation: 0, removed: true });
  expect(seen.map(s => [s[0], s[1].loc.name])).toEqual([['locSpawn', 'Oak'], ['locDespawn', 'Oak']]);
  seen.length = 0; w.varps.set(173, 1); obs.varChanged('varp', 173); w.varps.set(173, 0); obs.varChanged('varp', 173); w.varbits.set(4, 2); obs.varChanged('varbit', 4);
  expect(seen.map(s => [s[0], s[1].value, s[1].prev])).toEqual([['varp', 1, undefined], ['varp', 0, 1], ['varbit', 2, undefined]]);
  seen.length = 0; obs.script({ script: 1004, ints: [1, 2] }); expect(seen[0][1]).toEqual({ id: 1004, ints: [1, 2], strings: [] });
  seen.length = 0; obs.packet(ServerOp.PlayerInfo, new Uint8Array(0)); expect(seen).toHaveLength(0); // first scan only records
  kid.text = 'b'; kid.revision++; obs.packet(ServerOp.PlayerInfo, new Uint8Array(0));
  expect(seen.map(s => [s[0], s[1].widget.text])).toEqual([['widgetChanged', 'b']]);
  seen.length = 0; obs.packet(ServerOp.PlayerInfo, new Uint8Array(0)); expect(seen).toHaveLength(0);
});

test('menu entries carry ids; the helper API reorders, swaps, removes and adds', () => {
  expect(menuEntryId(21, 'Attack')).toBe('npc:attack'); expect(menuEntryId(48, 'Talk-to')).toBe('npc:talk-to'); expect(menuEntryId(60, 'Walk here')).toBe('walk:walk-here');
  expect(menuEntryId(23, 'Take')).toBe('ground:take'); expect(menuEntryId(1006, 'Examine')).toBe('examine:examine'); expect(menuEntryId(2060, 'Walk here')).toBe('walk:walk-here');
  expect(targetName('<col=ffff00>Man<col=c0ff00> (level: 2)')).toBe('Man');
  const v = entryView({ option: 'Attack', target: '<col=ffff00>Goblin<col=40ff00> (level: 5)', action: 21, key: 12, q: 3200, s: 3201, item: -1 }, () => {});
  expect(v).toMatchObject({ id: 'npc:attack', kind: 'npc', targetName: 'Goblin', key: 12, tileX: 3200, tileY: 3201, action: 21 });
  const mk = (id: string, option = id): MenuEntry => ({ id, option, target: '', run() {} });
  const l = [mk('npc:talk-to'), mk('npc:attack'), mk('examine:examine'), mk('walk:walk-here')];
  expect(menuApi.setLeftClick(l, 'npc:attack')).toBe(true); expect(l.map(e => e.id)).toEqual(['npc:attack', 'npc:talk-to', 'examine:examine', 'walk:walk-here']);
  expect(menuApi.swap(l, 'npc:attack', 'examine:examine')).toBe(true); expect(l[0].id).toBe('examine:examine');
  expect(menuApi.swap(l, 'nope', 'npc:attack')).toBe(false);
  menuApi.remove(l, e => e.kind === undefined && e.id!.startsWith('walk')); expect(l.map(e => e.id)).not.toContain('walk:walk-here');
  menuApi.add(l, { option: 'My thing', target: '', run() {} }, 1); expect(l[1]).toMatchObject({ id: 'external:my-thing', kind: 'external' });
  expect(menuApi.find(l, 'npc:talk-to')).toBeDefined(); expect(menuApi.move(l, 'npc:talk-to', 0)).toBe(true); expect(l[0].id).toBe('npc:talk-to');
});
test('overlay graphics project tiles and actors to overlay pixels and draw text', () => {
  const calls: string[] = [];
  const ctx = new Proxy({} as any, { get: (t, k) => k in t ? t[k] : (...a: any[]) => { calls.push(`${String(k)}(${a.join(',')})`); }, set: (t, k, v) => { t[k] = v; calls.push(`${String(k)}=${v}`); return true; } });
  const scene = { tileToScreen: (x: number, y: number, h = 0) => x < 0 ? undefined : { x: x * 2, y: y * 2 - h }, actors: { headOf: (id: string, out: any) => id === 'n5' ? (Object.assign(out, { x: 10.5, y: 20.5, top: 100 }), true) : false } };
  const g = makeGraphics(ctx, 512, 334, scene, 0.5); // scene css px -> native px at half scale
  expect(g.tileToScreen(10, 20, 4)).toEqual({ x: 10, y: 18 }); expect(g.tileToScreen(-1, 0)).toBeUndefined();
  expect(g.tileCenterToScreen(10, 20)).toEqual({ x: 10.5, y: 20.5 });
  expect(g.actorToScreen({ kind: 'npc', index: 5, local: false })).toEqual({ x: 10.5, y: (41 - 100) / 2 });
  expect(g.actorToScreen({ kind: 'npc', index: 5, local: false }, 'feet')).toEqual({ x: 10.5, y: 20.5 });
  expect(g.actorToScreen({ kind: 'npc', index: 6, local: false })).toBeUndefined();
  expect(g.tilePolygon(1, 1)).toHaveLength(4); expect(g.tilePolygon(-1, 0)).toBeUndefined();
  g.text('hi', 5, 6, { color: '#f00' }); g.tile(1, 1, '#0ff', 'rgba(0,0,0,.2)');
  expect(calls).toContain('fillText(hi,5,6)'); expect(calls.some(c => c.startsWith('stroke'))).toBe(true);
  expect(actorId({ kind: 'player', index: 3, local: true })).toBe('self'); expect(actorId({ kind: 'player', index: 3, local: false })).toBe('p3');
});
test('render hook runs with the overlay graphics and its context state is isolated', () => {
  const m = new PluginManager(); const order: string[] = [];
  m.register({ id: 'r', name: 'r', enabledByDefault: true, onRender: (g, dt) => { order.push(`r${dt}`); g.ctx.fillStyle = 'red'; } });
  expect(m.hasRenderHooks()).toBe(true);
  const ctx = { save: () => order.push('save'), restore: () => order.push('restore') };
  m.render({ ctx } as never, 16);
  expect(order).toEqual(['save', 'r16', 'restore']);
});

test('sandboxed loading: shadowed globals, blocked escapes, definePlugin and return styles', () => {
  const p = evaluateSandboxed(`return { id: 'sb', name: 'SB', onTick() { this.seen = [typeof window, typeof document, typeof fetch, typeof localStorage, typeof globalThis]; } };`);
  (p as any).onTick(); expect((p as any).seen).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
  expect(evaluateSandboxed(`definePlugin({ id: 'dp', name: 'DP' });`).id).toBe('dp');
  for (const bad of [`import('x'); return {id:'a',name:'a'}`, `return ({}).constructor.constructor('return 1')()`, `eval('1')`, `x.__proto__`]) expect(() => evaluateSandboxed(bad)).toThrow(/may not use/);
  expect(() => evaluateSandboxed(`return 5;`)).toThrow(/object/);
  expect(() => evaluateSandboxed(`return { id: 'x', name: 'x', onTick: 5 }`)).toThrow(/function/);
  expect(() => evaluateSandboxed(`return { id: 'x' }`)).toThrow(/id and name/);
  expect(() => evaluateSandboxed('/*' + 'x'.repeat(250_000) + '*/ return {id:"a",name:"a"}')).toThrow(/too large/);
});
test('dynamic plugins register as dynamic, run with the API, persist when asked and can be removed', async () => {
  const m = mgr(); const hits: string[] = [];
  const p = await addDynamicPlugin(m, { kind: 'code', mode: 'sandbox', autoload: true, source: `return { id: 'dyn', name: 'Dyn', tags: ['t'], config: [{ key: 'n', type: 'number', label: 'n', default: 3 }], start(ctx) { ctx.on('gameTick', e => ctx.log('tick')); this.n = ctx.config.n; } };` });
  expect(m.list().find(x => x.id === p.id)).toMatchObject({ source: 'dynamic', enabled: false, tags: ['t'] });
  m.setEnabled('dyn', true); expect((m.get('dyn') as any).n).toBe(3);
  const m2 = new PluginManager(); await restoreDynamicPlugins(m2, (_d, e) => hits.push(e.message));
  expect(m2.list().map(x => x.id)).toEqual(['dyn']);
  removeDynamicPlugin(m, 'dyn'); expect(m.list().some(x => x.id === 'dyn')).toBe(false);
  const m3 = new PluginManager(); await restoreDynamicPlugins(m3); expect(m3.list()).toHaveLength(0); expect(hits).toEqual([]);
  await expect(loadPlugin({ kind: 'url', mode: 'module', source: 'javascript:alert(1)' })).rejects.toThrow(/http/);
});
test('trusted module loading imports ES modules from pasted source', async () => {
  const p = await loadPlugin({ kind: 'code', mode: 'module', source: `export default { id: 'esm', name: 'ESM', start() {} };` });
  expect(p.id).toBe('esm');
});
