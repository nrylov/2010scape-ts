/*
 * Chat gating for keyboard-claiming plugins. The original 623 client types into the chat line at all times (cache script 1558
 * draws "<name>: <typed text>" into 137:55 and moves the caret rectangle 137:56). That cannot coexist with plugins such as the
 * WASD camera, so while such a plugin is running the line shows "Press Enter to Chat..." (the later-revision RuneScape wording,
 * which the 623 cache does not contain: reconstructed) and no text reaches the chat until Enter is pressed. The text/caret
 * widgets keep their cache font, colour and layout: only the displayed string and the caret's visibility are overridden by
 * accessors on the live widget instances, so the cache script keeps running unchanged.
 */
import type { NativeInterfaces } from "../ui/runtime";
import type { WidgetInstance } from "../ui/state";

export const CHAT_GROUP = 137, CHAT_TEXT = 55, CHAT_CARET = 56;
export const PLACEHOLDER = "Press Enter to Chat...";
const MARK = Symbol("chatGate");

type Gated = WidgetInstance & { [MARK]?: boolean };

export class ChatGate {
    private shown = false;
    constructor(private readonly runtime: NativeInterfaces, private readonly active: () => boolean, private readonly repaint: () => void) {}

    /** True while the placeholder replaces the typed text. */
    get placeholder() { return this.shown; }

    /** Re-evaluates the state and (re)installs the accessors on widgets created since the last call. Cheap enough to run per frame. */
    sync() {
        const want = this.active();
        const text = this.find(CHAT_TEXT), caret = this.find(CHAT_CARET);
        if (text) this.install(text, "text", (real) => (this.shown ? PLACEHOLDER : real));
        if (caret) this.install(caret, "hidden", (real) => (this.shown ? true : real));
        if (want !== this.shown) { this.shown = want; for (const w of [text, caret]) if (w) this.runtime.state.changed(w); this.repaint(); }
    }

    private find(component: number): WidgetInstance | undefined {
        return this.runtime.state.all().find((w) => w.alive && w.id === ((CHAT_GROUP << 16) | component));
    }
    private install(w: WidgetInstance, key: "text" | "hidden", view: (real: any) => any) {
        const g = w as Gated; if (g[MARK]) return;
        let value = (w as any)[key];
        Object.defineProperty(w, key, { configurable: true, enumerable: true, get: () => view(value), set: (v) => { value = v; } });
        g[MARK] = true;
    }
}
