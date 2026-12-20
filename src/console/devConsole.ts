/*
 * The regular client's developer console (decompiled 623 client): scrollback ring (dba.a / ge.c), input editing and history
 * (ho.a, nw.e), command execution (cf.a, ag.a) and the packet it sends. State and command logic only: drawing and key routing
 * are in consoleView.ts.
 *
 * Ported: the 500-entry newest-first scrollback with "HH:MM:SS: " stamps (the first line is the English greeting of wr.f), the
 * "--> " echo, scroll step 5 per wheel notch, PageUp/PageDown history over the echoed lines, the accepted input characters
 * (A-Za-z0-9 and \ / . : , space _ - + [ ]), cls/commands/help/displayfps/renderer/heap, the rights gate of ag.a (every other
 * command is sent only when the account has rights >= 2 on a live world: ag.a line 415) and the client packet 56 (var-byte:
 * u8 0, u8 tab-flag, string). Server lines of chat type 99 land in the console (ii.java gt.k branch).
 * Reconstructed (native-only commands have no browser equivalent): renderer/heap/os/gc print browser values, getcamerapos,
 * the engine toggles and file commands are not provided. The password masking of "directlogin" (jca.a) is ported.
 */
export const CONSOLE_HEIGHT = 350;
export const CONSOLE_FADE_MAX = 102;
const RING = 500;
const GREETING = "This is the developer console. To close, press the `, ² or § keys on your keyboard.";
export const TOGGLE_KEYS = new Set(["`", "§", "²"]);
const EXTRA_CHARS = "\\/.:, _-+[]";

export interface ConsoleHost {
    /** Sends client packet 56. */
    command(text: string, flag1: number, tab: number): void;
    /** Login rights byte of the account (i.e). */
    rights(): number;
    /** In the game state (hw.M == 10). */
    inGame(): boolean;
    /** Optional environment services behind the native-only commands. */
    fps?: { get(): boolean; set(on: boolean): void; stats(): string };
    renderer?(): string[];
    heap?(): string;
    varp?(id: number): number;
    varpBit?(id: number): number;
    world?(): number;
    now?(): number;
}

const pad = (n: number) => (n < 10 ? "0" : "") + n;

export class DevConsole {
    open = false;
    /** Newest first (waa.p), at most 499 kept visible (lea.r). */
    lines: string[] = [];
    scroll = 0;
    input = "";
    caret = 0;
    /** fg.i: background alpha, +6 per 20 ms cycle after opening. */
    alpha = 0;
    /** pq.g: 0 = editing, n = n-th most recent echoed command. */
    history = 0;
    private greeted = false;
    constructor(private readonly host: ConsoleHost) {}

    private clock() { return new Date(this.host.now?.() ?? Date.now()); }
    private ensure() { if (!this.greeted) { this.greeted = true; this.print(GREETING); } }

    /** dba.a: one stamped line per text line; the view stays put while scrolled back. */
    print(text: string) {
        if (!this.greeted) { this.greeted = true; this.print(GREETING); }
        const d = this.clock(), stamp = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        for (const line of text.split("\n")) {
            this.lines.unshift(`${stamp}: ${line}`);
            if (this.lines.length > RING - 1) this.lines.pop();
            if (this.scroll > 0 && this.scroll < this.lines.length - 1) this.scroll++;
        }
    }

    toggle() {
        if (this.open) { this.open = false; return; }
        this.ensure(); this.open = true; this.alpha = 0;
    }
    /** One 20 ms client cycle. */
    cycle() { if (this.alpha < CONSOLE_FADE_MAX) this.alpha += 6; }

    /** Wheel: ho.a scrolls five lines per notch (positive = towards the user = newer). */
    wheel(direction: number) {
        this.scroll -= Math.sign(direction) * 5;
        if (this.scroll >= this.lines.length) this.scroll = this.lines.length - 1;
        if (this.scroll < 0) this.scroll = 0;
    }

