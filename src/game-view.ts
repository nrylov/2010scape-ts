import type { Session } from './game/session.ts';
import { prefetchSpotAssets } from './effects/prefetch.ts';
import type { ScriptCache } from './ui/script.ts';
import { Huffman, decodeText } from './game/shared/huffman.ts';
import { Reader, Writer } from './game/shared/binary.ts';
import { nameHash } from './cache/reference.ts';
import { SceneRenderer, QUALITY_PRESETS, type Quality } from './render/index.ts';
import { budget } from './render/budget.ts';
import type { SceneCache } from './scene/region.ts';
import { RegionStreamer } from './scene/stream.ts';
import { LoadingGate } from './scene/gate.ts';
import { LOADING_BOX, renderLoadingBox } from './loading/box.ts';
import { LOADING_SLICE_MS, setSliceBudget } from './scene/sched.ts';
import { createMedia } from './media/index.ts';
import { PORTRAIT_SIZE, uploadPortrait } from './media/portrait.ts';
import { Rs623Ui } from './ui/Rs623Ui.ts';
import { lazyModels } from './ui/modelHost.ts';
import { computeLayout, computeScreenLayout, fixedScreenSize, isOwnScreen, initialMode, isLayoutFill, FIXED_WIDTH, FIXED_HEIGHT, type DisplayMode, type FrameLayout } from './layout/display.ts';
import { enterFullscreen, fullscreenCommand, inFullscreenMode, leaveFullscreen, type FullscreenHost } from './layout/fullscreen.ts';
import { clientPrefs, SCREEN_SIZE_KEY } from './ui/prefs.ts';
import { openWebsite, packetUrl, siteRequest } from './ui/website.ts';
import { PREF_DEFAULTS } from './login/session.ts';
import { roofRemovalFromPref } from './scene/roofs.ts';
import { graphicsOverrides, frameCapFor } from './render/options.ts';
import { CursorStore } from './ui/cursors.ts';
import type { ScriptStacks } from './ui/vm.ts';
import { EntityPicker } from './picking.ts';
import { SceneMenu } from './menu/index.ts';
import { defaultEntry, finalizeMenu, cancelEntry, makeEntry } from './menu/model.ts';
import type { PlayerOption } from './menu/scene.ts';
import { onMinimap } from './menu/defs.ts';
import type { MinimapSnapshot } from './ui/minimapHost.ts';
import { minimapWalkTail } from './ui/minimapClick.ts';
import type { PluginManager } from './plugins/manager.ts';
import { PluginHost } from './plugins/host.ts';
import type { KeyInfo } from './plugins/api.ts';
import { OverheadText } from './overlays/overhead-text.ts';
import { HitSplats } from './overlays/hitsplats.ts';
import { HeadIcons } from './overlays/headicons.ts';
import { ClickCross } from './overlays/clickcross.ts';
import { GameCamera } from './camera/gameCamera.ts';
import { applyCameraPacket } from './camera/packets.ts';
import { cameraQuery, cameraRequest, cutsceneCommand } from './camera/scripts.ts';
import { getAudio } from './audio/index.ts';
import { AmbientScene } from './audio/ambientScene.ts';
import { EffectSystem } from './effects/index.ts';
import { HintArrows, TILE_OFFSET as HINT_TILE_OFFSET } from './effects/hintarrow.ts';
import { setPathingHost, pathingHost, drawnPath, type PathingHost } from './plugins/pathing.ts';
import { placedCollision, type LocCollision } from './scene/collision.ts';
import { exchangeHost } from './interaction/exchange.ts';
import { appearanceHost } from './ui/appearanceHost.ts';
import { SocialClient } from './social/client.ts';
import type { MiscPacket } from './game/handlers/misc.ts';
import { ChatGate } from './console/chatGate.ts';
import { DevConsole } from './console/devConsole.ts';
import { ConsoleView } from './console/consoleView.ts';
import { fpsMeter } from './ui/fpsMeter.ts';
import { socialOps, socialHost, socialExtension } from './social/commands.ts';
import { hiddenPlayer } from './game/world.ts';

/** A DOM text field (plugin panel search, sidebar notes...) has the keyboard. */
const isFormField = (t: EventTarget | null) => /^(input|textarea|select)$/i.test((t as HTMLElement | null)?.tagName ?? '');
/** Preference getters that feed the renderer (src/render/options.ts). */
const GRAPHICS_OPTION_KEYS: ReadonlySet<number> = new Set([6105, 6110, 6111, 6112, 6114, 6115, 6116, 6123, 6124, 6129, 6135]);
/** In-world view: the original cache-driven game frame (interfaces + CS2) fed by the live session packets.
 *  Created as soon as the login is requested so no packet from the login burst is lost; shown once logged in. */
