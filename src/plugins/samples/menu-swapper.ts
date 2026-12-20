import type { ConfigSchema, MenuEntry, Plugin, PluginContext } from '../api.ts';

const schema = [
  { key: 'attack', type: 'boolean', label: 'Attack on left click (NPCs)', description: 'Makes "Attack" the default entry on NPCs that offer it (Talk-to and Pickpocket would otherwise win).', default: true },
  { key: 'bank', type: 'boolean', label: 'Bank on left click', description: 'Makes "Bank" the default entry instead of "Talk-to" on bankers and booths.', default: true },
  { key: 'takeFirst', type: 'boolean', label: 'Take before Examine', description: 'Ground items: keep "Take" as the left click (the built-in default); useful as a swap target for custom rules.', default: false },
  { key: 'custom', type: 'string', label: 'Custom preferences', description: 'One rule per line: "Option" or "Option@Target". The first rule matching an entry becomes the left click. Example: Pickpocket@Man', default: '', multiline: true, maxLength: 500 },
] as const satisfies ConfigSchema;

/** Menu-entry swapper: rewrites which entry is the left-click default using stable entry ids (npc:attack, npc:bank ...). */
export class MenuSwapperPlugin implements Plugin {
  readonly id = 'menu-swapper';
  readonly name = 'Menu entry swapper';
  readonly description = 'Choose which right-click entry is the left-click default (Attack on NPCs, Bank on bankers, custom rules).';
  readonly version = '1.0.0';
  readonly tags = ['menu', 'quality-of-life'];
  readonly config = schema;
  private ctx!: PluginContext;
  start(ctx: PluginContext) { this.ctx = ctx; }

  onMenu(entries: MenuEntry[]) {
    const { menu, config } = this.ctx, cfg = config as { attack: boolean; bank: boolean; custom: string };
    // Custom rules win over the built-in ones, in order of the list.
    for (const line of cfg.custom.split('\n').map(l => l.trim()).filter(Boolean)) {
      const [opt, tgt] = line.split('@').map(s => s.trim().toLowerCase());
      if (menu.setLeftClick(entries, e => e.kind !== 'cancel' && e.kind !== 'walk' && e.option.toLowerCase() === opt && (!tgt || (e.targetName ?? '').toLowerCase().includes(tgt)))) return;
    }
    if (cfg.attack && menu.setLeftClick(entries, 'npc:attack')) return;
    if (cfg.bank) menu.setLeftClick(entries, 'npc:bank') || menu.setLeftClick(entries, 'loc:bank');
  }
}
