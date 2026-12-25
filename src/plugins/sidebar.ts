import type { PluginManager } from './manager.ts';
import { PluginPanel } from './panel.ts';
import type { PanelItem } from './ui-hub.ts';
import { overlaySprites } from '../cache/overlaySprites.ts';
import { installer } from '../pwa/install.ts';

/** Toolbar strip and panel widths (CSS px). RuneLite: a ~25 px navigation strip and a 225 px plugin panel. */
export const TOOLBAR_W = 30, PANEL_W = 250;
/** Below this window width an open panel overlays the game instead of taking width from it (phones). */
const OVERLAY_BELOW = 640;
const KEY = 'rs623-sidebar';
const CSS = `
.rsb{position:fixed;top:0;right:0;bottom:0;z-index:60;display:flex;flex-direction:row;font:12px Verdana,Arial,sans-serif;color:#e8d9b0}
.rsb-content{width:${PANEL_W}px;display:none;flex-direction:column;background:#3e3529;border-left:2px solid #1c150c;box-sizing:border-box;min-height:0}
.rsb.rsb-open .rsb-content{display:flex}
.rsb-tools{width:${TOOLBAR_W}px;display:flex;flex-direction:column;align-items:center;background:#2f281e;border-left:2px solid #1c150c;box-sizing:border-box;padding-top:4px;gap:2px}
.rsb-tools button{width:30px;height:30px;border:0;background:none;padding:0;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#c8b88a;font:bold 13px Verdana,Arial,sans-serif;position:relative}
.rsb-tools button:hover,.rsb-tools button[aria-pressed=true]{background:#4a4033;color:#ff981f}
.rsb-tools button[aria-pressed=true]:before{content:'';position:absolute;left:0;top:3px;bottom:3px;width:2px;background:#ff981f}
.rsb-tools canvas{image-rendering:pixelated;max-width:24px;max-height:24px}
.rsb-tools .rsb-grow{flex:1}.rsb:not(.rsb-drawer) .rsb-host{display:none}.rsb-tools button[hidden]{display:none}
.rsb-head{padding:6px 8px;background:#2f281e;border-bottom:2px solid #1c150c;color:#ff981f;font-weight:bold;font-size:13px;display:flex;align-items:center;text-shadow:1px 1px #000}
.rsb-head span{flex:1}.rsb-head button{background:none;border:0;color:#ff981f;font-size:18px;cursor:pointer;line-height:1;padding:0 4px}
.rsb-body{flex:1;overflow:auto;padding:6px 8px;text-shadow:1px 1px #000;min-height:0}
.rsb-pane{display:none;flex:1;flex-direction:column;min-height:0}.rsb-pane.on{display:flex}
.rsb-hidden .rsb-tools,.rsb-hidden .rsb-content{display:none}
.rsb-tab{display:none;position:fixed;right:0;top:6px;z-index:60;width:14px;height:44px;background:#2f281e;border:2px solid #1c150c;border-right:0;border-radius:4px 0 0 4px;color:#ff981f;cursor:pointer;padding:0;font:bold 11px Verdana}
.rsb-hidden .rsb-tab{display:block}
.rsb.rsb-overlay{box-shadow:-4px 0 18px rgba(0,0,0,.6)}
.rsb.rsb-drawer{display:none;box-shadow:-4px 0 18px rgba(0,0,0,.6);padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) 0;background:#2f281e}
.rsb.rsb-drawer.rsb-drawer-open{display:flex}
.rsb-drawer .rsb-content{width:min(${PANEL_W}px,calc(100vw - 64px))}
.rsb-drawer .rsb-tools{width:52px}.rsb-drawer .rsb-tools button{width:48px;height:48px;font-size:16px}
.rsb-drawer .rsb-tab,.rsb-drawer .rsb-hide,.rsb-drawer .rsb-install{display:none}
`;
interface State { hidden: boolean; active: string }

/** RuneLite-style plugin sidebar on the right edge: an always-visible icon toolbar (configuration first, then the panels plugins add with
 *  `ctx.ui.addPanel`) and, when a button is active, a panel beside it. The game stage is narrowed by the sidebar's width (it never covers
 *  the game; the stage's own layout picks the display mode geometry), except on narrow windows where the open panel overlays.
 *  The toolbar can be hidden (button at its bottom, or Alt+Shift+P); a small tab on the right edge brings it back. */
