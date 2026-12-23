/*
 * Which credential the current login uses: the typed password (kept in memory only) or the saved token of
 * "Stay logged in", and what an accepted or refused login means for the saved one. AGPL-3.0-only.
 */
import type { LoginCredentials } from "../game/shared/login-token.ts";
import { sameAccount, type RememberedLogin, type RememberedLogins } from "../login/remembered.ts";
import { ResponseCode } from "../login/session.ts";

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** `retry`: log in again with credentials(). `expired`: the saved login no longer works and the password is needed. */
export type RefusalAction = "retry" | "expired" | undefined;

export class LoginAccount {
    username = "";
    private password = "";
    private remember = false;
    private token?: Uint8Array;
    private sent?: LoginCredentials;

    /** `revoke` tells the server to drop a token this device no longer keeps. */
    constructor(readonly saved: RememberedLogins, private readonly revoke: (login: RememberedLogin) => void) {}

    /** A login with a typed password; `remember` is the "Stay logged in" box. */
    withPassword(username: string, password: string, remember: boolean) { Object.assign(this, { username, password, remember, token: undefined, sent: undefined }); }
    /** A login with the saved token; false when there is none. */
    withSaved(): boolean {
        const s = this.saved.get();
        if (!s) return false;
        Object.assign(this, { username: s.username, password: "", remember: false, token: s.token, sent: undefined });
        return true;
    }
    /** Back on the title screen: nothing typed stays in memory. */
    clear() { Object.assign(this, { username: "", password: "", remember: false, token: undefined, sent: undefined }); }

    private savedHere() { const s = this.saved.get(); return s && sameAccount(s.username, this.username) ? s : undefined; }

    /** Credentials of the next lobby, world or reconnect login. Another tab may have replaced the token meanwhile. */
    credentials(): LoginCredentials {
        const token = this.token && (this.savedHere()?.token ?? this.token);
        return (this.sent = token ? { username: this.username, password: "", token } : { username: this.username, password: this.password, remember: this.remember });
    }

    /** The server accepted the login; `token` is what it issued, if anything. */
    accepted(token?: Uint8Array) {
        if (!token) return;
        if (this.sent?.token) { if (this.savedHere()) this.saved.set(this.username, token); }
        else {
            const old = this.saved.get();
            this.saved.set(this.username, token);
            if (old) this.revoke(old);
        }
        this.token = token; this.remember = false;
    }

    refused(code: number): RefusalAction {
        const sent = this.sent;
        if (sent?.token) {
            if (code !== ResponseCode.InvalidCredentials && code !== ResponseCode.BadSession) return undefined;
            const saved = this.savedHere();
            if (saved && !equal(saved.token, sent.token)) return "retry";
            if (saved && code === ResponseCode.InvalidCredentials) this.saved.clear();
            this.token = undefined;
            return this.password ? "retry" : "expired";
        }
        // A server without the extension does not know the block; the login itself still works.
        if (sent?.remember && code === ResponseCode.BadSession) { this.remember = false; return "retry"; }
        return undefined;
    }

    /** "Forget me": drops the saved login here and on the server. */
    forget() {
        const s = this.saved.get();
        this.saved.clear();
        if (s) this.revoke(s);
    }
}
