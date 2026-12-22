import { beforeEach, describe, expect, test } from 'bun:test';
import { PluginManager } from '../src/plugins/manager.ts';
import { EscapeClosePlugin } from '../src/plugins/samples/escape-close.ts';
import { interfaceControl, type InterfaceUi } from '../src/plugins/interfaces.ts';
import { key, resetStorage } from './plugins-helpers.ts';

/** A resizable frame (746) with the 16 stones (746:36..51) and their tab hosts (746:86..101), the inventory selected. */
function fakeUi() {
  const log: string[] = [];
  const attachments = new Map<number, number>(), attachmentTypes = new Map<number, number>();
  const make = (component: number) => ({ id: (746 << 16) | component, childIndex: -1, options: [] as string[], shown: true });
  const stones = Array.from({ length: 16 }, (_, i) => make(36 + i)), tabs = Array.from({ length: 16 }, (_, i) => make(86 + i));
  const exit = { ...make(180), options: ['Exit'] };
  tabs.forEach((t, i) => { t.shown = i === 4; });
  const state = { top: 746, attachments, attachmentTypes, all: () => [...stones, ...tabs, exit], visible: (w: { shown: boolean }) => w.shown };
  const attach = (window: number, component: number, group: number, type: number) => { attachments.set((window << 16) | component, group); attachmentTypes.set((window << 16) | component, type); };
  tabs.forEach((_, i) => attach(746, 86 + i, 1000 + i, 1));
  const menu = { open: false, close() { this.open = false; log.push('menu closed'); } };
  const ui = {
    isActive: true, menu, repaint() {}, runtime: { state }, out: { closeInterface: () => log.push('packet 42') },
    input: { operate: (w: { id: number }, op: number) => log.push(`click ${w.id & 0xffff} op ${op}`) },
    closeModals: async () => { log.push('modals closed'); for (const [p, t] of attachmentTypes) if (t === 0) { attachments.delete(p); attachmentTypes.delete(p); } },
  };
  return { ui: ui as unknown as InterfaceUi, log, state, attach, menu, tab: tabs[4], stones, attachments };
}

describe('interface control', () => {
  let f: ReturnType<typeof fakeUi>, shown: number;
  const control = () => interfaceControl(f.ui, () => shown++);
  beforeEach(() => { f = fakeUi(); shown = 0; });

  test('nothing open: nothing is sent and the inventory stone is not pressed again', () => {
    const c = control();
    expect(c.close()).toBe(false);
    expect(c.openTab('Inventory')).toBe(true);
    expect(f.log).toEqual([]); expect(shown).toBe(1);
  });
  test('the logout panel and a hidden stone', () => {
    expect(control().openTab('Exit')).toBe(true);
    f.stones[0].shown = false;
    expect(control().openTab('Combat Styles')).toBe(false);
    expect(f.log).toEqual(['click 180 op 1']);
  });
  test('another tab, or a closed side panel: the stone is clicked', () => {
    f.tab.shown = false;
    expect(control().openTab('Inventory')).toBe(true);
    expect(f.log).toEqual(['click 40 op 1']);
  });
  test('main modals and dialogue close with the close packet', () => {
    for (const [window, component, group] of [[746, 8, 762], [752, 13, 1184]]) {
      f = fakeUi(); f.attach(window, component, group, 0);
      expect(control().close()).toBe(true);
      expect(f.log).toEqual(['packet 42', 'modals closed']);
    }
  });
  test('a side-panel modal counts and holds the tab back until the server has closed it', () => {
    f.attach(746, 83, 763, 1);
    const c = control();
    expect(c.close()).toBe(true);
    expect(c.openTab('Inventory')).toBe(false);
    f.attachments.delete((746 << 16) | 83);
    expect(c.openTab('Inventory')).toBe(true);
  });
  test('world map closes; there is no tab to open until the frame is back', () => {
    f.state.top = 755;
    const c = control();
    expect(c.close()).toBe(true);
    expect(c.openTab('Inventory')).toBe(false);
  });
  test('overlays, cutscene tops and the tutorial box are not closable', () => {
    f.attach(746, 7, 601, 1); f.attach(752, 13, 372, 0);
    expect(control().close()).toBe(false);
    f.state.top = 905;
    expect(control().close()).toBe(false);
    expect(f.log).toEqual([]);
  });
});