export class PluginSidebar {
  readonly root = document.createElement('div');
  readonly config: PluginPanel;
  private readonly tools = document.createElement('div');
  private readonly content = document.createElement('div');
  private readonly configPane = document.createElement('div');
  private readonly panes = new Map<string, { item: PanelItem; button: HTMLButtonElement; pane: HTMLElement; body: HTMLElement; mounted: boolean; unmount?: () => void; iconKey: string }>();
  private state: State = { hidden: false, active: '' };
  private readonly timer: number;
  private readonly offs: (() => void)[] = [];
  private lastRight = -1;
  private hideButton!: HTMLButtonElement;
  /** Mobile mode (docs/MOBILE-PLAN.md section 6): no reserved width, the toolbar and panel open as an overlay drawer on demand. */
  private drawer = false;
  private drawerShown = false;

  constructor(private readonly plugins: PluginManager, private readonly stage: HTMLElement) {
    try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); if (typeof v.hidden === 'boolean') this.state.hidden = v.hidden; if (typeof v.active === 'string') this.state.active = v.active; } catch { /* defaults */ }
    const style = document.createElement('style'); style.textContent = CSS;
    this.root.className = 'rsb'; this.root.setAttribute('data-plugin-ui', ''); this.root.setAttribute('aria-label', 'Plugin sidebar');
    this.tools.className = 'rsb-tools'; this.tools.setAttribute('role', 'toolbar'); this.tools.setAttribute('aria-orientation', 'vertical');
    this.content.className = 'rsb-content';
    this.configPane.className = 'rsb-pane'; this.configPane.dataset.pane = 'config';
    this.content.append(this.configPane);
    const tab = document.createElement('button'); tab.className = 'rsb-tab'; tab.type = 'button'; tab.textContent = '‹'; tab.title = 'Show the plugin sidebar (Alt+Shift+P)'; tab.onclick = () => this.setHidden(false);
    this.root.append(style, this.content, this.tools, tab);
    document.body.append(this.root);
    this.config = new PluginPanel(plugins, this.tools, { panelParent: this.configPane, onToggle: open => this.onConfigToggle(open) });
    this.config.button.title = 'Plugin configuration (Alt+P)';
    const grow = document.createElement('div'); grow.className = 'rsb-grow';
    const hide = document.createElement('button'); hide.type = 'button'; hide.textContent = '»'; hide.title = 'Hide the sidebar (Alt+Shift+P)'; hide.className = 'rsb-hide'; hide.onclick = () => this.setHidden(true);
    this.hideButton = hide;
    // shown only while the browser offers installation (Chrome / Edge); the mobile drawer has the entry in More instead
    const install = document.createElement('button'); install.type = 'button'; install.textContent = '⤓'; install.title = 'Install app'; install.setAttribute('aria-label', 'Install app'); install.className = 'rsb-install'; install.onclick = () => void installer.prompt();
    const showInstall = () => { install.hidden = installer.state() !== 'prompt'; }; showInstall(); this.offs.push(installer.onChange(showInstall));
    this.tools.append(grow, install, hide);
    this.offs.push(overlaySprites.onChange(() => this.packTools())); this.packTools();
    this.offs.push(plugins.ui.onChange(w => { if (w === 'panels') this.syncPanels(); }));
    plugins.ui.openPanel = key => this.activate(key);
    const onKey = (e: KeyboardEvent) => { if (e.type === 'keydown' && e.altKey && e.shiftKey && e.code === 'KeyP') { this.setHidden(!this.state.hidden); e.preventDefault(); e.stopImmediatePropagation(); } };
    window.addEventListener('keydown', onKey, true); this.offs.push(() => window.removeEventListener('keydown', onKey, true));
    const onResize = () => this.apply(false); window.addEventListener('resize', onResize); this.offs.push(() => window.removeEventListener('resize', onResize));
    this.syncPanels();
    // the configuration panel restores its own open state (rs623-plugins:ui); a remembered plugin panel opens when its plugin adds it
    this.timer = window.setInterval(() => this.refresh(), 600);
    this.apply();
  }

  /** Width the sidebar currently takes from the game (0 when hidden, or when an open panel overlays a narrow window). */
  get reserved() {
    if (this.drawer || this.state.hidden) return 0;
    const open = this.isOpen, overlay = window.innerWidth < OVERLAY_BELOW;
    return TOOLBAR_W + (open && !overlay ? PANEL_W : 0);
  }
  get isOpen() { return this.state.active === 'config' ? this.config.isOpen : !!this.state.active && this.panes.has(this.state.active); }
  get active() { return this.state.active; }
  get hidden() { return this.state.hidden; }

  /** Switches the drawer (mobile) presentation on or off; the stage insets then belong to the mobile shell. */
  /** A host button in the drawer's toolbar (the mobile shell's More menu). */
  addDrawerButton(button: HTMLButtonElement) { button.classList.add('rsb-host'); this.tools.insertBefore(button, this.tools.querySelector('.rsb-grow')); }
  setDrawer(on: boolean) { this.drawer = on; if (!on) this.drawerShown = false; this.lastRight = -1; this.apply(); }
  get drawerOpen() { return this.drawer && this.drawerShown; }
  set drawerOpen(v: boolean) { if (!this.drawer) return; this.drawerShown = v; this.apply(false); }
  setHidden(h: boolean) { this.state.hidden = h; this.save(); this.apply(); }
  /** Shows the configuration ('config') or a plugin panel by key; the same key again closes it. */
  activate(key: string) {
    if (this.state.hidden) this.state.hidden = false;
    if (key === 'config') { this.config.toggle(!(this.state.active === 'config' && this.config.isOpen)); return; }
    if (this.state.active === key) { this.state.active = ''; this.save(); this.apply(); return; }
    if (!this.panes.has(key)) return;
    if (this.config.isOpen) this.config.toggle(false, false);
    this.state.active = key; this.save(); this.apply();
  }
  private onConfigToggle(open: boolean) {
    if (open) this.state.active = 'config'; else if (this.state.active === 'config') this.state.active = '';
    if (!this.config) return; // during the panel's own construction (restoring its open state); the constructor applies afterwards
    this.save(); this.apply();
  }
  private save() { try { localStorage.setItem(KEY, JSON.stringify(this.state)); } catch { /* storage unavailable */ } }

  private syncPanels() {
    const items = this.plugins.ui.sortedPanels(), keys = new Set(items.map(i => i.key));
    for (const [k, v] of this.panes) if (!keys.has(k)) { try { v.unmount?.(); } catch { /* plugin error */ } v.button.remove(); v.pane.remove(); this.panes.delete(k); }
    const hide = this.tools.querySelector('.rsb-grow');
    for (const item of items) {
      let v = this.panes.get(item.key);
      if (!v) {
        const button = document.createElement('button'); button.type = 'button'; button.title = item.spec.tooltip; button.setAttribute('aria-label', item.spec.tooltip); button.dataset.panel = item.key;
        button.onclick = () => this.activate(item.key);
        const pane = document.createElement('div'); pane.className = 'rsb-pane'; pane.dataset.pane = item.key;
        const head = document.createElement('div'); head.className = 'rsb-head';
        const title = document.createElement('span'); title.textContent = item.spec.tooltip;
        const x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.title = 'Close'; x.onclick = () => this.activate(item.key);
        head.append(title, x);
        const body = document.createElement('div'); body.className = 'rsb-body';
        pane.append(head, body); this.content.append(pane);
        v = { item, button, pane, body, mounted: false, iconKey: '' };
        this.panes.set(item.key, v);
      }
      v.item = item;
      this.tools.insertBefore(v.button, hide);
      this.icon(v);
    }
    this.apply();
  }
  /** A copy of an overlay-pack icon for a toolbar button, or undefined when the pack (or that icon) is not there. */
  private packNode(name: string | undefined): HTMLCanvasElement | undefined {
    const src = name ? overlaySprites.canvas(name) : undefined; if (!src) return undefined;
    const c = document.createElement('canvas'); c.width = src.width; c.height = src.height; c.className = 'rsb-pack'; c.getContext('2d')!.drawImage(src, 0, 0); return c;
  }
  /** Swaps the fixed toolbar buttons (plugin configuration, hide) to pack icons once the pack is loaded; the text/gear fallbacks stay otherwise. */
  private packTools() {
    for (const [btn, name] of [[this.config.button, 'plugin-config'], [this.hideButton, 'plugin-hide']] as const) {
      if (btn.dataset.pack === name) continue; const n = this.packNode(name); if (!n) continue;
      btn.replaceChildren(n); btn.dataset.pack = name;
    }
    for (const v of this.panes.values()) this.icon(v);
  }
  private icon(v: { item: PanelItem; button: HTMLButtonElement; iconKey: string }) {
    const pk = v.item.spec.packIcon;
    if (pk) { if (v.iconKey === `pack:${pk}`) return; const n = this.packNode(pk); if (n) { v.button.replaceChildren(n); v.iconKey = `pack:${pk}`; return; } }
    if (v.iconKey.startsWith('pack:')) v.iconKey = '';
    const ic = v.item.spec.icon;
    if (typeof ic === 'string') { if (v.iconKey !== ic) { v.button.textContent = ic; v.iconKey = ic; } return; }
    if (v.iconKey === 'img') return;
    const img = this.plugins.guard(v.item.plugin, 'panel icon', ic);
    if (!img) { if (!v.iconKey) { v.button.textContent = v.item.spec.tooltip.slice(0, 2); v.iconKey = 'text'; } return; }
    const c = document.createElement('canvas'), w = (img as HTMLCanvasElement).width || 24, h = (img as HTMLCanvasElement).height || 24;
    c.width = w; c.height = h; c.getContext('2d')!.drawImage(img, 0, 0); v.button.replaceChildren(c); v.iconKey = 'img';
  }
  private refresh() {
    for (const v of this.panes.values()) {
      if (v.item.spec.packIcon ? v.iconKey !== `pack:${v.item.spec.packIcon}` : v.iconKey !== 'img' && typeof v.item.spec.icon !== 'string') this.icon(v);
      if (this.state.active === v.item.key && v.mounted && v.item.spec.refresh) this.plugins.guard(v.item.plugin, 'panel refresh', () => v.item.spec.refresh!(v.body));
    }
  }
  /** Shows the active pane, mounts it once, and narrows the stage by the reserved width. */
  private apply(notify = true) {
    const active = this.state.active;
    this.root.classList.toggle('rsb-hidden', this.state.hidden && !this.drawer);
    this.root.classList.toggle('rsb-drawer', this.drawer); this.root.classList.toggle('rsb-drawer-open', this.drawerOpen);
    for (const v of this.panes.values()) {
      const on = v.item.key === active;
      v.pane.classList.toggle('on', on); v.button.setAttribute('aria-pressed', String(on));
      if (on && !v.mounted) { v.mounted = true; const r = this.plugins.guard(v.item.plugin, 'panel mount', () => v.item.spec.mount(v.body)); if (typeof r === 'function') v.unmount = r; if (v.item.spec.refresh) this.plugins.guard(v.item.plugin, 'panel refresh', () => v.item.spec.refresh!(v.body)); }
    }
    this.configPane.classList.toggle('on', active === 'config' && this.config.isOpen);
    this.config.button.setAttribute('aria-pressed', String(active === 'config' && this.config.isOpen));
    const open = this.isOpen;
    this.root.classList.toggle('rsb-open', open && (this.drawer || !this.state.hidden));
    this.root.classList.toggle('rsb-overlay', open && !this.drawer && window.innerWidth < OVERLAY_BELOW);
    if (this.drawer) return; // the mobile shell owns the stage insets
    const right = this.reserved;
    if (right !== this.lastRight) {
      this.lastRight = right; this.stage.style.right = `${right}px`;
      // the game view and login lay out from the stage size: a synthetic resize makes them re-measure now (ResizeObservers see it anyway)
      if (notify) window.dispatchEvent(new Event('resize'));
    }
  }
  dispose() { clearInterval(this.timer); for (const f of this.offs) f(); for (const v of this.panes.values()) try { v.unmount?.(); } catch { /* ignore */ } this.config.dispose(); this.root.remove(); this.stage.style.right = ''; }
}
