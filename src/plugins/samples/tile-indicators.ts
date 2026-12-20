import type { ConfigOf, ConfigSchema, MouseInfo, OverlayGraphics, Plugin, PluginContext } from '../api.ts';
import { drawTile } from './tiles.ts';

const schema = [
  { key: 'destination', type: 'boolean', label: 'Destination tile', default: true, description: 'Where you are walking to (the red minimap flag)' },
  { key: 'destinationColor', type: 'color', label: 'Destination colour', default: '#c8c8c8' },
  { key: 'current', type: 'boolean', label: 'Current (true) tile', default: false, description: 'The tile the server has you on; the model may still be walking towards it' },
  { key: 'currentColor', type: 'color', label: 'Current tile colour', default: '#00ffff' },
  { key: 'hovered', type: 'boolean', label: 'Hovered tile', default: false },
  { key: 'hoveredColor', type: 'color', label: 'Hovered tile colour', default: '#ffff00' },
  { key: 'npcs', type: 'boolean', label: 'NPC tiles', default: false, description: 'Outline the true tile of nearby NPCs' },
  { key: 'npcColor', type: 'color', label: 'NPC tile colour', default: '#ff9040' },
  { key: 'players', type: 'boolean', label: 'Player tiles', default: false },
  { key: 'playerColor', type: 'color', label: 'Player tile colour', default: '#40a0ff' },
  { key: 'range', type: 'number', label: 'NPC/player range (tiles)', default: 10, min: 1, max: 30, integer: true },
  { key: 'width', type: 'number', label: 'Border width', default: 2, min: 0, max: 6, step: 0.5 },
  { key: 'fill', type: 'number', label: 'Fill opacity (%)', default: 15, min: 0, max: 100, integer: true },
] as const satisfies ConfigSchema;

/** RuneLite "Tile Indicators": destination, true and hovered tiles (each with its own colour), optionally NPC/player tiles. Drawn on the
 *  3D overlay canvas, following the terrain, under the interfaces. */
export class TileIndicatorsPlugin implements Plugin {
  readonly id = 'tile-indicators';
  readonly name = 'Tile indicators';
  readonly description = 'Highlights the destination tile, your true tile and the hovered tile; optionally NPC and player tiles.';
  readonly version = '1.0.0';
  readonly tags = ['overlay', 'tiles'];
  readonly config = schema;
  private ctx!: PluginContext;
  private overScene = false;
  start(ctx: PluginContext) { this.ctx = ctx; }
  onMouse(m: MouseInfo) { this.overScene = m.inScene && !m.overUi; }
  onRender(g: OverlayGraphics) {
    const c = this.ctx.config as unknown as ConfigOf<typeof schema>, w: number = c.width, fill = (c.fill as number) / 100;
    const me = this.ctx.world.player(); if (!me.loggedIn) return;
    if (c.npcs) for (const n of this.ctx.world.npcs({ within: c.range, plane: me.plane })) drawTile(g, n.x, n.y, c.npcColor, Math.max(1, w / 2), fill / 2);
    if (c.players) for (const p of this.ctx.world.players({ within: c.range, plane: me.plane })) drawTile(g, p.x, p.y, c.playerColor, Math.max(1, w / 2), fill / 2);
    if (c.current) drawTile(g, me.x, me.y, c.currentColor, w, fill);
    const d = this.ctx.ui.destination();
    if (c.destination && d && d.plane === me.plane) drawTile(g, d.x, d.y, c.destinationColor, w, fill);
    const t = this.ctx.mouse().tile;
    if (c.hovered && t && this.overScene) drawTile(g, t.x, t.y, c.hoveredColor, w, fill);
  }
}
