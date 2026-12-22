import type { ConfigField } from './api.ts';
import { addDynamicPlugin, removeDynamicPlugin, type LoadMode } from './loader.ts';
import type { PluginInfo, PluginManager } from './manager.ts';
import { claimants, exportSettings, findConflicts, importSettings, resetAll } from './settings.ts';

/* Stone/brown look of the 2010 interfaces: dark brown panel, parchment text, orange headings, green/red state colours. */
const CSS = `
.pp-btn{position:fixed;left:0;top:50%;transform:translateY(-50%);z-index:60;writing-mode:vertical-rl;font:bold 11px Verdana,Arial,sans-serif;letter-spacing:1px;color:#ff981f;text-shadow:1px 1px #000;background:#3e3529;border:2px solid #1c150c;border-left:0;border-radius:0 4px 4px 0;padding:8px 2px;cursor:pointer;opacity:.4;transition:opacity .15s}
.pp-btn:hover,.pp-btn:focus-visible,.pp-btn.pp-on{opacity:1}.pp-btn.pp-bad{color:#ff4a3a;opacity:1}
.pp-panel{position:fixed;top:8px;right:8px;bottom:8px;width:min(400px,calc(100vw - 16px));z-index:61;display:none;flex-direction:column;font:12px Verdana,Arial,sans-serif;color:#e8d9b0;background:#3e3529;border:2px solid #1c150c;box-shadow:inset 0 0 0 1px #6b5e47,0 4px 18px rgba(0,0,0,.7);text-shadow:1px 1px #000;box-sizing:border-box}
.pp-panel.open{display:flex}.pp-panel *{box-sizing:border-box}
.pp-panel button,.pp-panel input,.pp-panel select,.pp-panel textarea{font:inherit;text-shadow:none}
.pp-panel :focus-visible{outline:2px solid #ff981f;outline-offset:1px}
.pp-head{display:flex;align-items:center;gap:6px;padding:6px 8px;background:#2f281e;border-bottom:2px solid #1c150c;color:#ff981f;font-weight:bold;font-size:13px}
.pp-head .pp-grow{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pp-x{background:none;border:0;color:#ff981f;font-size:18px;cursor:pointer;line-height:1;padding:0 4px}
.pp-tabs{display:flex;background:#2f281e}.pp-tabs button{flex:1;background:#4a4033;color:#e8d9b0;border:1px solid #1c150c;border-top:0;padding:4px;cursor:pointer}.pp-tabs button[aria-selected=true]{background:#5d513f;color:#ff981f;font-weight:bold}
.pp-body{flex:1;overflow:auto;padding:6px 8px}
.pp-search{width:100%;background:#2a231a;color:#fff;border:1px solid #1c150c;padding:4px 6px;margin-bottom:5px}
.pp-chips{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}
.pp-chip{background:#4a4033;color:#e8d9b0;border:1px solid #1c150c;border-radius:9px;padding:0 8px;cursor:pointer;font-size:11px}.pp-chip[aria-pressed=true]{background:#7b5d1f;color:#fff}
.pp-row{background:#4a4033;border:1px solid #1c150c;box-shadow:inset 0 0 0 1px #5d513f;padding:6px;margin-bottom:5px}
.pp-top{display:flex;align-items:center;gap:8px}.pp-name{flex:1;color:#ffb83f;font-weight:bold;text-align:left;background:none;border:0;cursor:pointer;padding:0;min-width:0}
.pp-name small{color:#a89a78;font-weight:normal}
.pp-sw{position:relative;display:inline-block;width:34px;height:18px;flex:none}.pp-sw input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.pp-sw span{position:absolute;inset:0;background:#7a1c14;border:1px solid #1c150c;border-radius:9px;pointer-events:none}.pp-sw span:after{content:'';position:absolute;top:1px;left:1px;width:14px;height:14px;border-radius:50%;background:#d8c9a0;transition:left .12s}
.pp-sw input:checked+span{background:#2c7a1c}.pp-sw input:checked+span:after{left:17px}.pp-sw input:focus-visible+span{outline:2px solid #ff981f}
.pp-desc{color:#cbbd96;font-size:11px;margin:3px 0}.pp-meta{color:#a89a78;font-size:11px;margin-top:3px}
.pp-tag{display:inline-block;background:#2f281e;border-radius:8px;padding:0 6px;margin:0 3px 2px 0;color:#cbbd96;font-size:10px}
.pp-badge{display:inline-block;border-radius:3px;padding:0 5px;margin:0 3px 2px 0;font-size:10px;font-weight:bold;color:#fff}.pp-b-err{background:#a3271c}.pp-b-warn{background:#9a6a12}.pp-b-info{background:#37566b}
.pp-warn{color:#ffd24a;font-size:11px;margin:4px 0}.pp-err{color:#ff7b6b;font-size:11px;margin:4px 0;word-break:break-word}
.pp-btns{display:flex;flex-wrap:wrap;gap:5px;margin:5px 0}
.pp-small{background:#5d513f;color:#e8d9b0;border:1px solid #1c150c;box-shadow:inset 0 0 0 1px #7d6f56;padding:2px 8px;cursor:pointer}.pp-small:hover{background:#6e604a}.pp-small:disabled{opacity:.4;cursor:default}
.pp-field{border-top:1px solid #2f281e;padding:6px 0}.pp-flab{display:flex;align-items:center;gap:6px;color:#ffb83f}.pp-flab span{flex:1}
.pp-ctl{display:flex;align-items:center;gap:6px;margin-top:3px}.pp-ctl input[type=range]{flex:1;min-width:0;accent-color:#ff981f}
.pp-ctl input[type=number],.pp-ctl input[type=text],.pp-ctl select,.pp-ctl textarea,.pp-load textarea,.pp-load select,.pp-load input[type=text]{background:#2a231a;color:#fff;border:1px solid #1c150c;padding:2px 4px;min-width:0}
.pp-ctl input[type=number]{width:78px}.pp-ctl input[type=text],.pp-ctl select,.pp-ctl textarea{flex:1}.pp-ctl input[type=color]{width:34px;height:22px;padding:0;border:1px solid #1c150c;background:none}
.pp-key{min-width:90px;font-family:monospace}.pp-key[aria-pressed=true]{background:#7b5d1f;color:#fff}
.pp-load{margin-bottom:10px}.pp-load textarea{width:100%;height:90px;font:11px monospace;margin:3px 0}.pp-load select{width:100%;margin:3px 0}.pp-h{color:#ff981f;font-weight:bold;margin:6px 0 3px}
.pp-msg{font-size:11px;min-height:14px;margin-top:3px;word-break:break-word}.pp-ok{color:#6fe04a}.pp-no{color:#ff7b6b}
.pp-empty{color:#a89a78;text-align:center;padding:16px}.pp-foot{padding:3px 8px;font-size:10px;color:#a89a78;border-top:1px solid #1c150c;background:#2f281e}
@media (max-width:520px){.pp-panel{top:4px;right:4px;left:4px;bottom:4px;width:auto}}
.pp-gear{background:none;border:0;padding:0 2px;cursor:pointer;color:#c8b88a;line-height:0}.pp-gear:hover{color:#ff981f}.pp-gear-dim{opacity:.45}
.pp-btn.pp-dock{position:static;transform:none;writing-mode:initial;opacity:1;border:0;border-radius:0;background:none;padding:0;width:30px;height:30px;display:flex;align-items:center;justify-content:center;color:#c8b88a}
.pp-btn.pp-dock:hover,.pp-btn.pp-dock.pp-on{color:#ff981f;background:#4a4033}.pp-btn.pp-dock.pp-bad{color:#ff4a3a}
.rsb .pp-panel{position:static;inset:auto;width:100%;height:100%;border:0;box-shadow:none}
@media (max-width:520px){.rsb .pp-panel{width:100%}}
`;
type Attrs<K extends keyof HTMLElementTagNameMap> = Partial<HTMLElementTagNameMap[K]> & { cls?: string; aria?: Record<string, string> };
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Attrs<K> = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag); const { cls, aria, ...rest } = props as { cls?: string; aria?: Record<string, string> }; if (cls) e.className = cls;
  Object.assign(e, rest); for (const [k, v] of Object.entries(aria ?? {})) e.setAttribute('aria-' + k, v);
  for (const k of kids) e.append(k); return e;
};
const btn = (text: string, fn: () => void, title?: string) => { const b = el('button', { cls: 'pp-small', textContent: text, type: 'button', title: title ?? '' }); b.onclick = fn; return b; };
const UI_KEY = 'rs623-plugins:ui';
type View = 'list' | 'tools' | string;
interface UiState { open: boolean; view: View; q: string; tag: string }
const readUi = (): UiState => {
  const d: UiState = { open: false, view: 'list', q: '', tag: '' };
  try { const v = JSON.parse(localStorage.getItem(UI_KEY) ?? '{}'); if (v && typeof v === 'object') for (const k of Object.keys(d) as (keyof UiState)[]) if (typeof v[k] === typeof d[k]) (d as unknown as Record<string, unknown>)[k] = v[k]; } catch { /* defaults */ }
  return d;
};
/** "KeyW" -> "W", "Digit0" -> "0", others unchanged. */
export const keyLabel = (code: string) => code.replace(/^(Key|Digit)/, '') || code;

