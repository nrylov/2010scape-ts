/** Plugin API for the 623 web client (RuneLite-shaped, modelled on Scorpia's plugin host). See docs/PLUGINS.md.
 *  A plugin is a plain object with metadata and optional hook methods; the manager dispatches only to enabled plugins,
 *  isolates their errors and hands each one a private PluginContext in `start`. Everything a plugin can see is a read-only
 *  snapshot or view; the only things it can change are the camera, the right-click menu, open interfaces and the side tab (as a click would), its own
 *  overlay and its own config. */

/** Camera pose in client units: yaw/pitch 0..2047 (2048 = full turn), zoom multiplier (1 = default). */
export interface CameraState { yaw: number; pitch: number; zoom: number }
/** Limits the camera clamps to. Plugins may only narrow them within CAMERA_BOUNDS (the original client's own limits). */
export interface CameraLimits { pitchMin: number; pitchMax: number; zoomMin: number; zoomMax: number }
export const CAMERA_BOUNDS: Readonly<CameraLimits> = Object.freeze({ pitchMin: 128, pitchMax: 384, zoomMin: 0.45, zoomMax: 1.6 });
/** Wider zoom range, available only to plugins declaring the 'extended-camera' capability (pitch stays the original's). */
export const CAMERA_EXTENDED: Readonly<CameraLimits> = Object.freeze({ pitchMin: 128, pitchMax: 384, zoomMin: 0.25, zoomMax: 4 });

/** Renderer settings plugins may change live (ctx.render). Defaults reproduce the original 623 GL values exactly. */
export interface RenderSettings {
  /** Far plane / cull distance in tiles measured from the eye. 0 = the preset's original (29 tiles high detail, 22 low). Else RENDER_LIMITS.drawDistance (the loaded scene is 104 tiles wide, so that is the cap). */
  drawDistance: number;
  /** Multiplies the fog start and end distances (1 = original; end = drawDistance * fogScale). */
  fogScale: number;
  /** true/false forces fog on/off, undefined keeps the preset's choice (on in high detail, off in low). */
  fogEnabled: boolean | undefined;
  /** 'original' = the 623 ramp; 'smooth' = a wide gradual ramp (fogStartPct..end); 'edge' = no fog elsewhere, only a fade to the sky colour at the draw-distance edge (works with fog off). */
  fogMode: 'original' | 'smooth' | 'edge';
  /** Shape of the ramp (original mode: linear unless changed). */
  fogCurve: 'linear' | 'smoothstep' | 'exponential';
  /** smooth: ramp start as % of the ramp end. */
  fogStartPct: number;
  /** edge: fade width as % of the draw distance. */
  fogEdgePct: number;
  /** Ramp end in tiles from the eye; 0 = the draw distance. */
  fogEndTiles: number;
  /** Fog and sky colour 0xRRGGBB; -1 = the region's own. */
  fogColor: number;
  /** true = the fog follows the draw distance (the original behaviour); false = it stays at the preset's original distance. */
  fogExtend: boolean;
}
export const RENDER_LIMITS = Object.freeze({ drawDistance: { min: 16, max: 104 }, fogScale: { min: 0.25, max: 4 }, fogStartPct: { min: 0, max: 95 }, fogEdgePct: { min: 2, max: 60 }, fogEndTiles: { min: 0, max: 104 } });
export const RENDER_DEFAULTS: Readonly<RenderSettings> = Object.freeze({ drawDistance: 0, fogScale: 1, fogEnabled: undefined, fogMode: 'original', fogCurve: 'linear', fogStartPct: 40, fogEdgePct: 20, fogEndTiles: 0, fogColor: -1, fogExtend: true });
export interface RenderApi {
  get(): Readonly<RenderSettings>;
  /** Validates and clamps, applies on the next frame. */
  set(patch: Partial<RenderSettings>): void;
  reset(): void;
}

export interface KeyInfo { code: string; key: string; shift: boolean; ctrl: boolean; alt: boolean; repeat: boolean; typing: boolean; /** A DOM text field or the developer console has the keyboard (chat typing is only `typing`). */ field?: boolean }
/** Pointer input. x/y are CSS pixels inside the stage; `inScene` is true over the 3D viewport (not over an interface). */
export interface MouseInfo {
  type: 'down' | 'up' | 'move' | 'wheel'; x: number; y: number; button: number; deltaY: number;
  shift: boolean; ctrl: boolean; alt: boolean; inScene: boolean; tile?: { x: number; y: number };
  /** True when an interface (panel, chat, scroll area, minimap...) or an open menu is under the pointer, so the scene should not react. */
  overUi?: boolean;
}

