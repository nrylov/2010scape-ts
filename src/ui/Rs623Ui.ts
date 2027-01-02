/*
 * Host for the native 623 interface runtime inside the tsps browser client: owns the NativeInterfaces
 * instance, a 765x503 2D overlay canvas, input dispatch and the game-state queries the cache scripts ask for.
 * AGPL-3.0-only (same project as the ported runtime).
 */
import type { ScriptCache } from "./script";
import { Writer, Reader } from "./binary";
import { NativeInterfaces } from "./runtime";
import type { InterfaceGameQueries } from "./queries";
import { type WidgetInstance } from "./state";
import { Painter, type PaintHit } from "./painter";
import { ServerOp } from "./protocol";
import { isAccountedFor } from "../game/shared/opcodes";
import { rs623Bus } from "./bus";
import { HostCommands } from "./hostCommands";
import { Rs623ItemIcons } from "./itemIconsImpl";
import type { ItemIconRenderer } from "./itemIconsImpl";
import type { Huffman } from "../game/shared/huffman";
import { parseChatPrefix } from "./chat";
import { Rs623Outgoing, type Rs623Transport } from "./outgoing";
import { InteractionCommands } from "../interaction/commands";
import { Rs623Menu, MENU_FONT, MenuOp, mouseOverText, DEFAULT_SKIN_VALUES, type MenuSkin } from "./menu";
import { Rs623Input, JK, type InputHost } from "./input";
import type { WidgetModelRenderer } from "./modelHost";
import type { MinimapSource } from "./minimapHost";
import { minimapClickTile } from "./minimapClick";
import { WorldMap } from "../worldmap/WorldMap";
import { makeEntry } from "../menu/model";
import { drawnPath } from "../plugins/pathing";
import { decodeClientScript } from "./script";

/** Map key for a packet's second container copy (flag bit 0: the other trader's / duellist's), read by CS2 3313-3315 (cp.a). */
const SECONDARY_INVENTORY = 0x10000;
/** Game-side providers for what the cache widgets draw from live state (models, minimap). */
export interface Rs623GameProviders { models?: WidgetModelRenderer; minimap?: MinimapSource; /** local player world tile (world map centre, current area) */ player?: () => { x: number; y: number; plane: number } | null; /** photo booth request */ portrait?: (token: string) => void }

export const FIXED_WIDTH = 765;
export const FIXED_HEIGHT = 503;

export interface Rs623ViewportRect { x: number; y: number; width: number; height: number }
type Item = { id: number; amount: number } | null;

const XP_TABLE: number[] = (() => { const t: number[] = []; let acc = 0; for (let l = 1; l < 100; l++) { acc += Math.floor(l + 300 * Math.pow(2, l / 7)); t.push(Math.floor(acc / 4)); } return t; })();
const levelForXp = (xp: number) => { let l = 1; while (l < 99 && xp >= XP_TABLE[l - 1]) l++; return l; };

/** Mouse state in the 765x503 logical space. */
interface Pointer { x: number; y: number; down: boolean }

/** Longest time a frame with still-loading media is held back (see Rs623Ui.paint). */
const LOAD_HOLD_MS = 600;

export class Rs623Ui {
    readonly canvas = document.createElement("canvas");
    readonly runtime: NativeInterfaces;
    readonly painter: Painter;
    /** World map (content types 1400/1401 of interface 755). */
    readonly worldMap: WorldMap;
    private wmDrag: { x: number; y: number; w: number; h: number; overview: boolean; px: number; py: number } | null = null;
    readonly commands: HostCommands;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly inventories = new Map<number, Item[]>();
    private readonly levels = new Array<number>(25).fill(1);
    private energy = 100; private weightKg = 0;
    private readonly baseLevels = new Array<number>(25).fill(1);
    private readonly xp = new Array<number>(25).fill(0);
    private dirty = true;
    private lastKeyAt = -1e9;
    private raf = 0;
    private tickTimer = 0;
    private unsubscribe?: () => void;
    private cycle = 0;
    private secondSeen = 0;
    private lastPacketAt = 0;
    readonly out: Rs623Outgoing;
    readonly menu = new Rs623Menu();
    readonly input: Rs623Input;
    private readonly icons: Rs623ItemIcons;
    private inputTimer = 0;
    private cacheSystem: ScriptCache;
    private huffman: Huffman | undefined;
    /** Text codec (cache index 10 "huffman"); chat cannot be sent until the host provides it. */
    setHuffman(h: Huffman) { this.huffman = h; }
    /** Login/lobby screens (options.gamePackets === false): press and release reach every widget under the pointer, not just
     * the topmost, and the game's input model (menu, drag, keys) is not used; see attachLoginInput. */
    private readonly stackedPointer: boolean;
    private pointer: Pointer = { x: -1, y: -1, down: false };
    private hovered: WidgetInstance | null = null;
    private repeatOver = new Set<WidgetInstance>();
    private pressed: WidgetInstance | null = null;
    private viewport: Rs623ViewportRect | null = null;
    private errors = new Map<string, number>();
    /** Opcode -> times it hit "Unsupported native opcode" at runtime, for docs/interfaces-623.md. */
    readonly unsupported = new Map<number, number>();
    onViewportChange?: (rect: Rs623ViewportRect | null) => void;
    /** A packet opened another top-level interface (already loaded). */
    onTopChange?: () => void;
    private shownTop = -1;
    /** Optional hook that sees every client packet (tests, logging) before it reaches the transport. */
    onOutgoing?: (opcode: number, body: Uint8Array) => void;
    /** Scene (3D view) menu entries to merge into the original menu (the tsps world picker), top entry last. */
    sceneMenu?: () => import("../menu/model").MenuEntry[] | undefined;
    /** "Walk here" on the minimap (content type 1338, R58 action 60 key 1): the host walks to the clicked world tile. */
    onMinimapWalk?: (x: number, y: number, yaw: number, fineX: number, fineY: number) => void;
    /** Use/cast on a minimap tile (R58 action 57 key 1, target mode with mask 0x40). */
    onMinimapUseOnTile?: (x: number, y: number) => void;
    /** Server walk option text/cursor (packet 77) for the minimap entry; default "Walk here". */
    walkOption?: () => { text?: string; cursor?: number };
    private minimapTileAt(px: number, py: number, hit?: PaintHit): { x: number; y: number; yaw: number; fineX: number; fineY: number } | undefined {
        const h = hit ?? this.painter.hits.find((q) => q.widget.contentType === 1338 && px >= q.x && py >= q.y && px < q.x + q.w && py < q.y + q.h);
        const snap = h && this.providers?.minimap?.snapshot();
        if (!h || !snap || snap.noClick) return undefined;
        const lx = px - h.x, ly = py - h.y;
        if (!this.painter.minimapMaskHit(h.widget, h.w, h.h, lx, ly)) return undefined; // client.java:1738: row extents of the mask sprite
        const fineX = Math.floor(snap.worldX * 512), fineY = Math.floor(snap.worldY * 512);
        const t = minimapClickTile({ lx, ly, width: h.w, height: h.h, yaw: snap.yaw, fineX, fineY });
        return { ...t, yaw: snap.yaw, fineX, fineY };
    }
    interactions?: InteractionCommands;
    /** Closes every modal sub interface as the close command (CS2 3103) does; the caller sends the packet. */
    async closeModals() { await this.interactions?.closeModals(); }
    /** clientscript 3312 (ot.java: sea.h, the login response members flag); the host wires it to the game session. */
    membersWorld: () => boolean = () => false;
    /** Options > Number of mouse buttons = one (varp 170, client code 5 -> lg.N, client.java:1608 / vd.java:167): a left click on anything with more than one choice opens the menu. */
    oneButtonMouse: () => boolean = () => false;
    displayMode = 1;
    /** Logical size of the interface space: 765x503 for the game frame, the whole stage for the login screens. */
    logicalWidth = FIXED_WIDTH;
    logicalHeight = FIXED_HEIGHT;
    /** Extra command handlers consulted before the host commands (the login screens add theirs). */
    readonly extensions: Array<(opcode: number, secondary: boolean, stack: import("./vm").ScriptStacks) => boolean | Promise<boolean>> = [];