/** Plugin manager UI: a small handle on the left edge (login screen and game) and Alt+P open a panel with a searchable plugin list,
 *  switches, per-plugin settings pages (sliders, key capture, colours...), conflict and error status, backup/import and a loader.
 *  Plain DOM on document.body, overlaying the page (never resizes the game canvas). The panel DOM is built on first open; while it is closed
 *  the only live costs are the handle button, a window key listener (Alt+P / Escape) and a badge refresh on plugin changes. */
export class PluginPanel {
  readonly button = el('button', { cls: 'pp-btn', textContent: 'PLUGINS', title: 'Plugins (Alt+P)', type: 'button', aria: { label: 'Plugins' } });
  panel!: HTMLElement;
  private built = false;
  private body!: HTMLElement; private head!: HTMLElement; private tabs!: HTMLElement;
  private ui = readUi();
  private readonly restartNeeded = new Set<string>();
  private readonly notes = new Map<string, string>();
  private backup = ''; private msg: { text: string; ok: boolean } | undefined;
  private capture: ((e: KeyboardEvent) => void) | undefined; private dragging = false; private raf = 0; private returnFocus: Element | null = null;
  private readonly off: () => void;
  private readonly onKey = (e: KeyboardEvent) => {
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP') { if (e.type === 'keydown') this.toggle(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (!this.built || !this.isOpen) return;
    const inside = !!(e.target as Element | null)?.closest?.('[data-plugin-ui]');
    if (this.capture && e.type === 'keydown') { this.capture(e); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.type === 'keydown' && e.code === 'Escape') { this.toggle(false); if (inside) e.stopImmediatePropagation(); return; }
    if (inside) e.stopImmediatePropagation(); // stops the game's listeners only: the default action (typing into a field) still happens
  };

