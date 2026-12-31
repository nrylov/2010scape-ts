/*
 * Host of the original 623 login experience inside the tsps browser client: interface 744 (loginscreen) and 906
 * (lobbyscreen) from the cache, executed by the native clientscript runtime on its own canvas above the 3D
 * scene; the scene behind them is the world renderer driven by the scripts' camera commands (the same
 * mechanism the original uses: the title screen is a map region seen through `cam_moveto`/`cam_lookat`/splines).
 * Network transport stays the tsps WebSocket protocol; the lobby step sits between "login accepted" and the
 * world handshake, as in the original. AGPL-3.0-only.
 */
import { computeLayout, initialMode, isLayoutFill, type DisplayMode, type FrameLayout } from "../layout/display.ts";
import { enterFullscreen, inFullscreenMode, leaveFullscreen } from "../layout/fullscreen.ts";
import { clientPrefs, SCREEN_SIZE_KEY } from "../ui/prefs.ts";
import { Rs623Ui } from "../ui/Rs623Ui";
import type { ScriptCache } from "../ui/script";
import { rs623Bus } from "../ui/bus";
import { Reader } from "../ui/binary";
import { CutsceneCamera } from "./cutsceneCamera";
import type { WidgetInstance } from "../ui/state";
import { LoginCommands } from "./loginCommands";
import { RememberPanel } from "./rememberPanel";
import { GameStateId, LoginSession, ResponseCode, type LobbyDetails, type LoginHostEvent } from "./session";
import { VK_TO_RS } from "./keyTable";

/** Pseudo-opcode of the lobby details packet server623 sends on the rs623 channel right after a login. */
export const LOBBY_DETAILS_OPCODE = 255;
const LOGIN_INTERFACE = 744;
const LOBBY_INTERFACE = 906;
/** No answer from the server within this time: the original reports "connection timed out" (code -5 path). */
const LOGIN_TIMEOUT_MS = 15000;

/** Browser KeyboardEvent.keyCode -> Java VK code where they differ. */
function browserToVk(e: KeyboardEvent): number {
    switch (e.keyCode) {
        case 13: return 10;     // Enter
        case 46: return 127;    // Delete
        case 45: return 155;    // Insert
        case 91: case 93: return 0; // Meta
        default: return e.keyCode;
    }
}

export class Login623 {
    readonly session = new LoginSession();
    readonly camera = new CutsceneCamera();
    readonly ui: Rs623Ui;
    /** "Stay logged in" row of the login box. */
    readonly remember: RememberPanel;
    private readonly commands: LoginCommands;
    private readonly onKeyDown = (e: KeyboardEvent) => this.keyDown(e);
    private readonly onKeyPress = (e: KeyboardEvent) => this.keyPress(e);
    private timer = 0;
    /** Stage size from a ResizeObserver: reading clientWidth/Height in the 20 ms timer would force a layout whenever styles are dirty. */
    private size = { w: 1, h: 1 };
    /** Display mode (aba.f(3)) shared with the world: 1 fixed, 2 resizable; the stored screen-size pref (5308) or ?mode=. */
    mode: DisplayMode = initialMode(clientPrefs.get(SCREEN_SIZE_KEY));
    frame?: FrameLayout;
    private frameKey = "";
    /** The host mirrors the frame rectangle onto the 3D title scene. */
    onLayout?: (f: FrameLayout) => void;
    private lastCycleAt = 0;
    /** Called when the player presses Log In; milestone 3 wires the real RSA/ISAAC login here. */
    onLoginRequest?: (username: string, password: string, type: "lobby" | "world") => void;
    /** The "Create Account" form asks the server; resolves with its status byte. */
    onAccountRequest?: (request: Extract<LoginHostEvent, { kind: "checkName" | "createAccount" }>) => Promise<number>;
    private accountRequest = 0;
    /** "Click here to play" (5612) in the lobby: the host opens the world login with the lobby's credentials. */
    onEnterWorld?: () => void;
    /** 5616: leave the lobby back to the login screen (client `ffa.a(false)`). */
    onLeaveLobby?: () => void;

