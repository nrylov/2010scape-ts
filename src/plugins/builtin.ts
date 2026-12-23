import type { Plugin } from './api.ts';
import { FpsMeterPlugin } from './samples/fps-meter.ts';
import { MenuSwapperPlugin } from './samples/menu-swapper.ts';
import { NpcInfoPlugin } from './samples/npc-info.ts';
import { ShiftDropPlugin } from './samples/shift-drop.ts';
import { WasdCameraPlugin } from './samples/wasd-camera.ts';
import { ViewDistancePlugin } from './samples/view-distance.ts';
import { XpTrackerPlugin } from './samples/xp-tracker.ts';
import { XpGlobesPlugin } from './samples/xp-globes.ts';
import { TooltipsPlugin } from './samples/tooltips.ts';
import { StatusIndicatorsPlugin } from './samples/status-indicators.ts';
import { TileIndicatorsPlugin } from './samples/tile-indicators.ts';
import { GroundMarkersPlugin } from './samples/ground-markers.ts';
import { GroundItemsPlugin } from './samples/ground-items.ts';
import { ShortestPathPlugin } from './samples/shortest-path.ts';
import { EscapeClosePlugin } from './samples/escape-close.ts';
import { IdleLogoutPlugin } from './samples/idle-logout.ts';

/** The plugins that ship with the client, in load order. On by default: WASD camera, XP tracker (sidebar panel), XP globes, mouse tooltips, status indicators, interface hotkeys. */
export const builtinPlugins = (): Plugin[] => [new WasdCameraPlugin(), new MenuSwapperPlugin(), new XpTrackerPlugin(), new XpGlobesPlugin(), new NpcInfoPlugin(), new FpsMeterPlugin(), new ViewDistancePlugin(), new ShiftDropPlugin(), new TooltipsPlugin(), new StatusIndicatorsPlugin(), new TileIndicatorsPlugin(), new GroundMarkersPlugin(), new GroundItemsPlugin(), new ShortestPathPlugin(), new EscapeClosePlugin(), new IdleLogoutPlugin()];
export { IdleLogoutPlugin, XpGlobesPlugin, EscapeClosePlugin, ShortestPathPlugin, TooltipsPlugin, StatusIndicatorsPlugin, TileIndicatorsPlugin, GroundMarkersPlugin, GroundItemsPlugin, ShiftDropPlugin, ViewDistancePlugin, FpsMeterPlugin, MenuSwapperPlugin, NpcInfoPlugin, WasdCameraPlugin, XpTrackerPlugin };