/** Kinds of scene/widget menu entries, derived from the client action code (src/menu/actions.ts). */
export type MenuKind = 'npc' | 'player' | 'loc' | 'ground' | 'use' | 'walk' | 'cancel' | 'examine' | 'widget' | 'external' | 'other';
/** A right-click entry as plugins see it (top row first; index 0 is the left-click default). Entries a plugin adds need only
 *  option, target and run; `id` is `<kind>:<slug of the option>` (e.g. `npc:attack`, `npc:talk-to`, `ground:take`, `walk:walk-here`)
 *  for built-ins and defaults to `external:<slug>` for added ones. `action` is the client action code, defaulting to External. */
export interface MenuEntry {
  option: string; target: string; run(): void;
  id?: string; kind?: MenuKind; action?: number;
  /** Target text without colour tags and the "(level: n)" suffix (read-only, filled for built-ins). */
  targetName?: string;
  /** Entity index / loc id / ground item id (rm.r) and tile (rm.q, rm.s) of scene entries (read-only). */
  key?: number; tileX?: number; tileY?: number; itemId?: number;
  /** Interface entries (kind 'widget', and Use/target entries of an interface): packed widget id (`group << 16 | component`), its group and component, the
   *  item slot (`childIndex`) and the 1..10 option number of the entry (read-only; `op` is only set for option entries, not for Use). */
  widgetId?: number; group?: number; component?: number; slot?: number; op?: number;
}
/** Keyboard modifiers held when the menu was built (at click time for a left click). `ctrl` includes Cmd on macOS. */
export interface MenuModifiers { shift: boolean; ctrl: boolean; alt: boolean }
/** Context of `onMenuReorder`. The list always covers the interfaces under the pointer (and the 3D view entries when the pointer is over the scene). */
export interface MenuBuildInfo {
  modifiers: MenuModifiers;
  /** Pointer in native client pixels. */
  pointer: { x: number; y: number };
  /** An item/spell is selected (the client is in "Use X ->" target mode); plugins normally leave such menus alone. */
  targetMode: boolean;
}

// ---- config ----
export type ConfigValue = number | boolean | string;
interface FieldBase {
  key: string; label: string; description?: string;
  /** UI hint: `key` edits a string/select field by capturing a key press (value = KeyboardEvent.code, 'None' = unbound); used for key-conflict warnings. */
  ui?: 'key';
  /** `ui: 'key'`: Escape can be captured as the binding (otherwise it cancels the capture). */
  allowEscape?: boolean;
  /** The plugin only reads this value in `start`: the panel shows a "restart the plugin" hint when it is changed while running. */
  restart?: boolean;
}
export type ConfigField =
  | (FieldBase & { type: 'boolean'; default: boolean })
  | (FieldBase & { type: 'number'; default: number; min?: number; max?: number; step?: number; integer?: boolean })
  | (FieldBase & { type: 'string'; default: string; maxLength?: number; multiline?: boolean })
  | (FieldBase & { type: 'select'; default: string; options: readonly string[] })
  | (FieldBase & { type: 'color'; default: string });
export type ConfigSchema = readonly ConfigField[];
export type ConfigOf<S extends ConfigSchema> = { [F in S[number] as F['key']]: F['default'] };

// ---- metadata ----
/** Capabilities a plugin may declare. `unsafe-packets` is honoured only while PluginPolicy.unsafePackets is true (default false). */
export type Capability = 'unsafe-packets' | 'extended-camera';
export interface PluginMeta {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly version?: string;
  readonly author?: string;
  readonly tags?: readonly string[];
  /** Plugin ids that must be enabled first; enabling a plugin enables them, disabling one disables its dependents. */
  readonly dependencies?: readonly string[];
  readonly enabledByDefault?: boolean;
  readonly config?: ConfigSchema;
  readonly capabilities?: readonly Capability[];
  /** KeyboardEvent.code values the plugin claims with fixed (non-configurable) bindings; the panel warns when two enabled plugins claim the same key. */
  readonly keys?: readonly string[];
  /** false: the plugin's key hooks never claim text characters, so chat typing need not be gated behind Enter for it. */
  readonly textKeys?: boolean;
}