    constructor(
        cacheSystem: ScriptCache,
        getItemIconRenderer: () => ItemIconRenderer | undefined = () => undefined,
        transport: Rs623Transport = () => {},
        private readonly providers: Rs623GameProviders = {},
        options: { gamePackets?: boolean; directLogin?: boolean; worldId?: () => number } = {},
    ) {
        this.out = new Rs623Outgoing((op, body) => { this.onOutgoing?.(op, body); transport(op, body); });
        this.canvas.width = FIXED_WIDTH; this.canvas.height = FIXED_HEIGHT;
        this.canvas.style.imageRendering = "pixelated";
        this.canvas.style.position = "absolute";
        this.canvas.style.pointerEvents = "none";
        this.ctx = this.canvas.getContext("2d", { willReadFrequently: false })!;
        const cache = cacheSystem;
        const self = this;
        const game: InterfaceGameQueries = {
            cycle: () => self.cycle,
            inventory: (id, other) => self.inventories.get(other ? id | SECONDARY_INVENTORY : id) as any,
            level: (id) => self.levels[id] ?? 1,
            baseLevel: (id) => self.baseLevels[id] ?? 1,
            experience: (id) => self.xp[id] ?? 0,
            position: () => providers.player?.() ?? { x: 3222, y: 3218, plane: 0 },
            members: () => self.membersWorld(),
            rights: () => 0,
            worldId: () => options.worldId?.() ?? 1,
            runEnergy: () => self.energy,
            weight: () => self.weightKg,
            displayMode: () => self.displayMode,
            // 5420 answers 0 on the login host so the title logs in through the lobby (5615); the game layer answers 1.
            restrictedApplet: () => options.gamePackets === false && !options.directLogin,
            worldFlags: () => 0,
            accountCredit: () => 0,
            messageType: (line) => self.commands?.chat.line(line)?.type ?? -1,
        };
        let hostCommands: HostCommands;
        this.runtime = new NativeInterfaces(cache, {
            game,
            extended: async (op, sec, st) => { for (const e of this.extensions) if (await e(op, sec, st)) return true; return hostCommands.execute(op, sec, st); },
            female: () => false,
            portrait: token => providers.portrait?.(token),
            onChange: () => { this.dirty = true; this.updateViewport(); },
            onError: (e) => this.noteError(e),
        });
        hostCommands = this.commands = new HostCommands(cache, () => this.runtime, () => this.membersWorld());
        this.commands.onSendChat = (text) => this.sendPublicChat(text);
        this.commands.onChatFilter = (pub, priv, trade) => this.out.chatFilters(pub, priv, trade);
        this.commands.onChatType = (t) => this.out.chatType(t);
        this.cacheSystem = cacheSystem;
        const icons = this.icons = new Rs623ItemIcons(getItemIconRenderer, () => { this.dirty = true; });
        this.worldMap = new WorldMap({
            files: (a, g) => cacheSystem.files(a, g),
            table: (a) => (cacheSystem as unknown as { table(a: number): Promise<import("../cache/reference.ts").ReferenceTable> }).table(a),
            varp: (id) => this.runtime.varps.get(id) ?? 0,
            varbitDef: (id) => this.runtime.configs.varbit(id),
            sprites: () => this.painter.sprites as never,
            player: () => providers.player?.() ?? null,
            invalidate: () => { this.dirty = true; },
            members: () => this.membersWorld(),
            sendClick: (packed) => this.out.worldMapClick(packed),
            runScript: (id, ints) => { void this.runTriggerScript(id, ints); },
        });
        this.commands.client.worldMap = this.worldMap;
        this.worldMap.route = drawnPath;
        // the area list ("details") is loaded with the client in the original (cr.java:280), so scripts can name areas the moment the map opens
        if (options.gamePackets !== false) void this.worldMap.init().catch(() => {});
        this.painter = new Painter({
            worldMap: this.worldMap,
            assets: this.runtime.assets,
            state: this.runtime.state,
            items: icons,
            models: providers.models,
            minimap: providers.minimap,
            onAssetLoaded: () => { this.dirty = true; },
            attachment: (id) => this.runtime.state.attachments.get(id),
        });
        const host: InputHost = {
            runtime: this.runtime, out: this.out, menu: this.menu,
            hits: () => this.painter.hits, invalidate: () => { this.dirty = true; },
            frameSize: () => ({ width: this.canvas.width, height: this.canvas.height }),
            openMenu: (m, x, y) => this.openMenuFor(m, x, y),
            oneButtonMouse: () => this.oneButtonMouse(),
            contentEntries: (m, h, x, y) => this.contentEntries(m, h, x, y),
            afterWalk: (m, x, y) => this.worldMapEntries(m, x, y),
        };
        this.input = new Rs623Input(host);
        if (options.gamePackets !== false) this.extensions.push((this.interactions = new InteractionCommands(this.out, () => this.runtime, cache, () => this.membersWorld())).execute);
        this.stackedPointer = options.gamePackets === false;
        // The game layer: per-cycle widget input walk and the server packet stream. The login layer has neither (its
        // pointer events are dispatched directly by attachLoginInput, its keys by Login623, its packets by the login host).
        if (!this.stackedPointer) {
            this.inputTimer = window.setInterval(() => { try { this.input.step(); this.worldMapCycle(); this.worldMapHoverCycle(); } catch (e) { this.noteError(e); } }, 20);
            this.unsubscribe = rs623Bus.subscribe((op, data) => { void this.packet(op, data); });
        } else this.inputTimer = window.setInterval(() => { try { this.input.dragCycle(); } catch (e) { this.noteError(e); } }, 20);
        let lastAnim = 0;
        const loop = (t: number) => {
            if (this.paused) { this.raf = 0; return; } // hidden layer (the login UI while in the world): no frame loop at all
            this.raf = requestAnimationFrame(loop);
            // Minimap, compass and animated models change without server input: repaint them every frame (the minimap scrolls with the interpolated player position).
            if (t - this.lastKeyAt < 500) this.dirty = true;
            // Hold the last presented frame while interface scripts are mid-run or onLoads are pending (runtime.settled); the 1 s bound only keeps a stalled queue from freezing the screen.
            if ((this.dirty || (this.painter.animating && t - lastAnim >= 12)) && (this.runtime.settled || t - lastAnim >= 1000)) { this.dirty = false; lastAnim = t; try { this.paint(); } catch (e) { this.noteError(e); this.dirty = true; } }
        };
        this.raf = requestAnimationFrame(loop);
        this.resumeLoop = () => { if (!this.raf) this.raf = requestAnimationFrame(loop); };
        this.tickTimer = window.setInterval(() => {
            // One tick per 20 ms client cycle, so onTimer scripts run at the original rate (a slow tick is skipped, not queued).
            // The clock (op 3300) comes from time, so it stays right when ticks are dropped.
            const cycle = Math.floor(performance.now() / 20), second = cycle - cycle % 50;
            // Server-opened groups run their onLoads inside the packet (runtime.loadedNow, like qj.a -> ot.c); transmit listeners
            // run on the next cycle. Only skip a tick while a network frame is still being applied.
            const quiet = performance.now() - this.lastPacketAt;
            if (quiet < 20) { this.cycle = cycle; return; }
            // Scripts that wait for a whole second (3300 % 50 = 0: the lobby's update countdown) must see it although a tick may step over it.
            this.cycle = this.secondSeen < second ? (this.secondSeen = second) : cycle;
            this.runtime.tick().catch((e) => this.noteError(e));
        }, 20);
    }

