/*
 * The 623 lobby connection (client wa.a with lw.L == 1): handshake 14, login type 19, response + lobby details
 * block, then the ISAAC-framed lobby session that carries the world list (client packet 49 -> server packet 76)
 * and keep-alives. The lobby is a separate connection from the game one; entering a world opens a normal game
 * login (type 16). Browser transport is the same-origin WebSocket relay. AGPL-3.0-only.
 */
import { concat, Reader, Writer } from "../game/shared/binary.ts";
import { loginSecureBlock, readLoginToken, type LoginCredentials } from "../game/shared/login-token.ts";
import { Isaac, rsa } from "../game/shared/crypto.ts";
import { CLIENT_PACKET_SIZES, SERVER_PACKET_SIZES } from "../game/shared/packet-sizes.ts";
import { ServerOp } from "../game/shared/protocol.ts";
import type { LobbyDetails } from "../login/session.ts";
import { WorldListState } from "./worldList.ts";

export const WORLD_LIST_REQUEST = 49;
export const LOBBY_KEEPALIVE = 83;
const REVISION = 623;
const BASE37 = "_abcdefghijklmnopqrstuvwxyz0123456789";

function base37(name: string): bigint {
    let v = 0n;
    for (const c of name.toLowerCase().slice(0, 12)) v = v * 37n + BigInt(Math.max(BASE37.indexOf(c === " " ? "_" : c), 0));
    while (v !== 0n && v % 37n === 0n) v /= 37n;
    return v;
}

/** A login the server (or the transport) refused: `code` is the value the CS2 scripts read through 5617 / 5607. */
export class LoginRefused extends Error {
    constructor(readonly code: number, readonly extra = 0, message = `login response ${code}`) { super(message); }
}

/** Transport failure codes of the original login pump (wa.a): IOException (refused / closed) `aca.a(-4)`, no reply in time `aca.a(-5)`. */
export const CONNECTION_ERROR = -4;
export const TIMED_OUT = -5;

/** Parse the lobby details block (client wa.a state 10, lobby branch) into the fields 6901-6912 expose. */
export function parseLobbyDetails(block: Uint8Array | Reader): LobbyDetails {
    const r = block instanceof Reader ? block : new Reader(block);
    const rights = r.u8(); r.u8(); r.u8(); r.u8(); r.u8();
    const memberDays = r.u16(), recoveryQuestionDays = r.u16(), unreadMessages = r.u16(), lastLoginDays = r.u16();
    const lastLoginAddress = r.i32();
    const extra: Record<number, number> = {};
    extra[6906] = r.u8(); extra[6907] = r.u16(); extra[6908] = r.u16(); extra[6909] = r.u8() === 1 ? 1 : 0;
    r.u8(); const displayName = r.text();
    extra[6911] = r.u8(); extra[6912] = r.i32();
    const worldId = r.u16();
    r.u8(); const worldHost = r.text();
    return { rights, memberDays, recoveryQuestionDays, unreadMessages, lastLoginDays, lastLoginAddress, displayName, worldId, worldHost, extra };
}

export interface LobbyOptions extends LoginCredentials {
    url: string;
    key: { modulus: string; exponent?: string };
    /** Milliseconds to wait for the handshake / response before reporting a connect failure. */
    timeoutMs?: number;
    /** Opens the transport; tests substitute a fake socket. */
    socketFactory?: (url: string) => WebSocket;
}

export class LobbyClient {
    readonly worlds = new WorldListState();
    details!: LobbyDetails;
    /** Token the server issued with this login ("Stay logged in"). */
    loginToken?: Uint8Array;
    closed = false;
    onClose?: (reason: string) => void;
    onWorldList?: () => void;
    /** SystemUpdate 5: the raw u16, 50 ms units in the lobby. */
    onSystemUpdate?: (value: number) => void;
    /** Any other packet (interface scripts and texts). */
    onPacket?: (opcode: number, body: Uint8Array) => void;
    /** Logout 19: the server ended the lobby session on purpose; `onClose` does not follow. */
    onLogout?: () => void;
    private socket!: WebSocket;
    private buffer = new Uint8Array(0);
    private stage: "handshake" | "response" | "length" | "details" | "frames" = "handshake";
    private seeds = Array.from(crypto.getRandomValues(new Int32Array(4)));
    private out!: Isaac;
    private inn!: Isaac;
    private opcode = -1;
    private size = -1;
    private keepalive?: ReturnType<typeof setInterval>;
    private settle!: { ok: () => void; fail: (e: Error) => void };
    private credentials: LoginCredentials | null;

