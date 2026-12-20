import { beforeEach, expect, test } from 'bun:test';
import type { Plugin } from '../src/plugins/api.ts';
import { PluginManager } from '../src/plugins/manager.ts';
import { key, resetStorage } from './plugins-helpers.ts';

beforeEach(resetStorage);
const on = (p: Partial<Plugin> & { id: string }): Plugin => ({ name: p.id, enabledByDefault: true, ...p });

test('registry exposes metadata, load order puts dependencies first, and enable/disable works at runtime', () => {
  const m = new PluginManager(), log: string[] = [];
  m.register(on({ id: 'b', version: '2', tags: ['x'], dependencies: ['a'], start() { log.push('start b'); }, stop() { log.push('stop b'); } }));
  m.register(on({ id: 'a', description: 'dep', start() { log.push('start a'); }, stop() { log.push('stop a'); } }));
  expect(log).toEqual(['start a', 'start b']); // b registered first, but waits for a
  expect(m.list().map(p => p.id)).toEqual(['a', 'b']);
  expect(m.list()[1]).toMatchObject({ id: 'b', version: '2', tags: ['x'], dependencies: ['a'], enabled: true, order: 1 });
  m.setEnabled('a', false); // dependents stop first
  expect(log.slice(2)).toEqual(['stop b', 'stop a']);
  expect(m.isEnabled('b')).toBe(false);
  m.setEnabled('b', true); // enabling b enables its dependency
  expect(m.isEnabled('a') && m.isEnabled('b')).toBe(true);
});
test('a plugin with a missing dependency waits and starts when the dependency is registered', () => {
  const m = new PluginManager();
  m.register(on({ id: 'child', dependencies: ['parent'] }));
  expect(m.list()[0]).toMatchObject({ enabled: false, pending: true });
  m.register(on({ id: 'parent' }));
  expect(m.isEnabled('child')).toBe(true);
});
test('enabled state persists and overrides enabledByDefault', () => {
  let m = new PluginManager(); m.register(on({ id: 'p' })); m.setEnabled('p', false);
  m = new PluginManager(); m.register(on({ id: 'p' }));
  expect(m.isEnabled('p')).toBe(false);
  m.setEnabled('p', true);
  m = new PluginManager(); m.register(on({ id: 'p', enabledByDefault: false }));
  expect(m.isEnabled('p')).toBe(true);
});
test('invalid registrations are rejected', () => {
  const m = new PluginManager();
  expect(() => m.register({ id: 'bad id', name: 'x' })).toThrow();
  expect(() => m.register({ id: 'x', name: '' })).toThrow();
  m.register(on({ id: 'dup' })); expect(() => m.register(on({ id: 'dup' }))).toThrow(/Duplicate/);
  expect(() => m.register({ id: 'sel', name: 's', config: [{ key: 'a', type: 'select', label: 'a', default: 'z', options: ['x'] }] })).toThrow();
});
test('errors are isolated, counted per plugin, and the plugin is auto-disabled after repeated failures', () => {
  const m = new PluginManager(); let good = 0;
  m.register(on({ id: 'bad', onTick() { throw new Error('boom'); } }));
  m.register(on({ id: 'good', onTick() { good++; } }));
  for (let i = 0; i < 4; i++) m.tick();
  expect(m.isEnabled('bad')).toBe(true);
  m.tick(); // fifth failure inside the window
  const bad = m.list().find(p => p.id === 'bad')!;
  expect(bad.enabled).toBe(false); expect(bad.errors).toBe(5); expect(bad.disabledReason).toMatch(/auto-disabled/); expect(bad.lastError).toContain('boom');
  expect(good).toBe(5); expect(m.isEnabled('good')).toBe(true);
  m.setEnabled('bad', true); // user re-enables: counter resets
  expect(m.list().find(p => p.id === 'bad')).toMatchObject({ enabled: true, errors: 0 });
});
test('a failing start disables the plugin and a throwing menu hook leaves the menu unchanged', () => {
  const m = new PluginManager();
  m.register(on({ id: 's', start() { throw new Error('no'); } }));
  expect(m.list()[0]).toMatchObject({ enabled: false, disabledReason: 'start failed' });
  m.register(on({ id: 'm', onMenu(e) { e.length = 0; throw new Error('half edit'); } }));
  const entries = [{ option: 'A', target: '', run() {} }];
  expect(m.menu(entries)).toHaveLength(1);
});
test('config: typed fields validate, clamp and persist; onConfigChanged fires; writes through ctx.config persist', () => {
  let changed = '', cfg: Record<string, unknown> = {};
  const schema = [
    { key: 'n', type: 'number', label: 'n', default: 5, min: 1, max: 10, integer: true },
    { key: 'b', type: 'boolean', label: 'b', default: false },
    { key: 's', type: 'select', label: 's', default: 'x', options: ['x', 'y'] },
    { key: 'c', type: 'color', label: 'c', default: '#ffffff' },
    { key: 't', type: 'string', label: 't', default: 'hi', maxLength: 4 },
  ] as const;
  const mk = () => on({ id: 'cfg', config: schema, start(ctx) { cfg = ctx.config; }, onConfigChanged(k, v) { changed = `${k}=${v}`; } });
  let m = new PluginManager(); m.register(mk());
  expect(cfg).toMatchObject({ n: 5, b: false, s: 'x', c: '#ffffff', t: 'hi' });
  expect(m.setConfigValue('cfg', 'n', 99)).toBe(10); expect(m.setConfigValue('cfg', 'n', 'abc')).toBe(5);
  expect(m.setConfigValue('cfg', 'n', 2.6)).toBe(3);
  expect(m.setConfigValue('cfg', 's', 'zzz')).toBe('x'); expect(m.setConfigValue('cfg', 'c', 'red')).toBe('#ffffff');
  expect(m.setConfigValue('cfg', 't', 'abcdefgh')).toBe('abcd');
  expect(m.setConfigValue('cfg', 'unknown', 1)).toBeUndefined();
  m.setConfigValue('cfg', 'b', true); expect(changed).toBe('b=true');
  cfg.n = 7; expect(m.getConfig('cfg').n).toBe(7); // proxy writes validate and persist
  m = new PluginManager(); m.register(mk());
  expect(cfg).toMatchObject({ n: 7, b: true, t: 'abcd' });
  m.resetConfig('cfg'); expect(cfg).toMatchObject({ n: 5, b: false });
});
test('camera: writes are clamped to limits and plugins can only narrow them within the original bounds', () => {
  const m = new PluginManager(); let ctx: any;
  m.register(on({ id: 'cam', start(c) { ctx = c; } }));
  ctx.setCamera({ pitch: 9999, zoom: 99 }); expect(m.camera).toMatchObject({ pitch: 384, zoom: 1.6 });
  ctx.setCameraLimits({ pitchMax: 300, zoomMax: 1.2, pitchMin: 10 });
  expect(m.cameraLimits).toMatchObject({ pitchMin: 128, pitchMax: 300, zoomMax: 1.2 });
  ctx.setCamera({ pitch: 350, zoom: 5 }); expect(m.camera).toMatchObject({ pitch: 300, zoom: 1.2 });
  ctx.setCameraLimits({ zoomMax: 50 }); expect(m.cameraLimits.zoomMax).toBe(1.6);
  m.camera.pitch = 0; m.cameraUpdate(1); expect(m.camera.pitch).toBe(128); // direct writes are clamped after the hooks too
});
test('keys and mouse can be consumed; typing keys are still the plugin\'s responsibility', () => {
  const m = new PluginManager(); let mouse = 0;
  m.register(on({ id: 'k', onKeyDown: k => k.code === 'KeyX', onMouse: e => { mouse++; return e.button === 2; } }));
  expect(m.keyDown(key('KeyX'))).toBe(true); expect(m.keyDown(key('KeyY'))).toBe(false);
  const ev = { type: 'down' as const, x: 1, y: 2, button: 2, deltaY: 0, shift: false, ctrl: false, alt: false, inScene: true };
  expect(m.mouse(ev)).toBe(true); expect(m.mouse({ ...ev, button: 0 })).toBe(false); expect(mouse).toBe(2);
});
test('packets are read-only by default: unsafe capability is off, ctx.unsafe is absent and drop requests are ignored', () => {
  const m = new PluginManager(); let ctx: any; const sent: number[] = [];
  m.services = { sendRaw: op => sent.push(op) };
  m.register(on({ id: 'u', capabilities: ['unsafe-packets'], start(c) { ctx = c; }, onClientPacket: () => 'drop' }));
  m.register(on({ id: 'n', start() {}, onClientPacket: () => 'drop' }));
  expect(m.policy.unsafePackets).toBe(false);
  expect(ctx.unsafe).toBeUndefined(); expect(m.clientPacket(75, new Uint8Array(2))).toBe(false);
  m.policy.unsafePackets = true; // the one-line decision
  expect(m.clientPacket(75, new Uint8Array(2))).toBe(true);
  expect(ctx.unsafe).toBeDefined(); ctx.unsafe.sendPacket(5); expect(sent).toEqual([5]);
  m.setEnabled('n', true); // a plugin without the capability can never drop
  m.setEnabled('u', false); expect(m.clientPacket(75, new Uint8Array(2))).toBe(false);
});
test('events are delivered to enabled plugins only and subscriptions end when the plugin stops', () => {
  const m = new PluginManager(); const got: number[] = [];
  m.register(on({ id: 'e', start(ctx) { ctx.on('gameTick', e => got.push(e.tick)); } }));
  expect(m.hasListeners('gameTick')).toBe(true);
  m.emit('gameTick', { tick: 1, at: 0 });
  m.setEnabled('e', false); m.emit('gameTick', { tick: 2, at: 0 });
  expect(got).toEqual([1]); expect(m.hasListeners('gameTick')).toBe(false);
  m.setEnabled('e', true); m.emit('gameTick', { tick: 3, at: 0 }); expect(got).toEqual([1, 3]);
});