    private fire(widget: WidgetInstance, command: number, ctx: { mouseX?: number; mouseY?: number; operation?: number } = {}) {
        this.runtime.event(widget, command, ctx).catch((e) => this.noteError(e));
    }

    private noteError(e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        const key = msg.replace(/\d+/g, "N").slice(0, 160);
        const n = (this.errors.get(key) ?? 0) + 1;
        this.errors.set(key, n);
        const m = /opcode (\d+): Unsupported native opcode/.exec(msg);
        if (m) this.unsupported.set(+m[1], (this.unsupported.get(+m[1]) ?? 0) + 1);
        if (n <= 3) console.warn("[rs623 ui]", msg);
    }

    /** Server (or debug) packet: keeps host-side state in step, then lets the runtime apply it. */
    async packet(opcode: number, data: Uint8Array): Promise<void> {
        this.lastPacketAt = performance.now();
        try {
            const r = new Reader(data.slice());
            if (opcode === ServerOp.Message) {
                // smart type, i32 uid, u8 flags (1 = name, 2 = display name), [str name, [str display]], str text (client wb.a/te.a)
                const type = r.smart(), uid = r.i32(), flags = r.u8();
                let name = "", display = "";
                if (flags & 1) { name = r.text(); display = flags & 2 ? r.text() : name; }
                const text = r.text();
                if (type !== 99) { this.commands.chat.add(type, text, name, display, name, uid); this.runtime.markChat(); }
                else this.onConsoleMessage?.(text); // chat type 99 is the developer console (ii.java: dba.a)
                this.dirty = true; return;
            }
            if (opcode === ServerOp.UpdateInvFull) {
                const id = r.u16(), key = r.u8() & 1 ? id | SECONDARY_INVENTORY : id; const count = r.u16(); const items: Item[] = [];
                for (let i = 0; i < count; i++) { let amount = r.u8(); if (amount === 255) amount = r.i32(); const id = r.add16(); items.push(id ? { id: id - 1, amount } : null); }
                this.inventories.set(key, items);
            } else if (opcode === ServerOp.UpdateInvPartial) {
                // u16 key, u8 flags, then per changed slot: smart slot, u16 id+1, [u8 amount (255 -> i32)] (empty slots carry no amount). W05: partial updates were never applied.
                const id = r.u16(), key = r.u8() & 1 ? id | SECONDARY_INVENTORY : id; const items: (Item | null)[] = [...(this.inventories.get(key) ?? [])];
                while (r.remaining) {
                    const slot = r.smart(), id = r.u16() - 1; let amount = 0;
                    if (id >= 0) { amount = r.u8(); if (amount === 255) amount = r.i32(); }
                    for (let i = items.length; i < slot; i++) items[i] = null;
                    items[slot] = id >= 0 ? { id, amount } : null;
                }
                this.inventories.set(key, items);
            } else if (opcode === ServerOp.Skill) {
                const id = r.u8(), level = r.u8(), xp = r.inverse32();
                this.levels[id] = level; this.xp[id] = xp; this.baseLevels[id] = levelForXp(xp);
            } else if (opcode === ServerOp.RunEnergy) { this.energy = r.u8();
            } else if (opcode === ServerOp.Weight) { this.weightKg = (r.u16() << 16) >> 16; // ud.x = i(): signed BE16
            }
            if (!await this.runtime.packet(opcode, data) && !isAccountedFor(opcode)) console.warn("[rs623 ui] unhandled server opcode", opcode);
            if (this.runtime.state.top !== this.shownTop) { this.shownTop = this.runtime.state.top; this.onTopChange?.(); }
        } catch (e) { this.noteError(e); }
        this.dirty = true;
    }