    /** `directLogin`: the title logs straight into a world (5600) instead of through the lobby (5615); tests and ?directlogin=1. */
    constructor(cache: ScriptCache, private readonly stage: HTMLElement, readonly directLogin = false) {
        this.ui = new Rs623Ui(cache, () => undefined, undefined, {}, { gamePackets: false, directLogin, worldId: () => this.session.selectedWorld?.id ?? this.session.lobby.worldId });
        this.remember = new RememberPanel(this.ui);
        this.commands = new LoginCommands({
            session: this.session,
            camera: this.camera,
            openSub: (parent, group, type) => this.ui.runtime.openSubInline(parent, group, type),
            closeSub: (parent) => this.ui.runtime.closeSubInline(parent),
            fullscreen: {
                enter: () => { if (!enterFullscreen(() => this.leaveFullscreenMode())) return false; this.setMode(3); return true; },
                leave: () => this.leaveFullscreenMode(),
            },
        });
        this.ui.extensions.push((op, sec, st) => this.commands.execute(op, sec, st));
        Object.assign(this.ui.canvas.style, { position: "absolute", left: "0px", top: "0px", width: "100%", height: "100%", imageRendering: "auto" });
        this.session.onDisplayMode = (m) => this.setMode(m);
        document.addEventListener("fullscreenchange", this.onFullscreen);
        // varc 1240 = 3: graphics options already configured, so the title skips the "options changed" prompt.
        this.ui.runtime.varcs.set(1240, 3);
        this.session.onEvent = (e) => this.onSessionEvent(e);
        // 744:4 (sprite 1407) is the static 2D backdrop: drawn first with the login box; the 3D scene (animated background on)
        // replaces it with a cross-fade once loaded (see backdropAlpha).
        this.restoreBackgroundMode();
        this.stage.appendChild(this.ui.canvas);
        this.ui.attachInput(this.stage);
        window.addEventListener("keydown", this.onKeyDown, true);
        window.addEventListener("keypress", this.onKeyPress, true);
        const measure = () => { this.size = { w: Math.max(1, this.stage.clientWidth), h: Math.max(1, this.stage.clientHeight) }; };
        measure(); new ResizeObserver(measure).observe(this.stage);
        this.timer = window.setInterval(() => this.update(), 20);
    }

    private screenPref(): DisplayMode { return clientPrefs.get(SCREEN_SIZE_KEY) === 2 ? 2 : 1; }
    private leaveFullscreenMode() { if (this.mode === 3) this.setMode(this.screenPref()); }
    /** Escape or the browser ended fullscreen: back to the preferred mode. */
    private readonly onFullscreen = () => { if (!document.fullscreenElement) this.leaveFullscreenMode(); };
    /** Applies the persisted mode to the session prefs (call after the stored prefs were loaded) and re-lays-out. Fullscreen (3) is never stored. */
    syncMode(m: DisplayMode = initialMode(clientPrefs.get(SCREEN_SIZE_KEY))) {
        if (this.mode === 3 && m !== 3) leaveFullscreen();
        this.mode = m; this.ui.displayMode = m;
        if (m !== 3) { this.session.setPref(SCREEN_SIZE_KEY, m); clientPrefs.set(SCREEN_SIZE_KEY, m); }
        this.frameKey = "";
    }
    /** Title/lobby display option: switch live and remember it (the world opens in the same mode). */
    setMode(m: DisplayMode) { if (m === this.mode) return; this.syncMode(m); this.applyLayout(); }
    private applyLayout() {
        const dpr = window.devicePixelRatio || 1, key = `${this.mode}:${this.size.w}x${this.size.h}@${dpr}`;
        if (key === this.frameKey) return;
        this.frameKey = key;
        const f = this.frame = computeLayout(this.mode, this.size.w, this.size.h, dpr, isLayoutFill() ? 'classic' : false);
        this.ui.displayMode = this.mode;
        this.ui.setLogicalSize(f.logicalWidth, f.logicalHeight);
        const c = this.ui.canvas.style;
        c.left = `${f.left}px`; c.top = `${f.top}px`; c.width = `${f.logicalWidth * f.scale}px`; c.height = `${f.logicalHeight * f.scale}px`;
        c.imageRendering = f.crisp ? "pixelated" : "auto";
        this.onLayout?.(f);
    }

    private static readonly BG_KEY = "rs623-login-static-bg";
    private bgSaved = -1;
    /** varc 986: 1 = static 2D login background ("Animated background" unchecked in the options); persisted per browser. */
    private restoreBackgroundMode() {
        try { const v = Number(localStorage.getItem(Login623.BG_KEY)); if (v === 1) this.ui.runtime.varcs.set(986, 1); this.bgSaved = v === 1 ? 1 : 0; } catch { this.bgSaved = 0; }
    }
    private saveBackgroundMode() {
        const v = this.ui.runtime.varcs.get(986) === 1 ? 1 : 0;
        if (v === this.bgSaved) return;
        this.bgSaved = v;
        try { localStorage.setItem(Login623.BG_KEY, String(v)); } catch { /* storage unavailable */ }
        try { this.onBackgroundModeChange?.(v !== 1); } catch (e) { console.warn('[login] background mode change failed', e); }
    }
    async start() {
        this.session.setState(GameStateId.Login);
        this.session.lobbyResponse = this.session.worldResponse = ResponseCode.Pending;
        this.installBackdropPolicy();
        await this.openLoginInterface();
    }

