import type { ConfigSchema, HoverInfo, Plugin, PluginContext } from '../api.ts';
import { colourRuns, stripTags } from '../ui-hub.ts';

const schema = [
  { key: 'follow', type: 'select', label: 'Position', default: 'cursor', options: ['cursor', 'fixed'], description: 'cursor = next to the pointer (RuneLite), fixed = a box in the top-left of the game view' },
  { key: 'levelColour', type: 'boolean', label: 'Show level colours', default: true, description: 'Keep the original target colours (yellow NPC names, combat level colour relative to yours)' },
  { key: 'moreOptions', type: 'boolean', label: 'Show "/ N more options"', default: false },
  { key: 'examine', type: 'boolean', label: 'Show Examine-only targets', default: true, description: 'Things whose only action is Examine' },
  { key: 'walkHere', type: 'boolean', label: 'Show "Walk here"', default: false },
  { key: 'interfaces', type: 'boolean', label: 'Over interfaces', default: true, description: 'Also over the inventory, chat and other interfaces (items, buttons)' },
] as const satisfies ConfigSchema;

/** The tooltip text for a mouse-over state, or undefined when nothing should be shown. Pure (unit tested). */
export function tooltipText(h: HoverInfo | undefined, c: { levelColour: boolean; moreOptions: boolean; examine: boolean; walkHere: boolean }): string | undefined {
  if (!h || h.menuOpen || !h.text) return undefined;
  const option = h.option.trim();
  if (!option || /^cancel$/i.test(option)) return undefined;
  if (!c.walkHere && /^walk here$/i.test(option) && !stripTags(h.target).trim()) return undefined;
  if (!c.examine && /^examine$/i.test(option)) return undefined;
  if (/->$/.test(stripTags(h.text).trim()) && !h.target) return h.text; // "Use X ->" target mode text
  const target = c.levelColour ? h.target : stripTags(h.target);
  let text = target ? `${option} ${target}` : option;
  if (c.moreOptions && h.count > 2) text += `<col=ffffff> / ${h.count - 2} more options`;
  return text;
}

/** RuneLite "Mouse tooltips": shows what a left click does (the original mouse-over text, e.g. "Attack Goblin (level: 2)") next to the pointer. */
export class TooltipsPlugin implements Plugin {
  readonly id = 'tooltips';
  readonly name = 'Mouse tooltips';
  readonly description = 'Shows the left-click action and its target (e.g. "Attack Goblin (level: 2)") next to the mouse pointer.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'interface'];
  readonly enabledByDefault = false;
  readonly config = schema;
  private ctx!: PluginContext;
  private fixed?: { remove(): void };
  private text: string | undefined;

  start(ctx: PluginContext) { this.ctx = ctx; this.apply(); }
  stop() { this.fixed = undefined; }
  onConfigChanged() { this.apply(); }
  private apply() {
    this.fixed?.remove(); this.fixed = undefined;
    if (this.ctx.config.follow === 'fixed') this.fixed = this.ctx.ui.addOverlay({ id: 'fixed', label: 'Tooltip', position: 'top-left', render: g => this.drawFixed(g) });
  }
  /** Current text (also used by tests). */
  current(): string | undefined {
    const c = this.ctx.config as { levelColour: boolean; moreOptions: boolean; examine: boolean; walkHere: boolean; interfaces: boolean };
    const h = this.ctx.ui.hover();
    return tooltipText(h, c);
  }
  onRender() {
    this.text = this.current();
    if (this.text && this.ctx.config.follow === 'cursor' && (this.ctx.config.interfaces || !this.overUi)) this.ctx.ui.tooltip(this.text);
  }
  /** `interfaces` off: tooltips only while the pointer is over the 3D view (checked through onMouse). */
  onMouse(m: { inScene: boolean; overUi?: boolean }) { this.overUi = !m.inScene || !!m.overUi; }
  private overUi = false;
  private drawFixed(g: CanvasRenderingContext2D) {
    const t = this.text; if (!t || (!this.ctx.config.interfaces && this.overUi)) return;
    g.font = 'bold 12px Verdana, Arial, sans-serif';
    const plain = stripTags(t), w = Math.ceil(g.measureText(plain).width) + 12, h = 20;
    g.fillStyle = 'rgba(70,61,50,0.61)'; g.fillRect(0, 0, w, h); g.strokeStyle = '#382f23'; g.strokeRect(0.5, 0.5, w - 1, h - 1);
    let x = 6;
    for (const r of colourRuns(t)) { g.fillStyle = '#000'; g.fillText(r.text, x + 1, 15); g.fillStyle = r.color; g.fillText(r.text, x, 14); x += g.measureText(r.text).width; }
    return { width: w, height: h };
  }
}