    /** chat_sendpublic: colour/effect prefixes are stripped like ot.a; the text goes out Huffman-coded (client packet 34). */
    sendPublicChat(raw: string) {
        const { colour, effect, text } = parseChatPrefix(raw);
        const bytes = Uint8Array.from(Array.from(text.slice(0, 80), (ch) => ch.charCodeAt(0) & 255));
        if (!this.huffman) { console.warn("[rs623 ui] chat Huffman table unavailable; message not sent"); return; }
        this.out.publicChat(colour, effect, bytes.length, this.huffman.compress(bytes));
    }

    // ---- debug hooks (also used by tests/screenshots) ----
    openTop(group: number) { return this.packet(ServerOp.IfOpenTop, new Writer().sub8(0).add16(group).add16(1).finish()); }
    openSub(window: number, component: number, group: number, type = 1) {
        return this.packet(ServerOp.IfOpenSub, new Writer().le16(group).sub8(type).le16(1).middle32((window << 16) | component).finish());
    }
    closeSub(window: number, component: number) { return this.packet(ServerOp.IfCloseSub, new Writer().u16(1).i32((window << 16) | component).finish()); }

    /** Resizes the interface space (and its canvas) to `width` x `height` and re-lays-out every open interface. */
    setLogicalSize(width: number, height: number) {
        if (width === this.logicalWidth && height === this.logicalHeight) return;
        this.logicalWidth = width; this.logicalHeight = height;
        this.canvas.width = width; this.canvas.height = height;
        void this.runtime.resize(width, height);
        this.dirty = true;
    }

    // ---- layout / painting ----
    /** Frames are composed off-screen and presented whole. A frame in which a visible sprite, font or model is still loading is held
     * back (the previous frame stays up) for at most LOAD_HOLD_MS: the original reads media synchronously from its local cache, so a
     * freshly opened interface (quest journal scroll models, skill guide icons) appears complete instead of piece by piece. */
    private back?: HTMLCanvasElement;
    private backCtx?: CanvasRenderingContext2D;
    private loadingSince = -1;
    private paint() {
        const back = this.back ??= document.createElement("canvas");
        if (back.width !== this.canvas.width || back.height !== this.canvas.height) { back.width = this.canvas.width; back.height = this.canvas.height; }
        const ctx = this.backCtx ??= back.getContext("2d")!;
        this.painter.paint(ctx, back.width, back.height);
        // fg.a: the world map's data is dropped when its interface is no longer on screen
        if (this.worldMap.area || this.worldMap.progress) { if (!this.painter.hits.some((h) => h.widget.contentType === 1400)) this.worldMap.close(); }
        if (!this.stackedPointer) {
            if (!this.menu.open) this.refreshHover();
            this.drawOverlay(ctx);
        }
        const now = performance.now();
        if (!this.painter.loading) this.loadingSince = -1;
        else if (this.loadingSince < 0) this.loadingSince = now;
        if (this.loadingSince >= 0 && now - this.loadingSince < LOAD_HOLD_MS) { this.dirty = true; return; }
        // One operation replaces the shown frame: there is never a cleared canvas for the compositor to present.
        this.ctx.globalCompositeOperation = "copy";
        this.ctx.drawImage(back, 0, 0);
        this.ctx.globalCompositeOperation = "source-over";
        this.updateViewport();
    }

    /** Cursor id of the top menu entry under the pointer (-1 = none), reported to the host for the Custom cursors option. */
    hoverCursor = -1;
    onHoverCursor?: (id: number) => void;
    private setHoverCursor(id: number) { if (id === this.hoverCursor) return; this.hoverCursor = id; this.onHoverCursor?.(id); }
    /** Absolute rectangle of the 3D viewport component (content type 1337), once laid out. */
    private updateViewport() {
        const hit = this.painter.hits.find((h) => h.widget.contentType === 1337);
        const rect = hit ? { x: hit.x, y: hit.y, width: hit.w, height: hit.h } : null;
        const old = this.viewport;
        if ((rect === null) !== (old === null) || (rect && old && (rect.x !== old.x || rect.y !== old.y || rect.width !== old.width || rect.height !== old.height))) {
            this.viewport = rect;
            this.onViewportChange?.(rect);
        }
    }
    get viewportRect() { return this.viewport; }
    /** Receives type-99 server messages (developer console lines). */
    onConsoleMessage?: (text: string) => void;
    /** Requests a repaint (host-driven widget changes). */
    repaint() { this.dirty = true; }
    get isActive() { return this.runtime.state.top >= 0; }
    private paused = false;
    private resumeLoop = () => {};
    /** Stops / restarts the paint loop (Login623.setVisible: the hidden login layer must not run a second rAF loop beside the game's). */
    setPaused(paused: boolean) { this.paused = paused; if (!paused) { this.dirty = true; this.resumeLoop(); } }

