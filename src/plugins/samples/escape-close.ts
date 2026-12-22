import type { ConfigSchema, ConfigValue, KeyInfo, Plugin, PluginContext, SideTab } from '../api.ts';

/** Side tabs in the 623 stone order with their default keys (OSRS defaults; tabs OSRS lacks start unbound). */
const TABS: readonly (readonly [key: string, tab: SideTab, label: string, code: string])[] = [
  ['combat', 'Combat Styles', 'Combat', 'F1'], ['stats', 'Stats', 'Stats', 'F2'], ['quests', 'Quest List', 'Quests', 'F3'], ['achievements', 'Achievements', 'Achievements', 'None'],
  ['inventory', 'Inventory', 'Inventory', 'Escape'], ['equipment', 'Worn Equipment', 'Worn equipment', 'F4'], ['prayer', 'Prayer List', 'Prayer', 'F5'], ['magic', 'Magic Spellbook', 'Magic', 'F6'],
  ['objectives', 'Objectives', 'Objectives', 'None'], ['friends', 'Friends List', 'Friends', 'F8'], ['ignore', 'Ignore List', 'Ignore', 'F9'], ['clan', 'Clan Chat', 'Clan chat', 'F7'],
  ['options', 'Options', 'Settings', 'F10'], ['emotes', 'Emotes', 'Emotes', 'F11'], ['music', 'Music Player', 'Music', 'F12'], ['notes', 'Notes', 'Notes', 'None'],
  ['logout', 'Exit', 'Logout (Exit panel)', 'None'],
];
const config: ConfigSchema = [
  { key: 'closeInterfaces', type: 'boolean', label: 'Close interfaces', description: 'Escape closes the open bank, shop, world map, dialogue and other closable windows', default: true },
  { key: 'openInventory', type: 'boolean', label: 'Open inventory', description: 'The inventory key below (Escape) works when there is nothing to close', default: true },
  ...TABS.map(([key, , label, code]) => ({ key, type: 'string' as const, ui: 'key' as const, allowEscape: true, label: `${label} key`, default: code })),
];
/** Keys that type nothing; any other binding must leave chat typing alone. */
const NON_TEXT = /^(None|Escape|F\d{1,2}|Home|End|PageUp|PageDown|Insert)$/;

/** Escape closes open interfaces, else opens the inventory; every other side tab has its own key. A right-click menu and text entry come first. */
export class EscapeClosePlugin implements Plugin {
  readonly id = 'escape-close';
  readonly name = 'Interface hotkeys';
  readonly version = '1.0.0';
  readonly tags = ['interface', 'keys'];
  readonly description = 'Escape closes open interfaces, or opens the inventory when there are none. F-keys open the other side tabs.';
  readonly enabledByDefault = true;
  readonly config = config;
  private ctx!: PluginContext;

  /** Chat typing is only gated behind Enter for this plugin once a character key is bound. */
  get textKeys() { return !!this.ctx && TABS.some(([key]) => !NON_TEXT.test(String(this.ctx.config[key]))); }

  start(ctx: PluginContext) { this.ctx = ctx; }

  /** A key belongs to one tab: binding it takes it away from the others. */
  onConfigChanged(changed: string, value: ConfigValue) {
    if (value === 'None' || !TABS.some(([key]) => key === changed)) return;
    for (const [key] of TABS) if (key !== changed && this.ctx.config[key] === value) this.ctx.config[key] = 'None';
  }

  onKeyDown(k: KeyInfo) {
    if (k.ctrl || k.alt || k.shift) return false;
    const ui = this.ctx.interfaces, escape = k.code === 'Escape';
    if (escape) {
      if (ui.menuOpen()) { ui.closeMenu(); return true; }
      if (k.typing || k.repeat) return false;
      if (this.ctx.config.closeInterfaces === true && ui.hasClosable()) return ui.close();
    } else if (k.field || (k.typing && !NON_TEXT.test(k.code))) return false;
    const bound = TABS.find(([key]) => this.ctx.config[key] === k.code);
    if (!bound || (bound[0] === 'inventory' && this.ctx.config.openInventory !== true)) return false;
    const done = !k.repeat && ui.openTab(bound[1]);
    // a bound key never reaches the browser (F5 reload...), even while its tab cannot be shown
    return escape ? done : true;
  }
}