  /** `dock`: the sidebar hosting this panel (the button then lives in its toolbar and the panel in its content area). */
  constructor(private readonly plugins: PluginManager, parent: HTMLElement = document.body, private readonly dock?: { panelParent: HTMLElement; onToggle(open: boolean): void }) {
    this.button.setAttribute('data-plugin-ui', '');
    this.button.onclick = () => this.toggle();
    if (dock) { this.button.classList.add('pp-dock'); this.button.textContent = ''; this.button.append(gearIcon()); }
    parent.append(el('style', { textContent: CSS }), this.button);
    for (const t of ['keydown', 'keyup', 'keypress'] as const) window.addEventListener(t, this.onKey, true);
    this.off = plugins.onChange(() => this.schedule());
    this.badge();
    if (this.ui.open) this.toggle(true, false);
  }
  get isOpen() { return this.built && this.panel.classList.contains('open'); }
  toggle(open = !this.isOpen, focus = true) {
    if (open && !this.built) this.build();
    if (!this.built) return;
    if (open && !this.isOpen) this.returnFocus = document.activeElement;
    this.panel.classList.toggle('open', open); this.button.classList.toggle('pp-on', open);
    this.capture = undefined; this.ui.open = open; this.save();
    this.dock?.onToggle(open);
    if (open) { this.render(); if (focus) (this.body.querySelector('.pp-search') as HTMLElement | null ?? this.panel.querySelector('button'))?.focus(); }
    else if (focus && this.panel.contains(document.activeElement)) { (this.returnFocus as HTMLElement | null)?.focus?.(); (document.activeElement as HTMLElement | null)?.blur?.(); }
  }
  dispose() { this.off(); cancelAnimationFrame(this.raf); for (const t of ['keydown', 'keyup', 'keypress'] as const) window.removeEventListener(t, this.onKey, true); this.button.remove(); this.panel?.remove(); }
  /** Opens a plugin's settings page (or 'list' / 'tools'). */
  show(view: View) { this.ui.view = view; this.save(); this.toggle(true, false); this.render(); }
  private save() { try { localStorage.setItem(UI_KEY, JSON.stringify(this.ui)); } catch { /* storage unavailable */ } }

