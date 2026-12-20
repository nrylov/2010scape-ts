import type { ConfigField } from './api.ts';
import { addDynamicPlugin, removeDynamicPlugin, type LoadMode } from './loader.ts';
import type { PluginInfo, PluginManager } from './manager.ts';

const CSS = `
.pp-btn{position:fixed;top:6px;right:8px;z-index:60;font:11px Arial,sans-serif;color:#ddd;background:rgba(20,20,20,.75);border:1px solid #555;border-radius:3px;padding:2px 7px;cursor:pointer}
.pp-btn:hover{background:rgba(60,60,60,.9)}
.pp-panel{position:fixed;top:30px;right:8px;bottom:8px;width:360px;z-index:61;display:none;flex-direction:column;font:12px Arial,sans-serif;color:#e6e6e6;background:rgba(24,24,26,.96);border:1px solid #666;border-radius:4px;box-shadow:0 4px 18px rgba(0,0,0,.6)}
.pp-panel.open{display:flex}
.pp-head{display:flex;align-items:center;padding:6px 8px;border-bottom:1px solid #444;font-weight:bold}
.pp-head span{flex:1}.pp-head button{background:none;border:0;color:#bbb;font-size:15px;cursor:pointer}
.pp-list{flex:1;overflow:auto;padding:4px 8px}
.pp-row{border-bottom:1px solid #333;padding:6px 0}
.pp-top{display:flex;align-items:center;gap:6px}.pp-top label{flex:1;font-weight:bold;cursor:pointer}
.pp-meta{color:#9a9a9a;font-size:11px;margin:2px 0 0 22px}.pp-tag{display:inline-block;background:#3a3a3f;border-radius:8px;padding:0 6px;margin-right:4px;color:#ccc}
.pp-err{color:#ff8a80;font-size:11px;margin:2px 0 0 22px;word-break:break-word}
.pp-cfg{margin:6px 0 2px 22px;display:none}.pp-cfg.open{display:block}
.pp-field{display:flex;align-items:center;gap:6px;margin:3px 0}.pp-field label{flex:0 0 150px;color:#ccc}.pp-field input[type=text],.pp-field input[type=number],.pp-field select,.pp-field textarea{flex:1;min-width:0;background:#111;color:#eee;border:1px solid #555;padding:2px 4px;font:11px Arial,sans-serif}
.pp-field small{color:#888}
.pp-small{background:#333;color:#ddd;border:1px solid #555;border-radius:3px;font-size:11px;padding:1px 6px;cursor:pointer}
.pp-load{border-top:1px solid #444;padding:6px 8px}.pp-load textarea,.pp-load input[type=text],.pp-load select{width:100%;box-sizing:border-box;background:#111;color:#eee;border:1px solid #555;font:11px monospace;margin:2px 0}
.pp-load textarea{height:70px}.pp-msg{font-size:11px;min-height:14px;margin-top:3px}
.pp-title{font-weight:bold;margin-bottom:2px}
.pp-policy{padding:4px 8px;font-size:11px;color:#9a9a9a;border-top:1px solid #333}
`;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag); const { cls, ...rest } = props as { cls?: string }; if (cls) e.className = cls; Object.assign(e, rest);
  for (const k of kids) e.append(k); return e;
};

/** In-game plugin manager: a button (top right, in the world only) and Alt+P open a panel listing plugins with toggles, config editors and a loader.
 *  Plain DOM on document.body (not part of the original UI); keyboard events inside it never reach the game. */
