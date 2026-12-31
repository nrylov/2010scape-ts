/*
 * Client-side state of the original 623 login / lobby flow (what the decompiled client keeps in statics: the
 * game state `hw.M`, the entered credentials `ko.p`/`gt.l`, the login response codes `rb.H` (lobby login) and
 * `dm.d` (world login) and `gfa.f` (lobby -> world), the lobby details of the last lobby login, and the
 * preference object `ig.c`). The clientscripts of the cache interfaces 744 (loginscreen) and 906
 * (lobbyscreen) read and write this through the 3xxx/5xxx/6xxx commands implemented in loginCommands.ts.
 * AGPL-3.0-only.
 */

/** `hw.M`: the game states the login scripts care about. */
export const enum GameStateId {
    /** Title / login screen (interface 744). */
    Login = 3,
    /** Lobby login in progress (type 19). */
    LoggingInLobby = 5,
    /** World login in progress (type 16) straight from the title screen. */
    LoggingInWorld = 6,
    /** The lobby screen (interface 906). */
    Lobby = 7,
    /** World login in progress from the lobby. */
    LobbyToWorld = 9,
    /** In game. */
    InGame = 10,
}

/** Login response codes, as the client's login pump reports them (engine `LoginResponse`). */
export const enum ResponseCode {
    /** Nothing in flight (the value the scripts reset to with 5602 / 5606). */
    Pending = -2,
    /** A login request is in flight: the title scripts show "Logging in..." on the Log In button. */
    InProgress = -3,
    /** The login pump's IOException path (`aca.a(-4)`): connection refused, closed or broken. */
    ConnectionError = -4,
    /** The login pump's cycle limit (`aca.a(-5)`): no reply in time. */
    CouldNotConnect = -5,
    Success = 2,
    InvalidCredentials = 3,
    Disabled = 4,
    AlreadyOnline = 5,
    Updated = 6,
    WorldFull = 7,
    LoginServerOffline = 8,
    LoginLimit = 9,
    BadSession = 10,
    CouldNotComplete = 13,
    Updating = 14,
    AttemptsExceeded = 16,
    /** A free world and a character in a members area; the title and lobby scripts have the text. */
    MembersArea = 17,
    /** "You have only just left another world", not a login limit: `retrySeconds` carries the countdown start (client `aj.j = 60 * (3 + n)`). */
    RetryAfter = 21,
    /** Account locked / disabled with a detail byte in `extraResponse` (`tb.G`). */
    AccountDetail = 29,
}

/** Fields of the lobby login details block (client wa.a, lobby branch) the lobby scripts query (6901-6912). */
export interface LobbyDetails {
    rights: number;
    memberDays: number;
    /** 0 = no recovery-question prompt. */
    recoveryQuestionDays: number;
    unreadMessages: number;
    lastLoginDays: number;
    lastLoginAddress: number;
    displayName: string;
    worldId: number;
    /** Host of the world the lobby suggests (`raa.a.m`). */
    worldHost?: string;
    /** 6906-6912 (u8/u16 fields the lobby scripts read; zero on this server). */
    extra: Record<number, number>;
}

export const DEFAULT_LOBBY: LobbyDetails = {
    rights: 0, memberDays: 0, recoveryQuestionDays: 0, unreadMessages: 0, lastLoginDays: 0, lastLoginAddress: 0x7f000001, displayName: "", worldId: 1, extra: {},
};

import { WorldListState } from "../lobby/worldList";
export type { WorldEntry } from "../lobby/worldList";

export type LoginHostEvent =
    | { kind: "login"; username: string; password: string; type: "lobby" | "world" }
    | { kind: "checkName"; name: string }
    | { kind: "createAccount"; name: string; password: string }
    | { kind: "enterWorld" }
    | { kind: "toLoginScreen" };

/**
 * Preferences of the original client (`ig.c`), keyed by the clientscript getter command (61xx). The matching
 * setter is `setterFor`. Defaults are the first-run values of the client minus the hardware-specific ones: the
 * graphics options are fixed by this client (GPU always on, Low / High detail only).
 */
export const PREF_DEFAULTS: Record<number, number> = {
    5308: 1,   // screen size mode (1 = fixed, 2 = resizable); CS2 getter 5308, not a 61xx preference
    6101: 3,   // brightness level 1..4 (default 3)
    6102: 1, 6103: 1, 6105: 1, 6106: 1, 6107: 0, 6108: 1, 6109: 1, 6110: 1, 6111: 2, 6112: 1, 6114: 1, 6115: 1,
    6116: 2,   // D: anti-aliasing 0 off / 1 2x / 2 4x (this client's High preset is 4x multisampled)
    6117: 1,   // p: toggle
    6118: 127, // G: sound effects volume
    6119: 127, // J: music volume (fp.java default 127)
    6120: 127, // l: area sound volume
    6121: 1, 6123: 2, 6124: 2, 6125: 0, 6126: 1, 6127: 1, 6128: 1, 6129: 1, 6130: 1, 6131: 2, 6132: 2, 6133: 0, 6134: 1,
    6135: 2, 6136: 1, 6137: 1, 6138: 1, 6139: 2, 6140: 0, 6141: 2,
    6142: 127, // bb: voice volume
    6143: 127, // N: login-screen music volume (fp.java default 127)
    6144: 0,   // sw.H: the previous run did not exit cleanly (shows the graphics-problem dialog)
    6145: 0,
    6505: 0,   // ig.c.T: world list sort/filter preference
};