  private build() {
    this.panel = el('div', { cls: 'pp-panel', role: 'dialog', aria: { label: 'Plugins' } });
    this.panel.setAttribute('data-plugin-ui', '');
    this.head = el('div', { cls: 'pp-head' });
    this.tabs = el('div', { cls: 'pp-tabs', role: 'tablist' });
    this.body = el('div', { cls: 'pp-body' });
    this.panel.append(this.head, this.tabs, this.body, el('div', { cls: 'pp-foot', id: 'pp-policy' }));
    this.panel.addEventListener('pointerdown', () => { this.dragging = true; });
    window.addEventListener('pointerup', () => { if (this.dragging) { this.dragging = false; this.schedule(); } }, true);
    (this.dock?.panelParent ?? this.button.parentElement!).append(this.panel);
    this.built = true;
  }
  private schedule() { this.badge(); if (this.isOpen && !this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }
  private badge() { const bad = this.plugins.list().some(p => p.errors || p.disabledReason?.startsWith('auto') || p.disabledReason === 'start failed'); this.button.classList.toggle('pp-bad', bad); this.button.title = bad ? 'Plugins (Alt+P): a plugin reported errors' : 'Plugins (Alt+P)'; }

  // ---- rendering ----
  render() {
    this.badge(); if (!this.isOpen) return;
    for (const id of [...this.restartNeeded]) if (!this.plugins.isEnabled(id)) this.restartNeeded.delete(id);
    const a = document.activeElement as HTMLElement | null;
    if (this.dragging || (a && this.body.contains(a) && /^(TEXTAREA|SELECT)$|^INPUT$/.test(a.tagName) && !/^(checkbox|range|button)$/.test((a as HTMLInputElement).type) && a.dataset.cap === undefined)) return; // never rebuild under an editing field or a dragged slider
    const focusKey = a && this.panel.contains(a) ? a.getAttribute('data-focus') : null, scroll = this.body.scrollTop;
    const info = this.plugins.list(), cur = this.ui.view, p = info.find(x => x.id === cur);
    if (cur !== 'list' && cur !== 'tools' && !p) this.ui.view = 'list';
    this.renderHead(p); this.renderTabs();
    const policy = this.panel.querySelector('#pp-policy'); if (policy) policy.textContent = `Packet interception: ${this.plugins.policy.unsafePackets ? 'ENABLED for plugins that declare it' : 'off (plugins are read-only observers)'}.`;
    this.body.replaceChildren(...(this.ui.view === 'tools' ? this.tools() : p ? this.detail(p) : this.list(info)));
    this.body.scrollTop = scroll;
    if (focusKey) (this.panel.querySelector(`[data-focus="${CSS_escape(focusKey)}"]`) as HTMLElement | null)?.focus();
  }
  private renderHead(p?: PluginInfo) {
    const close = el('button', { cls: 'pp-x', textContent: '×', title: 'Close (Esc)', type: 'button', aria: { label: 'Close plugins' } }); close.onclick = () => this.toggle(false);
    close.setAttribute('data-focus', 'close');
    const kids: Node[] = [];
    if (p) { const b = btn('‹ Back', () => this.show('list')); b.setAttribute('data-focus', 'back'); kids.push(b); }
    kids.push(el('span', { cls: 'pp-grow', textContent: p ? p.name : 'Plugins' }), close);
    this.head.replaceChildren(...kids);
  }
  private renderTabs() {
    const mk = (id: View, text: string) => { const b = el('button', { textContent: text, type: 'button', role: 'tab', aria: { selected: String(id === 'tools' ? this.ui.view === 'tools' : this.ui.view !== 'tools') } }); b.setAttribute('data-focus', 'tab-' + id); b.onclick = () => this.show(id); return b; };
    this.tabs.replaceChildren(mk('list', 'Plugins'), mk('tools', 'Backup & install'));
  }
  private status(p: PluginInfo, conflicts: ReturnType<typeof findConflicts>) {
    const out: HTMLElement[] = [], badge = (t: string, c: string, title = '') => out.push(el('span', { cls: `pp-badge ${c}`, textContent: t, title }));
    if (p.enabled) badge('ON', 'pp-b-info'); else if (p.pending) badge('WAITING', 'pp-b-warn', p.disabledReason ?? '');
    if (p.errors || p.disabledReason?.startsWith('auto') || p.disabledReason === 'start failed') badge(p.disabledReason?.startsWith('auto') || p.disabledReason === 'start failed' ? 'FAILED' : `${p.errors} ERROR${p.errors === 1 ? '' : 'S'}`, 'pp-b-err', p.lastError ?? p.disabledReason ?? '');
    if (conflicts.has(p.id)) badge('KEY CONFLICT', 'pp-b-warn');
    if (this.restartNeeded.has(p.id)) badge('RESTART NEEDED', 'pp-b-warn');
    if (p.source === 'dynamic') badge('LOADED', 'pp-b-info');
    return out;
  }
  private list(info: PluginInfo[]): HTMLElement[] {
    const q = this.ui.q.trim().toLowerCase(), tags = [...new Set(info.flatMap(p => p.tags ?? []))].sort(), conflicts = findConflicts(this.plugins);
    const search = el('input', { cls: 'pp-search', type: 'search', placeholder: 'Search plugins…', value: this.ui.q, aria: { label: 'Search plugins' } }); search.setAttribute('data-focus', 'search'); search.dataset.cap = '1';
    search.oninput = () => { this.ui.q = search.value; this.save(); this.applyFilter(); };
    const chips = el('div', { cls: 'pp-chips' });
    for (const t of ['', 'enabled', ...tags]) { const c = el('button', { cls: 'pp-chip', type: 'button', textContent: t === '' ? 'All' : t, aria: { pressed: String(this.ui.tag === t) } }); c.setAttribute('data-focus', 'chip-' + t); c.onclick = () => { this.ui.tag = t; this.save(); this.render(); }; chips.append(c); }
    const rows = info.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => this.row(p, conflicts));
    const empty = el('div', { cls: 'pp-empty', textContent: 'No plugins match.' }); empty.hidden = true; empty.id = 'pp-empty';
    queueMicrotask(() => this.applyFilter());
    return [search, chips, ...rows, empty];
  }
  /** Search/tag filtering by hiding rows, so typing never rebuilds the list (and never drops focus from the search field). */
  private applyFilter() {
    if (!this.built) return;
    const q = this.ui.q.trim().toLowerCase(), tag = this.ui.tag, info = new Map(this.plugins.list().map(p => [p.id, p]));
    let shown = 0;
    for (const r of this.body.querySelectorAll<HTMLElement>('.pp-row[data-plugin]')) {
      const p = info.get(r.dataset.plugin!); if (!p) continue;
      const hay = `${p.id} ${p.name} ${p.description ?? ''} ${(p.tags ?? []).join(' ')} ${p.author ?? ''}`.toLowerCase();
      const ok = (!q || hay.includes(q)) && (!tag || (tag === 'enabled' ? p.enabled : (p.tags ?? []).includes(tag)));
      r.hidden = !ok; if (ok) shown++;
    }
    const e = this.body.querySelector<HTMLElement>('#pp-empty'); if (e) e.hidden = shown > 0;
  }
  private sw(p: PluginInfo, small = false): HTMLElement {
    const box = el('input', { type: 'checkbox', id: `pp-${p.id}`, checked: p.enabled || p.pending, role: 'switch' as never, aria: { label: `Enable ${p.name}` } });
    box.setAttribute('data-focus', 'sw-' + p.id); box.onchange = () => { this.plugins.setEnabled(p.id, box.checked); };
    return el('label', { cls: 'pp-sw', title: small ? '' : 'Enable / disable' }, box, el('span'));
  }
  private row(p: PluginInfo, conflicts: ReturnType<typeof findConflicts>): HTMLElement {
    const name = el('button', { cls: 'pp-name', type: 'button', title: p.config?.length ? 'Open settings' : 'Details' }, p.name, el('small', { textContent: p.version ? ` ${p.version}` : '' }));
    name.setAttribute('data-focus', 'open-' + p.id); name.onclick = () => this.show(p.id);
    const gear = el('button', { cls: 'pp-gear', type: 'button', title: p.config?.length ? `Configure ${p.name}` : `${p.name} details`, aria: { label: `Configure ${p.name}` } }, gearIcon(14)); gear.setAttribute('data-focus', 'gear-' + p.id); gear.onclick = () => this.show(p.id);
    if (!p.config?.length) gear.classList.add('pp-gear-dim');
    const row = el('div', { cls: 'pp-row' }, el('div', { cls: 'pp-top' }, name, gear, this.sw(p)));
    row.dataset.plugin = p.id;
    if (p.description) row.append(el('div', { cls: 'pp-desc', textContent: p.description }));
    const meta = el('div', { cls: 'pp-meta' }, ...this.status(p, conflicts)); for (const t of p.tags ?? []) meta.append(el('span', { cls: 'pp-tag', textContent: t }));
    if (meta.childNodes.length) row.append(meta);
    return row;
  }

