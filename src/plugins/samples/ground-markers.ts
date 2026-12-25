import type { ConfigOf, ConfigSchema, MenuBuildInfo, MenuEntry, MouseInfo, OverlayGraphics, Plugin, PluginContext } from '../api.ts';
import { drawTile } from './tiles.ts';

const schema = [
  { key: 'color', type: 'color', label: 'Marker colour', default: '#ffff00', description: 'Colour of new markers (existing ones keep theirs)' },
  { key: 'width', type: 'number', label: 'Border width', default: 2, min: 0, max: 6, step: 0.5 },
  { key: 'fill', type: 'number', label: 'Fill opacity (%)', default: 20, min: 0, max: 100, integer: true },
  { key: 'menu', type: 'select', label: 'Menu entry', default: 'shift', options: ['shift', 'always', 'off'], description: 'When "Mark tile" appears in the right-click menu of the 3D view: with Shift held (RuneLite), always, or never' },
  { key: 'hotkey', type: 'string', ui: 'key', label: 'Mark hovered tile key', default: 'None', description: 'Toggles a marker on the tile under the pointer' },
] as const satisfies ConfigSchema;

export interface Marker { x: number; y: number; plane: number; color: string }
const STORE = 'rs623-plugin:ground-markers:points';
/** Region id of a world tile (64x64 squares, as the original's map squares). */
export const regionOf = (x: number, y: number) => (x >> 6) << 8 | (y >> 6);

/** RuneLite "Ground Markers": user-placed tile markers, saved per map region in this browser. Shift + right-click a tile in the 3D view and
 *  choose "Mark tile" (or "Unmark tile"), or bind a key. The sidebar panel lists the markers of the current region and clears them. */
export class GroundMarkersPlugin implements Plugin {
  readonly id = 'ground-markers';
  readonly name = 'Ground markers';
  readonly description = 'Mark tiles with Shift + right-click > Mark tile (or a key); markers are saved per region.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'tiles', 'panel'];
  readonly config = schema;
  /** region -> markers */
  regions = new Map<number, Marker[]>();
  /** Set by the mobile "Tile markers" hotkey: a tap on a tile marks / unmarks it instead of walking there. */
  tapMode = false;
  private swallow = false;
  private ctx!: PluginContext;

  start(ctx: PluginContext) {
    this.ctx = ctx; this.load();
    ctx.ui.addPanel({ id: 'panel', icon: '⌖', tooltip: 'Ground markers', priority: 30, mount: el => { el.append(document.createElement('div')); }, refresh: el => this.renderPanel(el) });
  }
  private load() {
    this.regions.clear();
    try { const v = JSON.parse(globalThis.localStorage?.getItem(STORE) ?? '{}'); for (const [k, list] of Object.entries(v)) if (Array.isArray(list)) this.regions.set(Number(k), (list as Marker[]).filter(m => Number.isInteger(m.x) && Number.isInteger(m.y) && Number.isInteger(m.plane)).map(m => ({ x: m.x, y: m.y, plane: m.plane, color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#ffff00' }))); } catch { /* none */ }
  }
  private save() { try { globalThis.localStorage?.setItem(STORE, JSON.stringify(Object.fromEntries([...this.regions].filter(([, l]) => l.length)))); } catch { /* storage unavailable */ } }
  find(x: number, y: number, plane: number) { return this.regions.get(regionOf(x, y))?.find(m => m.x === x && m.y === y && m.plane === plane); }
  /** Adds or removes the marker on a tile; returns whether the tile is marked afterwards. */
  toggle(x: number, y: number, plane: number): boolean {
    const r = regionOf(x, y), list = this.regions.get(r) ?? [], i = list.findIndex(m => m.x === x && m.y === y && m.plane === plane);
    if (i >= 0) list.splice(i, 1); else list.push({ x, y, plane, color: this.ctx.config.color as string });
    this.regions.set(r, list); this.save(); return i < 0;
  }
  clear(region?: number) { if (region === undefined) this.regions.clear(); else this.regions.delete(region); this.save(); }

  stop() { this.tapMode = false; }
  onMouse(m: MouseInfo) {
    if (m.type === 'up' && this.swallow) { this.swallow = false; return true; }
    if (!this.tapMode || m.type !== 'down' || m.button !== 0 || !m.inScene || m.overUi || !m.tile) return false;
    this.toggle(m.tile.x, m.tile.y, this.ctx.world.player().plane); this.swallow = true; return true;
  }
  onMenuReorder(entries: MenuEntry[], info: MenuBuildInfo) {
    const mode = this.ctx.config.menu; if (mode === 'off' || (mode === 'shift' && !info.modifiers.shift) || info.targetMode) return;
    if (!entries.some(e => e.kind === 'walk') || entries.some(e => e.id === 'external:mark-tile' || e.id === 'external:unmark-tile')) return;
    const t = this.ctx.mouse().tile, plane = this.ctx.world.player().plane; if (!t) return;
    const marked = !!this.find(t.x, t.y, plane);
    entries.splice(Math.max(0, entries.length - 1), 0, { option: marked ? 'Unmark tile' : 'Mark tile', target: '', id: marked ? 'external:unmark-tile' : 'external:mark-tile', run: () => { this.toggle(t.x, t.y, plane); } });
  }
  onKeyDown(k: { code: string; typing: boolean }) {
    const key = this.ctx.config.hotkey; if (k.typing || key === 'None' || k.code !== key) return;
    const t = this.ctx.mouse().tile; if (!t) return;
    this.toggle(t.x, t.y, this.ctx.world.player().plane); return true;
  }
  onRender(g: OverlayGraphics) {
    const c = this.ctx.config as unknown as ConfigOf<typeof schema>, me = this.ctx.world.player(); if (!me.loggedIn) return;
    const rx = me.x >> 6, ry = me.y >> 6;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const m of this.regions.get((rx + dx) << 8 | (ry + dy)) ?? []) {
      if (m.plane !== me.plane || Math.max(Math.abs(m.x - me.x), Math.abs(m.y - me.y)) > 52) continue;
      drawTile(g, m.x, m.y, m.color, c.width, (c.fill as number) / 100);
    }
  }
  private renderPanel(el: HTMLElement) {
    const host = el.firstElementChild as HTMLElement; if (!host) return;
    const me = this.ctx.world.player(), r = regionOf(me.x, me.y), here = this.regions.get(r) ?? [], total = [...this.regions.values()].reduce((s, l) => s + l.length, 0);
    const key = `${r}:${here.length}:${total}`; if (host.dataset.key === key) return; host.dataset.key = key;
    const b = (t: string, f: () => void) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.className = 'pp-small'; x.onclick = () => { f(); host.dataset.key = ''; this.renderPanel(el); }; return x; };
    const p = (t: string) => Object.assign(document.createElement('p'), { textContent: t, style: 'margin:4px 0;color:#cbbd96;font-size:11px' });
    const list = document.createElement('div'); list.style.cssText = 'font:11px monospace;color:#e8d9b0;margin:6px 0';
    for (const m of here) list.append(Object.assign(document.createElement('div'), { textContent: `${m.x}, ${m.y} (plane ${m.plane})`, style: `border-left:8px solid ${m.color};padding-left:4px;margin:1px 0` }));
    host.replaceChildren(p('Shift + right-click a tile in the game view and choose "Mark tile". Markers are saved per region in this browser.'), p(`This region (${r >> 8}, ${r & 255}): ${here.length} marker(s); ${total} in total.`), list, b('Clear this region', () => this.clear(r)), document.createTextNode(' '), b('Clear all', () => this.clear()));
  }
}
