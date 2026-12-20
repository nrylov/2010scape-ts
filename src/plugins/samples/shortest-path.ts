/**
 * Shortest path (plugin, not an original client feature): a route from the player to a chosen destination over the client-side collision
 * flags (src/scene/collision.ts, the server's walking rules), drawn as tile overlays in the 3D view and as a line on the minimap and the
 * world map. The destination comes from "Path to here" in the right-click menu of the 3D view, the world map's own marker (double-click the
 * map: server varp 1159) or typed coordinates in the settings. Nothing walks by itself: "Walk path" sends ONE ordinary Walk here packet to
 * the next route tile inside the loaded scene per click. Limits: same plane only; stairs, ladders, agility shortcuts, teleports and other
 * transport are unknown; doors/gates with an "Open" action count as open by default (you open them on the way); squares the client has no
 * loc data for (outside the server's map window and encrypted) only know terrain blocking (water, cliffs), so far parts of a long route
 * are approximate (drawn fainter) until you get there and it is recomputed.
 */
import type { ConfigOf, ConfigSchema, MenuBuildInfo, MenuEntry, OverlayGraphics, Plugin, PluginContext } from '../api.ts';
import { CollisionGrid, findPath } from '../../scene/collision.ts';
import { pathingHost, setDrawnPath } from '../pathing.ts';

const schema = [
  { key: 'menu', type: 'select', label: '"Path to here" entry', default: 'shift', options: ['shift', 'always', 'off'], description: 'When the 3D view right-click menu offers "Path to here": with Shift held, always, or never' },
  { key: 'marker', type: 'boolean', label: 'Follow world-map marker', default: true, description: 'Use the marker you double-click on the world map as the destination' },
  { key: 'destination', type: 'string', label: 'Destination x,y', default: '', maxLength: 16, description: 'Typed world coordinates, e.g. 3213,3424 (empty = none)' },
  { key: 'doors', type: 'boolean', label: 'Doors count as open', default: true, description: 'Route through doors and gates that have an "Open" option' },
  { key: 'segment', type: 'number', label: 'Tiles per "Walk path" click', default: 24, min: 4, max: 60, integer: true },
  { key: 'color', type: 'color', label: 'Route colour', default: '#00ffff' },
] as const satisfies ConfigSchema;
type Cfg = ConfigOf<typeof schema>;

const MARKER_VARP = 1159;
/** Largest search rectangle side in tiles (16 map squares). */
const MAX_SPAN = 1024;

export interface Destination { x: number; y: number; plane: number; source: 'menu' | 'marker' | 'typed' }

export class ShortestPathPlugin implements Plugin {
  readonly id = 'shortest-path';
  readonly name = 'Shortest path';
  readonly description = 'Route to a destination (right-click "Path to here", world-map marker, or typed x,y) over the collision map; click "Walk path" to walk the next part.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'tiles', 'map'];
  readonly config = schema;
  dest: Destination | undefined;
  route: { tiles: { x: number; y: number }[]; complete: boolean; exact: boolean[] } | undefined;
  private ctx!: PluginContext;
  private grid?: CollisionGrid; private gridKey = '';
  private computing = false; private lastKey = ''; private lastAt = 0;
  private markerSeen = 0; private typedSeen = '';

  start(ctx: PluginContext) { this.ctx = ctx; this.markerSeen = ctx.world.varp(MARKER_VARP) ?? 0; this.typedSeen = ''; }
  stop() { setDrawnPath(undefined); this.dest = undefined; this.route = undefined; this.grid = undefined; }

  private get cfg() { return this.ctx.config as unknown as Cfg; }
  setDestination(d: Destination | undefined) { this.dest = d; this.route = undefined; this.lastKey = ''; if (!d) setDrawnPath(undefined); }

  onConfigChanged(key: string) { if (key === 'doors') { this.grid = undefined; this.lastKey = ''; } }

  onTick() {
    const me = this.ctx.world.player(); if (!me.loggedIn) return;
    // destination sources: the world-map marker (server varp, plane << 28 | x << 14 | y; 0 = none) and the typed coordinates
    const marker = this.ctx.world.varp(MARKER_VARP) ?? 0;
    if (marker !== this.markerSeen) {
      this.markerSeen = marker;
      if (this.cfg.marker) { if (marker > 0) this.setDestination({ x: (marker >> 14) & 0x3fff, y: marker & 0x3fff, plane: (marker >>> 28) & 3, source: 'marker' }); else if (this.dest?.source === 'marker') this.setDestination(undefined); }
    }
    const typed = String(this.cfg.destination ?? '').trim();
    if (typed !== this.typedSeen) {
      this.typedSeen = typed;
      const m = /^(\d{3,5})\s*[, ]\s*(\d{3,5})(?:\s*[, ]\s*([0-3]))?$/.exec(typed);
      if (m) this.setDestination({ x: +m[1], y: +m[2], plane: m[3] ? +m[3] : me.plane, source: 'typed' });
      else if (!typed && this.dest?.source === 'typed') this.setDestination(undefined);
    }
    const d = this.dest; if (!d) return;
    if (d.x === me.x && d.y === me.y && d.plane === me.plane) { this.setDestination(undefined); return; }
    const host = pathingHost(); if (!host || this.computing) return;
    const key = `${me.x},${me.y},${me.plane}>${d.x},${d.y},${d.plane}:${host.revision()}`, now = performance.now();
    if (key === this.lastKey || now - this.lastAt < 300) return;
    this.lastKey = key; this.lastAt = now;
    void this.compute(me.x, me.y, me.plane, d);
  }