  private detail(p: PluginInfo): HTMLElement[] {
    const out: HTMLElement[] = [], conflicts = findConflicts(this.plugins).get(p.id) ?? [];
    out.push(el('div', { cls: 'pp-top' }, el('span', { cls: 'pp-name', textContent: `${p.name}${p.version ? ' ' + p.version : ''}` }), this.sw(p)));
    out[0].dataset.plugin = p.id;
    if (p.description) out.push(el('div', { cls: 'pp-desc', textContent: p.description }));
    const meta = el('div', { cls: 'pp-meta' }, ...this.status(p, new Map())); for (const t of p.tags ?? []) meta.append(el('span', { cls: 'pp-tag', textContent: t }));
    meta.append(el('div', { textContent: [p.author ? `by ${p.author}` : '', `id ${p.id}`, p.source === 'dynamic' ? 'loaded from code' : 'built in', p.dependencies?.length ? `needs ${p.dependencies.join(', ')}` : ''].filter(Boolean).join(' · ') }));
    out.push(meta);
    for (const c of conflicts) out.push(el('div', { cls: 'pp-warn', textContent: `Key conflict: ${keyLabel(c.code)} is also used by ${c.with.map(id => this.plugins.list().find(x => x.id === id)?.name ?? id).join(', ')}. Change one of the keys or disable a plugin.` }));
    if (p.errors || p.disabledReason) {
      const e = el('div', { cls: 'pp-err' }, el('b', { textContent: p.errors ? `${p.errors} error(s). ` : '' }), `${p.disabledReason ?? ''}${p.lastError ? ` Last: ${p.lastError}` : ''}`);
      const b = el('div', { cls: 'pp-btns' });
      if (p.enabled) b.append(btn('Disable plugin', () => this.plugins.setEnabled(p.id, false)));
      b.append(btn('Clear error', () => this.plugins.clearErrors(p.id)));
      out.push(e, b);
    }
    if (this.restartNeeded.has(p.id)) out.push(el('div', { cls: 'pp-warn' }, 'A changed setting is read only when the plugin starts. ', btn('Restart plugin', () => { this.restartNeeded.delete(p.id); this.plugins.setEnabled(p.id, false); this.plugins.setEnabled(p.id, true); })));
    const cfg = this.plugins.getConfig(p.id);
    if (p.config?.length) {
      out.push(el('div', { cls: 'pp-h', textContent: 'Settings' }));
      for (const f of p.config) out.push(this.field(p, f, cfg[f.key] ?? f.default));
      const reset = btn('Reset all settings to defaults', () => { this.plugins.resetConfig(p.id); }); reset.setAttribute('data-focus', 'reset-' + p.id);
      out.push(el('div', { cls: 'pp-btns' }, reset));
    } else out.push(el('div', { cls: 'pp-meta', textContent: 'This plugin has no settings.' }));
    if ([...this.plugins.ui.overlays.values(), ...this.plugins.ui.infoBoxes.values()].some(o => o.plugin === p.id)) out.push(el('div', { cls: 'pp-btns' }, btn('Reset overlay positions', () => { this.plugins.ui.resetPositions(p.id); if (this.plugins.ui.infoBoxes.size) this.plugins.ui.setPosition('infoboxes', undefined); }, 'Alt+drag moves overlays; this puts them back in their default place')));
    if (p.source === 'dynamic') out.push(el('div', { cls: 'pp-btns' }, btn('Remove plugin', () => { removeDynamicPlugin(this.plugins, p.id); this.show('list'); })));
    return out;
  }

