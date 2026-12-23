import { beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { IdleLogoutPlugin, builtinPlugins } from '../src/plugins/builtin.ts';
import { interfaceControl, type InterfaceUi } from '../src/plugins/interfaces.ts';
import { Session } from '../src/game/session.ts';
import { Isaac } from '../src/game/shared/crypto.ts';
import { fakeWorld, key, resetStorage, services } from './plugins-helpers.ts';

const MIN = 60_000;
let now = 0, log: string[] = [];
const events = new EventTarget();
function setup(minutes?: number, gameUp = true) {
  const m = new PluginManager();
  m.services = services(fakeWorld({ x: 0, name: '' }));
  const state = { up: gameUp };
  m.services.interfaces = {
    menuOpen: () => false, closeMenu() {}, hasClosable: () => false, close: () => false, openTab: () => false,
    logout: () => { log.push('logout'); return true; },
    requestIdleLimit: n => { if (!state.up) return false; log.push(`limit ${n}`); return true; },
  };
  m.register(new IdleLogoutPlugin(() => now, () => events));
  m.setEnabled('idle-logout', true);
  if (minutes !== undefined) m.setConfigValue('idle-logout', 'minutes', minutes);
  return { m, state };
}
const packet = (m: PluginManager) => m.serverPacket(0, new Uint8Array(0));

beforeEach(() => { resetStorage(); now = 1_000_000; log = []; });

describe('idle logout plugin', () => {
  test('a built-in, off by default; its default changes nothing', () => {
    const m = new PluginManager(); for (const p of builtinPlugins()) m.register(p);
    expect(m.list().find(p => p.id === 'idle-logout')!.enabled).toBe(false);
    const s = setup(); s.m.login(); now += 120 * MIN; packet(s.m); s.m.tick();
    expect(log).toEqual([]);
  });
  test('the time is capped at 30 minutes', () => {
    const { m } = setup(500);
    expect(m.getConfig('idle-logout').minutes).toBe(30);
  });
  test('shorter time: logs out to the lobby once due on the wall clock, checked on server packets', () => {
    const { m } = setup(5); m.login();
    now += 5 * MIN - 1; packet(m); expect(log).toEqual([]);
    now += 1; packet(m); packet(m);
    expect(log).toEqual(['logout']);
    now += 10_000; packet(m); expect(log).toEqual(['logout', 'logout']); // refused (combat): asked again
    m.logout(); now += 60 * MIN; packet(m); expect(log.length).toBe(2);
  });
  test('input restarts the clock: keys, pointer events; a long-passed deadline still counts when input wakes the page', () => {
    const { m } = setup(2); m.login();
    now += 1.5 * MIN; m.keyDown(key('KeyA'));
    now += 1.5 * MIN; events.dispatchEvent(new Event('touchstart'));
    now += 1.5 * MIN; packet(m); expect(log).toEqual([]);
    now += 40 * MIN; events.dispatchEvent(new Event('pointerdown'));
    expect(log).toEqual(['logout']);
  });
  test('longer than the server default: the server is asked once, as soon as the game frame is up', () => {
    const { m, state } = setup(30, false); m.login(); expect(log).toEqual([]);
    state.up = true; packet(m); packet(m);
    expect(log).toEqual(['limit 30']);
    now += 29 * MIN; packet(m); expect(log).toEqual(['limit 30']);
    now += MIN; packet(m); expect(log).toEqual(['limit 30', 'logout']);
  });
  test('going back to a short time or disabling restores the server value', () => {
    const { m } = setup(30); m.login();
    m.setConfigValue('idle-logout', 'minutes', 10);
    m.setConfigValue('idle-logout', 'minutes', 20);
    m.setEnabled('idle-logout', false);
    expect(log).toEqual(['limit 30', 'limit 15', 'limit 20', 'limit 15']);
    events.dispatchEvent(new Event('keydown')); now += 60 * MIN; packet(m);
    expect(log.length).toBe(4);
  });
  test('short times never send the server command', () => {
    const { m } = setup(10); m.login(); packet(m); m.setEnabled('idle-logout', false);
    expect(log).toEqual([]);
  });
});

describe('interface actions', () => {
  function ui(top: number) {
    const sent: unknown[] = [];
    const u = { isActive: top >= 0, runtime: { state: { top } }, out: { ifButton: (op: number, hash: number) => sent.push([op, hash >>> 16, hash & 0xffff]), command: (t: string) => sent.push(t) } };
    return { control: interfaceControl(u as unknown as InterfaceUi), sent };
  }
  test('logout is the Exit to Lobby button; the limit is a command', () => {
    const { control, sent } = ui(746);
    expect(control.logout()).toBe(true); expect(control.requestIdleLimit(30)).toBe(true);
    expect(sent).toEqual([[1, 182, 6], 'idletimeout 30']);
  });
  test('nothing without a game frame', () => {
    const { control, sent } = ui(-1);
    expect(control.logout()).toBe(false); expect(control.requestIdleLimit(30)).toBe(false); expect(sent).toEqual([]);
  });
});

describe('keep-alive', () => {
  test('server packets send an overdue keep-alive even if the interval was throttled', () => {
    const sent: Uint8Array[] = [];
    const s = new Session({ send: b => void sent.push(b), close() {} }, { username: 'tester', password: 'pw' }, { modulus: 'ff'.repeat(64) }) as any;
    s.status = 'playing'; s.outCipher = new Isaac([1, 2, 3, 4]);
    const before = sent.length;
    try {
      setSystemTime(new Date(1_000_000)); s.lastKeepAlive = Date.now();
      s.frames(); expect(sent.length).toBe(before);
      setSystemTime(new Date(1_000_000 + 60_000));
      s.frames(); s.frames(); expect(sent.length).toBe(before + 1);
      expect(sent.at(-1)!.length).toBe(1);
    } finally { setSystemTime(); s.close(); }
  });
});