// ---- world views (read-only snapshots, safe to keep) ----
export interface ActorRef { kind: 'npc' | 'player'; index: number; local: boolean }
export interface ItemStack { id: number; amount: number }
export interface NpcView { index: number; id: number; name: string; combatLevel: number; options: readonly (string | null)[]; x: number; y: number; plane: number; animation: number; distance: number }
export interface PlayerView { index: number; name: string; combatLevel: number; x: number; y: number; plane: number; animation: number; local: boolean; distance: number }
export interface GroundItemView { id: number; name: string; amount: number; x: number; y: number; plane: number; distance: number }
export interface LocView { id: number; name: string; x: number; y: number; plane: number; shape: number; rotation: number; distance: number }
export interface LocalPlayerState {
  index: number; name: string; x: number; y: number; plane: number; combatLevel: number; runEnergy: number; loggedIn: boolean;
  levels: readonly number[]; xp: readonly number[];
}
export interface ActorQuery { /** Chebyshev tile distance from the local player (default: any). */ within?: number; name?: string | RegExp; id?: number; plane?: number }
export interface DefView {
  id: number; name: string; level?: number; options?: readonly (string | null)[];
  /** Items only (additive): store value ("cost" in the item cache), stackable, tradeable at the exchange, noted-item links (`noteTemplate >= 0` = this is the noted form of `noteId`) and the ground options (Take...). */
  value?: number; stackable?: boolean; exchangeable?: boolean; noteId?: number; noteTemplate?: number; groundOptions?: readonly (string | null)[];
}

/** Widget (interface component) snapshot. Packed `id` = group << 16 | component. Dynamic children have childIndex >= 0. */
export interface WidgetView {
  id: number; group: number; component: number; childIndex: number; parent: number; type: number; contentType: number; name: string | null;
  text: string; sprite: number; itemId: number; itemCount: number; hidden: boolean; visible: boolean;
  x: number; y: number; width: number; height: number; options: readonly string[];
}
export interface WidgetQuery { group?: number; component?: number; contentType?: number; type?: number; text?: string | RegExp; name?: string; visibleOnly?: boolean }

export type ChatKind = 'game' | 'public' | 'other';
export interface PluginEvents {
  /** One server game cycle (every 600 ms), taken from the PlayerInfo packet. */
  gameTick: { tick: number; at: number };
  hitsplat: { actor: ActorRef; damage: number; type: number; ratio: number };
  skill: { skill: number; name: string; level: number; prevLevel: number; xp: number; prevXp: number; gained: number };
  inventory: { key: number; slot: number; before: ItemStack | null; after: ItemStack | null };
  /** Server chat. `type` is the original client's chat type (0 game message, 2 public chat ...). */
  chat: { type: number; kind: ChatKind; text: string; from?: string };
  npcSpawn: { npc: NpcView }; npcDespawn: { npc: NpcView };
  playerSpawn: { player: PlayerView }; playerDespawn: { player: PlayerView };
  locSpawn: { loc: LocView }; locDespawn: { loc: LocView };
  groundItemSpawn: { item: GroundItemView }; groundItemDespawn: { item: GroundItemView };
  /** The player chose a menu entry (left click or right-click menu). */
  interact: { id: string; kind: MenuKind; option: string; target: string; targetName: string; action: number };
  animation: { actor: ActorRef; animation: number };
  varp: { id: number; value: number; prev: number | undefined };
  varbit: { id: number; value: number; prev: number | undefined };
  /** A CS2 script was started by the client's interface runtime (id and arguments, read-only). */
  script: { id: number; ints: readonly number[]; strings: readonly (string | null)[] };
  /** A widget's content changed (text, sprite, visibility, items, children): detected from the interface revision once per game tick. */
  widgetChanged: { widget: WidgetView };
  login: Record<string, never>; logout: Record<string, never>;
}
export type PluginEventName = keyof PluginEvents;