export class PluginPanel {
  readonly button = el('button', { cls: 'pp-btn', textContent: 'Plugins', title: 'Plugins (Alt+P)' });
  readonly panel = el('div', { cls: 'pp-panel' });
  private readonly list = el('div', { cls: 'pp-list' });
  private readonly msg = el('div', { cls: 'pp-msg' });
  private readonly expanded = new Set<string>();
  private readonly off: () => void;
  private readonly onKey = (e: KeyboardEvent) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP') { if (e.type === 'keydown') this.toggle(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (!(e.target as Element | null)?.closest?.('[data-plugin-ui]')) return;
    if (e.type === 'keydown' && e.code === 'Escape' && this.isOpen) this.toggle(false);
    // Stops the game's listeners only: the default action (typing into the field) still happens.
    e.stopImmediatePropagation();
  };

  constructor(private readonly plugins: PluginManager, parent: HTMLElement = document.body) {
    for (const e of [this.button, this.panel]) e.setAttribute('data-plugin-ui', '');
    const style = el('style', { textContent: CSS });
    const close = el('button', { textContent: '×', title: 'Close' }); close.onclick = () => this.toggle(false);
    this.panel.append(el('div', { cls: 'pp-head' }, el('span', { textContent: 'Plugins' }), close), this.list, this.loader(), el('div', { cls: 'pp-policy', id: 'pp-policy' }));
    this.button.onclick = () => this.toggle();
    this.button.style.display = 'none';
    parent.append(style, this.button, this.panel);
    for (const t of ['keydown', 'keyup', 'keypress'] as const) window.addEventListener(t, this.onKey, true);
    this.off = plugins.onChange(() => this.render());
    this.render();
  }
  get isOpen() { return this.panel.classList.contains('open'); }
  toggle(open = !this.isOpen) { this.panel.classList.toggle('open', open); if (open) this.render(); }
  dispose() { this.off(); for (const t of ['keydown', 'keyup', 'keypress'] as const) window.removeEventListener(t, this.onKey, true); this.button.remove(); this.panel.remove(); }

  render() {
    this.button.style.display = this.plugins.isLoggedIn ? '' : 'none';
    const policy = this.panel.querySelector('#pp-policy'); if (policy) policy.textContent = `Packet interception: ${this.plugins.policy.unsafePackets ? 'ENABLED for plugins that declare it' : 'off (plugins are read-only observers)'}.`;
    if (!this.isOpen) return;
    const focus = document.activeElement; if (focus && this.list.contains(focus) && /^(INPUT|TEXTAREA|SELECT)$/.test(focus.tagName) && (focus as HTMLInputElement).type !== 'checkbox') return; // never rebuild under an editing field
    this.list.replaceChildren(...this.plugins.list().map(p => this.row(p)));
  }
  private row(p: PluginInfo): HTMLElement {
    const box = el('input', { type: 'checkbox', id: `pp-${p.id}`, checked: p.enabled }); box.onchange = () => this.plugins.setEnabled(p.id, box.checked);
    const top = el('div', { cls: 'pp-top' }, box, el('label', { htmlFor: box.id, textContent: `${p.name}${p.version ? ' ' + p.version : ''}` }));
    if (p.config?.length) { const b = el('button', { cls: 'pp-small', textContent: this.expanded.has(p.id) ? 'Hide' : 'Config' }); b.onclick = () => { this.expanded.has(p.id) ? this.expanded.delete(p.id) : this.expanded.add(p.id); this.render(); }; top.append(b); }
    if (p.source === 'dynamic') { const b = el('button', { cls: 'pp-small', textContent: 'Remove' }); b.onclick = () => removeDynamicPlugin(this.plugins, p.id); top.append(b); }
    const row = el('div', { cls: 'pp-row' }, top);
    row.dataset.plugin = p.id;
    if (p.description) row.append(el('div', { cls: 'pp-meta', textContent: p.description }));
    const meta = el('div', { cls: 'pp-meta' }); for (const t of p.tags ?? []) meta.append(el('span', { cls: 'pp-tag', textContent: t }));
    if (p.dependencies?.length) meta.append(`needs ${p.dependencies.join(', ')}`);
    if (meta.childNodes.length) row.append(meta);
    if (p.errors || p.disabledReason) row.append(el('div', { cls: 'pp-err', textContent: `${p.errors ? `${p.errors} error(s). ` : ''}${p.disabledReason ?? ''}${p.lastError && !p.disabledReason ? ` Last: ${p.lastError}` : ''}` }));
    if (p.config?.length) {
      const cfg = el('div', { cls: 'pp-cfg' + (this.expanded.has(p.id) ? ' open' : '') });
      for (const f of p.config) cfg.append(this.field(p.id, f));
      const reset = el('button', { cls: 'pp-small', textContent: 'Reset to defaults' }); reset.onclick = () => this.plugins.resetConfig(p.id); cfg.append(reset);
      row.append(cfg);
    }
    return row;
  }
  private field(id: string, f: ConfigField): HTMLElement {
    const cur = this.plugins.getConfig(id)[f.key] ?? f.default, set = (v: unknown) => this.plugins.setConfigValue(id, f.key, v);
    let input: HTMLElement;
    switch (f.type) {
      case 'boolean': { const i = el('input', { type: 'checkbox', checked: cur as boolean }); i.onchange = () => set(i.checked); input = i; break; }
      case 'number': { const i = el('input', { type: 'number', value: String(cur) }); if (f.min !== undefined) i.min = String(f.min); if (f.max !== undefined) i.max = String(f.max); i.step = String(f.step ?? (f.integer ? 1 : 'any')); i.onchange = () => { const v = set(i.value); i.value = String(v); }; input = i; break; }
      case 'select': { const i = el('select'); for (const o of f.options) i.append(el('option', { value: o, textContent: o, selected: o === cur })); i.onchange = () => set(i.value); input = i; break; }
      case 'color': { const i = el('input', { type: 'color', value: String(cur) }); i.onchange = () => set(i.value); input = i; break; }
      default: { if (f.multiline) { const i = el('textarea', { value: String(cur), rows: 3 }); i.onchange = () => set(i.value); input = i; } else { const i = el('input', { type: 'text', value: String(cur) }); i.onchange = () => set(i.value); input = i; } }
    }
    input.dataset.key = f.key;
    const w = el('div', { cls: 'pp-field' }, el('label', { textContent: f.label, title: f.description ?? '' }), input);
    return w;
  }
  private loader(): HTMLElement {
    const mode = el('select'), src = el('textarea', { placeholder: 'Plugin source (function body returning a plugin, or an ES module with export default) or a module URL' }), auto = el('input', { type: 'checkbox' });
    for (const [v, t] of [['sandbox', 'Pasted code (sandboxed, best effort)'], ['module', 'Pasted ES module (trusted, full page access)'], ['url', 'Module URL (trusted, full page access)']]) mode.append(el('option', { value: v, textContent: t }));
    const go = el('button', { cls: 'pp-small', textContent: 'Load plugin' });
    go.onclick = async () => {
      const m = mode.value, trusted = m !== 'sandbox';
      if (trusted && !window.confirm('This plugin will run with full access to the page, your session and stored data. Only load code you trust. Continue?')) return;
      try {
        const p = await addDynamicPlugin(this.plugins, { kind: m === 'url' ? 'url' : 'code', source: src.value.trim(), mode: (m === 'sandbox' ? 'sandbox' : 'module') as LoadMode, autoload: auto.checked });
        this.msg.style.color = '#8bc34a'; this.msg.textContent = `Loaded ${p.name}. Enable it in the list.`; src.value = '';
      } catch (e) { this.msg.style.color = '#ff8a80'; this.msg.textContent = (e as Error).message; }
    };
    return el('div', { cls: 'pp-load' }, el('div', { textContent: 'Load a plugin', cls: 'pp-title' }), mode, src,
      el('label', {}, auto, ' load at startup (remembered in this browser)'), el('div', {}, go), this.msg);
  }
}