    /** Opens 744. A failing onLoad/clientscript must never leave the title without its login box: the error is logged and
     *  whatever the interface built stays up (the runtime keeps the widgets it created). */
    private async openLoginInterface() {
        try { await this.ui.runtime.openTopInline(LOGIN_INTERFACE); }
        catch (e) { console.warn('[login] interface 744 onLoad failed; keeping the login screen', e); }
        this.ui.repaint();
    }

    /** "Animated background" option (varc 986 != 1). */
    get animatedBackground() { return this.ui.runtime.varcs.get(986) !== 1; }
    /** The host reports whether the 3D title scene is loaded and visible behind the interface. */
    setSceneReady(ready: boolean, immediate = false) {
        if (ready === this.sceneReadyAt > 0) return;
        // immediate: the scene was loaded under the boot loading screen, so the picture is already fully replaced (no cross-fade)
        this.sceneReadyAt = ready ? performance.now() - (immediate ? Login623.CROSS_FADE_MS : 0) : 0;
        this.ui.repaint();
    }
    /** Called whenever the "Animated background" option changes (and once at start): the host loads or drops the 3D scene. */
    onBackgroundModeChange?: (animated: boolean) => void;
    private sceneReadyAt = 0;
    private static readonly CROSS_FADE_MS = 600;

    /** Boot order of the regular client: the static 2D picture (sprite 1407, 744:4) and the login box first; the 3D title scene
     *  replaces the picture only once it is loaded and only with "Animated background" on (cross-fade). Applied around each paint
     *  only, so the cache scripts keep reading and writing their own transparency/hidden values (their sequence gates the camera
     *  scenes); without a ready scene the picture is always drawn opaque, so a failed or slow scene never leaves an empty title. */
    private backdropAlpha(): number {
        // Not policed outside the title: the lobby scripts (906) show the picture over their fade-through-black camera cut and fade it
        // out themselves ~65 cycles after the lobby opens; that is the cache's own transition, not a load artefact.
        if (this.session.state !== GameStateId.Login) return -1;
        if (!this.animatedBackground || !this.sceneReadyAt) return 0;
        const p = (performance.now() - this.sceneReadyAt) / Login623.CROSS_FADE_MS;
        if (p < 1) this.ui.repaint();
        return Math.min(255, Math.max(0, Math.round(p * 255)));
    }
    private backdrop?: WidgetInstance;
    private findBackdrop() {
        if (this.backdrop?.alive) return this.backdrop;
        this.backdrop = undefined;
        const walk = (w: WidgetInstance): WidgetInstance | undefined => { if (w.sprite === 1407) return w; for (const c of w.children) { const f = c && walk(c); if (f) return f; } };
        for (const root of this.ui.runtime.state.all()) { const bg = walk(root); if (bg) return (this.backdrop = bg); }
        return undefined;
    }
    private installBackdropPolicy() {
        const painter = this.ui.painter as any;
        if (painter.__loginBackdrop) return;
        const paint = painter.paint.bind(painter);
        painter.__loginBackdrop = true;
        painter.paint = (...args: unknown[]) => {
            let bg: WidgetInstance | undefined;
            try { bg = this.findBackdrop(); } catch { bg = undefined; }
            // Only the title (state Login) is policed (backdropAlpha); the lobby/world keep the cache scripts' own values for the widget.
            const a = bg ? this.backdropAlpha() : -1;
            if (!bg || a < 0) return paint(...args);
            const t = bg.transparency, h = bg.hidden;
            bg.transparency = a; bg.hidden = a >= 255 ? h : false;
            try { return paint(...args); } finally { bg.transparency = t; bg.hidden = h; }
        };
    }
    /** For tests: what the painter currently draws for the static picture. */
    backdropInfo() {
        const bg = this.findBackdrop(), a = bg ? this.backdropAlpha() : -1;
        // drawn: what the painter draws right now (the policy's value on the title, the scripts' own hidden/transparency elsewhere).
        const drawn = !!bg && (a >= 0 ? a < 255 : !bg.hidden && bg.transparency < 255);
        return { found: !!bg, drawn, state: this.session.state, transparency: bg ? (a >= 0 ? a : bg.transparency) : -1, animated: this.animatedBackground, sceneReady: this.sceneReadyAt > 0 }; }

    private onSessionEvent(e: LoginHostEvent) {
        switch (e.kind) {
            case "login": this.onLoginRequest?.(e.username, e.password, e.type); break;
            case "checkName": case "createAccount": {
                const request = ++this.accountRequest;
                void this.onAccountRequest?.(e).then((code) => { if (request === this.accountRequest) this.session.enterResponse = code; });
                break;
            }
            case "enterWorld": this.onEnterWorld?.(); break;
            case "toLoginScreen": this.onLeaveLobby?.(); break;
        }
    }