// ---- overlay ----
export interface TextStyle { color?: string; font?: string; align?: CanvasTextAlign; shadow?: boolean }
/** What a plugin draws with each frame: a 2D context over the 3D viewport in native pixels (width x height) plus projection helpers. */
export interface OverlayGraphics {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number; readonly height: number;
  /** Projects a world tile position (fractional tiles allowed) at a height above the ground (scene units, 128 = 1 tile) to overlay pixels; undefined when behind the camera.
   *  `tile` names the tile whose ground is meant when the position is on its edge or corner (matters on bridges); default: the tile containing it. */
  tileToScreen(tileX: number, tileY: number, heightAboveGround?: number, tile?: { x: number; y: number }): { x: number; y: number } | undefined;
  /** Centre of a tile. */
  tileCenterToScreen(tileX: number, tileY: number, heightAboveGround?: number): { x: number; y: number } | undefined;
  /** The four ground corners of a tile (south-west first), undefined if any is behind the camera. */
  tilePolygon(tileX: number, tileY: number): { x: number; y: number }[] | undefined;
  /** Screen anchor of an actor: its head (model top), centre or feet. */
  actorToScreen(actor: ActorRef, part?: 'head' | 'center' | 'feet'): { x: number; y: number } | undefined;
  text(text: string, x: number, y: number, style?: TextStyle): void;
  /** Strokes (and optionally fills) the tile outline. */
  tile(tileX: number, tileY: number, stroke?: string, fill?: string): void;
}

// ---- screen UI: overlays, info boxes, tooltips, sidebar panels (RuneLite-style; see docs/PLUGINS.md) ----
/** Anchor of a screen overlay inside the 3D viewport; overlays sharing an anchor stack (use ctx.ui.tooltip for pointer tooltips). */
export type OverlayPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-center';
export interface ScreenOverlaySpec {
  /** Unique within the plugin; the saved position is keyed by `<plugin id>:<id>`. */
  id: string;
  label?: string;
  position?: OverlayPosition;
  /** Alt+drag moves it (default true); the position is saved per overlay. */
  draggable?: boolean;
  /** Draws from (0,0) into a scratch 2D context (CSS pixels, at most 600x600) and returns the drawn size; nothing/zero size hides the overlay this frame. */
  render(ctx: CanvasRenderingContext2D): { width: number; height: number } | void;
  /** Retained mode: called every frame (keep it cheap). `render` then draws straight into the overlay's own canvas, only when `key`
   *  (or the size / pixel ratio) changes, so an unchanged overlay costs no redraw or texture upload. The overlay is placed at x,y
   *  (CSS px from the viewport's top-left), is not draggable, and is hidden when this returns undefined. */
  retained?(view: OverlayView): { x: number; y: number; width: number; height: number; key: string } | undefined;
}
/** Screen rectangle in CSS px from the 3D viewport's top-left. */
export interface OverlayRect { x: number; y: number; w: number; h: number }
export interface OverlayView {
  width: number; height: number;
  /** Live pointer position (viewport CSS px; negative before the first mouse event). */
  pointer(): { x: number; y: number };
  /** Interfaces painted over the 3D view (minimap, orbs, chat, tabs, modals...), info boxes and mobile shell buttons. */
  obstacles(): OverlayRect[];
}
export interface ScreenOverlayHandle { remove(): void; resetPosition(): void }
export type InfoBoxIcon = { item: number; amount?: number } | { sprite: number; frame?: number } | { text: string; color?: string };
export interface InfoBoxSpec {
  id: string;
  icon: InfoBoxIcon;
  /** Short text drawn at the bottom of the box (e.g. "5:32" or "99/99"). */
  text(): string;
  /** CSS colour of the text (default white). */
  color?(): string;
  /** Pointer-over text (colour tags `<col=rrggbb>` allowed). */
  tooltip?(): string;
  /** Lower sorts first. */
  priority?: number;
}
export interface InfoBoxHandle { remove(): void }
export interface SidebarPanelSpec {
  /** Unique within the plugin. */
  id: string;
  /** Toolbar icon: a short text/emoji, or a function returning an image (e.g. an original sprite via ctx.ui.sprite). */
  icon: string | (() => CanvasImageSource | undefined);
  /** Optional overlay-pack icon name (e.g. 'skill-attack', 'plugin-notes'; see docs/MOBILE-PLAN.md section 9). Used instead of `icon` while the pack is present. */
  packIcon?: string;
  tooltip: string;
  /** Lower sorts first (the plugin configuration button is always first). */
  priority?: number;
  /** Called when the panel is first shown; build DOM into `el`. Return a function to call on removal. */
  mount(el: HTMLElement): void | (() => void);
  /** Called while the panel is visible, about every 600 ms (refresh numbers here). */
  refresh?(el: HTMLElement): void;
}
export interface SidebarPanelHandle { remove(): void; open(): void }
/** The client's mouse-over text (top-left uptext in the original) and its top entry. */
export interface HoverInfo {
  /** Full original text with colour tags, e.g. `Attack<col=ffff00> Goblin<col=c0ff00> (level: 2)<col=ffffff> / 2 more options`. */
  text: string;
  option: string; target: string;
  /** Number of menu entries under the pointer, including Cancel. */
  count: number;
  /** A right-click menu is open (no mouse-over text then). */
  menuOpen: boolean;
  /** Pointer in stage CSS pixels. */
  x: number; y: number;
}
export interface UiApi {
  addOverlay(spec: ScreenOverlaySpec): ScreenOverlayHandle;
  addInfoBox(spec: InfoBoxSpec): InfoBoxHandle;
  /** Shows a tooltip next to the pointer for the current frame (call each frame, e.g. from onRender/onTick). */
  tooltip(text: string): void;
  addPanel(spec: SidebarPanelSpec): SidebarPanelHandle;
  hover(): HoverInfo | undefined;
  /** Original cache sprite frame (undefined while it loads; the first call starts the load). */
  sprite(id: number, frame?: number): CanvasImageSource | undefined;
  /** Inventory-style item icon. */
  itemIcon(id: number, amount?: number): CanvasImageSource | undefined;
  /** The walk destination (red minimap flag) or undefined. World tile coordinates. */
  destination(): { x: number; y: number; plane: number } | undefined;
}

