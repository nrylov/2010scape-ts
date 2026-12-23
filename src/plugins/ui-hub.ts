import type { HoverInfo, InfoBoxSpec, ScreenOverlaySpec, SidebarPanelSpec, UiApi } from './api.ts';

/** Services the running game provides to the screen UI (set by PluginHost; all optional so the hub works headless). */
export interface UiServices {
  hover?: () => HoverInfo | undefined;
  sprite?: (id: number, frame: number) => CanvasImageSource | undefined;
  itemIcon?: (id: number, amount: number) => CanvasImageSource | undefined;
  destination?: () => { x: number; y: number; plane: number } | undefined;
  /** Interface rectangles painted over the 3D viewport, in stage CSS pixels. */
  obstacles?: () => { x: number; y: number; w: number; h: number }[];
}
export interface OverlayItem { key: string; plugin: string; spec: ScreenOverlaySpec }
export interface InfoBoxItem { key: string; plugin: string; spec: InfoBoxSpec }
export interface PanelItem { key: string; plugin: string; spec: SidebarPanelSpec }

const POS_KEY = 'rs623-plugins:overlays';
const store = () => { try { return (globalThis as unknown as { localStorage?: Storage }).localStorage; } catch { return undefined; } };

/** Registries of everything plugins show outside the 3D overlay canvas: screen overlays, info boxes, per-frame tooltips and sidebar panels.
 *  DOM-free (the renderers are screen-overlay.ts and sidebar.ts), so it is unit-testable. One per PluginManager. */
export class PluginUiHub {
  readonly overlays = new Map<string, OverlayItem>();
  readonly infoBoxes = new Map<string, InfoBoxItem>();
  readonly panels = new Map<string, PanelItem>();
  /** Tooltip lines requested since the last `takeTooltips()`. */
  private tips: string[] = [];
  services: UiServices = {};
  /** Saved overlay positions (CSS px from the viewport's top-left), keyed `<plugin>:<id>`; the info-box group is `infoboxes`. */
  private positions: Record<string, { x: number; y: number }> = {};
  private readonly listeners = new Set<(what: 'panels' | 'overlays') => void>();
  /** Set by the sidebar: opens a panel by key. */
  openPanel?: (key: string) => void;

  constructor() {
    try { const v = JSON.parse(store()?.getItem(POS_KEY) ?? '{}'); if (v && typeof v === 'object') for (const [k, p] of Object.entries(v)) if (p && Number.isFinite((p as { x: number }).x) && Number.isFinite((p as { y: number }).y)) this.positions[k] = p as { x: number; y: number }; } catch { /* defaults */ }
  }
  onChange(fn: (what: 'panels' | 'overlays') => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changed(what: 'panels' | 'overlays') { for (const f of this.listeners) try { f(what); } catch { /* UI listener */ } }

  position(key: string) { return this.positions[key]; }
  setPosition(key: string, p: { x: number; y: number } | undefined) {
    if (p) this.positions[key] = { x: Math.round(p.x), y: Math.round(p.y) }; else delete this.positions[key];
    try { store()?.setItem(POS_KEY, JSON.stringify(this.positions)); } catch { /* storage unavailable */ }
    this.changed('overlays');
  }
  /** Forgets all saved positions of one plugin (or of every overlay). */
  resetPositions(plugin?: string) {
    for (const k of Object.keys(this.positions)) if (!plugin || k.startsWith(plugin + ':')) delete this.positions[k];
    try { store()?.setItem(POS_KEY, JSON.stringify(this.positions)); } catch { /* ignore */ }
    this.changed('overlays');
  }
  takeTooltips(): string[] { const t = this.tips; this.tips = []; return t; }
  addTooltip(text: string) { if (text && this.tips.length < 8) this.tips.push(text); }

  sortedInfoBoxes() { return [...this.infoBoxes.values()].sort((a, b) => (a.spec.priority ?? 0) - (b.spec.priority ?? 0)); }
  sortedPanels() { return [...this.panels.values()].sort((a, b) => (a.spec.priority ?? 0) - (b.spec.priority ?? 0)); }

  /** The per-plugin `ctx.ui`; `track` collects removers so the manager can clear everything when the plugin stops. */
  api(plugin: string, track: (remove: () => void) => void): UiApi {
    const add = <T>(map: Map<string, T>, id: string, item: T, what: 'panels' | 'overlays') => {
      if (typeof id !== 'string' || !id) throw new Error('ui item needs an id');
      const key = `${plugin}:${id}`; map.set(key, item); this.changed(what);
      const remove = () => { if (map.get(key) === item) { map.delete(key); this.changed(what); } };
      track(remove); return { key, remove };
    };
    return {
      addOverlay: spec => { const { key, remove } = add(this.overlays, spec.id, { key: `${plugin}:${spec.id}`, plugin, spec }, 'overlays'); return { remove, resetPosition: () => this.setPosition(key, undefined) }; },
      addInfoBox: spec => { const { remove } = add(this.infoBoxes, spec.id, { key: `${plugin}:${spec.id}`, plugin, spec }, 'overlays'); return { remove }; },
      addPanel: spec => { const { key, remove } = add(this.panels, spec.id, { key: `${plugin}:${spec.id}`, plugin, spec }, 'panels'); return { remove, open: () => this.openPanel?.(key) }; },
      tooltip: text => this.addTooltip(String(text)),
      hover: () => this.services.hover?.(),
      sprite: (id, frame = 0) => this.services.sprite?.(id, frame),
      itemIcon: (id, amount = 1) => this.services.itemIcon?.(id, amount),
      destination: () => this.services.destination?.(),
    };
  }
}

/** Splits `<col=rrggbb>` tagged text into coloured runs (other tags are dropped). */
export function colourRuns(text: string, base = '#ffffff'): { text: string; color: string }[] {
  const out: { text: string; color: string }[] = []; let color = base;
  for (const part of text.split(/(<[^>]*>)/)) {
    if (!part) continue;
    const m = /^<col=([0-9a-f]{6})>$/i.exec(part);
    if (m) { color = '#' + m[1].toLowerCase(); continue; }
    if (part === '</col>') { color = base; continue; }
    if (/^<[^>]*>$/.test(part)) continue;
    out.push({ text: part, color });
  }
  return out;
}
export const stripTags = (t: string) => t.replace(/<[^>]*>/g, '');
