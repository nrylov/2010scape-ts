/*
 * ClientScript commands of the original login / lobby screens (interfaces 744 and 906): client-state reads,
 * the login/enter-world requests, the scripted camera and the first-run preference getters/setters. Stack
 * layouts and semantics come from the decompiled 623 client (ot.java, the 5xxx/6xxx families); where a command
 * only configures hardware this client fixes itself (display modes, GPU benchmark, particle/AA settings) it
 * answers with the value of a capable machine and is listed in docs/login-623.md. AGPL-3.0-only.
 */
import type { ScriptStacks } from "../ui/vm";
import type { LoginSession } from "./session";
import { GameStateId, ResponseCode } from "./session";
import type { CutsceneCamera } from "./cutsceneCamera";
import type { WorldEntry } from "../lobby/worldList";
import { fullscreenCommand, type FullscreenHost } from "../layout/fullscreen";
import { openWebsite } from "../ui/website";

export interface LoginCommandHost {
    session: LoginSession;
    camera: CutsceneCamera;
    /** 3111 / 3112: open or close an interface inline (no queue re-entry; runs inside the script). */
    openSub(parent: number, group: number, type: number): Promise<void>;
    closeSub(parent: number): Promise<void>;
    /** Bumped for diagnostics. */
    note?(opcode: number): void;
    trace?: boolean;
    /** 5300 / 5301: display mode 3. */
    fullscreen: FullscreenHost;
}

/** Commands that read no operands and push a constant when this client has no matching hardware/state. */
const CONSTANT_GETTERS: Record<number, number> = {
    3338: 100,  // GPU benchmark time in ms (cu.b): above 400 the scripts fall back to a static background
    3341: 0,    // applet parameter "frombilling"
    6205: 0,
    6300: 0,
    6405: 0, 6406: 0,
    6601: 0,
    7008: 4,
};

export class LoginCommands {
    constructor(private readonly host: LoginCommandHost) {}

    private get s() { return this.host.session; }