/** Setter command -> the getter command that reads the same preference. */
const SETTER_TO_GETTER: Record<number, number> = {
    6001: 6101, 6017: 6117, 6018: 6118, 6019: 6119, 6020: 6120, 6021: 6121, 6023: 6123, 6024: 6124, 6025: 6125, 6027: 6127,
    6028: 6128, 6029: 6129, 6030: 6130, 6031: 6131, 6032: 6132, 6033: 6135, 6034: 6136, 6035: 6103, 6036: 6139, 6037: 6142,
    6038: 6143, 6039: 6145, 6504: 6505,
};

export class LoginSession {
    /** `hw.M`. */
    state: number = GameStateId.Login;
    /** `ko.p` / `gt.l`: the credentials of the attempt in progress (and the last username, for 5020). */
    username = "";
    password = "";
    /** `rb.H`: lobby login response. `dm.d`: world login response. `gfa.f`: lobby -> world progress. */
    lobbyResponse: number = ResponseCode.Pending;
    worldResponse: number = ResponseCode.Pending;
    enterResponse: number = ResponseCode.Pending;
    /** `wo.i` / `nn.p`: a login or world-switch is in flight (blocks a second attempt). */
    busy = false;
    lobby: LobbyDetails = { ...DEFAULT_LOBBY };
    /** The lobby's world list (`ac.g`); filled by packet 76 on the lobby connection. */
    worlds = new WorldListState();
    /** World chosen through 6503 (`ce.q`); null = the lobby's suggestion. */
    selectedWorld: { id: number; host: string } | null = null;
    /** 6500 asks the lobby connection for a fresh list; set by the host while a lobby connection is open. */
    requestWorldList?: () => void;
    /** Iterator position of 6501/6502 (`ae.O`). */
    worldCursor = 0;
    /** `tb.G`: extra data of the "account locked / disabled" responses. */
    extraResponse = 0;
    /** `aj.j`: seconds until the next attempt is allowed after code 21. */
    retrySeconds = 0;
    /** The userFlow word (`cw.c`): bit 2 keeps the lobby screen; bit 4 value `4` as the launcher applies it. */
    userFlow = 4n;
    /** Login type of the attempt in flight, `lw.L`: 1 lobby, 2 world. */
    attemptType: 1 | 2 = 1;
    private readonly prefs = new Map<number, number>(Object.entries(PREF_DEFAULTS).map(([k, v]) => [Number(k), v]));
    onEvent?: (event: LoginHostEvent) => void;
    /** CS2 5307 on the title/lobby: switch the screen-size mode (1 fixed, 2 resizable). */
    onDisplayMode?: (mode: 1 | 2) => void;
    onPreferenceChange?: (getter: number, value: number) => void;
    onStateChange?: (state: number, previous: number) => void;

    setState(next: number) {
        const previous = this.state;
        if (previous === next) return;
        this.state = next;
        this.onStateChange?.(next, previous);
    }

    pref(getter: number): number { return this.prefs.get(getter) ?? 0; }
    setPrefBySetter(setter: number, value: number): boolean {
        const getter = SETTER_TO_GETTER[setter];
        if (getter === undefined) return false;
        // 6035 (fp.Eb, set by the first-run graphics script 2710) has no getter of its own; this client maps it to 6103 ('Remove roofs', set by 6003), so it
        // must not overwrite a value the player stored: only the first run takes it
        if (setter === 6035 && this.storedPrefs.has(6103)) return true;
        this.prefs.set(getter, value);
        if (getter === 6129) this.prefs.set(6107, value);
        this.onPreferenceChange?.(getter, value);
        return true;
    }
    hasPref(getter: number) { return this.prefs.has(getter); }
    /** W14: restore the persisted client preferences (only getters this client knows). */
    /** Sets a stored getter pref and notifies the host (persistence). */
    setPref(getter: number, value: number) { if (this.prefs.get(getter) === value) return; this.prefs.set(getter, value); this.onPreferenceChange?.(getter, value); }
    private readonly storedPrefs = new Set<number>();
    loadPrefs(stored: Record<number, number>) { for (const [g, v] of Object.entries(stored)) if (Number(g) in PREF_DEFAULTS && Number(g) !== 6144) { this.prefs.set(Number(g), v); this.storedPrefs.add(Number(g)); } }

    /** Called by the transport layer when the server answered a login attempt. */
    receiveResponse(code: number, extra = 0) {
        if (code === ResponseCode.RetryAfter) this.retrySeconds = extra;
        else if (code === ResponseCode.AccountDetail) this.extraResponse = extra;
        if (this.attemptType === 1) this.lobbyResponse = code; else this.worldResponse = code;
        this.busy = false;
    }
}
