/*
 * "Stay logged in" row of the login box (interface 596): a checkbox and a "Forget me" link built from native
 * components (sprites and font of the cache), plus the pre-filled saved login. The two fields move up a few
 * pixels to make room. AGPL-3.0-only.
 */
import type { Rs623Ui } from "../ui/Rs623Ui";
import type { WidgetInstance } from "../ui/state";

const LOGIN_BOX = 596;
/** Contents of the box: every caption, field and button is a child of this layer. */
const CONTENTS = 2;
const USERNAME_LABEL = 54, USERNAME_FIELD = 55, PASSWORD_LABEL = 61, PASSWORD_FIELD = 62, PASSWORD_TEXT = 73, LOG_IN = 63;
/** Vertical shifts that open a 20 px row between the password field and Log In. */
const SHIFTS: readonly (readonly [number, number])[] = [[USERNAME_LABEL, -9], [USERNAME_FIELD, -9], [PASSWORD_LABEL, -13], [PASSWORD_FIELD, -13], [LOG_IN, 3]];
const ROW_Y = 230, ROW_HEIGHT = 20;
/** Checkbox sprites of the cache: ticked and empty. */
const TICKED = 3302, EMPTY = 3303;
/** Font and colour of the box's own "Forgotten Your Password?" link. */
const FONT = 3793, LINK = 0xe6ac23;
/** Client strings and variable of the two fields: text typed so far, focused field. */
const USERNAME_TEXT_VAR = 32, PASSWORD_TEXT_VAR = 33, FOCUS_VAR = 174, FOCUS_PASSWORD = 4, FOCUS_USERNAME = 3;
const REFRESH_FIELDS = 2940, POLL_RESPONSE = 2946, SHOW_DIALOG = 2950, DIALOG_ICON = 2608;

/**
 * Stands in for the password of a saved login. The field draws it as asterisks and the scripts accept it as typed; it is
 * not a password, cannot be typed on a keyboard and is never sent.
 */
export const SAVED_LOGIN = "\u00a0".repeat(8);
export const isSavedLogin = (password: string) => password.includes("\u00a0");

export interface RememberHost {
    /** Username of the saved login of this server. */
    saved(): string | undefined;
    forget(): void;
}

export class RememberPanel {
    /** State of the checkbox. */
    ticked = false;
    host?: RememberHost;
    private contents?: WidgetInstance;
    private box?: WidgetInstance;
    private link?: WidgetInstance;

    constructor(private readonly ui: Rs623Ui) {}
    private get runtime() { return this.ui.runtime; }

    /** Adds the row whenever the login box was (re)opened. Called every client cycle while the title screen is up. */
    sync() {
        if (!this.host || !this.runtime.settled) return;
        const state = this.runtime.state, contents = state.peek((LOGIN_BOX << 16) | CONTENTS);
        if (!contents || (contents === this.contents && this.box?.alive)) return;
        this.contents = contents;
        for (const [id, dy] of SHIFTS) { const w = state.peek((LOGIN_BOX << 16) | id); if (w) w.rawY += dy; }
        const first = contents.children.length;
        const press = () => this.toggle();
        this.box = Object.assign(state.create(contents, 5, first), { rawX: 42, rawY: ROW_Y + 2, rawWidth: 16, rawHeight: 16, hostAction: press });
        Object.assign(state.create(contents, 4, first + 1), { rawX: 63, rawY: ROW_Y, rawWidth: 90, rawHeight: ROW_HEIGHT, font: FONT, text: "Stay logged in", colour: 0xffffff, textShadow: true, textAlignY: 1, hostAction: press });
        this.link = Object.assign(state.create(contents, 4, first + 2), { rawX: 158, rawY: ROW_Y, rawWidth: 64, rawHeight: ROW_HEIGHT, font: FONT, text: "Forget me", colour: LINK, textShadow: true, textAlignX: 2, textAlignY: 1, hostAction: () => this.forget() });
        this.fill();
        state.relayout();
    }

    /** Shows the saved login, if any, as if it had been typed: one press of Log In (or Enter) uses it. */
    private fill() {
        const name = this.host?.saved();
        if (name) { this.ticked = true; this.runtime.varcStrings.set(USERNAME_TEXT_VAR, name); this.runtime.varcStrings.set(PASSWORD_TEXT_VAR, SAVED_LOGIN); void this.refreshFields(); }
        this.show();
    }
    private refreshFields() { return this.runtime.script({ script: REFRESH_FIELDS, ints: [0] }).catch((e) => console.warn("[login] field refresh failed", e)); }
    private show() {
        if (this.box?.alive) this.box.sprite = this.ticked ? TICKED : EMPTY;
        if (this.link?.alive) this.link.hidden = !this.host?.saved();
        this.ui.repaint();
    }

    private toggle() {
        // Unticking gives up the saved login: it could not be used without staying logged in.
        if (this.ticked && this.host?.saved()) { this.forget(); return; }
        this.ticked = !this.ticked; this.show();
    }
    private forget() {
        this.host?.forget();
        this.ticked = false;
        this.runtime.varcStrings.set(USERNAME_TEXT_VAR, ""); this.runtime.varcStrings.set(PASSWORD_TEXT_VAR, "");
        this.runtime.varcs.set(FOCUS_VAR, FOCUS_USERNAME);
        void this.refreshFields(); this.show();
    }

    /** Before an editing key reaches the fields: the saved login is replaced as a whole, never edited. */
    beforeEdit() {
        const v = this.runtime;
        if (!isSavedLogin(v.varcStrings.get(PASSWORD_TEXT_VAR) ?? "") || ![FOCUS_USERNAME, FOCUS_PASSWORD].includes(v.varcs.get(FOCUS_VAR) ?? -1)) return;
        v.varcStrings.set(PASSWORD_TEXT_VAR, "");
        const text = v.state.peek((LOGIN_BOX << 16) | PASSWORD_TEXT);
        if (text) text.text = "";
        this.ui.repaint();
    }

    /** The server no longer accepts the saved login: the box returns with the username filled in and says so in its own dialog. */
    async showExpired(username: string) {
        const v = this.runtime;
        // A login screen that was just reopened clears its fields while it loads.
        for (let i = 0; i < 200 && !(v.settled && this.box?.alive); i++) await new Promise((r) => setTimeout(r, 20));
        v.varcStrings.set(USERNAME_TEXT_VAR, username); v.varcStrings.set(PASSWORD_TEXT_VAR, "");
        this.show();
        try {
            await v.script({ script: POLL_RESPONSE });
            await this.refreshFields();
            await v.script({ script: SHOW_DIALOG, ints: [0, 1, 0, DIALOG_ICON, 0, 0, 1], strings: ["YOUR SAVED LOGIN HAS EXPIRED. PLEASE ENTER YOUR PASSWORD.", "", "CLOSE"] });
        } catch (e) { console.warn("[login] saved login notice failed", e); }
    }
}
