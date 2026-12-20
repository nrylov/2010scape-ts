import { test, expect } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { WasdCameraPlugin } from '../src/plugins/samples/wasd-camera.ts';

(globalThis as any).localStorage ??= { _m: new Map<string, string>(), getItem(k: string) { return this._m.get(k) ?? null; }, setItem(k: string, v: string) { this._m.set(k, v); } };
const key = (code: string, typing = false) => ({ code, key: code, shift: false, ctrl: false, alt: false, repeat: false, typing });

test('WASD rotates the camera and clamps pitch', () => {
  const m = new PluginManager(); m.register(new WasdCameraPlugin());
  expect(m.keyDown(key('KeyD'))).toBe(true);
  m.cameraUpdate(100);
  expect(m.camera.yaw).toBeCloseTo(1998, 5);
  m.keyUp(key('KeyD')); m.cameraUpdate(100);
  expect(m.camera.yaw).toBeCloseTo(1998, 5);
  m.keyDown(key('KeyW')); m.cameraUpdate(100000);
  expect(m.camera.pitch).toBe(384);
});
test('keys are ignored while typing, and disabled plugins do nothing', () => {
  const m = new PluginManager(); m.register(new WasdCameraPlugin());
  expect(m.keyDown(key('KeyA', true))).toBe(false);
  m.setEnabled('wasd-camera', false);
  expect(m.keyDown(key('KeyA'))).toBe(false);
});
test('a throwing plugin does not break dispatch', () => {
  const m = new PluginManager();
  m.register({ id: 'bad', name: 'bad', enabledByDefault: true, onTick() { throw new Error('boom'); } });
  m.register({ id: 'good', name: 'good', enabledByDefault: true, onKeyDown: () => true });
  m.tick(); expect(m.keyDown(key('KeyX'))).toBe(true);
});