    // ---- input ----
    private toLogical(ev: MouseEvent) {
        const r = this.canvas.getBoundingClientRect();
        return { x: Math.floor((ev.clientX - r.left) * this.canvas.width / r.width), y: Math.floor((ev.clientY - r.top) * this.canvas.height / r.height) };
    }
    /** Login layer: topmost widget under the pointer accepted by `accepts` (last painted wins). */
    private hit(x: number, y: number, accepts: (w: WidgetInstance) => boolean = (w) => this.interactive(w)): PaintHit | undefined {
        return this.input.reachableAt(x, y).findLast((h) => accepts(h.widget));
    }
    /** Login layer: fires a listener on every widget the pointer reaches that has it, bottom to top. */
    private fireUnder(x: number, y: number, command: number) {
        for (const q of this.input.reachableAt(x, y)) if (q.widget.listeners.get(command)) this.fire(q.widget, command, { mouseX: x, mouseY: y });
    }
    /** Hover is tracked on widgets with enter/leave listeners; a full-screen widget that only listens for the held
     * pointer (1412, e.g. the login screen background) must not hide the widgets drawn above it. */
    private hoverable(w: WidgetInstance) { return this.interactive(w) && (!!w.listeners.get(1403) || !!w.listeners.get(1404) || !w.listeners.get(1412)); }
    private interactive(w: WidgetInstance) {
        const l = w.listeners;
        return !!(w.hostAction || l.get(1400) || l.get(1401) || l.get(1403) || l.get(1404) || l.get(1412) || l.get(1409) || l.get(1411) || l.get(1402) || w.options.some((o) => !!o && o.trim() !== ""));
    }
    /** True when the pointer is over any visible widget of the frame outside the 3D viewport. */
    /** True when an interface or an open menu is under this browser mouse event (plugins use it to leave wheel/click events to the UI). */
    eventOverUi(ev: MouseEvent): boolean { const p = this.toLogical(ev); return this.menu.open || this.pointerOverUi(p.x, p.y); }
    pointerOverUi(x: number, y: number): boolean {
        // No top-level interface (e.g. the game layer while the login screens own the display): hits may be stale.
        if (!this.isActive) return false;
        for (let i = this.painter.hits.length - 1; i >= 0; i--) {
            const h = this.painter.hits[i];
            if (x < h.clip[0] || y < h.clip[1] || x >= h.clip[2] || y >= h.clip[3]) continue;
            if (h.widget.contentType === 1337) return false;
            // An empty, non-interactive text line paints nothing and carries no hooks (e.g. group 754's chat message rows): the scene below stays clickable.
            if (h.widget.type === 4 && !h.widget.text && !h.widget.noClickThrough && !this.interactive(h.widget)) continue;
            // Nor does a decorative model: the pinball score screen (263:0) lays one over the whole viewport and the posts below stay clickable.
            if (h.widget.type === 6 && !h.widget.noClickThrough && !this.interactive(h.widget)) continue;
            // Nor does a plain rectangle without hooks (client R4: only noClickThrough cuts off the world): the darkness overlays
            // (96-98) and fades cover the whole viewport, and dungeons stay clickable.
            if (h.widget.type === 3 && !h.widget.noClickThrough && !this.interactive(h.widget)) continue;
            // A layer with ops is a button without art of its own (fairy ring dials 734:23-28 over their mushroom models).
            if (h.widget.type !== 0 || this.input.opsOf(h.widget).length) return true;
        }
        // No 3D viewport on screen (a full-screen interface such as the world map replaced it): every point inside the interface is UI,
        // so neither scene entries ("Walk here") nor scene clicks reach through it.
        return !this.painter.hits.some((h) => h.widget.contentType === 1337) && this.painter.hits.some((h) => x >= h.clip[0] && y >= h.clip[1] && x < h.clip[2] && y < h.clip[3]);
    }
    /** Rebuilds the mouse-over text now (a modifier key changed while the pointer rests; plugin menu reorders may depend on it). */
    refreshMenuHover() { if (!this.menu.open) { this.refreshHover(); this.dirty = true; } }
    private hoverText: string | undefined;
    private hoverMenu = new Rs623Menu();
    /** Plugins (tooltips): the current mouse-over text and its top entry; undefined when there is none. */
    hoverState(): { text: string; option: string; target: string; count: number; menuOpen: boolean } | undefined {
        if (this.menu.open) return { text: '', option: '', target: '', count: this.menu.count, menuOpen: true };
        const top = this.hoverMenu.top; if (!this.hoverText) return undefined;
        return { text: this.hoverText, option: top?.option ?? '', target: top?.target ?? '', count: this.hoverMenu.count, menuOpen: false };
    }
    /** Plugins (info boxes): an inventory-style item icon. */
    itemIcon(itemId: number, count = 1) { return this.icons.icon(itemId, count, 0); }
    /** Recomputes the mouse-over text (top menu entry + "N more options") for the pointer position. */
    private refreshHover() {
        const { x, y } = this.input.pointer;
        if (!this.input.pointer.inside) { this.hoverText = undefined; this.setHoverCursor(-1); return; }
        const m = this.input.buildMenu(this.hoverMenu, x, y);
        if (!this.pointerOverUi(x, y)) this.addSceneEntries(m);
        const t = this.input.target; // R31: idle target-mode text when nothing but Cancel is under the pointer (eh.a:18)
        this.hoverText = t && m.count < 2 ? `${t.verb} ${t.name} ->` : mouseOverText(m);
        this.setHoverCursor(m.count > 1 ? m.top?.cursor ?? -1 : t ? t.cursor : -1);
    }
    /** Right-click in the 3D view: the widget entries under the pointer plus the scene entries, opened as the original menu. */
    openSceneMenu(ev: MouseEvent) {
        const p = this.toLogical(ev); this.input.move(p.x, p.y);
        const m = this.input.buildMenu(this.menu, p.x, p.y);
        this.addSceneEntries(m);
        const f = this.painter.fonts.get(MENU_FONT);
        if (m.count > 1 && f) m.openAt(p.x, p.y, f, this.canvas.width, this.canvas.height); else this.menu.close();
        this.dirty = true;
    }
    /** Opens the menu built into `m` at the pointer (a right click, or a left click whose default entry is op 6-10: R10/R11). */
    private openMenuFor(m: Rs623Menu, x: number, y: number) {
        const f = this.painter.fonts.get(MENU_FONT);
        if (m.count > 1 && f) m.openAt(x, y, f, this.canvas.width, this.canvas.height); else this.menu.close();
    }
    // ---- content-type entries (minimap R58, world map R67) and the world-map press (client.java:1408-1614) ----
    /**
     * The world-map view (1400) or overview (1401) hit under a point, unless a click-blocking component painted above it covers the
     * point (client.java:1408-1425: such a component clears ts.s and the map drag ei.d).
     */
    private worldMapAt(x: number, y: number, type = 1400): PaintHit | undefined {
        let found: PaintHit | undefined;
        for (const h of this.input.hitsAt(x, y)) { if (h.widget.contentType === type) found = h; else if (found && h.widget.noClickThrough) found = undefined; }
        return found;
    }
    /** client.java:1527-1558 (R58): the minimap adds Walk here (action 60 key 1) or, in target mode with mask 0x40, use-on-tile (57 key 1). */
    private contentEntries(m: Rs623Menu, h: PaintHit, x: number, y: number) {
        if (h.widget.contentType !== 1338 || this.menu.open) return;
        const t = this.minimapTileAt(x, y, h); if (!t) return;
        const target = this.input.target;
        if (target && (target.mask & 0x40) !== 0) m.add(makeEntry({ option: target.verb, target: " ->", action: 57, key: 1, q: t.x, s: t.y, cursor: target.cursor, run: () => this.onMinimapUseOnTile?.(t.x, t.y) }));
        else { const wo = this.walkOption?.(); m.add(makeEntry({ option: wo?.text || "Walk here", action: 60, key: 1, q: t.x, s: t.y, cursor: wo?.cursor ?? -1, run: () => this.onMinimapWalk?.(t.x, t.y, t.yaw, t.fineX, t.fineY) })); }
    }
    /** rba.a -> rw.a (R67): after the walk, the ops of the map elements under the pointer (no packet; their client scripts run). */
    private worldMapEntries(m: Rs623Menu, x: number, y: number) {
        if (!this.worldMap.area || !this.worldMapAt(x, y)) return;
        for (const e of this.worldMap.elementEntries(x, y)) m.add(makeEntry({ option: e.option, target: e.target, action: e.action, key: e.key, s: e.s, run: () => this.worldMap.elementOp(e.action, e.key, e.s) }));
    }
    /** rw.a per cycle while the pointer is over the map (ts.s): element enter / leave / repeat triggers. */
    /** An open map moves and its interface timers run in the same 20 ms step (client order: pan, scripts, draw). */
    private worldMapCycle() {
        if (!this.worldMap.area) return;
        this.worldMap.step();
        this.runtime.tick().catch((e) => this.noteError(e));
    }
    private worldMapHoverCycle() {
        const { x, y, inside } = this.input.pointer;
        if (!inside || this.menu.open || !this.worldMap.area || !this.worldMapAt(x, y)) return;
        this.worldMap.pointerAt(x, y); this.worldMap.hoverCycle(x, y);
    }
    private readonly triggerLocals = new Map<number, number>();
    /** ot.a(hu, id, category): runs a map-element trigger script with the pointer ints (truncated to the script's locals). */
    private async runTriggerScript(id: number, ints: readonly number[]) {
        let n = this.triggerLocals.get(id);
        if (n === undefined) { const b = (await this.cacheSystem.files(12, id)).get(0); n = b ? decodeClientScript(id, b).intLocals : 0; this.triggerLocals.set(id, n); }
        await this.runtime.script({ script: id, ints: ints.slice(0, n) }).catch((e) => this.noteError(e));
        this.dirty = true;
    }
    /** bj.a (client.java:1606-1612): a map press released without dragging runs the default entry at the press point, or opens the menu. */
    private deferredMapClick(x: number, y: number) {
        const m = this.input.buildMenu(this.menu, x, y), top = m.top;
        if (top && top.action % 2000 === MenuOp.IfOpLow && m.count > 2) this.openMenuFor(m, x, y);
        else if (top) this.input.perform(top); else this.input.cancelTarget();
        this.refreshHover();
    }
    /** The skinned menu's sprites/colours: the values CS2 5424 stored (script 51), else the cache's own script-51 values. */
    private readonly menuSkin: MenuSkin = {
        values: DEFAULT_SKIN_VALUES,
        sprite: (id) => this.painter.sprites.get(id),
    };
    private skinValues(): readonly number[] { const g = this.runtime.state.graphicsSprites; return g.length >= 11 ? g : DEFAULT_SKIN_VALUES; }
    /** Entries of the 3D view (src/menu pipeline, insertion order) are appended to the widget entries, then the list is reordered (R5). */
    private addSceneEntries(menu: Rs623Menu) {
        const scene = this.sceneMenu?.() ?? [];
        for (const e of scene) menu.add(e);
        menu.finalize();
        if (scene.length && this.input.reorder) menu.entries = this.input.reorder(menu.entries, this.input.pointer.x, this.input.pointer.y);
    }
    /**
     * Mouse and key input is captured on the stage (the 2D canvas itself is click-through) so events over the
     * 3D viewport hole still reach the scene canvas while events over the frame go to the cache widgets.
     */
    attachInput(target: HTMLElement) {
        if (this.stackedPointer) { this.attachLoginInput(target); return; }
        const swallow = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
        const onMove = (ev: Event) => {
            const p = this.toLogical(ev as MouseEvent); this.input.move(p.x, p.y);
            if (this.wmDrag) { const r = this.wmDrag; if (r.overview) this.worldMap.overviewClick(p.x - r.x, p.y - r.y, r.w, r.h); else this.worldMap.pointerMove(p.x - r.x, p.y - r.y); this.dirty = true; swallow(ev); return; }
            if (!this.menu.open) this.refreshHover();
            else if (this.menu.outside(p.x, p.y)) this.menu.close();
            this.dirty = true;
            if (this.menu.open || this.pointerOverUi(p.x, p.y)) ev.stopPropagation();
        };
        const onDown = (ev: Event) => {
            const me = ev as MouseEvent; const p = this.toLogical(me); this.input.move(p.x, p.y);
            const over = this.pointerOverUi(p.x, p.y);
            if (this.menu.open) {
                // The open menu owns the pointer: pick a row (left) or dismiss.
                swallow(ev);
                // R13/R14: only a left click acts (the menu closes whatever it hits); right/middle clicks leave it open.
                if (me.button === 0) { const row = this.menu.rowAt(p.x, p.y); const e = row >= 0 ? this.menu.entries[row] : undefined; this.menu.close(); if (e) this.input.perform(e); }
                this.refreshHover(); this.dirty = true; return;
            }
            if (me.button === 2) {
                if (!over) return; // the scene opens its own menu (mirrored below)
                swallow(ev);
                this.openMenuFor(this.input.buildMenu(this.menu, p.x, p.y), p.x, p.y);
                this.dirty = true; return;
            }
            if (me.button !== 0) { if (over) ev.stopPropagation(); return; }
            this.input.press(p.x, p.y);
            // The map view and the minimap no longer take the press before the widget walk: a component painted above them (the map's
            // Close button, the zoom buttons, the compass) keeps its left click, as in the original where they only add menu entries.
            const wmView = this.worldMapAt(p.x, p.y), wmOverview = wmView ? undefined : this.worldMapAt(p.x, p.y, 1401);
            if (wmView) {
                // client.java:1566-1593: the press starts the map drag (ei.d = 1) and defers the click to the release (bj.a)
                this.wmDrag = { x: wmView.x, y: wmView.y, w: wmView.w, h: wmView.h, overview: false, px: p.x, py: p.y };
                this.worldMap.pointerDown(p.x - wmView.x, p.y - wmView.y, wmView.w, wmView.h);
                swallow(ev); this.dirty = true; return;
            }
            if (wmOverview) { // dfa.a: the overview jumps to the pressed spot (and follows while held); the click itself runs as usual
                this.wmDrag = { x: wmOverview.x, y: wmOverview.y, w: wmOverview.w, h: wmOverview.h, overview: true, px: p.x, py: p.y };
                this.worldMap.overviewClick(p.x - wmOverview.x, p.y - wmOverview.y, wmOverview.w, wmOverview.h);
            }
            if (!over && !wmOverview) { return; }
            swallow(ev);
            if (this.input.beginPress(p.x, p.y)) return; // draggable: the default op runs on release
            const m = this.input.buildMenu(this.menu, p.x, p.y), top = m.top;
            if (top && (top.action % 2000 === MenuOp.IfOpLow || (this.oneButtonMouse() && m.count > 2))) this.openMenuFor(m, p.x, p.y); // R10: ops 6-10 never run on a left click; one-button mouse: any menu with more than Cancel + one entry opens
            else if (top) this.input.perform(top); else this.input.cancelTarget();
            this.refreshHover(); this.dirty = true;
        };
        const onUp = (ev: Event) => {
            const me = ev as MouseEvent; const p = this.toLogical(me);
            if (me.button !== 0) { if (this.pointerOverUi(p.x, p.y)) ev.stopPropagation(); return; }
            if (this.wmDrag) {
                const r = this.wmDrag; this.wmDrag = null;
                const dragged = this.worldMap.pointerUp(); this.input.release(p.x, p.y); swallow(ev);
                if (!r.overview && !dragged) this.deferredMapClick(r.px, r.py);
                this.dirty = true; return;
            }
            this.input.release(p.x, p.y);
            if (this.input.drag) { swallow(ev); this.input.endPress(p.x, p.y); this.dirty = true; }
            else if (this.pointerOverUi(p.x, p.y)) ev.stopPropagation();
        };
        const onWheel = (ev: Event) => {
            const we = ev as WheelEvent; const p = this.toLogical(we);
            const handled = this.input.hitsAt(p.x, p.y).some((h) => h.widget.listeners.get(1417)?.[0] !== undefined && h.widget.listeners.get(1417)![0] !== -1);
            if (handled) { this.input.wheelBy(we.deltaY); swallow(ev); }
        };
        const onLeave = () => { this.input.leave(); this.hoverText = undefined; this.dirty = true; };
        const offDrag = this.watchDrag(target);
        const onContext = (ev: Event) => { const p = this.toLogical(ev as MouseEvent); if (this.menu.open || this.pointerOverUi(p.x, p.y)) swallow(ev); };
        target.addEventListener("mousemove", onMove, true);
        target.addEventListener("mousedown", onDown, true);
        target.addEventListener("mouseup", onUp, true);
        target.addEventListener("mouseleave", onLeave, true);
        target.addEventListener("wheel", onWheel, { capture: true, passive: false });
        target.addEventListener("contextmenu", onContext, true);
        // Keyboard: AWT-style key codes for key bindings, typed characters for onKey hooks (chat, search boxes).
        const AWT: Record<number, number> = { 13: 10, 46: 127, 45: 155 };
        const onKeyDown = (ev: KeyboardEvent) => {
            if (!this.isActive || ev.metaKey) return;
            const t = ev.target as HTMLElement | null;
            if (t && /^(input|textarea|select)$/i.test(t.tagName)) return;
            const char = ev.key.length === 1 && !ev.ctrlKey && !ev.altKey ? ev.key.charCodeAt(0) : 0;
            const typed = char >= 32 && char < 256 ? char : 0;
            if (!this.input.wantsKeys()) return;
            this.input.keyDown(AWT[ev.keyCode] ?? ev.keyCode, typed, 0, ev.repeat);
            this.lastKeyAt = performance.now(); // widget hooks run on the next input step; keep repainting until they settle
            const code = AWT[ev.keyCode] ?? ev.keyCode;
            // A key the interface plugins bind never gets here; other F-keys keep their browser action unless a widget binds them.
            if (typed || code === 10 || code === 8 || code === 127 || code === 9 || this.input.bindsKey(code)) { ev.stopImmediatePropagation(); ev.preventDefault(); }
        };
        const onKeyUp = (ev: KeyboardEvent) => { this.input.keyUp(AWT[ev.keyCode] ?? ev.keyCode); };
        window.addEventListener("keydown", onKeyDown, true);
        window.addEventListener("keyup", onKeyUp, true);
        window.addEventListener("blur", () => this.input.blur());
        this.detachInput = () => {
            offDrag();
            target.removeEventListener("mousemove", onMove, true); target.removeEventListener("mousedown", onDown, true);
            target.removeEventListener("mouseup", onUp, true); target.removeEventListener("mouseleave", onLeave, true);
            target.removeEventListener("wheel", onWheel, true); target.removeEventListener("contextmenu", onContext, true);
            window.removeEventListener("keydown", onKeyDown, true); window.removeEventListener("keyup", onKeyUp, true);
        };
    }
    private detachInput?: () => void;