    private constructor(private readonly options: LobbyOptions, private readonly forget = false) {
        const { username, password, remember, token } = options;
        this.credentials = { username, password, remember, token };
    }

    /** Resolves when the lobby login succeeded; rejects with a LoginRefused carrying the response code. */
    static connect(options: LobbyOptions): Promise<LobbyClient> {
        const client = new LobbyClient(options);
        return client.open().then(() => client);
    }

    /** Revokes a remembered-login token ("Forget me"); resolves once the server confirmed it. */
    static revoke(options: Omit<LobbyOptions, "password" | "remember"> & { token: Uint8Array }): Promise<void> {
        return new LobbyClient({ ...options, password: "" }, true).open();
    }

    private open(): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => this.settle.fail(new LoginRefused(TIMED_OUT, 0, "lobby login timed out")), this.options.timeoutMs ?? 15000);
            this.settle = {
                ok: () => { settled = true; clearTimeout(timer); resolve(); },
                fail: (e) => { if (settled) return; settled = true; clearTimeout(timer); reject(e); this.shutdown(e.message); },
            };
            let socket: WebSocket;
            try { socket = (this.options.socketFactory ?? ((u) => new WebSocket(u)))(this.options.url); }
            catch (e) { this.settle.fail(new LoginRefused(CONNECTION_ERROR, 0, (e as Error).message)); return; }
            this.socket = socket;
            socket.binaryType = "arraybuffer";
            socket.onopen = () => socket.send(Uint8Array.of(14, Number((base37(this.options.username) >> 16n) & 31n)));
            socket.onmessage = (e) => this.receive(new Uint8Array(e.data as ArrayBuffer));
            socket.onerror = () => { if (this.stage !== "frames") this.settle.fail(new LoginRefused(CONNECTION_ERROR, 0, "lobby socket error")); };
            socket.onclose = () => {
                if (this.stage !== "frames") this.settle.fail(new LoginRefused(CONNECTION_ERROR, 0, "lobby socket closed"));
                else this.shutdown("Lobby connection closed");
            };
        });
    }

    private receive(bytes: Uint8Array) {
        if (this.closed) return;
        this.buffer = this.buffer.length ? concat(this.buffer, bytes) : bytes.slice();
        try { this.process(); } catch (e) { if (this.stage === "frames") this.shutdown((e as Error).message); else this.settle.fail(e instanceof LoginRefused ? e : new LoginRefused(CONNECTION_ERROR, 0, (e as Error).message)); }
    }

    private take(n: number) { const out = this.buffer.slice(0, n); this.buffer = this.buffer.subarray(n); return out; }

    private process() {
        if (this.stage === "handshake") {
            // A refusal (9: too many connections) is this one byte; only 0 is followed by the challenge (client wa.a state 3).
            if (this.buffer.length < 1) return;
            if (this.buffer[0] !== 0) throw new LoginRefused(this.buffer[0]);
            if (this.buffer.length < 9) return;
            this.take(1);
            const challenge = new Reader(this.take(8));
            this.seeds[2] = challenge.i32(); this.seeds[3] = challenge.i32();
            this.out = new Isaac(this.seeds);
            this.socket.send(this.loginPacket());
            this.credentials = null;
            this.stage = "response";
        }
        if (this.stage === "response") {
            if (this.buffer.length < 1) return;
            const code = this.take(1)[0];
            // 21: "wait n minutes" with one more byte, 29: account-lock detail byte (client wa.a states 8 and 14).
            if (code === 21 || code === 29) {
                if (this.buffer.length < 1) { this.buffer = Uint8Array.of(code, ...this.buffer); return; }
                const extra = this.take(1)[0];
                throw new LoginRefused(code, code === 21 ? 60 * (3 + extra) : extra);
            }
            if (code !== 2) throw new LoginRefused(code);
            if (this.forget) { this.settle.ok(); this.shutdown("token revoked"); return; }
            this.stage = "length";
        }
        if (this.stage === "length") {
            if (this.buffer.length < 1) return;
            this.size = this.take(1)[0];
            this.stage = "details";
        }
        if (this.stage === "details") {
            if (this.buffer.length < this.size) return;
            const details = new Reader(this.take(this.size));
            this.details = parseLobbyDetails(details);
            this.loginToken = readLoginToken(details, this.seeds);
            this.inn = new Isaac(this.seeds.map((s) => (s + 50) | 0));
            this.stage = "frames"; this.size = -1;
            this.keepalive = setInterval(() => this.send(LOBBY_KEEPALIVE), 5000);
            this.settle.ok();
        }
        if (this.stage === "frames") this.frames();
    }

    private frames() {
        for (;;) {
            if (this.opcode < 0) {
                if (this.buffer.length < 1) return;
                this.opcode = (this.take(1)[0] - this.inn.next()) & 0xff;
                const size = SERVER_PACKET_SIZES[this.opcode];
                if (size === undefined) throw new Error(`Unknown lobby opcode ${this.opcode}`);
                this.size = size;
            }
            if (this.size < 0) {
                const n = -this.size;
                if (this.buffer.length < n) return;
                const h = this.take(n);
                this.size = n === 1 ? h[0] : (h[0] << 8) | h[1];
            }
            if (this.buffer.length < this.size) return;
            const op = this.opcode, body = this.take(this.size);
            this.opcode = -1; this.size = -1;
            if (op === ServerOp.WorldList) { if (this.worlds.apply(body)) this.onWorldList?.(); }
            else if (op === ServerOp.SystemUpdate) this.onSystemUpdate?.((body[0] << 8) | body[1]);
            else if (op === ServerOp.Logout) { const left = this.onLogout; if (left) this.onClose = undefined; this.shutdown("logged out by the server"); left?.(); return; }
            else this.onPacket?.(op, body);
        }
    }

    /** The type-19 login block (client wa.a, lobby branch): revision, game, language, uid, settings, affiliate, 34 CRCs, RSA. */
    private loginPacket(): Uint8Array {
        const c = this.credentials;
        if (!c) throw new Error("lobby credentials are no longer available");
        const key = this.options.key;
        const encrypted = rsa(loginSecureBlock(this.seeds, base37(c.username), c, this.forget), BigInt("0x" + (key.exponent ?? "10001")), BigInt("0x" + key.modulus));
        const body = new Writer().i32(REVISION).u8(0).u8(0).raw(new Uint8Array(24)).text("").i32(0);
        for (let i = 0; i < 34; i++) body.i32(0);
        body.u16(encrypted.length).raw(encrypted);
        const payload = body.finish();
        return new Writer().u8(19).u16(payload.length).raw(payload).finish();
    }

    /** Request the world list (6500): the checksum of the cached list lets the server skip the static part. */
    requestWorldList() {
        if (this.closed || this.worlds.pending) return;
        this.worlds.pending = true;
        this.send(WORLD_LIST_REQUEST, new Writer().i32(this.worlds.checksum).finish());
    }

    private send(opcode: number, body: Uint8Array = new Uint8Array(0)) {
        if (this.closed || this.stage !== "frames" || this.socket.readyState !== WebSocket.OPEN) return;
        if (CLIENT_PACKET_SIZES[opcode] !== body.length) throw new Error(`lobby packet ${opcode} must be ${CLIENT_PACKET_SIZES[opcode]} bytes`);
        this.socket.send(concat(Uint8Array.of((opcode + this.out.next()) & 0xff), body));
    }

    private shutdown(reason: string) {
        if (this.closed) return;
        this.closed = true;
        clearInterval(this.keepalive);
        this.credentials = null;
        try { this.socket?.close(); } catch { /* already closed */ }
        this.onClose?.(reason);
    }

    close() { this.shutdown("closed"); }
}
