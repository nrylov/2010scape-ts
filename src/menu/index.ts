/**
 * Scene menu pipeline: picker hits -> builders (scene.ts) -> plugins -> entries bound to the dispatcher. The widget
 * builders live in src/ui/input.ts; both feed one `Rs623Menu` list that is finalized once (model.ts).
 */
import type { MenuEntry as PluginEntry } from '../plugins/api.ts';
import { entryView } from '../plugins/menu-api.ts';
import type { PluginManager } from '../plugins/manager.ts';
import type { EntityPicker } from '../picking.ts';
import type { Session } from '../game/session.ts';
import { Action } from './actions.ts';
import { dispatchEntry, type DispatchContext } from './dispatch.ts';
import { finalizeMenu, makeEntry, type MenuEntry } from './model.ts';
import { buildSceneEntries, type PlayerOption, type SceneState, type ScenePlayer, type TargetInfo } from './scene.ts';

export interface SceneMenuDeps {
  session: Session;
  picker: EntityPicker;
  plugins: PluginManager;
  playerOptions: ReadonlyMap<number, PlayerOption>;
  target(): TargetInfo | undefined;
  dispatch: Omit<DispatchContext, 'send' | 'selfIndex'>;
}

export class SceneMenu {
  constructor(private readonly d: SceneMenuDeps) {}

  /** Snapshot of the world the builders read. */
  state(): SceneState {
    const w = this.d.session.world;
    const self: ScenePlayer = { index: w.index, x: w.x, y: w.y, plane: w.plane, name: w.name, combat: w.combat, combatTotal: w.combatTotal };
    return { plane: w.plane, self, npcs: w.npcs, players: w.players, ground: w.groundItems, playerOptions: this.d.playerOptions, defs: this.d.picker.defs, target: this.d.target(), faceHere: w.misc.playerOptionsFlag, walkText: w.misc.walkOption.text, walkCursor: w.misc.walkOption.cursor };
  }

  /** Scene entries in insertion order (bottom -> top), executable via `entry.run`. Plugins see them top-first. */
  build(px: number, py: number, tile: { x: number; y: number } | undefined): MenuEntry[] {
    const hits = this.d.picker.pick(px, py, tile);
    const built = buildSceneEntries(this.state(), hits, tile);
    const ctx = this.context();
    const bind = (e: MenuEntry): MenuEntry => { if (!e.run) e.run = () => { dispatchEntry({ ...e, run: undefined }, ctx); }; return e; };
    for (const e of built) bind(e);
    return this.applyPlugins(finalizeMenu(built));
  }

  private context(): DispatchContext { return { ...this.d.dispatch, send: (op, body) => this.d.session.send(op, body), selfIndex: () => this.d.session.world.index }; }
  /** Dispatches an entry built outside the scene pipeline (the minimap's use-on-tile, R58). */
  run(e: MenuEntry): boolean { return dispatchEntry({ ...e, run: undefined }, this.context()); }

  /** The plugin API shows `{option, target, run}` objects in display order; entries a plugin adds are external actions. */
  private applyPlugins(entries: MenuEntry[]): MenuEntry[] {
    const views = new Map<PluginEntry, MenuEntry>();
    const top: PluginEntry[] = [];
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      const view: PluginEntry = entryView(e, () => e.run?.());
      views.set(view, e); top.push(view);
    }
    const result = this.d.plugins.menu(top);
    const out: MenuEntry[] = [];
    for (let i = result.length - 1; i >= 0; i--) {
      const v = result[i], src = views.get(v);
      if (src) { src.option = v.option; src.target = v.target; out.push(src); }
      else out.push(makeEntry({ option: v.option, target: v.target, action: v.action ?? Action.External, run: () => v.run() }));
    }
    // A plugin that promotes a de-prioritised entry (R5: code + 2000, e.g. Attack on a much stronger NPC) to the left click lifts the penalty.
    const lead = out[out.length - 1];
    if (lead && lead !== entries[entries.length - 1] && lead.action >= Action.Low && lead.action < 3000) lead.action -= Action.Low;
    return out;
  }
}