// ---- context (what start() receives) ----
export interface WorldApi {
  player(): LocalPlayerState;
  players(q?: ActorQuery): PlayerView[];
  npcs(q?: ActorQuery): NpcView[];
  groundItems(q?: ActorQuery): GroundItemView[];
  /** Locs changed by the server plus the static locs of loaded squares (static ones need the scene; empty before it is ready). */
  locs(q?: ActorQuery): LocView[];
  npcDef(id: number): DefView | undefined;
  itemDef(id: number): DefView | undefined;
  locDef(id: number): DefView | undefined;
  /** Inventory container (93 backpack, 94 worn, 95 bank), copied. */
  inventory(key?: number): (ItemStack | null)[];
  varp(id: number): number | undefined;
  varbit(id: number): number | undefined;
  level(skill: number): number;
  xp(skill: number): number;
  skillName(skill: number): string;
}
export interface WidgetApi {
  get(group: number, component: number): WidgetView | undefined;
  getById(id: number): WidgetView | undefined;
  find(q: WidgetQuery): WidgetView[];
  isOpen(group: number): boolean;
  children(id: number): WidgetView[];
}
export interface MenuApi {
  /** Entry with this id (or matching the predicate), first match top-first. */
  find(entries: MenuEntry[], match: string | ((e: MenuEntry) => boolean)): MenuEntry | undefined;
  remove(entries: MenuEntry[], match: string | ((e: MenuEntry) => boolean)): MenuEntry[];
  /** Makes the matching entry the left-click default (moves it to index 0). Returns whether anything matched. */
  setLeftClick(entries: MenuEntry[], match: string | ((e: MenuEntry) => boolean)): boolean;
  /** Menu-entry-swapper: swaps the positions of two matching entries (so the first match becomes what the second was). */
  swap(entries: MenuEntry[], a: string | ((e: MenuEntry) => boolean), b: string | ((e: MenuEntry) => boolean)): boolean;
  /** Moves the matching entry to a position (0 = top / left click). */
  move(entries: MenuEntry[], match: string | ((e: MenuEntry) => boolean), index: number): boolean;
  add(entries: MenuEntry[], entry: MenuEntry, index?: number): MenuEntry[];
  idOf(option: string, kind?: MenuKind): string;
}
/** Side tabs by their stone's name, in the 623 stone order; 'Exit' is the logout button. */
export type SideTab = 'Combat Styles' | 'Stats' | 'Quest List' | 'Achievements' | 'Inventory' | 'Worn Equipment' | 'Prayer List' | 'Magic Spellbook'
  | 'Objectives' | 'Friends List' | 'Ignore List' | 'Clan Chat' | 'Options' | 'Emotes' | 'Music Player' | 'Notes' | 'Exit';