    /** Lobby login accepted (client state 7): publish the lobby details and switch the top interface to the lobby screen (906). */
    async showLobby(details: LobbyDetails) {
        this.syncMode(inFullscreenMode() ? 3 : this.screenPref());
        this.session.lobby = details;
        this.session.receiveResponse(ResponseCode.Success);
        this.session.setState(GameStateId.Lobby);
        this.camera.reset();
        await this.ui.runtime.openTopInline(LOBBY_INTERFACE);
    }

    /** Back to the title screen (client state 3) after a logout, a refused login or a lost session. */
    async showLogin(error?: { code: number; extra?: number }) {
        const s = this.session;
        this.syncMode(inFullscreenMode() ? 3 : this.screenPref());
        s.busy = false; s.lobbyResponse = s.worldResponse = s.enterResponse = ResponseCode.Pending;
        s.selectedWorld = null; s.requestWorldList = undefined;
        if (error) { s.attemptType = this.directLogin ? 2 : 1; s.receiveResponse(error.code, error.extra ?? 0); }
        s.setState(GameStateId.Login);
        this.camera.reset();
        this.setVisible(true);
        await this.openLoginInterface();
    }

    /** The saved login of `username` was refused: the title screen asks for the password instead of showing a refused one. */
    async showSavedLoginExpired(username: string) {
        const s = this.session;
        if (s.state === GameStateId.Lobby || s.state === GameStateId.InGame || s.state === GameStateId.LobbyToWorld) await this.showLogin();
        s.busy = false; s.lobbyResponse = s.worldResponse = ResponseCode.Pending;
        s.setState(GameStateId.Login);
        await this.remember.showExpired(username);
    }

    private update() {
        this.saveBackgroundMode();
        this.applyLayout();
        if (this.session.state === GameStateId.Login) this.remember.sync();
        const now = performance.now();
        if (!this.lastCycleAt) this.lastCycleAt = now;
        let cycles = Math.min(5, Math.floor((now - this.lastCycleAt) / 20));
        this.lastCycleAt += cycles * 20 || 0;
        if (now - this.lastCycleAt > 200) this.lastCycleAt = now;
        while (cycles-- > 0) { this.camera.cycle(); if (this.camera.takeSplineFinished()) this.fireCamFinished(); }
    }

    /** Client `pw.p`: the camera spline reached its end, so every widget with an onCamFinished listener (1426) runs it
     *  (the title script uses it to start the next camera scene, which is what keeps the title scene cycling). */
    private fireCamFinished() {
        const walk = (w: WidgetInstance, out: WidgetInstance[]) => { out.push(w); for (const c of w.children) if (c) walk(c, out); return out; };
        const rt = this.ui.runtime;
        for (const root of rt.state.all()) for (const w of walk(root, [])) if (w.alive && w.listeners.get(1426)) void rt.event(w, 1426).catch(() => {});
    }

    private keyDown(e: KeyboardEvent) {
        if (e.ctrlKey || e.metaKey || e.altKey && e.key.length !== 1) return;
        const rs = (VK_TO_RS[browserToVk(e)] ?? 0) & 0x7f;
        if (e.key === "Backspace") this.remember.beforeEdit();
        if (rs) {
            void this.ui.runtime.keyEvent(rs, 0);
            if (e.key === "Tab" || e.key === "Backspace" || e.key === "Enter" || e.key === " " || e.key.startsWith("Arrow")) e.preventDefault();
        }
    }

    private keyPress(e: KeyboardEvent) {
        if (e.ctrlKey || e.metaKey) return;
        const ch = e.key.length === 1 ? e.key.charCodeAt(0) : 0;
        if (ch) { this.remember.beforeEdit(); void this.ui.runtime.keyEvent(0, ch); e.preventDefault(); }
    }

    /** Show or hide the login screens (hidden while in the world). Key capture stops while hidden. */
    setVisible(visible: boolean) {
        this.ui.canvas.style.display = visible ? "" : "none";
        this.ui.setPaused(!visible);
        if (visible) { window.addEventListener("keydown", this.onKeyDown, true); window.addEventListener("keypress", this.onKeyPress, true); }
        else { window.removeEventListener("keydown", this.onKeyDown, true); window.removeEventListener("keypress", this.onKeyPress, true); }
    }

    dispose() {
        window.clearInterval(this.timer);
        document.removeEventListener("fullscreenchange", this.onFullscreen);
        window.removeEventListener("keydown", this.onKeyDown, true);
        window.removeEventListener("keypress", this.onKeyPress, true);
        this.ui.dispose();
    }
}
