import { beforeEach, expect, test } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { claimants, exportSettings, findConflicts, importSettings, resetAll } from '../src/plugins/settings.ts';
import { resetStorage } from './plugins-helpers.ts';

const a = { id: 'a', name: 'A', keys: ['KeyW'], config: [{ key: 'n', type: 'number', label: 'N', default: 5, min: 0, max: 10 }, { key: 'k', type: 'string', ui: 'key', label: 'K', default: 'KeyX' }] } as const;
const b = { id: 'b', name: 'B', enabledByDefault: true, config: [{ key: 'k', type: 'select', ui: 'key', label: 'K', default: 'KeyW', options: ['KeyW', 'KeyX', 'None'] }, { key: 'on', type: 'boolean', label: 'On', default: false }] } as const;
let m: PluginManager;
beforeEach(() => { resetStorage(); m = new PluginManager(); m.register(a as never); m.register(b as never); });

test('conflicts only between enabled plugins, from fixed keys and key fields', () => {
  expect(findConflicts(m).size).toBe(0); // a is off
  m.setEnabled('a', true);
  const c = findConflicts(m);
  expect(c.get('a')).toEqual([{ code: 'KeyW', with: ['b'] }]); expect(c.get('b')).toEqual([{ code: 'KeyW', with: ['a'] }]);
  m.setConfigValue('b', 'k', 'None'); expect(findConflicts(m).size).toBe(0);
  m.setConfigValue('b', 'k', 'KeyX'); expect(findConflicts(m).get('a')).toEqual([{ code: 'KeyX', with: ['b'] }]);
  m.setEnabled('a', false); expect(findConflicts(m).size).toBe(0);
  expect(claimants(m, 'KeyX', 'b')).toEqual(['A']);
});

test('export / import round trip restores values and enabled state', () => {
  m.setEnabled('a', true); m.setConfigValue('a', 'n', 8); m.setConfigValue('b', 'on', true);
  const json = JSON.stringify(exportSettings(m));
  resetAll(m);
  expect(m.getConfig('a').n).toBe(5); expect(m.isEnabled('a')).toBe(false); expect(m.isEnabled('b')).toBe(true); expect(m.getConfig('b').on).toBe(false);
  const r = importSettings(m, json);
  expect(r.applied.sort()).toEqual(['a', 'b']); expect(m.getConfig('a').n).toBe(8); expect(m.isEnabled('a')).toBe(true); expect(m.getConfig('b').on).toBe(true);
});

test('import validates: bad documents throw, bad values clamp, unknown plugins are skipped', () => {
  expect(() => importSettings(m, 'nope')).toThrow('valid JSON');
  expect(() => importSettings(m, { format: 'x', plugins: {} })).toThrow('plugin settings');
  const r = importSettings(m, { format: 'rs623-plugin-settings', version: 1, plugins: { a: { enabled: false, config: { n: 99, zzz: 1 } }, ghost: { enabled: true, config: {} } } });
  expect(r).toEqual({ applied: ['a'], skipped: ['ghost'] }); expect(m.getConfig('a').n).toBe(10);
});

test('clearErrors dismisses a recorded error', () => {
  m.register({ id: 'bad', name: 'Bad', enabledByDefault: true, onTick() { throw new Error('boom'); } } as never);
  m.tick(); expect(m.list().find(p => p.id === 'bad')!.errors).toBe(1);
  m.clearErrors('bad'); expect(m.list().find(p => p.id === 'bad')!.errors).toBe(0);
});