/** The game's interfaces: only what a player can do with a click (see src/plugins/interfaces.ts). */
export interface InterfaceApi {
  /** A right-click menu is open. */
  menuOpen(): boolean;
  closeMenu(): void;
  /** A main modal, side-panel modal, chat box dialogue or the world map is open. */
  hasClosable(): boolean;
  /** Closes them as a close button does (the server is told with the close-interface packet). False when nothing was open. */
  close(): boolean;
  /** Shows a side tab as clicking its stone does ('Exit': the logout panel). False when it cannot be done (no game frame, side modal up, stone hidden). */
  openTab(tab: SideTab): boolean;
  /** "Exit to Lobby" on the logout panel. The server may refuse (in combat). False outside the game. */
  logout(): boolean;
  /** Asks the server for this player's idle-logout time in minutes (the `idletimeout` command; a server without it answers "Unknown command"). */
  requestIdleLimit(minutes: number): boolean;
}
export interface UnsafeApi {
  /** Sends a client packet through the session (opcode as in docs/protocol; the body must already be correct). Only present while unsafe packets are enabled. */
  sendPacket(opcode: number, body?: Uint8Array): void;
}
export interface PluginContext {
  readonly id: string;
  /** Latest camera state and a setter; changes are clamped to `cameraLimits` and apply on the next frame. */
  readonly camera: CameraState;
  setCamera(patch: Partial<CameraState>): void;
  readonly cameraLimits: Readonly<CameraLimits>;
  /** Narrows (never widens beyond CAMERA_BOUNDS; CAMERA_EXTENDED with the 'extended-camera' capability) the limits all camera writes are clamped to. */
  setCameraLimits(patch: Partial<CameraLimits>): void;
  /** Draw distance and fog of the 3D scene. */
  readonly render: RenderApi;
  /** True while a text field (chat, login) owns the keyboard: plugins must not consume keys then. */
  isTyping(): boolean;
  /** Live, typed config object for this plugin (schema defaults + stored values); writes validate and persist. */
  readonly config: Record<string, ConfigValue>;
  /** Subscribes to a game event; removed automatically when the plugin stops. */
  on<K extends PluginEventName>(event: K, fn: (e: PluginEvents[K]) => void): () => void;
  readonly world: WorldApi;
  readonly widgets: WidgetApi;
  readonly interfaces: InterfaceApi;
  readonly menu: MenuApi;
  /** Pointer position over the stage (CSS pixels) and the tile under it. */
  mouse(): { x: number; y: number; tile?: { x: number; y: number } };
  /** Present only when PluginPolicy.unsafePackets is on AND the plugin declared the 'unsafe-packets' capability. */
  readonly unsafe?: UnsafeApi;
  /** Screen overlays, info boxes, tooltips and sidebar panels; everything added is removed when the plugin stops. */
  readonly ui: UiApi;
  log(message: string): void;
}

export interface Plugin extends PluginMeta {
  start?(ctx: PluginContext): void;
  stop?(): void;
  /** Return true to consume the key (stops the built-in handling). */
  onKeyDown?(key: KeyInfo): boolean | void;
  onKeyUp?(key: KeyInfo): boolean | void;
  /** Return true to consume the pointer event (the game and interfaces never see it). */
  onMouse?(m: MouseInfo): boolean | void;
  /** Per client tick (20 ms), before the frame. dtMs is the real elapsed time. */
  onTick?(dtMs: number): void;
  /** Every frame, after the built-in camera update; may call ctx.setCamera. Return true to claim the camera. */
  onCameraUpdate?(dtMs: number): boolean | void;
  /** Every frame after the 3D scene: draw into the overlay (screen space). */
  onRender?(g: OverlayGraphics, dtMs: number): void;
  /** Called when the menu for a world click is built (top row first): add/remove/reorder/swap entries in place or return a new list. */
  onMenu?(entries: MenuEntry[]): MenuEntry[] | void;
  /** Final reorder hook: called after the client built and reordered the entries for the pointer (interfaces; also after the scene entries were
   *  added) and before the left-click default (top entry) is chosen, hover text drawn or the menu opened. `entries` is top row first and ends
   *  with Cancel; mutate in place or return a new list. May run several times per click/hover (idempotent edits only). Throwing restores the list. */
  onMenuReorder?(entries: MenuEntry[], info: MenuBuildInfo): MenuEntry[] | void;
  /** Incoming game packets (opcode + body), read only. */
  onServerPacket?(opcode: number, body: Uint8Array): void;
  /** Outgoing packets, read only. With unsafe packets enabled and declared, returning 'drop' cancels the packet. */
  onClientPacket?(opcode: number, body: Uint8Array): void | 'drop';
  onLogin?(): void;
  onLogout?(): void;
  /** A config field changed (from the settings panel or the plugin itself). */
  onConfigChanged?(key: string, value: ConfigValue): void;
}

export interface PluginPolicy {
  /** Opt-in: plugins declaring 'unsafe-packets' may send/drop client packets. Owner decision Q6 is open; keep false. */
  unsafePackets: boolean;
}
