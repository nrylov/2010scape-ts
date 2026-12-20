/*
 * Host of the original 623 login experience inside the tsps browser client: interface 744 (loginscreen) and 906
 * (lobbyscreen) from the cache, executed by the native clientscript runtime on its own canvas above the 3D
 * scene; the scene behind them is the world renderer driven by the scripts' camera commands (the same
 * mechanism the original uses: the title screen is a map region seen through `cam_moveto`/`cam_lookat`/splines).
 * Network transport stays the tsps WebSocket protocol; the lobby step sits between "login accepted" and the
 * world handshake, as in the original. AGPL-3.0-only.
 */
import { Rs623Ui } from "../ui/Rs623Ui";
import type { ScriptCache } from "../ui/script";
import { rs623Bus } from "../ui/bus";
import { Reader } from "../ui/binary";
import { CutsceneCamera } from "./cutsceneCamera";
import type { WidgetInstance } from "../ui/state";
import { LoginCommands } from "./loginCommands";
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
    private readonly commands: LoginCommands;
    private readonly onKeyDown = (e: KeyboardEvent) => this.keyDown(e);
    private readonly onKeyPress = (e: KeyboardEvent) => this.keyPress(e);
    private timer = 0;
    /** Stage size from a ResizeObserver: reading clientWidth/Height in the 20 ms timer would force a layout whenever styles are dirty. */
    private size = { w: 1, h: 1 };
    private lastCycleAt = 0;
    /** Called when the player presses Log In; milestone 3 wires the real RSA/ISAAC login here. */
    onLoginRequest?: (username: string, password: string, type: "lobby" | "world") => void;
    /** "Click here to play" (5612) in the lobby: the host opens the world login with the lobby's credentials. */
    onEnterWorld?: () => void;
    /** 5616: leave the lobby back to the login screen (client `ffa.a(false)`). */
    onLeaveLobby?: () => void;

    /** `directLogin`: the title logs straight into a world (5600) instead of through the lobby (5615); tests and ?directlogin=1. */
    constructor(cache: ScriptCache, private readonly stage: HTMLElement, readonly directLogin = false) {
        this.ui = new Rs623Ui(cache, () => undefined, undefined, {}, { gamePackets: false, directLogin, worldId: () => this.session.selectedWorld?.id ?? this.session.lobby.worldId });
        this.commands = new LoginCommands({
            session: this.session,
            camera: this.camera,
            openSub: (parent, group, type) => this.ui.runtime.openSubInline(parent, group, type),
            closeSub: (parent) => this.ui.runtime.closeSubInline(parent),
        });
        this.ui.extensions.push((op, sec, st) => this.commands.execute(op, sec, st));
        Object.assign(this.ui.canvas.style, { left: "0px", top: "0px", width: "100%", height: "100%", imageRendering: "auto" });
        // varc 1240 = 3: graphics options already configured, so the title skips the "options changed" prompt.
        this.ui.runtime.varcs.set(1240, 3);
        this.session.onEvent = (e) => this.onSessionEvent(e);
        // 744:4 (sprite 1407) is the static 2D backdrop; the cache scripts show it only when the "Animated background"
        // option is off (varc 986 = 1) and hide it (transparent) otherwise, so it is never forced. Until the 3D title scene is
        // ready the UI stays invisible (the stage colour shows) and fades in, like the original's loading-to-title hand-over.
        this.restoreBackgroundMode();
        this.ui.canvas.style.opacity = "0";
        this.stage.appendChild(this.ui.canvas);
        this.ui.attachInput(this.stage);
        window.addEventListener("keydown", this.onKeyDown, true);
        window.addEventListener("keypress", this.onKeyPress, true);
        const measure = () => { this.size = { w: Math.max(1, this.stage.clientWidth), h: Math.max(1, this.stage.clientHeight) }; };
        measure(); new ResizeObserver(measure).observe(this.stage);
        this.timer = window.setInterval(() => this.update(), 20);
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
    }
    /** The 3D title scene is up (or failed): reveal the login UI with a short fade. */
    revealUi() {
        const st = this.ui.canvas.style;
        st.transition = "opacity 250ms linear"; st.opacity = "1";
    }

    async start() {
        this.session.setState(GameStateId.Login);
        this.session.lobbyResponse = this.session.worldResponse = ResponseCode.Pending;
        await this.ui.runtime.openTopInline(LOGIN_INTERFACE);
    }

    private onSessionEvent(e: LoginHostEvent) {
        switch (e.kind) {
            case "login": this.onLoginRequest?.(e.username, e.password, e.type); break;
            case "enterWorld": this.onEnterWorld?.(); break;
            case "toLoginScreen": this.onLeaveLobby?.(); break;
        }
    }

    /** Lobby login accepted (client state 7): publish the lobby details and switch the top interface to the lobby screen (906). */
    async showLobby(details: LobbyDetails) {
        this.session.lobby = details;
        this.session.receiveResponse(ResponseCode.Success);
        this.session.setState(GameStateId.Lobby);
        this.camera.reset();
        await this.ui.runtime.openTopInline(LOBBY_INTERFACE);
    }

    /** Back to the title screen (client state 3) after a logout, a refused login or a lost session. */
    async showLogin(error?: { code: number; extra?: number }) {
        const s = this.session;
        s.busy = false; s.lobbyResponse = s.worldResponse = s.enterResponse = ResponseCode.Pending;
        s.selectedWorld = null; s.requestWorldList = undefined;
        if (error) { s.attemptType = this.directLogin ? 2 : 1; s.receiveResponse(error.code, error.extra ?? 0); }
        s.setState(GameStateId.Login);
        this.camera.reset();
        this.setVisible(true);
        await this.ui.runtime.openTopInline(LOGIN_INTERFACE);
    }

    private update() {
        this.saveBackgroundMode();
        this.ui.setLogicalSize(this.size.w, this.size.h);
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
        if (rs) {
            void this.ui.runtime.keyEvent(rs, 0);
            if (e.key === "Tab" || e.key === "Backspace" || e.key === "Enter" || e.key === " " || e.key.startsWith("Arrow")) e.preventDefault();
        }
    }

    private keyPress(e: KeyboardEvent) {
        if (e.ctrlKey || e.metaKey) return;
        const ch = e.key.length === 1 ? e.key.charCodeAt(0) : 0;
        if (ch) { void this.ui.runtime.keyEvent(0, ch); e.preventDefault(); }
    }

    /** Show or hide the login screens (hidden while in the world). Key capture stops while hidden. */
    setVisible(visible: boolean) {
        this.ui.canvas.style.display = visible ? "" : "none";
        if (visible) { window.addEventListener("keydown", this.onKeyDown, true); window.addEventListener("keypress", this.onKeyPress, true); }
        else { window.removeEventListener("keydown", this.onKeyDown, true); window.removeEventListener("keypress", this.onKeyPress, true); }
    }

    dispose() {
        window.clearInterval(this.timer);
        window.removeEventListener("keydown", this.onKeyDown, true);
        window.removeEventListener("keypress", this.onKeyPress, true);
        this.ui.dispose();
    }
}