    /** Returns true when the opcode belongs to this module. Throws for malformed use, like the original. */
    async execute(opcode: number, secondary: boolean, st: ScriptStacks): Promise<boolean> {
        const I = (v: number) => st.pushInt(v), S = (v: string) => st.pushString(v);
        const pi = () => st.popInt(), ps = () => st.popString() ?? "";
        const s = this.s;
        if (fullscreenCommand(opcode, st, this.host.fullscreen)) return true;
        const inLoginScreen = () => s.state === GameStateId.Login && !s.busy;
        switch (opcode) {
            // ---- login / lobby / world requests ----
            case 5020: S(s.username); return true;
            case 5600: { // login(world): username, password, source
                pi(); const password = ps(), username = ps();
                if (!inLoginScreen()) return true;
                s.username = username; s.password = password; s.attemptType = 2; s.busy = true; s.worldResponse = ResponseCode.InProgress;
                s.setState(GameStateId.LoggingInWorld);
                s.onEvent?.({ kind: "login", username, password, type: "world" });
                return true;
            }
            case 5615: { // login(lobby): username, password
                const password = ps(), username = ps();
                if (!inLoginScreen()) return true;
                s.username = username; s.password = password; s.attemptType = 1; s.busy = true; s.lobbyResponse = ResponseCode.InProgress;
                s.setState(GameStateId.LoggingInLobby);
                s.onEvent?.({ kind: "login", username, password, type: "lobby" });
                return true;
            }
            case 5612: { // enter the world from the lobby
                pi();
                if (s.state !== GameStateId.Lobby || s.busy) return true;
                // The world login's progress is read back through 5613 (`dm.d`), like a title-screen world login.
                s.attemptType = 2; s.busy = true; s.worldResponse = ResponseCode.InProgress;
                s.setState(GameStateId.LobbyToWorld);
                s.onEvent?.({ kind: "enterWorld" });
                return true;
            }
            case 5616: s.onEvent?.({ kind: "toLoginScreen" }); return true;
            case 5602: if (!s.busy) { s.lobbyResponse = ResponseCode.Pending; s.worldResponse = ResponseCode.Pending; } return true;
            case 5606: if (!s.busy) s.enterResponse = ResponseCode.Pending; return true;
            case 5607: case 5613: I(s.worldResponse); return true;
            case 5617: I(s.lobbyResponse); return true;
            case 5609: I(s.enterResponse); return true;
            case 5608: I(s.retrySeconds); return true;
            case 5611: I(s.extraResponse); return true;
            case 5610: for (let i = 0; i < 5; i++) S(""); return true;
            case 5623: I(0); return true; // no Jagex-account session key
            case 5624: I(Number(s.userFlow >> 32n)); I(Number(s.userFlow & 65535n)); return true;
            case 5620: I(0); return true;
            case 5601: case 5622: case 5429: case 5430: case 5431: return true;
            // Account creation: scripts 2284 / 3220 wait while 5609 reads -3, then act on the server's status.
            case 5604: {
                const name = ps();
                if (!inLoginScreen()) return true;
                s.enterResponse = ResponseCode.InProgress; s.onEvent?.({ kind: "checkName", name });
                return true;
            }
            case 5605: case 5621: {
                const password = ps(), name = ps();
                if (!inLoginScreen()) return true;
                s.enterResponse = ResponseCode.InProgress; s.onEvent?.({ kind: "createAccount", name, password });
                return true;
            }
            case 5618: case 5619: pi(); return true;
            case 5411: return true; // exit applet: nothing to exit in a browser tab

            // ---- display / cursor settings the browser build fixes itself ----
            case 5307: { const m = pi(); if (m === 1 || m === 2) s.onDisplayMode?.(m); return true; }
            case 5309: { const m = pi(); if (m === 1 || m === 2) s.setPref(5308, m); return true; }
            case 5308: I(s.pref(5308)); return true;
            case 5426: pi(); pi(); return true;
            case 5427: pi(); pi(); return true;

            // ---- scripted camera ----
            case 5500: { const rate2 = pi(), rate = pi(), height = pi(), coord = pi(); this.host.camera.moveTo(coord, height, rate, rate2); return true; }
            case 5501: { const rate2 = pi(), rate = pi(), height = pi(), coord = pi(); this.host.camera.lookAt(coord, height, rate, rate2); return true; }
            case 5502: {
                const lookSegment = pi(), lookSpline = pi(), speedMax = pi(), speedMin = pi(), posSegment = pi(), posSpline = pi();
                this.host.camera.startSpline(posSpline, posSegment, speedMin, speedMax, lookSpline, lookSegment);
                return true;
            }
            case 5503: this.host.camera.reset(); return true;
            case 5405: { const points = pi(), index = pi(); this.host.camera.allocSpline(index, points); return true; }
            case 5406: {
                const roll = pi(), endHeight = pi(), endCoord = pi(), startHeight = pi(), startCoord = pi(), at = pi(), index = pi();
                this.host.camera.setSplinePoint(index, at, startCoord, startHeight, endCoord, endHeight, roll); return true;
            }
            case 5407: I(this.host.camera.splineSegments(pi())); return true;

            // ---- printable character test (client eca.a): used by the login field key handlers ----
            case 4113: {
                const c = pi();
                const ok = (c >= 32 && c <= 126) || (c >= 0xa0 && c <= 0xff) || c === 0x20ac || c === 0x152 || c === 0x2014 || c === 0x153 || c === 0x178;
                I(ok ? 1 : 0); return true;
            }

            // ---- client-side interface open/close (3111/3112) ----
            case 3111: { const group = pi(), parent = pi(); if (this.host.trace) console.log('3111 open', parent >>> 16, parent & 65535, '->', group); await this.host.openSub(parent, group, 3); return true; }
            case 3112: { const parent = pi(); if (this.host.trace) console.log('3112 close', parent >>> 16, parent & 65535); await this.host.closeSub(parent); return true; }
            // lt.t, members account: set by the member-days field of the lobby block (wa.a: kq.C > 0); before a login by the page (sitesettings_member)
            case 3325: I(s.state === GameStateId.Lobby || s.state === GameStateId.LobbyToWorld ? Number(s.lobby.memberDays > 0) : 1); return true;
            case 5421: { const path = ps(); pi(); this.host.fullscreen.leave(); openWebsite(path); return true; } // the original leaves fullscreen for the browser window
            case 3113: ps(); return true; // open URL: not followed from the login screen
            case 3114: pi(); pi(); ps(); return true;
            case 3115: for (let i = 0; i < 11; i++) pi(); return true; // display mode request

            // ---- lobby details (6901-6912): the fields of the lobby login block, in wire order ----
            case 6901: I(s.lobby.memberDays); return true;
            case 6902: I(s.lobby.recoveryQuestionDays); return true;
            case 6903: I(s.lobby.unreadMessages); return true;
            case 6904: I(s.lobby.lastLoginDays); return true;
            case 6905: S(this.formatAddress(s.lobby.lastLoginAddress)); return true;
            case 6906: case 6907: case 6908: case 6909: case 6910: case 6911: case 6912: I(s.lobby.extra[opcode] ?? 0); return true;
            case 6300: I(Math.floor(Date.now() / 60000)); return true;
            case 6301: I(Math.floor(Date.now() / 86400000) - 11745); return true;
            case 6302: {
                const year = pi(), month = pi(), day = pi();
                I(Math.floor(Date.UTC(year, month, day) / 86400000) - 11745); return true;
            }
            case 6303: I(new Date().getUTCFullYear()); return true;
            case 6304: { const y = pi(); I(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 1 : 0); return true; }

            // ---- world list (lobby world switcher): classes `io`/`ac.g`, packet 76 ----
            case 6500: { // 1 = nothing to wait for, 0 = a request is outstanding
                const w = s.worlds;
                if (s.state !== GameStateId.Lobby || s.busy || !s.requestWorldList) { I(1); return true; }
                if (w.pending) { I(0); return true; }
                if (w.refreshedAt > Date.now() - 1000) { I(1); return true; }
                s.requestWorldList(); I(0); return true;
            }
            case 6501: s.worldCursor = 0; this.pushWorld(st, s.worlds.worlds[s.worldCursor++], false); return true;
            case 6502: this.pushWorld(st, s.worlds.worlds[s.worldCursor++], false); return true;
            case 6503: { // switch to a world: id, host -> success
                const host = ps(), id = pi();
                if (s.state !== GameStateId.Lobby || s.busy) { I(0); return true; }
                s.selectedWorld = { id, host }; I(1); return true;
            }
            case 6504: s.setPrefBySetter(6504, pi()); return true;
            case 6505: I(s.pref(6505)); return true;
            case 6506: this.pushWorld(st, s.worlds.byId(pi()), true); return true;
            case 6507: pi(); pi(); pi(); pi(); return true; // sort order: the list keeps its server (id) order
            case 6508: return true; // ping refresh: no per-world ping is measured through the relay
            case 6509: pi(); return true;
            case 6510: { const w = s.selectedWorld ? s.worlds.byId(s.selectedWorld.id) : undefined; I(w?.flags ?? 0); return true; } // `da.c`: flags of the world chosen with 6503 (0 until one is)
        }
        if (opcode in CONSTANT_GETTERS) { I(CONSTANT_GETTERS[opcode]); return true; }
        // preference setters (6001-6039): one int in
        if (opcode >= 6001 && opcode <= 6039 && opcode !== 6026) {
            // Exactly one pop: a setter the session does not model (display mode, AA, particles) is consumed with its value.
            // (Popping again after a refused setter underflowed the stack and aborted the first-run graphics script 2710.)
            s.setPrefBySetter(opcode, pi()); return true;
        }
        // preference getters (6101-6145)
        if (opcode >= 6101 && opcode <= 6145) { I(s.pref(opcode)); return true; }
        if (opcode >= 7000 && opcode <= 7008) {
            if (opcode === 7000) { I(1); I(0); return true; }
            if (opcode === 7007) { I(0); return true; }
            if (opcode === 7008) { I(4); return true; }
            return true;
        }
        void secondary;
        return false;
    }

    /** Fields of 6501/6502 (leading id, -1 past the end) and 6506 (no leading id): `io` o, c, n, country a/e, i, m, t. */
    private pushWorld(st: ScriptStacks, w: WorldEntry | undefined, byId: boolean) {
        if (!byId) st.pushInt(w ? w.id : -1);
        if (byId) st.pushInt(w ? w.flags : -1);
        else st.pushInt(w ? w.flags : 0);
        if (!w) { st.pushString(""); st.pushInt(0); st.pushString(""); st.pushInt(0); st.pushInt(0); st.pushString(""); return; }
        const country = this.s.worlds.country(w.country);
        st.pushString(w.activity); st.pushInt(country.flag); st.pushString(country.name); st.pushInt(w.players); st.pushInt(w.ping); st.pushString(w.host);
    }

    private formatAddress(a: number): string {
        return `${a >>> 24 & 255}.${a >>> 16 & 255}.${a >>> 8 & 255}.${a & 255}`;
    }
}