export class GameView {
  readonly ui: Rs623Ui;
  private readonly hud = document.createElement('pre');
  private readonly off: () => void;
  private readonly offPackets: () => void;
  private readonly onResize = () => this.layout();
  /** Enter toggles typing mode (as chat does in the original); outside it, plugins may claim keys such as WASD. */
  private typing = false;
  /** W13: a chatbox text-entry prompt (varc 5 != 0: add friend, private message, amounts) is typing too; plugins must not claim its letters (WASD camera dropped a, d, e, q, w). */
  /** The Grand Exchange item search (interface 389) takes typed letters too, without a varc prompt. */
  private get prompting() { return (this.ui.runtime.varcs.get(5) ?? 0) !== 0 || this.quickChatOpen || [...this.ui.runtime.state.attachments.values()].some(id => id === 389 || id === 594); }
  /** The quick chat menu (137:0) takes the hotkeys, so key-claiming plugins must let them through while it is shown. */
  private get quickChatOpen() { return this.ui.runtime.state.all().some(w => w.alive && w.id === 137 << 16 && w.childIndex < 0 && !w.hidden); }
  /** Chat line gating while a key-claiming plugin runs (src/console/chatGate.ts). */
  private chatGate!: ChatGate;
  /** Developer console (backquote key; src/console). */
  private devConsole!: DevConsole;
  private consoleView!: ConsoleView;
  private gateSync() { this.chatGate.sync(); this.ui.input.textBlocked = this.chatGate.placeholder; }
  private readonly keyInfo = (e: KeyboardEvent): KeyInfo => ({ code: e.code, key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, repeat: e.repeat, typing: this.typing || this.prompting || this.devConsole.open || isFormField(e.target), field: this.devConsole.open || isFormField(e.target) });
  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (this.ui.canvas.style.display === 'none') return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      // Outside typing mode Enter only enters it (the empty Enter must not reach the chat scripts); inside, Enter submits and leaves it.
      // A chatbox text-entry prompt (varc 5 != 0: enter amount/name/text, set by CS2 108-111) owns Enter: it must reach the prompt's onKey script (W05).
      if (!this.typing && !this.prompting) { this.typing = true; e.preventDefault(); e.stopImmediatePropagation(); this.update(); this.gateSync(); return; }
      this.typing = false; this.update(); this.gateSync(); return;
    }
    if (e.code === 'Escape') {
      // plugins first (close a menu or interface); a consumed Escape keeps the chat line being typed
      if (this.plugins.keyDown(this.keyInfo(e))) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      // Escape leaves typing mode; with the gate active the unsent text is discarded (the placeholder returns).
      if (this.typing && this.plugins.hasKeyHooks()) { const rt = this.ui.runtime; rt.varcStrings.set(1, ''); void rt.script({ script: 1558, ints: [0] }); }
      this.typing = false; this.gateSync(); return;
    }
    if (e.code.startsWith('Arrow') && !this.typing) { this.arrows.add(e.code); }
    if (this.plugins.keyDown(this.keyInfo(e))) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  private readonly onKeyUp = (e: KeyboardEvent) => { this.arrows.delete(e.code); if (this.plugins.keyUp(this.keyInfo(e))) { e.preventDefault(); e.stopImmediatePropagation(); } };
  readonly sceneCanvas = document.createElement('canvas');
  /** W16: plugin events, overlay layer and input taps (src/plugins/host.ts). */
  private pluginHost!: PluginHost;
  private readonly overhead: OverheadText;
  private readonly hitsplats: HitSplats;
  private readonly headIcons: HeadIcons;
  private readonly cross: ClickCross;
  /** Minimap destination flag (world tile), cleared on arrival (client ch.java). */
  private flag?: { x: number; y: number; plane: number; /** Walk-then-act flag (the server stops next to the target, so it is cleared when the walk ends). */ soft?: { at: number; moved: boolean; last: string; still: number } };
  scene?: SceneRenderer;
  effects?: EffectSystem;
  readonly hints: HintArrows;
  /** window streaming, plane changes, live loc state (src/scene/stream.ts) */
  stream?: RegionStreamer;
  private viewport: { x: number; y: number; width: number; height: number } | null = null;
  private loadedRegion = -1;
  private arrows = new Set<string>();
  /** The original client's follow/scripted camera (src/camera); plugins adjust the result after its update. */
  readonly gcam = new GameCamera();
  readonly social: SocialClient;
  private frameDt = 16;
  /** Renderer preset: `?quality=` wins, then the stored choice (options interface 6031/7001-7004), default high. */
  quality: Quality = ((q) => q === 'safe' || q === 'high' ? q : budget.forceQuality ?? clientPrefs.quality ?? 'high')(new URLSearchParams(location.search).get('quality')); // lean (iOS): safe this session
  /** Current display mode (aba.f(3)): 1 fixed, 2 resizable, 3 fullscreen. The screen-size preference (5308) is the mode to return to. */
  mode: DisplayMode = inFullscreenMode() ? 3 : clientPrefs.get(SCREEN_SIZE_KEY) === 2 ? 2 : 1; // fullscreen chosen in the lobby goes on in the world; Login623.syncMode folds ?mode= into the stored pref
  frameLayout?: FrameLayout;
  private reported = '';
  private reportTimer?: number;
  private readonly onFullscreen = () => { if (!document.fullscreenElement && this.mode === 3) this.setDisplayMode(this.screenPref()); };
  constructor(private readonly stage: HTMLElement, private readonly session: Session, private readonly cache: ScriptCache & SceneCache, readonly plugins: PluginManager) {
    // Registered before the interface input so plugins see keys first.
    // The developer console registers first: its key capture must precede plugins, chat and the interface input.
    this.devConsole = new DevConsole({
      command: (text, f1, tab) => this.ui.out.command(text, f1, tab), rights: () => this.session.world.rights, inGame: () => true, world: () => 1,
      fps: { get: () => fpsMeter.on, set: on => fpsMeter.set(on, false), stats: () => String(Math.round(1000 / Math.max(1, this.frameDt))) },
      renderer: () => { const gl = document.createElement('canvas').getContext('webgl2'); const x = gl?.getExtension('WEBGL_debug_renderer_info'); return gl ? [`Vendor: ${x ? gl.getParameter(x.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)}`, `Name: ${x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)}`, `Version: ${gl.getParameter(gl.VERSION)}`] : ['Renderer: WebGL2 unavailable']; },
      heap: () => { const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory; return m ? `${Math.round(m.usedJSHeapSize / 1048576)}MB` : 'not exposed by this browser'; },
      varp: id => this.ui.runtime.varps.get(id) ?? 0,
    });
    this.consoleView = new ConsoleView({ stage, ui: () => this.ui, layout: () => this.frameLayout, console: this.devConsole, active: () => this.ui.canvas.style.display !== 'none', onToggle: () => this.arrows.clear() });
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    plugins.setTypingProbe(() => this.typing || this.prompting || this.devConsole.open);
    // Interface media (item icons, model widgets) needs the interface assets created by the Rs623Ui constructor; the delegates below are late-bound.
    let media: ReturnType<typeof createMedia> | undefined;
    this.ui = new Rs623Ui(cache, () => media?.items, (op, body) => session.send(op, body), { minimap: { snapshot: () => this.minimapSnapshot() }, player: () => (session.world.x ? { x: session.world.x, y: session.world.y, plane: session.world.plane } : null), models: lazyModels(() => media?.models), portrait: token => {
      const appearance = session.world.appearance;
      if (!appearance) return;
      void media?.models.portrait(appearance, PORTRAIT_SIZE).then(picture => picture && uploadPortrait(token, picture)).catch(e => console.warn('[portrait]', String((e as Error)?.message ?? e)));
    } }, {});
    media = createMedia({ cache, assets: this.ui.runtime.assets, localIndex: () => session.world.index, appearance: i => (i < 0 || i === session.world.index ? session.world.appearance : session.world.players.get(i)?.appearance), runtime: this.ui.runtime });
    (window as any).__media = media;
    this.ui.membersWorld = () => session.world.members;
    this.ui.oneButtonMouse = () => this.oneButtonMouse();
    this.initCursors();
    this.initSettings();
    this.ui.commands.localNameProvider = () => this.session.world.name || this.username;
    // CS2 3107 (rh.a): clicking a trade / challenge / assist request in the chat box sends that player option.
    if (this.ui.interactions) this.ui.interactions.playerByName = (name, op) => {
      const w = session.world, wanted = name.toLowerCase();
      const found = [...w.players.values()].find(p => p.index !== w.index && p.name.toLowerCase() === wanted);
      if (!found) this.social.notice(`Unable to find ${name}`);
      else if (op === 1 || (op >= 4 && op <= 7)) session.playerOption(op, found.index);
    };
    this.ui.commands.localCombatProvider = () => this.session.world.combat;
    this.ui.commands.localFemaleProvider = () => !!((this.session.world.appearance?.[0] ?? 0) & 1);
    this.ui.onConsoleMessage = text => this.devConsole.print(text);
    this.chatGate = new ChatGate(this.ui.runtime, () => plugins.hasKeyHooks() && !this.typing && !this.prompting, () => this.ui.repaint());
    // W13 social state: friends/ignore/clan/PM packets, chat-line records and CS2 3600-3633 / 5009 / 5015.
    this.social = new SocialClient({
      chat: this.ui.commands.chat, huffman: () => this.huffman, localName: () => this.session.world.name || this.username, rights: () => this.session.world.rights,
      worldId: () => 1, send: (op, body) => session.send(op, body),
      quickChat: (id, values) => this.ui.commands.quickChat.render(id, values),
      transmit: kind => { if (kind === 'chat') this.ui.runtime.markChat(); else this.ui.runtime.markTransmit(kind === 'friends' ? 1420 : 1421); },
      setFilters: (pub, priv, trade) => { const f = this.ui.commands.chatFilters; this.ui.commands.chatFilters = { publicChat: pub ?? f.publicChat, privateChat: priv ?? f.privateChat, trade: trade ?? f.trade }; },
    });
    this.ui.commands.quickChat.send = this.ui.commands.send = (op, body) => session.send(op, body);
    const socialTable = socialOps(this.social, () => this.session.world.name || this.username, () => this.session.world.rights);
    this.ui.commands.client.host = appearanceHost(session.world, id => media!.actors.wearableIndex(id), () => this.ui.repaint(), exchangeHost(() => this.session.world.grandExchangeOffers, socialHost(socialTable, this.ui.commands.client.host)));
    this.ui.extensions.push(socialExtension(socialTable));
    Object.assign(this.ui.canvas.style, { display: 'none', imageRendering: 'auto', transformOrigin: '0 0', zIndex: '2' });
    this.layout();
    Object.assign(this.sceneCanvas.style, { position: 'absolute', display: 'none', zIndex: '1' });
    stage.appendChild(this.sceneCanvas);
    this.hitsplats = new HitSplats(stage, this.ui.runtime.assets, () => this.scene, async name => (await this.cache.table(8)).names.get(nameHash(name)));
    this.headIcons = new HeadIcons(stage, this.ui.runtime.assets, () => this.scene, session.world, async name => (await this.cache.table(8)).names.get(nameHash(name)));
    session.world.onHit = (npc, index, hit) => { const key = npc ? `n${index}` : index === session.world.index ? 'self' : `p${index}`; this.hitAt.set(key, performance.now()); this.hitsplats.add(key, npc, hit); };
    this.cross = new ClickCross(stage, this.ui.runtime.assets, async name => (await this.cache.table(8)).names.get(nameHash(name)));
    this.hints = new HintArrows(stage, this.ui.runtime.assets, () => this.scene, session.world, async name => (await this.cache.table(8)).names.get(nameHash(name)));
    this.overhead = new OverheadText(stage, this.ui.runtime.assets, () => this.scene);
    // overhead stack wiring (rg.a): bar slot/timer heights feed the head-icon stack, whose top positions the hint icons; Yc picks the player bar frame
    { const w = session.world, keyIndex = (key: string) => Number(key.slice(1)); this.headIcons.barLayout = (key, npc) => this.hitsplats.barLayout(key, npc); this.hints.stackTop = key => this.headIcons.stackTop(key);
      this.hitsplats.altBar = key => key === 'self' ? !!w.priority : !!w.players.get(keyIndex(key))?.priority;
      this.overhead.effectsOff = () => (w.varps.get(171) ?? 0) !== 0;
      this.overhead.show = (key, npc) => { if (npc) return true; const mode = this.ui.commands.chatFilters.publicChat; return mode === 0 || mode === 3 || (mode === 1 && (key === 'self' || this.social.state.isFriend(w.players.get(keyIndex(key))?.name))); };
      w.onTimerBar = (npc, index, bar) => this.hitsplats.addTimer(npc ? `n${index}` : index === w.index ? 'self' : `p${index}`, bar, npc); }
    this.pluginHost = new PluginHost({ plugins, session, ui: this.ui, stage, sceneCanvas: this.sceneCanvas, scene: () => this.scene, defs: () => this.picker?.defs, tileAtPointer: () => this.tileAtPointer(), pointer: () => this.pointer, destination: () => this.flag });
    session.world.onForceChat = (npc, index, text) => this.overhead.force(npc ? `n${index}` : index === session.world.index ? 'self' : `p${index}`, text, npc);
    stage.appendChild(this.ui.canvas);
    this.ui.onViewportChange = rect => { this.viewport = rect; this.layout(); };
    this.ui.onTopChange = () => { if (isLayoutFill()) this.layout(); };
    this.ui.onMinimapWalk = (x, y, yaw, fx, fy) => { const w = this.session.world; this.setFlag(x, y); this.session.minimapWalk(x, y, minimapWalkTail(yaw, fx - w.baseX * 512, fy - w.baseY * 512)); };
    this.ui.onMinimapUseOnTile = (x, y) => { this.sceneMenu?.run(makeEntry({ option: '', action: 57, q: x, s: y })); };
    this.ui.walkOption = () => this.session.world.misc.walkOption;
    setPathingHost(this.pathing);
    window.addEventListener('mousemove', this.onMouseMove, true);
    this.sceneCanvas.addEventListener('mousedown', e => { if (e.button === 0) this.leftClickScene(e); else if (e.button === 2) this.ui.openSceneMenu(e); });
    this.sceneCanvas.addEventListener('contextmenu', e => e.preventDefault());
    this.ui.sceneMenu = () => this.sceneEntries();
    this.ui.attachInput(stage);
    Object.assign(this.hud.style, { position: 'absolute', left: '8px', top: '8px', margin: '0', color: '#ff0', font: '12px monospace', zIndex: '3', display: 'none', pointerEvents: 'none' });
    stage.appendChild(this.hud);
    this.offPackets = session.onPacket((op, body) => { if (this.social.packet(op, body)) return; getAudio()?.handlePacket(op, body); if (applyCameraPacket(this.gcam, op, body, this.session.world)) { /* camera packet handled */ } else if (op === 61) this.publicChat(body); else if (op === 49) openWebsite(packetUrl(body)); else if (op === 11) this.playerOption(body); void this.ui.packet(op, body); });
    session.world.onMisc = p => this.onMisc(p);
    this.off = session.subscribe(() => this.update());
    const audio = getAudio();
    if (audio) audio.onMusicFinished = track => { if (track !== audio.titleTrack) this.session.send(52, Uint8Array.of(track >>> 24, (track >>> 16) & 255, (track >>> 8) & 255, track & 255)); }; // client packet 52: the requested music track ended (wda.a)
    window.addEventListener('resize', this.onResize);
    document.addEventListener('fullscreenchange', this.onFullscreen);
  }
  show() {
    this.ui.canvas.style.display = ''; if (new URLSearchParams(location.search).has('debug')) this.hud.style.display = ''; this.layout(); this.update(); this.plugins.login();
    void this.session.ready.then(() => this.startScene()).catch(e => console.error('scene start failed', e));
  }

  username = '';
  /** Server PlayerOption (11): str option, le16 cursor, u8 top flag, sub8 slot (1-8); an empty/"null" option clears the slot. */
  private playerOption(body: Uint8Array) {
    const r = new Reader(body), option = r.text(), cursor = r.le16(), priority = r.u8(), slot = r.sub8();
    if (!option || option.toLowerCase() === 'null') this.playerOpts.delete(slot);
    else this.playerOpts.set(slot, { text: option, cursor: cursor === 65535 ? -1 : cursor, priority: priority !== 0 });
  }
  private playerOpts = new Map<number, PlayerOption>();
  private huffman?: Huffman;
  /** Server PublicChat (61): u16 index, u16 effects, u8 rights, smart length, huffman text -> chat history line (type 2). */
  private publicChat(body: Uint8Array) {
    const r = new Reader(body), index = r.u16(), effects = r.u16(), rights = r.u8();
    // Bit 0x8000 is quick chat (ii.java fg.o): u16 phrase id and its values instead of Huffman text.
    if (effects & 0x8000) {
      const id = r.u16(), values = body.slice(r.pos);
      void this.ui.commands.quickChat.render(id, values).then(text => this.publicLine(index, effects, rights, text), e => console.warn('[rs623] quick chat dropped', e));
      return;
    }
    if (!this.huffman) return;
    const length = r.smart();
    this.publicLine(index, effects, rights, decodeText(this.huffman.decompress(body, r.pos, length).text));
  }
  private publicLine(index: number, effects: number, rights: number, text: string) {
    const w = this.session.world, p = w.players.get(index);
    const name = p?.name ?? (index === w.index ? this.username : '');
    if (!this.social.publicChat(name, effects, rights, text, index === w.index)) return; // ignored sender: no chat line and no overhead text (ii.java fg.o)
    this.overhead.say(index === w.index ? 'self' : `p${index}`, text, effects & 0x7fff);
    this.pluginHost.observer.publicChat(name, text);
  }

  private async loadHuffman() {
    const group = (await this.cache.table(10)).names.get(nameHash('huffman'));
    if (group === undefined) throw new Error('World cache has no text codec');
    this.huffman = new Huffman((await this.cache.files(10, group)).values().next().value!);
    this.ui.setHuffman(this.huffman);
  }

  private pointer = { x: 0, y: 0 };
  private readonly onMouseMove = (e: MouseEvent) => { this.pointer.x = e.clientX; this.pointer.y = e.clientY; };
  /** World tile under the pointer (null outside the 3D view). */
  tileAtPointer(): { x: number; y: number } | undefined {
    if (!this.scene) return undefined;
    const r = this.sceneCanvas.getBoundingClientRect();
    const px = this.pointer.x - r.left, py = this.pointer.y - r.top;
    if (px < 0 || py < 0 || px >= r.width || py >= r.height) return undefined;
    const t = this.scene.screenToTile(px, py);
    return t ? { x: t.x, y: t.y } : undefined;
  }
  picker?: EntityPicker;
  private sceneMenu?: SceneMenu;
  /** Scene entries (insertion order, bottom -> top) for the pointer position: the src/menu pipeline. */
  private sceneEntries() {
    const r = this.sceneCanvas.getBoundingClientRect(), t = this.tileAtPointer();
    const px = this.pointer.x - r.left, py = this.pointer.y - r.top;
    return this.sceneMenu?.build(px, py, t);
  }
  /** Misc server packets (src/game/handlers/misc.ts) whose effect lives in this view: minimap flag, friend list state, audio. */
  private onMisc(p: MiscPacket) {
    switch (p.kind) {
      case 'minimapFlag': this.flag = { x: p.x, y: p.y, plane: p.plane }; break;
      case 'minimapFlagClear': this.flag = undefined; break;
      case 'friendListLoaded': if (this.social.state.listState < 1) this.social.state.listState = 1; break;
      case 'stopVoiceSounds': case 'musicChannelVolume': case 'sound59': case 'areaSound': getAudio()?.handleMisc(p); break;
    }
  }
  private setFlag(x: number, y: number) { this.flag = { x, y, plane: this.session.world.plane }; }
  /** Original `pea.a`: destination flag at the path end of a ground-item/NPC/player action (nothing when already in reach). */
  private approachFlag(kind: 'ground' | 'npc' | 'player', a: number, b: number) {
    const w = this.session.world;
    let tx = a, ty = b;
    if (kind !== 'ground') { const t = kind === 'npc' ? w.npcs.get(a) : w.players.get(a); if (!t || t.plane !== w.plane) return; tx = t.x; ty = t.y; }
    const d = Math.max(Math.abs(w.x - tx), Math.abs(w.y - ty));
    if (kind === 'ground' ? d === 0 : d <= 1) return;
    if (kind !== 'ground') { tx += Math.sign(w.x - tx); ty += Math.sign(w.y - ty); }
    this.setFlag(tx, ty);
    this.flag!.soft = { at: performance.now(), moved: false, last: `${w.x},${w.y}`, still: 0 };
  }
  /** Options > Number of mouse buttons (varp 170): 1 = one button. */
  private oneButtonMouse() { return (this.ui.runtime.varps.get(170) ?? 0) === 1; }
  /** Left click in the 3D view runs the top menu entry (the original's default action). */
  private leftClickScene(ev?: MouseEvent) {
    const entries = finalizeMenu([cancelEntry(), ...(this.sceneEntries() ?? [])]);
    if (ev && this.oneButtonMouse() && entries.length > 2) { this.ui.openSceneMenu(ev); return; } // one-button mouse (varp 170): the left click opens the menu when there is a choice
    const top = defaultEntry(entries);
    if (top) this.ui.input.perform(top); else this.ui.input.cancelTarget();
  }

  // ---- minimap: top-down tiles rendered by the scene renderer, one canvas per 64x64 map square ----
  private minimapTiles = new Map<number, { baseX: number; baseY: number; size: number; url: string; canvas: HTMLCanvasElement }>();
  private minimapBusy = new Set<number>();
  /** squares whose tile must be drawn again once the running draw finishes */
  private minimapDirty = new Set<number>();
  private async buildMinimap(centerSx: number, centerSy: number) {
    const scene = this.scene; if (!scene) return;
    for (let sx = centerSx - 1; sx <= centerSx + 1; sx++) for (let sy = centerSy - 1; sy <= centerSy + 1; sy++) {
      const key = (sx << 8) | sy;
      if (this.minimapTiles.has(key) || this.minimapBusy.has(key) || !this.session.world.regionKeys.has(key)) continue;
      this.minimapBusy.add(key);
      try {
        const canvas = await scene.renderMinimap(sx * 64 + 32, sy * 64 + 32, 256, 4);
        this.minimapTiles.set(key, { baseX: sx * 64, baseY: sy * 64, size: 64, url: '', canvas });
      } catch (e) { console.debug('minimap tile skipped', sx, sy, (e as Error).message); }
      this.minimapBusy.delete(key);
    }
  }
  private minimapList: { baseX: number; baseY: number; size: number; url: string; canvas: HTMLCanvasElement }[] = [];
  private minimapListSize = -1;
  /** Tile list for the painter, rebuilt only when the tile map changes (the snapshot is read every frame). */
  private minimapTileList() {
    const m = this.minimapTiles, l = this.minimapList; let i = 0, same = m.size === l.length && this.minimapListSize === m.size;
    if (same) for (const t of m.values()) if (l[i++] !== t) { same = false; break; }
    if (!same) { l.length = 0; for (const t of m.values()) l.push(t); this.minimapListSize = m.size; }
    return l;
  }
  private minimapIcons = new Map<number, { x: number; y: number; spriteId: number }[]>();
  private minimapIconAll: { x: number; y: number; spriteId: number }[] = [];
  private minimapIconVersion = -1; private minimapIconRev = 0;
  private minimapIconList() {
    if (this.minimapIconVersion !== this.minimapIconRev) { this.minimapIconVersion = this.minimapIconRev; this.minimapIconAll = [...this.minimapIcons.values()].flat(); }
    return this.minimapIconAll;
  }
  /** Collision / walk bridge of the shortest-path plugin (src/plugins/pathing.ts). */
  private readonly pathing: PathingHost = {
    ensure: async (grid, x0, y0, x1, y1) => {
      const data = this.scene?.data; if (!data) return;
      const w = this.session.world, jobs: Promise<void>[] = [];
      for (let sx = x0 >> 6; sx <= x1 >> 6; sx++) for (let sy = y0 >> 6; sy <= y1 >> 6; sy++) {
        if (grid.has(sx, sy) && grid.exact.has((sx << 8) | sy)) continue;
        jobs.push((async () => {
          const [terrain, placements] = await Promise.all([data.terrain(sx, sy), data.effectivePlacements(sx, sy).catch(() => [])]);
          const types = new Map<number, LocCollision | undefined>();
          await Promise.all([...new Set(placements.map(p => p.id))].map(async id => { const raw = await data.locType(id); types.set(id, raw?.transforms ? placedCollision(raw, await data.resolveLoc(id)) : raw); }));
          grid.build({ sx, sy, terrain, placements }, id => types.get(id), placements.length > 0 || w.regionKeys.has((sx << 8) | sy));
        })());
      }
      await Promise.all(jobs);
    },
    revision: () => {
      const data = this.scene?.data, w = this.session.world; if (!data || !w.x) return 0;
      let h = 0; for (let sx = (w.baseX >> 6); sx <= (w.baseX + 103) >> 6; sx++) for (let sy = (w.baseY >> 6); sy <= (w.baseY + 103) >> 6; sy++) for (const c of data.liveSignature(sx, sy)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
      return h;
    },
    walkTo: (x, y) => { if (!this.sceneMenu) return false; return this.sceneMenu.run(makeEntry({ option: 'Walk here', action: 60, q: x, s: y })); },
    sceneBounds: () => { const w = this.session.world; return w.x ? { x0: w.baseX, y0: w.baseY, x1: w.baseX + 103, y1: w.baseY + 103 } : undefined; },
  };
  private hintSpriteIds?: { marker: number; edge: number }; private hintSpritesLoading = false;
  private async loadHintSprites() {
    if (this.hintSpritesLoading) return; this.hintSpritesLoading = true;
    const t = await this.cache.table(8), marker = t.names.get(nameHash('hint_mapmarkers')), edge = t.names.get(nameHash('hint_mapedge'));
    if (marker !== undefined && edge !== undefined) this.hintSpriteIds = { marker, edge };
  }
  private mapFns?: Map<number, number>; private mapFnsLoading = false;
  /** Sprite group of a map function (config 36), for NPCs shown as an icon; undefined while loading or without a sprite. */
  private mapFunctionSprite(id: number): number | undefined {
    if (!this.mapFns && !this.mapFnsLoading && this.scene) { this.mapFnsLoading = true; this.scene.data.mapFunctions().then(m => { this.mapFns = m; }, () => { this.mapFnsLoading = false; }); }
    return this.mapFns?.get(id);
  }
  private minimapSnapshot(): MinimapSnapshot | undefined {
    const w = this.session.world;
    if (!w.x || !this.scene) return undefined;
    if (this.flag && (this.flag.plane !== w.plane || (this.flag.x === w.x && this.flag.y === w.y))) this.flag = undefined;
    const soft = this.flag?.soft;
    if (soft) {
      const now = performance.now(), here = `${w.x},${w.y}`;
      if (here !== soft.last) { soft.last = here; soft.moved = true; soft.still = now; } else if (!soft.still) soft.still = now;
      if ((soft.moved && now - soft.still > 450) || (!soft.moved && now - soft.at > 2400)) this.flag = undefined;
    }
    // Interpolated sub-tile positions as drawn by the actor system (the original minimap uses the rendered position, so it scrolls smoothly).
    const dots: MinimapSnapshot['dots'] = [], a = this.scene.actors, h = { x: 0, y: 0, top: 0 };
    const at = (id: string, fx: number, fy: number) => a.centreOf(id, h) ? { x: h.x, y: h.y } : { x: fx + 0.5, y: fy + 0.5 };
    for (const n of w.npcs.values()) {
      if (n.plane !== w.plane) continue;
      const def = this.picker?.defs.npc(n.id); if (!onMinimap(def)) continue;
      const spriteId = def!.mapFunction < 0 ? undefined : this.mapFunctionSprite(def!.mapFunction); if (def!.mapFunction >= 0 && spriteId === undefined) continue;
      dots.push({ ...at(`n${n.index}`, n.x, n.y), kind: 1, spriteId });
    }
    for (const p of w.players.values()) if (p.index !== w.index && p.plane === w.plane) dots.push({ ...at(`p${p.index}`, p.x, p.y), kind: 2 });
    const me = at('self', w.x, w.y);
    const hints: NonNullable<MinimapSnapshot['hints']> = [];
    for (const hint of w.hints.values()) {
      if (hint.type === 1 || hint.type === 10) {
        const p = hint.type === 1 ? w.npcs.get(hint.entity!) : w.players.get(hint.entity!);
        if (p) hints.push({ ...at(`${hint.type === 1 ? 'n' : 'p'}${hint.entity}`, p.x, p.y), frame: hint.sprite, range2: 360000 });
      } else if (hint.x !== undefined && hint.y !== undefined) {
        const [ox, oy] = HINT_TILE_OFFSET[hint.type] ?? [0.5, 0.5], r = (hint.radius ?? 0) << 7;
        hints.push({ x: hint.x + ox, y: hint.y + oy, frame: hint.sprite, range2: r * r });
      }
    }
    if (hints.length && !this.hintSpriteIds) void this.loadHintSprites();
    const route = drawnPath(), path = route && route.plane === w.plane ? route.tiles : undefined;
    return { path, hints, hintSprites: this.hintSpriteIds, worldX: me.x, worldY: me.y, level: w.plane, yaw: this.plugins.camera.yaw, zoom: 4, tiles: this.minimapTileList(), icons: this.minimapIconList(), dots, flag: this.flag && { x: this.flag.x, y: this.flag.y }, blank: [2, 5].includes(this.session.world.misc.minimapState), noClick: ![0, 3].includes(this.session.world.misc.minimapState) };
  }

  /** Server face-entity value -> actor id: 32768 + n is player index n, other values are NPC indices; null/0xffff = none. */
  private faceTargetId(v: number | null | undefined): string | null {
    if (v == null || v === 0xffff) return null;
    if (v >= 32768) { const i = v - 32768; return i === this.session.world.index ? 'self' : `p${i}`; }
    return `n${v}`;
  }

  private actorList() {
    const w = this.session.world, out: import('./render/actors/index.ts').ActorInput[] = [];
    if (w.x) out.push({ id: 'self', kind: 'player', x: w.x, y: w.y, plane: w.plane, appearance: w.appearance, invisible: hiddenPlayer(w.appearance, w.rights), animation: w.playerAnimation ?? null, moves: w.moves, faceDirection: w.faceDirection, faceDirectionV: w.faceDirectionV, faceTarget: this.faceTargetId(w.faceEntity), local: true, priority: w.priority, hitAt: this.hitAt.get('self') });
    for (const p of w.players.values()) if (p.index !== w.index) out.push({ id: `p${p.index}`, kind: 'player', x: p.x, y: p.y, plane: p.plane, appearance: p.appearance, invisible: hiddenPlayer(p.appearance, w.rights), animation: p.animation ?? null, moves: p.moves, faceDirection: p.faceDirection, faceDirectionV: p.faceDirectionV, faceTarget: this.faceTargetId(p.faceEntity), priority: p.priority, hitAt: this.hitAt.get(`p${p.index}`) });
    for (const n of w.npcs.values()) out.push({ id: `n${n.index}`, kind: 'npc', x: n.x, y: n.y, plane: n.plane, npcId: n.id, animation: n.animation ?? null, moves: n.moves, faceDirection: n.faceDirection, faceTarget: this.faceTargetId(n.faceEntity), faceTile: n.faceTile ?? null, hitAt: this.hitAt.get(`n${n.index}`) });
    return out;
  }

  /** last hit-splat time per actor id (stacked-tile priority, client Hc) */
  private readonly hitAt = new Map<string, number>();

  private async startScene() {
    void this.loadHuffman().catch(e => console.error('chat codec unavailable', e));
    const world = this.session.world;
    const scene = this.scene = new SceneRenderer(this.sceneCanvas, this.cache, { quality: this.quality, keys: world.regionKeys });
    (window as any).__scene = scene; scene.debugName = 'game';
    { const q = new URLSearchParams(location.search), draw = q.get('draw'); if (q.has('debug') && draw !== null) scene.drawFps = Number(draw) || 0; }
    scene.roofRemoval = roofRemovalFromPref(this.ui.commands.client.preference(6103)); // options 'Remove roofs' (6103)
    scene.brightness = this.ui.commands.client.preference(6101) ?? 3; // options-interface brightness level (original GL ambient 0.7 + 0.1 W)
    this.applyGraphicsOptions();
    // the 3D canvas stays hidden until the world interface defines the viewport (layout() shows it at its final rect): no frame of a
    // default-sized 300x150 canvas at the stage corner; until then the loading screen covers the expected viewport of the display mode
    this.showLoading('full');
    this.layout();
    scene.setFollow(() => { const p = scene.actors.positionOf('self'); return p ? { x: p.x + 0.5, y: p.y + 0.5 } : { x: this.session.world.x + 0.5, y: this.session.world.y + 0.5 }; });
    scene.onFrame = dt => this.frame(dt);
    scene.cameraHook = () => this.cameraStep();
    this.effects = new EffectSystem(scene, world, this.cache); this.effects.attach(); scene.effects = this.effects; (window as any).__effects = this.effects;
    scene.setActorProvider(() => this.actorList());
    this.picker = new EntityPicker(this.cache, () => this.scene, this.session);
    this.sceneMenu = new SceneMenu({
      session: this.session, picker: this.picker, plugins: this.plugins, playerOptions: this.playerOpts,
      target: () => { const t = this.ui.input.target; return t ? { verb: t.verb, name: t.name, mask: t.mask } : undefined; },
      dispatch: {
        ctrl: () => this.ui.input.isHeld(82),
        source: () => { const t = this.ui.input.target; return t ? { hash: t.hash, slot: t.slot, item: t.item } : undefined; },
        onWalk: (x, y) => this.setFlag(x, y),
        onApproach: (k, a, b) => this.approachFlag(k, a, b),
        feedback: (kind) => { const b = this.sceneCanvas.getBoundingClientRect(); this.cross.trigger(this.pointer.x - b.left, this.pointer.y - b.top, kind === 'red'); },
      },
    });
    scene.start();
    const stream = this.stream = new RegionStreamer(scene, world);
    (window as any).__stream = stream;
    stream.cameraYaw = () => scene.getCamera().yaw;
    const audio = getAudio(), ambient = this.ambient = audio ? new AmbientScene(audio, scene.data, scene.actors, world) : undefined;
    stream.onSquare = (sx, sy, what) => {
      if (what === 'loaded') void ambient?.refreshSquare(sx, sy).catch(e => console.debug('ambient sounds skipped', sx, sy, (e as Error).message)); else ambient?.removeSquare(sx, sy);
      if (what === 'loaded') { void this.buildMinimapSquare(sx, sy); void this.picker?.prepareSquare(sx, sy).catch(() => {}); }
      else { this.minimapTiles.delete((sx << 8) | sy); this.minimapIcons.delete((sx << 8) | sy); this.minimapIconRev++; }
    };
    world.onObject = o => { stream.objectChanged(o); ambient?.changed(o.x, o.y); };
    world.onZoneClear = (x, y, plane) => { stream.zoneCleared(x, y, plane); ambient?.changed(x, y); };
    world.onVar = (kind, id) => { void stream.varChanged(kind, id); ambient?.varChanged(); this.minimapVarChanged(); };
    this.pluginHost.hookWorld();
    this.off2 = this.session.subscribe(() => { void this.ensureRegion(); });
    await this.ensureRegion();
    // the first worn item (another player, or wielding) needs the wearable list, i.e. every item group: fetch it once the scene is up
    this.wearablesTimer = window.setTimeout(() => scene.actors.prefetchWearables(), 4000);
    // spell and ammunition graphics, so a first cast is not invisible while its model downloads
    this.spotTimer = window.setTimeout(() => void this.prefetchSpots(), 6000);
  }
  private wearablesTimer?: number;
  private spotTimer?: number;
  private disposed = false;
  private async prefetchSpots() {
    const c = this.cache, raw = c.raw?.bind(c); if (!raw) return;
    const stats = (window as any).__spotPrefetch = { spots: 0, groups: 0, ms: 0 }, t0 = performance.now();
    try { await prefetchSpotAssets({ table: a => c.table(a), raw }, () => this.disposed, 8, stats); stats.ms = Math.round(performance.now() - t0); }
    catch (e) { console.debug('spot animation prefetch stopped', (e as Error).message); }
  }
  // ---- loading screen (src/scene/gate.ts: black for the first scene, a small box over the last picture for a new place, nothing while walking) ----
  private loadingEl?: HTMLDivElement;
  readonly gate = new LoadingGate();
  private showLoading(kind: 'full' | 'box') {
    if (!this.loadingEl) {
      const d = this.loadingEl = document.createElement('div');
      Object.assign(d.style, { position: 'absolute', zIndex: '1', pointerEvents: 'none', display: 'none' });
      d.className = 'world-loading'; d.setAttribute('role', 'status'); d.setAttribute('aria-label', 'Loading - please wait.');
      this.stage.appendChild(d);
      void renderLoadingBox(this.ui.runtime.assets).then(c => { Object.assign(c.style, { position: 'absolute', transformOrigin: '0 0', imageRendering: 'pixelated' }); d.appendChild(c); this.placeLoading(); }).catch(e => console.debug('loading box skipped', (e as Error).message));
    }
    const d = this.loadingEl; if (d.style.display !== 'none' && d.dataset.kind === kind) return;
    d.dataset.kind = kind; d.style.background = kind === 'full' ? '#000' : 'none'; d.style.zIndex = kind === 'full' ? '1' : '3'; d.style.display = 'block'; this.placeLoading();
  }
  /** The viewport before the world interface reports it: fixed mode's 3D component (512x334 at 4,4 of the 765x503 frame), else the frame. */
  private expectedViewport() { const f = this.frameLayout; return !f ? null : this.mode === 1 ? { x: 4, y: 4, width: 512, height: 334 } : { x: 0, y: 0, width: f.logicalWidth, height: f.logicalHeight }; }
  private placeLoading() {
    const d = this.loadingEl, v = this.viewport ?? this.expectedViewport(), f = this.frameLayout; if (!d || !v || !f) return;
    Object.assign(d.style, { left: `${f.left + v.x * f.scale}px`, top: `${f.top + v.y * f.scale}px`, width: `${v.width * f.scale}px`, height: `${v.height * f.scale}px` });
    const c = d.firstElementChild as HTMLCanvasElement | null;
    if (c && isLayoutFill()) { Object.assign(c.style, { left: `${(v.width - c.width) / 2 * f.scale}px`, top: `${v.height / 4 * f.scale}px`, transform: `scale(${f.scale})` }); return; } // phones: the corner belongs to the touch buttons and the chat
    // the box is anchored to the client frame (4,3), so inside the fixed viewport it sits at its corner
    if (c) Object.assign(c.style, { left: `${Math.max(0, LOADING_BOX.x - v.x) * f.scale}px`, top: `${Math.max(0, LOADING_BOX.y - v.y) * f.scale}px`, transform: `scale(${f.scale})` });
  }
  private readonly missing = (radius?: number) => this.stream?.missingNear(radius) ?? 1;
  private revealing = false;
  /** Checked on every world update (a teleport never draws the old scene at the new position) and every frame while something is missing. */
  private gateCheck() {
    const stream = this.stream, scene = this.scene, w = this.session.world; if (!stream || !scene) return;
    const before = this.gate.mode, mode = this.gate.update({ x: w.x, y: w.y, dynamic: !!w.lastRebuild?.dynamic, missing: this.missing, now: performance.now() });
    if (mode === before && before !== 'full') return;
    scene.frozen = mode === 'freeze';
    if (mode === 'full') { this.showLoading('full'); setSliceBudget(LOADING_SLICE_MS); }
    else if (mode === 'freeze') { this.showLoading('box'); setSliceBudget(LOADING_SLICE_MS); }
    else {
      setSliceBudget();
      if (mode === 'live') this.showLoading('box');
      else if (!this.revealing) { // the cover goes after one complete frame was drawn behind it
        this.revealing = true;
        requestAnimationFrame(() => requestAnimationFrame(() => { this.revealing = false; if (this.gate.mode === 'none' && this.loadingEl) this.loadingEl.style.display = 'none'; }));
      }
    }
  }
  private off2?: () => void;
  /** Scenery and NPC ambience (src/audio/ambientScene.ts). */
  private ambient?: AmbientScene;
  private minimapPlane = 0;
  /** squares with map icons that depend on a client variable; their icons are read again (not the ground) after variable changes */
  private minimapVariable = new Set<number>();
  private minimapVarTimer = 0;
  private minimapVarChanged() {
    if (this.minimapVarTimer || !this.minimapVariable.size) return;
    this.minimapVarTimer = window.setTimeout(async () => {
      this.minimapVarTimer = 0; const scene = this.scene, plane = this.minimapPlane;
      for (const key of this.minimapVariable) {
        const now = await scene?.mapIcons(key >> 8, key & 255).catch(() => undefined);
        if (now && plane === this.minimapPlane && this.minimapIcons.has(key)) { this.minimapIcons.set(key, now.icons); this.minimapIconRev++; }
      }
    }, 100);
  }
  /** Minimap tile of one streamed square (drawn for the player's plane; rebuilt when the plane changes). */
  private async buildMinimapSquare(sx: number, sy: number) {
    const scene = this.scene, key = (sx << 8) | sy; if (!scene) return;
    if (this.minimapBusy.has(key)) { this.minimapDirty.add(key); return; }
    this.minimapBusy.add(key);
    try {
      do {
        this.minimapDirty.delete(key);
        const canvas = await scene.renderMinimap(sx * 64 + 32, sy * 64 + 32, 256, 4), { icons, variable } = await scene.mapIcons(sx, sy);
        if (!scene.loadedSquares().includes(key)) break;
        this.minimapTiles.set(key, { baseX: sx * 64, baseY: sy * 64, size: 64, url: '', canvas }); this.minimapIcons.set(key, icons); this.minimapIconRev++; if (variable) this.minimapVariable.add(key); else this.minimapVariable.delete(key);
      } while (this.minimapDirty.has(key));
    } catch (e) { console.debug('minimap tile skipped', sx, sy, (e as Error).message); }
    this.minimapBusy.delete(key);
  }
  /** Keeps the renderer's loaded squares in step with the server's region window (see RegionStreamer); also follows plane changes. */
  private async ensureRegion() {
    const w = this.session.world;
    if (!this.scene || !this.stream) return;
    if (w.plane !== this.minimapPlane) { this.minimapPlane = w.plane; this.minimapTiles.clear(); this.minimapIcons.clear(); this.minimapIconRev++; this.scene.setPlane(w.plane); for (const sq of this.scene.loadedSquares()) void this.buildMinimapSquare(sq >> 8, sq & 255); }
    this.stream.sync();
    this.gateCheck();
  }
  /** Per-frame: built-in arrow-key camera, then plugins (which may claim/adjust the camera), then apply to the renderer. */
  private frame(dt: number) {
    this.frameDt = dt;
    if (this.gate.mode !== 'none') this.gateCheck();
    this.gateSync();
    this.ambient?.frame(performance.now());
    if (this.scene?.frozen) return; // overlays stay with the held picture
    this.hitsplats.frame(performance.now());
    this.headIcons.frame();
    this.overhead.frame(performance.now());
    this.cross.frame(performance.now());
    this.hints.frame(performance.now());
    this.pluginHost.frame(performance.now());
  }
  /** Per-frame camera: the original follow camera (arrows, smoothing, limits, scripted packets), then plugins, then the free camera pose. */
  private cameraStep() {
    const scene = this.scene; if (!scene) return;
    const cam = this.plugins.camera, gc = this.gcam, dt = this.frameDt, held = this.arrows;
    const self = scene.actors.positionOf('self');
    const pos = self ? { x: self.x + 0.5, y: self.y + 0.5 } : { x: this.session.world.x + 0.5, y: this.session.world.y + 0.5 };
    const w = this.session.world;
    gc.zoom = cam.zoom;
    { const r = this.plugins.renderSettings, v = scene.viewSettings; v.drawDistanceTiles = r.drawDistance > 0 ? r.drawDistance : undefined; v.fogScale = r.fogScale; v.fog = r.fogEnabled; v.fogOptions = { mode: r.fogMode, curve: r.fogCurve, startPct: r.fogStartPct, edgePct: r.fogEdgePct, endTiles: r.fogEndTiles, color: r.fogColor, extend: r.fogExtend }; }
    // plugins run first on the previous pose so their edits (WASD etc.) take part in this frame's update
    cam.yaw = gc.apiYaw; cam.pitch = gc.apiPitch;
    this.plugins.cameraUpdate(dt);
    gc.setFromApi(cam.yaw, cam.pitch);
    const keys = { left: held.has('ArrowLeft'), right: held.has('ArrowRight'), up: held.has('ArrowUp'), down: held.has('ArrowDown') };
    const pose = gc.update(dt, keys, pos, { heightAt: (x, y) => scene.heightAt(x, y), baseX: w.baseX, baseY: w.baseY, sceneSize: 104 }, this.viewport?.height ?? 334);
    cam.yaw = gc.apiYaw; cam.pitch = gc.apiPitch;
    scene.setCamera({ fov: 2 * Math.atan(pose.tanHalfFov) });
    scene.freeCamera = { x: pose.x, y: pose.y, z: pose.z, yaw: pose.yaw, pitch: pose.pitch };
  }
  // ---- W14: display modes, settings persistence, graphics presets ----
  private screenPref(): DisplayMode { return isLayoutFill() || this.ui.commands.client.preference(SCREEN_SIZE_KEY) === 2 ? 2 : 1; }
  /** Restores the persisted preferences into the client-command store and wires the options interfaces to real settings. */
  private initSettings() {
    this.session.displayMode = this.mode;
    const client = this.ui.commands.client, stored = clientPrefs.all();
    for (const [g, v] of Object.entries(PREF_DEFAULTS)) if (Number(g) !== 6131 && Number(g) !== 6144) client.seedPreference(Number(g), v);
    for (const [g, v] of Object.entries(stored)) client.seedPreference(Number(g), v);
    client.seedPreference(SCREEN_SIZE_KEY, stored[SCREEN_SIZE_KEY] === 2 ? 2 : 1);
    if (stored[6135] === undefined) { const cores = navigator.hardwareConcurrency > 1 ? 4 : 2; client.seedPreference(6135, cores); } // fp constructor: CPU usage Maximum on a multi-core machine, Normal on one core
    client.presetCpuUsage = navigator.hardwareConcurrency > 1 ? 4 : 2;
    client.onPreference = (key, value) => { clientPrefs.set(key, value); if (key === 6101 && this.scene) this.scene.brightness = value; if (key === 6103 && this.scene) this.scene.roofRemoval = roofRemovalFromPref(value); if (GRAPHICS_OPTION_KEYS.has(key)) this.applyGraphicsOptions(); if (key === 6128) this.applyCursor(); };
    // the Custom cursors row shows varc 987 (script 1129 / 2582 keep it in step with ig.c.C); the login screens run in another runtime, so seed it from the preference
    this.ui.runtime.varcs.set(987, client.preference(6128) === 0 ? 0 : 1);
    client.host.graphicsMode = () => this.quality === 'safe' ? 0 : 1;
    // 6031 selects the renderer (0 = safe/low detail, 1 = GL/high detail; other toolkits do not exist here, so 6131 stays and the script reports it);
    // 7001-7004 are the presets highest..lowest (fp.f/h/c): the top two map to high detail, the bottom two to low detail.
    client.seedPreference(6132, this.quality === 'safe' ? 0 : 1); // preferred renderer (fp.F): what an unconfirmed switch reverts to
    client.host.preference = (op, v) => {
      if (op === 6031 && (v === 0 || v === 1)) this.setQuality(v === 0 ? 'safe' : 'high', false); // in use only, until Confirm
      else if (op === 6032 && (v === 0 || v === 1) && !budget.forceQuality) clientPrefs.setQuality(v === 0 ? 'safe' : 'high');
    };
    client.host.request = (op, args) => { if (op === 5421) { this.fullscreen.leave(); openWebsite(String(args[0])); return true; } if (op >= 7001 && op <= 7004) { this.setQuality(op <= 7002 ? 'high' : 'safe'); return true; } if (op === 5400) { this.session.send(59, siteRequest(String(args[0]), String(args[1]), Number(args[2]))); return true; } return cameraRequest(this.gcam, op, args, this.session.world); };
    client.host.query = op => cameraQuery(this.gcam, op);
    this.ui.extensions.push((op, _secondary, stack) => this.displayCommand(op, stack));
    this.ui.extensions.push((op, _secondary, stack) => cutsceneCommand(this.gcam, op, stack));
  }
  // ---- Custom cursors (preference 6128, ig.c.C): the cache's cursor pictures over the stage, chosen by the top menu entry under the pointer ----
  private cursors?: CursorStore;
  private initCursors() {
    if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) return; // phones and tablets: no pointer to draw
    this.cursors = new CursorStore({ files: (a, g) => this.cache.files(a, g), sprite: id => this.ui.runtime.assets.sprite(id) });
    this.ui.commands.client.customCursors = true;
    this.ui.onHoverCursor = id => this.applyCursor(id);
  }
  private applyCursor(id = this.ui.hoverCursor) {
    const on = this.ui.commands.client.preference(6128) !== 0;
    if (!on || id < 0 || !this.cursors) { this.stage.style.cursor = ''; return; }
    void this.cursors.cssFor(id).then(css => { if (this.ui.hoverCursor === id && this.ui.commands.client.preference(6128) !== 0) this.stage.style.cursor = css; });
  }
  /** Pushes the Custom Graphics Options (fog, water, lighting, shadows, anti-aliasing, CPU usage) into the scene renderer. */
  private applyGraphicsOptions() {
    const scene = this.scene; if (!scene) return;
    const get = (g: number) => this.ui.commands.client.preference(g);
    scene.setOptions(graphicsOverrides(get, QUALITY_PRESETS.high)); scene.frameCap = frameCapFor(get(6135));
    scene.flicker = get(6108) !== 0; scene.actors.characterShadows = get(6110) === 1; scene.actors.idleAnimations = get(6129) ?? 1;
    const decor = get(6105) !== 0; if (scene.data.groundDecor !== decor) { scene.data.groundDecor = decor; this.stream?.remeshAll(); }
    const detail = get(6123); scene.particles.detail = detail === 0 || detail === 1 ? detail : 2;
  }
  /** Switches the renderer preset at runtime (no reload) and remembers the choice. */
  setQuality(q: Quality, persist = true) {
    if (q === this.quality) return;
    if (budget.forceQuality && q !== budget.forceQuality) return; // the lean profile (iOS survival setting) keeps its preset whatever the options page asks for
    this.quality = q; this.scene?.setQuality(q);
    if (persist) { clientPrefs.setQuality(q); this.ui.commands.client.seedPreference(6132, q === 'safe' ? 0 : 1); } }
  /** CS2 display-mode commands (ot.java 5300-5309), the part of ds.a/la.a that is browser-visible. */
  private displayCommand(op: number, s: ScriptStacks): boolean {
    if (fullscreenCommand(op, s, this.fullscreen)) return true;
    switch (op) {
      case 3325: s.pushInt(this.session.world.accountFlag ? 1 : 0); return true; // lt.t: members account; script 2698 refuses fullscreen without it
      case 5307: { const m = s.popInt(); if (m === 1 || m === 2) this.setDisplayMode(m); return true; }
      case 5308: s.pushInt(this.screenPref()); return true;
      case 5309: { const m = s.popInt(); if ((m === 1 && !isLayoutFill()) || m === 2) { this.ui.commands.client.seedPreference(SCREEN_SIZE_KEY, m); clientPrefs.set(SCREEN_SIZE_KEY, m); } return true; }
      default: return false;
    }
  }
  private readonly fullscreen: FullscreenHost = {
    enter: () => { if (!enterFullscreen(() => { if (this.mode === 3) this.setDisplayMode(this.screenPref()); })) return false; this.setDisplayMode(3); return true; },
    leave: () => { if (this.mode === 3) this.setDisplayMode(this.screenPref()); },
  };
  /** Changes the display mode: the interface space is resized first (CS2 reads 5306 while the new frame opens), then the server re-opens 548/746. */
  setDisplayMode(mode: DisplayMode) {
    if (isLayoutFill() && mode === 1) mode = 2; // the phone layout has no 765x503 fixed frame: "Fixed" keeps the (resizable) mobile frame
    if (mode === this.mode) return;
    if (this.mode === 3) leaveFullscreen(); // Cancel / timeout revert through 5307
    this.mode = mode; if (mode !== 3) { this.ui.commands.client.seedPreference(SCREEN_SIZE_KEY, mode); clientPrefs.set(SCREEN_SIZE_KEY, mode); } this.layout(); this.reportSize(true);
  }
  private reportSize(immediate = false) {
    const f = this.frameLayout; if (!f) return;
    const w = f.mode === 1 ? FIXED_WIDTH : f.logicalWidth, h = f.mode === 1 ? FIXED_HEIGHT : f.logicalHeight, key = `${f.mode}:${w}x${h}`;
    this.session.displayMode = f.mode; this.session.windowWidth = w; this.session.windowHeight = h;
    if (key === this.reported) return;
    const send = () => {
      if (this.session.status !== 'playing') return;
      this.reported = key;
      this.session.send(58, new Writer().u8(f.mode).u16(w).u16(h).u8(this.ui.commands.client.preference(6116) ?? 0).finish());
    };
    clearTimeout(this.reportTimer);
    if (immediate) send(); else this.reportTimer = window.setTimeout(send, 250);
  }
  /** Interface space + canvases for the current mode (src/layout/display.ts): fixed frame centred at a crisp scale, or the whole window. */
  private layout() {
    const state = this.ui.runtime.state, sw = this.stage.clientWidth, sh = this.stage.clientHeight, dpr = window.devicePixelRatio || 1;
    // phones: character design, world map etc. replace the frame and have to fit the safe area themselves
    const own = isLayoutFill() && isOwnScreen(state.top);
    const f = this.frameLayout = own ? computeScreenLayout(sw, sh, dpr, fixedScreenSize(state.all(), state.top)) : computeLayout(this.mode, sw, sh, dpr);
    this.ui.displayMode = this.mode;
    if (f.logicalWidth !== this.ui.logicalWidth || f.logicalHeight !== this.ui.logicalHeight) this.ui.setLogicalSize(f.logicalWidth, f.logicalHeight);
    const s = f.scale, ox = f.left, oy = f.top, v = this.viewport;
    if (own) this.sceneCanvas.style.display = 'none'; // the old 3D view would show around the fitted screen
    if (v && this.scene && !own) {
      const sc = this.sceneCanvas.style;
      sc.left = `${ox + v.x * s}px`; sc.top = `${oy + v.y * s}px`; sc.width = `${v.width * s}px`; sc.height = `${v.height * s}px`; sc.display = '';
      this.placeLoading();
      this.scene.resize(v.width * s, v.height * s, Math.min(window.devicePixelRatio || 1, budget.maxDpr)); // mobile: 2 (src/render/budget.ts)
      this.hitsplats.layout(ox + v.x * s, oy + v.y * s, v.width * s, v.height * s, v.width, v.height);
      this.headIcons.layout(ox + v.x * s, oy + v.y * s, v.width * s, v.height * s, v.width, v.height);
      this.overhead.layout(ox + v.x * s, oy + v.y * s, v.width * s, v.height * s, v.width, v.height);
      this.cross.layout(ox + v.x * s, oy + v.y * s, v.width * s, v.height * s, v.width, v.height);
      this.hints.layout(ox + v.x * s, oy + v.y * s, v.width * s, v.height * s, v.width, v.height);
      this.pluginHost?.layout(ox + v.x * s, oy + v.y * s, v.width * s, v.height * s, v.width, v.height);
    }
    const c = this.ui.canvas.style;
    c.position = 'absolute'; c.width = `${f.logicalWidth * s}px`; c.height = `${f.logicalHeight * s}px`; c.left = `${ox}px`; c.top = `${oy}px`;
    c.imageRendering = f.crisp ? 'pixelated' : 'auto';
    if (!v) this.placeLoading();
    this.reportSize();
  }
  private update() {
    const w = this.session.world;
    getAudio()?.setListener(w.x, w.y, w.plane);
    this.hud.textContent = `tile ${w.x},${w.y} plane ${w.plane}` + (this.typing ? '   [typing: Enter sends]' : '   [Enter to chat]');
  }
  dispose() { if (pathingHost() === this.pathing) setPathingHost(undefined); this.pluginHost.dispose(); const audio = getAudio(); if (audio) { audio.onMusicFinished = undefined; audio.clearPending(); } this.ambient?.dispose(); this.scene?.dispose(); this.off2?.(); this.sceneCanvas.remove(); this.off(); this.offPackets(); window.removeEventListener('resize', this.onResize); document.removeEventListener('fullscreenchange', this.onFullscreen); clearTimeout(this.reportTimer); clearTimeout(this.wearablesTimer); clearTimeout(this.spotTimer); this.disposed = true; window.removeEventListener('mousemove', this.onMouseMove, true); window.removeEventListener('keydown', this.onKeyDown, true); window.removeEventListener('keyup', this.onKeyUp, true); this.hud.remove(); this.overhead.dispose(); this.hints.dispose(); this.effects?.dispose(); this.cross.dispose(); this.hitsplats.dispose(); this.headIcons.dispose(); this.consoleView.dispose(); this.ui.dispose(); }
}