  private field(p: PluginInfo, f: ConfigField, cur: unknown): HTMLElement {
    const set = (v: unknown) => { const r = this.plugins.setConfigValue(p.id, f.key, v); if (f.restart && p.enabled && r !== undefined && r !== cur) { this.restartNeeded.add(p.id); } return r; };
    const ctl = el('div', { cls: 'pp-ctl' }); let focusEl: HTMLElement | undefined;
    const reg = <T extends HTMLElement>(e: T) => { e.dataset.key = f.key; e.setAttribute('data-focus', `f-${p.id}-${f.key}`); focusEl ??= e; return e; };
    switch (f.type) {
      case 'boolean': { const i = el('input', { type: 'checkbox', checked: cur as boolean, role: 'switch' as never }); reg(i); i.onchange = () => set(i.checked); ctl.append(el('label', { cls: 'pp-sw' }, i, el('span'))); break; }
      case 'number': {
        const num = el('input', { type: 'number', value: String(cur) }); reg(num);
        if (f.min !== undefined) num.min = String(f.min); if (f.max !== undefined) num.max = String(f.max);
        const step = f.step ?? (f.integer ? 1 : f.min !== undefined && f.max !== undefined ? (f.max - f.min) / 100 : 0); num.step = step ? String(step) : 'any';
        num.onchange = () => { const v = set(num.value); num.value = String(v); if (range) range.value = String(v); };
        let range: HTMLInputElement | undefined;
        if (f.min !== undefined && f.max !== undefined) {
          range = el('input', { type: 'range', min: String(f.min), max: String(f.max), step: num.step, value: String(cur), aria: { label: f.label } }); range.setAttribute('data-focus', `s-${p.id}-${f.key}`);
          range.oninput = () => { const v = set(range!.value); num.value = String(v); }; // live: the plugin sees each step through onConfigChanged
          ctl.append(range);
        }
        ctl.append(num); break;
      }
      case 'select': { const i = el('select'); for (const o of f.options) i.append(el('option', { value: o, textContent: f.ui === 'key' ? keyLabel(o) : o, selected: o === cur })); reg(i); i.onchange = () => set(i.value); ctl.append(i); if (f.ui === 'key') ctl.append(this.keyButton(p, f, String(cur), v => { set(v); }, f.options)); break; }
      case 'color': { const c = el('input', { type: 'color', value: String(cur) }), t = el('input', { type: 'text', value: String(cur), maxLength: 7 }); reg(c); t.dataset.cap = '1'; t.setAttribute('data-focus', `t-${p.id}-${f.key}`);
        c.oninput = () => { const v = set(c.value); t.value = String(v); }; t.onchange = () => { const v = set(t.value); t.value = String(v); c.value = String(v); }; ctl.append(c, t); break; }
      default:
        if (f.ui === 'key') { ctl.append(this.keyButton(p, f, String(cur), v => { set(v); })); }
        else if (f.multiline) { const i = el('textarea', { value: String(cur), rows: 3 }); reg(i); i.dataset.cap = '1'; i.onchange = () => set(i.value); ctl.append(i); }
        else { const i = el('input', { type: 'text', value: String(cur) }); reg(i); i.dataset.cap = '1'; i.onchange = () => set(i.value); ctl.append(i); }
    }
    const isDef = cur === f.default, rb = btn('↺', () => { set(f.default); }, 'Reset to default'); rb.disabled = isDef; rb.setAttribute('aria-label', `Reset ${f.label}`); rb.setAttribute('data-focus', `r-${p.id}-${f.key}`); rb.dataset.reset = f.key;
    const w = el('div', { cls: 'pp-field' }, el('div', { cls: 'pp-flab' }, el('span', { textContent: f.label }), f.restart ? el('span', { cls: 'pp-badge pp-b-info', textContent: 'on start', title: 'Read when the plugin starts' }) : '', rb));
    w.dataset.field = f.key;
    if (f.description) w.append(el('div', { cls: 'pp-desc', textContent: f.description }));
    w.append(ctl); if (isDef === false) w.dataset.changed = '1';
    return w;
  }
  /** Click, then press a key. Escape cancels (unless the field takes it), Backspace unbinds (when the field allows 'None'). Warns about keys other plugins use. */
  private keyButton(p: PluginInfo, f: ConfigField, cur: string, apply: (v: string) => void, options?: readonly string[]): HTMLElement {
    const b = el('button', { cls: 'pp-small pp-key', type: 'button', textContent: cur === 'None' || cur === '' ? 'unbound' : keyLabel(cur), title: 'Click, then press a key', aria: { pressed: 'false' } });
    b.setAttribute('data-focus', `k-${p.id}-${f.key}`); b.dataset.key = f.key; b.dataset.cap = '1';
    const nk = `${p.id}:${f.key}`, note = el('div', { cls: 'pp-msg pp-no', textContent: this.notes.get(nk) ?? '' });
    b.onclick = () => {
      if (this.capture) { this.capture = undefined; this.render(); return; }
      b.setAttribute('aria-pressed', 'true'); b.textContent = 'press a key…'; note.textContent = '';
      this.capture = e => {
        if (e.code === 'Escape' && !f.allowEscape) { this.capture = undefined; this.render(); return; }
        if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return;
        const code = e.code === 'Backspace' ? 'None' : e.code;
        if (options && !options.includes(code)) { note.textContent = `${keyLabel(code)} is not available here. Allowed: ${options.map(keyLabel).join(', ')}.`; note.className = 'pp-msg pp-no'; return; }
        this.capture = undefined; apply(code);
        const other = code === 'None' ? [] : claimants(this.plugins, code, p.id);
        this.notes.set(nk, other.length ? `${keyLabel(code)} is also used by ${other.join(', ')}.` : '');
        this.render();
      };
    };
    const wrap = el('span', {}, b, note); wrap.setAttribute('style', 'display:flex;flex-direction:column;flex:1;gap:2px'); return wrap;
  }