describe('interface hotkeys plugin', () => {
  let f: ReturnType<typeof fakeUi>, m: PluginManager;
  beforeEach(() => {
    resetStorage(); f = fakeUi(); m = new PluginManager();
    m.services.interfaces = interfaceControl(f.ui);
    m.register(new EscapeClosePlugin());
  });
  const bank = () => { f.attach(746, 8, 762, 0); f.tab.shown = false; };
  const set = (k: string, v: unknown) => m.setConfigValue('escape-close', k, v);
  const value = (k: string) => m.getConfig('escape-close')[k];

  test('on by default and does not gate chat typing', () => {
    expect(m.isEnabled('escape-close')).toBe(true);
    expect(m.hasKeyHooks()).toBe(false);
  });
  test('one thing per press: close first, then the inventory', () => {
    bank();
    expect(m.keyDown(key('Escape'))).toBe(true);
    expect(f.log).toEqual(['packet 42', 'modals closed']);
    f.log.length = 0;
    expect(m.keyDown(key('Escape'))).toBe(true);
    expect(f.log).toEqual(['click 40 op 1']);
  });
  test('typing keeps Escape', () => {
    bank();
    expect(m.keyDown(key('Escape', true))).toBe(false);
    expect(m.keyDown(key('Enter'))).toBe(false);
    expect(f.log).toEqual([]);
  });
  test('an open menu is closed and nothing else, even while typing', () => {
    bank(); f.menu.open = true;
    expect(m.keyDown(key('Escape', true))).toBe(true);
    expect(f.log).toEqual(['menu closed']);
  });
  test('default F-keys press their tabs, also while chat typing but not in a text field', () => {
    const stones = { F1: 36, F2: 37, F3: 38, F4: 41, F5: 42, F6: 43, F7: 47, F8: 45, F9: 46, F10: 48, F11: 49, F12: 50 };
    for (const [code, stone] of Object.entries(stones)) {
      f.log.length = 0;
      expect(m.keyDown(key(code, true))).toBe(true);
      expect(f.log).toEqual([`click ${stone} op 1`]);
    }
    f.log.length = 0;
    expect(m.keyDown({ ...key('F1', true), field: true })).toBe(false);
    expect(m.keyDown({ ...key('F5'), ctrl: true })).toBe(false);
    expect(f.log).toEqual([]);
  });
  test('a bound key is consumed even when its tab cannot be shown; unbound keys are not', () => {
    f.stones[0].shown = false;
    expect(m.keyDown(key('F1'))).toBe(true);
    set('stats', 'None');
    expect(m.keyDown(key('F2'))).toBe(false);
    expect(f.log).toEqual([]);
  });
  test('rebinding: a key belongs to one tab, and a character key never steals chat text', () => {
    set('magic', 'F1');
    expect([value('magic'), value('combat')]).toEqual(['F1', 'None']);
    set('music', 'KeyM');
    expect(m.hasKeyHooks()).toBe(true);
    expect(m.keyDown(key('KeyM', true))).toBe(false);
    expect(m.keyDown(key('KeyM'))).toBe(true);
    expect(f.log).toEqual(['click 50 op 1']);
    m.resetConfig('escape-close');
    expect([value('combat'), value('magic'), value('music'), value('inventory')]).toEqual(['F1', 'F6', 'F12', 'Escape']);
  });
  test('logout is the Exit button, unbound by default', () => {
    set('logout', 'F1');
    m.keyDown(key('F1'));
    expect(f.log).toEqual(['click 180 op 1']);
  });
  test('both options can be switched off', () => {
    bank(); set('closeInterfaces', false);
    m.keyDown(key('Escape'));
    expect(f.log).toEqual(['click 40 op 1']);
    f.log.length = 0;
    set('closeInterfaces', true); set('openInventory', false);
    m.keyDown(key('Escape'));
    expect(m.keyDown(key('Escape'))).toBe(false);
    expect(f.log).toEqual(['packet 42', 'modals closed']);
  });
  test('disabled: the keys are left alone', () => {
    bank(); m.setEnabled('escape-close', false);
    expect(m.keyDown(key('Escape'))).toBe(false);
    expect(m.keyDown(key('F1'))).toBe(false);
    expect(f.log).toEqual([]);
  });
});
