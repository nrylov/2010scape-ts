/*
 * Chat history of the original 623 client: a 100-entry ring, newest first (te.a), read by the cache's chat scripts
 * through the chat ClientScript opcodes 5003-5025. Entries carry the fields of the client's chat record (ie):
 * type (j), text (a), display name (m), name (b), prefix name (g), raw name (k), id (p), uid (i), time (f, c).
 * AGPL-3.0-only (same project as the runtime).
 */
export interface ChatLine { type: number; uid: number; text: string; display: string; name: string | null; prefixed: string; raw: string; id: number; time: number }
export const CHAT_LINES = 100;

export class ChatHistory {
    /** Newest first. */
    readonly lines: ChatLine[] = [];
    /** Increments on every message (chat transmit counter). */
    revision = 0;
    private clock = 0;
    /** te.a: adds a message at the head, dropping the 100th. */
    add(type: number, text: string, display = "", prefixed = "", raw = "", uid = 0, id = -1, name: string | null = null) {
        this.lines.unshift({ type, uid, text, display, name, prefixed, raw, id, time: ++this.clock });
        if (this.lines.length > CHAT_LINES) this.lines.pop();
        this.revision++;
    }
    line(index: number): ChatLine | undefined { return index >= 0 && index < CHAT_LINES ? this.lines[index] : undefined; }
    get count() { return this.lines.length; }
    clear() { this.lines.length = 0; this.revision++; }
}

/** Public-chat prefixes the client strips from typed text (wr.Z..pb): colour index and effect index. */
export const CHAT_COLOURS = ["yellow:", "red:", "green:", "cyan:", "purple:", "white:", "flash1:", "flash2:", "flash3:", "glow1:", "glow2:", "glow3:"];
export const CHAT_EFFECTS = ["wave:", "wave2:", "shake:", "scroll:", "slide:"];
export function parseChatPrefix(text: string): { colour: number; effect: number; text: string } {
    let colour = 0, effect = 0, rest = text;
    const lower = rest.toLowerCase();
    for (let i = 0; i < CHAT_COLOURS.length; i++) if (lower.startsWith(CHAT_COLOURS[i])) { colour = i; rest = rest.slice(CHAT_COLOURS[i].length); break; }
    const l2 = rest.toLowerCase();
    for (let i = 0; i < CHAT_EFFECTS.length; i++) if (l2.startsWith(CHAT_EFFECTS[i])) { effect = i + 1; rest = rest.slice(CHAT_EFFECTS[i].length); break; }
    return { colour, effect, text: rest };
}