  // ---- backup / install ----
  private tools(): HTMLElement[] {
    const status = el('div', { cls: 'pp-msg' + (this.msg ? (this.msg.ok ? ' pp-ok' : ' pp-no') : ''), textContent: this.msg?.text ?? '', role: 'status' });
    const say = (text: string, ok = true) => { this.msg = { text, ok }; status.textContent = text; status.className = 'pp-msg ' + (ok ? 'pp-ok' : 'pp-no'); };
    const area = el('textarea', { cls: 'pp-backup', value: this.backup, placeholder: 'Exported settings (JSON) appear here. Paste settings here and press Import.', spellcheck: false, rows: 8, aria: { label: 'Settings JSON' } }); area.dataset.cap = '1'; area.setAttribute('data-focus', 'backup');
    area.style.cssText = 'width:100%;height:110px;font:11px monospace;background:#2a231a;color:#fff;border:1px solid #1c150c';
    area.oninput = () => { this.backup = area.value; };
    const file = el('input', { type: 'file', accept: '.json,application/json' }); file.hidden = true; file.onchange = async () => { const f = file.files?.[0]; if (f) { area.value = this.backup = await f.text(); say(`Read ${f.name}. Press Import to apply it.`); } };
    const exp = btn('Export', () => { area.value = this.backup = JSON.stringify(exportSettings(this.plugins), null, 2); say('Exported. Copy the text or download it.'); });
    const dl = btn('Download', () => {
      const text = this.backup || JSON.stringify(exportSettings(this.plugins), null, 2), url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = el('a', { href: url, download: 'rs623-plugin-settings.json' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); say('Downloaded rs623-plugin-settings.json.');
    });
    const imp = btn('Import', () => { try { const r = importSettings(this.plugins, area.value); say(`Imported ${r.applied.length} plugin(s)${r.skipped.length ? `; skipped unknown: ${r.skipped.join(', ')}` : ''}.`); } catch (e) { say((e as Error).message, false); } });
    const rst = btn('Reset all', () => { if (window.confirm('Reset every plugin to its default settings and enabled state?')) { resetAll(this.plugins); say('All plugins reset to defaults.'); } });
    const pick = btn('From file…', () => file.click());
    const mode = el('select', { aria: { label: 'Plugin source type' } }), src = el('textarea', { placeholder: 'Module URL (https://… or /path.js), or pasted plugin source: a function body returning a plugin, or an ES module with export default', spellcheck: false, aria: { label: 'Plugin source' } }), auto = el('input', { type: 'checkbox' });
    src.dataset.cap = '1'; src.setAttribute('data-focus', 'src');
    for (const [v, t] of [['sandbox', 'Pasted code (sandboxed, best effort)'], ['module', 'Pasted ES module (trusted, full page access)'], ['url', 'Module URL (trusted, full page access)']]) mode.append(el('option', { value: v, textContent: t }));
    const jsFile = el('input', { type: 'file', accept: '.js,.mjs,text/javascript' }); jsFile.hidden = true;
    jsFile.onchange = async () => { const f = jsFile.files?.[0]; if (f) { src.value = await f.text(); mode.value = 'module'; say(`Read ${f.name} as an ES module (trusted). Review it before loading.`); } };
    const go = btn('Load plugin', async () => {
      const m = mode.value, trusted = m !== 'sandbox';
      if (trusted && !window.confirm('This plugin will run with full access to the page, your session and stored data. Only load code you trust. Continue?')) return;
      try { const pl = await addDynamicPlugin(this.plugins, { kind: m === 'url' ? 'url' : 'code', source: src.value.trim(), mode: (m === 'sandbox' ? 'sandbox' : 'module') as LoadMode, autoload: auto.checked }); src.value = ''; say(`Loaded ${pl.name}. It starts disabled: enable it in the list.`); }
      catch (e) { say((e as Error).message, false); }
    });
    go.className += ' pp-load-go';
    return [
      el('div', { cls: 'pp-h', textContent: 'Backup settings' }),
      el('div', { cls: 'pp-btns' }, exp, dl, imp, pick, rst), area, file, status,
      el('div', { cls: 'pp-load' }, el('div', { cls: 'pp-h', textContent: 'Install a plugin' }),
        el('div', { cls: 'pp-warn', textContent: 'Plugins are code. Sandboxed pasted code is only best effort; modules and URLs run with full access to this page. Nothing is ever fetched automatically; only load code you trust.' }),
        mode, src, el('div', { cls: 'pp-btns' }, btn('From file…', () => jsFile.click()), go), jsFile,
        el('label', {}, auto, ' load at startup (remembered in this browser)')),
    ];
  }
}
/** RuneLite-like wrench/gear glyph (inline SVG, inherits the text colour). */
function gearIcon(size = 18): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', String(size)); svg.setAttribute('height', String(size)); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('d', 'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.9a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z');
  svg.append(path); return svg;
}
const CSS_escape = (s: string) => (globalThis as { CSS?: { escape(s: string): string } }).CSS?.escape(s) ?? s.replace(/["\\]/g, '\\$&');
