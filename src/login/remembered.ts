/*
 * The account kept signed in on this device ("Stay logged in"): a username and a server-issued token per server,
 * in localStorage. The password is never stored. AGPL-3.0-only.
 */
import { LOGIN_TOKEN_BYTES } from "../game/shared/login-token.ts";

export interface RememberedLogin { username: string; token: Uint8Array }
export const REMEMBERED_KEY = "rs623-remembered-logins";

const toHex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));

export class RememberedLogins {
    /** Used when the browser refuses storage: the login is then remembered until the page closes. */
    private memory: Record<string, { username: string; token: string }> = {};

    /** `server` identifies the game server (its socket URL); each one has its own remembered account. */
    constructor(private readonly server: string, private readonly storage: () => Storage = () => localStorage) {}

    private all(): Record<string, { username: string; token: string }> {
        try {
            const v = JSON.parse(this.storage().getItem(REMEMBERED_KEY) ?? "{}");
            return { ...this.memory, ...(v && typeof v === "object" ? v : {}) };
        } catch { return { ...this.memory }; }
    }
    private write(all: Record<string, { username: string; token: string }>) {
        this.memory = {};
        try {
            if (Object.keys(all).length) this.storage().setItem(REMEMBERED_KEY, JSON.stringify(all));
            else this.storage().removeItem(REMEMBERED_KEY);
        } catch { this.memory = all; }
    }

    get(): RememberedLogin | undefined {
        const e = this.all()[this.server];
        if (!e || typeof e.username !== "string" || typeof e.token !== "string" || !new RegExp(`^[0-9a-f]{${LOGIN_TOKEN_BYTES * 2}}$`).test(e.token)) return undefined;
        return { username: e.username, token: fromHex(e.token) };
    }
    set(username: string, token: Uint8Array) { this.write({ ...this.all(), [this.server]: { username, token: toHex(token) } }); }
    clear() { const all = this.all(); delete all[this.server]; this.write(all); }
}

export const sameAccount = (a: string, b: string) => a.trim().toLowerCase().replace(/ /g, "_") === b.trim().toLowerCase().replace(/ /g, "_");
