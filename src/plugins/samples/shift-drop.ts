import type { ConfigSchema, MenuBuildInfo, MenuEntry, Plugin, PluginContext } from '../api.ts';

const schema = [
  { key: 'modifier', type: 'select', label: 'Modifier key', description: 'Key that triggers the drop. Ctrl also makes the character run in the original client; Shift has no meaning there.', default: 'shift', options: ['shift', 'ctrl', 'alt'] },
  { key: 'mode', type: 'select', label: 'Mode', description: 'hold-to-drop: Drop is the left click while the key is held. drop-unless-held: Drop is always the left click, holding the key gives the normal action back (reverse). always: Drop is always the left click.', default: 'hold-to-drop', options: ['hold-to-drop', 'drop-unless-held', 'always'] },
  { key: 'ignore', type: 'string', label: 'Never drop (item names)', description: 'Comma separated item names that keep their normal left click, e.g. Rune pouch, Coins. Case-insensitive; a trailing * matches a prefix.', default: '', maxLength: 300 },
  { key: 'alsoBank', type: 'boolean', label: 'Also in bank / deposit views', description: 'Also apply to the inventory shown beside the bank and in the deposit box. Only has an effect when that item offers a "Drop" option.', default: false },
] as const satisfies ConfigSchema;

/** Interface groups of the item containers whose slots may be dropped from: inventory 149, bank-side inventory 763, deposit box 11. */
const INVENTORY = 149, BANK_SIDE = [763, 11];
type Cfg = { modifier: 'shift' | 'ctrl' | 'alt'; mode: 'hold-to-drop' | 'drop-unless-held' | 'always'; ignore: string; alsoBank: boolean };

/** Shift-click drop (modern-client style): makes the item's own "Drop" option the left click while a modifier is held. Not in the original 623 client. */
export class ShiftDropPlugin implements Plugin {
  readonly id = 'shift-drop';
  readonly name = 'Shift-click drop';
  readonly description = 'Hold Shift (or Ctrl/Alt) and left-click an inventory item to drop it. Uses the item\'s own Drop option only; never Destroy or Release.';
  readonly version = '1.0.0';
  readonly tags = ['menu', 'inventory', 'quality-of-life'];
  readonly config = schema;
  /** Set by the mobile "Tap to drop" hotkey: a tap on an item drops it, whatever the modifier/mode settings say. */
  forced = false;
  private ctx!: PluginContext;
  start(ctx: PluginContext) { this.ctx = ctx; }
  stop() { this.forced = false; }

  private ignored(name: string) {
    const n = name.trim().toLowerCase();
    return (this.ctx.config as unknown as Cfg).ignore.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
      .some(r => r.endsWith('*') ? n.startsWith(r.slice(0, -1)) : r === n);
  }

  onMenuReorder(entries: MenuEntry[], info: MenuBuildInfo) {
    const cfg = this.ctx.config as unknown as Cfg;
    if (info.targetMode) return; // "Use X ->" is active: the click means "use on this slot"
    const held = info.modifiers[cfg.modifier];
    const wantDrop = this.forced || cfg.mode === 'always' || (cfg.mode === 'hold-to-drop' ? held : !held);
    if (!wantDrop) return;
    const lead = entries[0];
    // The slot the pointer is over: the first interface entry that belongs to an item container.
    const inGroup = (g: number | undefined) => g === INVENTORY || (cfg.alsoBank && g !== undefined && BANK_SIDE.includes(g));
    if (!lead || !inGroup(lead.group) || lead.itemId === undefined) return;
    // Tap to drop on a rune essence pouch empties it into the inventory (OSRS Mobile) and never throws the pouch away.
    const pouch = this.forced && /^(small|medium|large|giant) pouch\b/i.test(lead.targetName ?? '');
    const wanted = pouch ? 'empty' : 'drop';
    if (lead.option.toLowerCase() === wanted) return; // already the default
    // Only a real "Drop" option (in the 623 cache it is op 8, an IfOpLow entry; the host turns it into a plain op once promoted). Destroy, Release, Deposit... never match.
    const drop = entries.find(e => e.kind === 'widget' && e.group === lead.group && e.slot === lead.slot && e.itemId === lead.itemId
      && e.option.trim().toLowerCase() === wanted && e.op !== undefined);
    if (!drop || this.ignored(drop.targetName ?? '')) return;
    this.ctx.menu.setLeftClick(entries, e => e === drop);
  }
}