  /** Builds the collision of the rectangle around start and destination, then runs A*. */
  async compute(x: number, y: number, plane: number, d: Destination) {
    const host = pathingHost(); if (!host) return;
    if (d.plane !== plane) { this.route = undefined; setDrawnPath(undefined); this.ctx.log(`destination is on plane ${d.plane}, you are on ${plane}: routes stay on one plane`); return; }
    const pad = 32, b = { x0: Math.min(x, d.x) - pad, y0: Math.min(y, d.y) - pad, x1: Math.max(x, d.x) + pad, y1: Math.max(y, d.y) + pad };
    if (b.x1 - b.x0 > MAX_SPAN || b.y1 - b.y0 > MAX_SPAN) { this.route = undefined; setDrawnPath(undefined); this.ctx.log('destination too far for one route (max ~1000 tiles)'); return; }
    this.computing = true;
    try {
      const gk = `${this.cfg.doors}:${host.revision()}`;
      if (!this.grid || this.gridKey !== gk) { this.grid = new CollisionGrid({ doorsPassable: !!this.cfg.doors }); this.gridKey = gk; }
      await host.ensure(this.grid, b.x0, b.y0, b.x1, b.y1);
      if (this.dest !== d) return;
      const r = findPath(this.grid, { x, y }, d, plane, b);
      const grid = this.grid, exact = r.tiles.map(t => grid.exact.get(((t.x >> 6) << 8) | (t.y >> 6)) === true);
      this.route = { tiles: r.tiles, complete: r.complete, exact };
      setDrawnPath({ plane, tiles: r.tiles, destination: { x: d.x, y: d.y } });
    } finally { this.computing = false; }
  }

  /** The route tile ONE "Walk path" click walks to: `segment` tiles past the route tile nearest the player, kept inside the loaded scene. */
  nextWaypoint(): { x: number; y: number } | undefined {
    const r = this.route, me = this.ctx.world.player(), host = pathingHost(); if (!r || !r.tiles.length || !host) return undefined;
    const sb = host.sceneBounds(); if (!sb) return undefined;
    let near = -1, nd = Infinity;
    r.tiles.forEach((t, i) => { const dd = Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y)); if (dd < nd) { nd = dd; near = i; } });
    if (nd > 2) near = -1; // off the route: start from its beginning
    let target: { x: number; y: number } | undefined;
    for (let i = near + 1; i < r.tiles.length && i <= near + Number(this.cfg.segment); i++) {
      const t = r.tiles[i];
      if (t.x <= sb.x0 + 1 || t.y <= sb.y0 + 1 || t.x >= sb.x1 - 1 || t.y >= sb.y1 - 1) break;
      target = t;
    }
    return target;
  }

  onMenuReorder(entries: MenuEntry[], info: MenuBuildInfo) {
    if (info.targetMode || !entries.some(e => e.kind === 'walk') || entries.some(e => e.id?.startsWith('external:path-'))) return;
    const at = Math.max(0, entries.length - 1), add: MenuEntry[] = [];
    const mode = String(this.cfg.menu), t = this.ctx.mouse().tile, plane = this.ctx.world.player().plane;
    if (t && (mode === 'always' || (mode === 'shift' && info.modifiers.shift))) add.push({ option: 'Path to here', target: '', id: 'external:path-to-here', run: () => this.setDestination({ x: t.x, y: t.y, plane, source: 'menu' }) });
    if (this.route?.tiles.length) {
      add.push({ option: 'Walk path', target: '', id: 'external:path-walk', run: () => { const w = this.nextWaypoint(); if (w) pathingHost()?.walkTo(w.x, w.y); } });
      add.push({ option: 'Clear path', target: '', id: 'external:path-clear', run: () => { if (this.dest?.source === 'typed') this.ctx.config.destination = ''; this.setDestination(undefined); } });
    }
    entries.splice(at, 0, ...add);
  }

  onRender(g: OverlayGraphics) {
    const r = this.route, me = this.ctx.world.player(); if (!r || !me.loggedIn) return;
    const col = String(this.cfg.color), next = this.nextWaypoint();
    r.tiles.forEach((t, i) => {
      if (Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y)) > 40) return;
      const a = r.exact[i] ? 0.25 : 0.08;
      g.tile(t.x, t.y, col, hexA(col, a));
    });
    if (next) g.tile(next.x, next.y, '#ffffff', hexA(col, 0.45));
    const d = this.dest; if (d && Math.max(Math.abs(d.x - me.x), Math.abs(d.y - me.y)) <= 40) g.tile(d.x, d.y, '#ffff00', 'rgba(255,255,0,0.3)');
  }
}

const hexA = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