    /** A held drag (scrollbar thumb, item) keeps following and ends when the pointer leaves the stage. */
    private watchDrag(target: HTMLElement): () => void {
        const outside = (ev: Event) => !!this.input.drag && !target.contains(ev.target as Node);
        const move = (ev: MouseEvent) => { if (outside(ev)) { const p = this.toLogical(ev); this.input.move(p.x, p.y); } };
        const up = (ev: MouseEvent) => { if (ev.button === 0 && outside(ev)) { const p = this.toLogical(ev); this.input.release(p.x, p.y); this.input.endPress(p.x, p.y); this.dirty = true; } };
        window.addEventListener("mousemove", move, true); window.addEventListener("mouseup", up, true);
        return () => { window.removeEventListener("mousemove", move, true); window.removeEventListener("mouseup", up, true); };
    }

    /**
     * Login / lobby layer pointer input (stacked pointer mode): hover goes to the topmost hoverable widget, held-pointer
     * listeners (1412) see every move over their area, and press/release (1400/1401) reach every widget under the pointer
     * above the topmost click-blocking component (a dialog's backdrop).
     * Keys are forwarded by Login623 (runtime.keyEvent), not here.
     */
    attachLoginInput(target: HTMLElement) {
        const handle = (kind: "move" | "down" | "up" | "leave") => (ev: Event) => {
            const me = ev as MouseEvent;
            if (kind === "leave") {
                if (this.hovered?.alive) this.fire(this.hovered, 1404);
                for (const q of this.repeatOver) if (q.alive && q !== this.hovered && q.listeners.get(1404)) this.fire(q, 1404);
                this.repeatOver = new Set();
                this.hovered = null; return;
            }
            const p = this.toLogical(me); this.pointer.x = p.x; this.pointer.y = p.y;
            if (kind === "move") this.input.move(p.x, p.y);
            else if (me.button === 0) { // scrollbar thumbs (world list); default ops stay with loginOperate below
                if (kind === "down") { this.input.pointer.down = true; this.input.beginPress(p.x, p.y); } // no press(): nothing walks the queue here
                else { this.input.release(p.x, p.y); if (this.input.drag?.active) this.input.endPress(p.x, p.y); else this.input.cancelDrag(); }
            }
            const over = this.pointerOverUi(p.x, p.y);
            const h = kind === "move" ? this.hit(p.x, p.y, (w) => this.hoverable(w)) : this.hit(p.x, p.y, (w) => !!w.hostAction || this.input.opsOf(w).length > 0); // the default menu entry: a caption that only names the op ("Ok") has none
            if (kind === "move") {
                const w = h?.widget ?? null;
                if (w !== this.hovered) {
                    if (this.hovered?.alive) this.fire(this.hovered, 1404, { mouseX: p.x, mouseY: p.y });
                    this.hovered = w;
                    if (w) this.fire(w, 1403, { mouseX: p.x, mouseY: p.y });
                } else if (w) this.fire(w, 1412, { mouseX: p.x, mouseY: p.y });
                // Widgets that listen only for the held pointer (1412) see every move over their area.
                // Such a widget may also carry a leave hook (1404, e.g. the login text field restoring its normal sprites), which
                // fires when the pointer leaves its area even though another widget on top holds the hover.
                const nowOver = new Set<WidgetInstance>();
                for (const q of this.input.reachableAt(p.x, p.y)) {
                    if (q.widget === w || !q.widget.listeners.get(1412)) continue;
                    nowOver.add(q.widget); this.fire(q.widget, 1412, { mouseX: p.x, mouseY: p.y });
                }
                for (const q of this.repeatOver) if (!nowOver.has(q) && q.alive && q !== w && q.listeners.get(1404)) this.fire(q, 1404, { mouseX: p.x, mouseY: p.y });
                this.repeatOver = nowOver;
                if (over) ev.stopPropagation();
                return;
            }
            if (!over || me.button !== 0) { if (over) ev.stopPropagation(); return; }
            ev.stopPropagation(); ev.preventDefault();
            if (kind === "down") {
                this.pointer.down = true; this.pressed = h?.widget ?? null;
                // Every widget under the pointer with a press listener sees the press (the login text field's focus and
                // its cursor placement are separate listeners on stacked widgets).
                this.fireUnder(p.x, p.y, 1400);
            } else {
                this.pointer.down = false;
                this.fireUnder(p.x, p.y, 1401);
                if (h && h.widget === this.pressed) this.loginOperate(h.widget, 1, p.x, p.y);
                this.pressed = null;
            }
        };
        const onMove = handle("move"), onDown = handle("down"), onUp = handle("up"), onLeave = handle("leave");
        const offDrag = this.watchDrag(target);
        target.addEventListener("mousemove", onMove, true);
        target.addEventListener("mousedown", onDown, true);
        target.addEventListener("mouseup", onUp, true);
        target.addEventListener("mouseleave", onLeave, true);
        this.detachInput = () => {
            offDrag();
            target.removeEventListener("mousemove", onMove, true); target.removeEventListener("mousedown", onDown, true);
            target.removeEventListener("mouseup", onUp, true); target.removeEventListener("mouseleave", onLeave, true);
        };
    }
    /** Login layer left-click default operation: runs onOp locally (no game server packets exist on the title/lobby). */
    private loginOperate(w: WidgetInstance, op: number, x: number, y: number) {
        if (w.hostAction) { w.hostAction(); return; }
        if (w.listeners.get(1409)) this.fire(w, 1409, { mouseX: x, mouseY: y, operation: op });
    }