    // ---- input line (ho.a) ----
    static accepts(ch: string) { return ch.length === 1 && (/[0-9A-Za-z]/.test(ch) || EXTRA_CHARS.includes(ch)); }
    type(ch: string) { if (DevConsole.accepts(ch)) { this.input = this.input.slice(0, this.caret) + ch + this.input.slice(this.caret); this.caret++; } }
    backspace() { if (this.caret > 0) { this.input = this.input.slice(0, this.caret - 1) + this.input.slice(this.caret); this.caret--; } }
    del() { if (this.caret < this.input.length) this.input = this.input.slice(0, this.caret) + this.input.slice(this.caret + 1); }
    left() { if (this.caret > 0) this.caret--; }
    right() { if (this.caret < this.input.length) this.caret++; }
    home() { this.caret = 0; }
    end() { this.caret = this.input.length; }
    /** Ctrl+V: a single line is inserted at the end, several lines are run one by one (io.a). */
    paste(text: string) {
        const parts = text.split(/\r?\n/);
        if (parts.length <= 1) { this.input += parts[0] ?? ""; this.caret = this.input.length; return; }
        for (const part of parts) { this.input = part; this.caret = part.length; this.submit(false); }
    }
    /** Ctrl+C: the whole scrollback, oldest first (ho.a copies waa.p from the end). */
    transcript() { return this.lines.filter((l) => l.length > 0).reverse().join("\n") + "\n"; }

    private echoes() { return this.lines.filter((l) => l.includes("--> ")); }
    /** nw.e */
    private recall() {
        if (this.history > 0) { const l = this.echoes()[this.history - 1]; if (l) this.input = l.substring(l.indexOf(">") + 2); }
        else this.input = "";
        this.caret = this.input.length;
    }
    historyUp() { if (this.history < this.echoes().length) { this.history++; this.recall(); } }
    historyDown() { if (this.history > 0) { this.history--; this.recall(); } }

    // ---- execution (cf.a, ag.a) ----
    /** Enter (tab = false) or Tab (tab = true). */
    submit(tab: boolean) {
        if (this.input.length === 0) return;
        const text = this.input;
        this.print("--> " + DevConsole.mask(text));
        this.run(text, tab);
        this.history = 0; this.input = ""; this.caret = 0;
    }
    /** jca.a: the password of "directlogin user password" is never echoed. */
    static mask(text: string) {
        if (text.startsWith("directlogin ")) { const i = text.indexOf(" ", 12); if (i >= 0) return text.slice(0, i) + " " + "*".repeat(Math.max(0, text.length - i - 1)); }
        return text;
    }

    run(text: string, tab = false) {
        const lower = text.toLowerCase(), h = this.host;
        try {
            if (lower === "commands" || lower === "help") {
                this.print("commands - This command"); this.print("cls - Clear console"); this.print("displayfps - Toggle FPS and other information");
                this.print("renderer - Print graphics renderer information"); this.print("heap - Print java memory information"); return;
            }
            if (lower === "cls") { this.lines.length = 0; this.scroll = 0; return; }
            if (lower === "displayfps") { const on = !(h.fps?.get() ?? false); h.fps?.set(on); this.print(on ? "FPS on" : "FPS off"); return; }
            if (text === "renderer") { for (const l of h.renderer?.() ?? ["Renderer: unavailable"]) this.print(l); return; }
            if (text === "heap") { this.print("Heap: " + (h.heap?.() ?? "unavailable") ); return; }
        } catch { this.print("There was an error executing the command."); return; }
        // ag.a:415 `vo.g != lf.q || i.e >= 2`: everything below needs staff rights on a live world.
        if (h.rights() >= 2) try {
            if (lower === "printfps") { this.print("FPS: " + (h.fps?.stats() ?? "n/a")); return; }
            if (lower === "fpson") { h.fps?.set(true); this.print("fps debug enabled"); return; }
            if (lower === "fpsoff") { h.fps?.set(false); this.print("fps debug disabled"); return; }
            if (text === "getworld") { this.print("w: " + (h.world?.() ?? 1)); return; }
            if (text.startsWith("getclientvarpbit")) { this.print("varpbit=" + (h.varpBit?.(Number.parseInt(text.slice(17), 10)) ?? 0)); return; }
            if (text.startsWith("getclientvarp")) { this.print("varp=" + (h.varp?.(Number.parseInt(text.slice(14), 10)) ?? 0)); return; }
            if (text === "os") { this.print("Name: " + navigator.platform); this.print("Ver: " + navigator.userAgent); return; }
            if (h.inGame()) h.command(text, 0, tab ? 1 : 0);
        } catch { this.print("There was an error executing the command."); return; }
        if (!h.inGame()) this.print("Unknown developer command: " + text);
    }
}