    /** Draws what the original draws above the widget tree: dragged item, mouse-over text, open menu. */
    private drawOverlay(ctx: CanvasRenderingContext2D) {
        const font = this.painter.fonts.get(MENU_FONT);
        const d = this.input.drag;
        if (d?.active && d.source.itemId >= 0) {
            const icon = this.icons.icon(d.source.itemId, d.source.itemCount, d.source.itemCountMode);
            if (icon) { ctx.imageSmoothingEnabled = false; ctx.drawImage(icon, d.x + ((d.w - icon.width) >> 1), d.y + ((d.h - icon.height) >> 1)); }
        }
        if (!font) return;
        const draw = (c: CanvasRenderingContext2D, f: any, t: string, x: number, b: number, st: any) => this.painter.drawLine(c, f, t, x, b, st);
        if (this.menu.open) { (this.menuSkin as { values: readonly number[] }).values = this.skinValues(); this.menu.draw(ctx, font, draw, this.input.pointer.x, this.input.pointer.y, this.menuSkin); }
        else if (this.hoverText) {
            const vp = this.viewport ?? { x: 4, y: 4, width: 0, height: 0 };
            // R34: white text over a black shadow, both at alpha 192 + (random & 31), reseeded every 1000 cycles (20 s).
            ctx.save(); ctx.globalAlpha = (192 + hoverJitter(Math.floor(performance.now() / 20000))) / 255;
            draw(ctx, font, this.hoverText, vp.x + 4, vp.y + 16, { c: 0xffffff, shadow: 0, base: 0xffffff });
            ctx.restore();
        }
    }

    dispose() {
        cancelAnimationFrame(this.raf); clearInterval(this.tickTimer); clearInterval(this.inputTimer); this.unsubscribe?.(); this.detachInput?.();
        this.runtime.close();
    }
}

/** Deterministic 0..31 jitter standing in for java.util.Random(seed).nextInt() & 31 (R34; the exact stream is unverified). */
function hoverJitter(epoch: number): number {
    let h = (epoch * 0x9e3779b1) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13;
    return h & 31;
}
