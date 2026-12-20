/*
 * Drawing and input routing of the developer console (client lw.a draws it, ho.a reads its keys, client.k toggles it).
 * Layout from lw.a: a CONSOLE_HEIGHT-px panel across the top of the canvas, background 0x332277 at alpha fg.i (fading 0 -> 102
 * in steps of 6 per 20 ms cycle) blended normally, scrollback in p12_full (white, black shadow) newest line at the bottom,
 * an additive scroll thumb at x = width - 16, a white separator above the "--> " input row (b12_full), a blinking 1x12 caret
 * (15 of every 30 cycles) and "Build: 623" in p11_full right-aligned at x = width - 25, baseline 330. Fonts are the cache fonts
 * 494 (p11_full), 495 (p12_full) and 496 (b12_full). While open it owns the keyboard (the client drops all other key events,
 * ho.a clears the queues) and the wheel; key releases still reach plugins so held keys are released.
 */
import type { Rs623Ui } from "../ui/Rs623Ui";
import type { FrameLayout } from "../layout/display";
import { measureText } from "../ui/font";
import { DevConsole, CONSOLE_HEIGHT, TOGGLE_KEYS } from "./devConsole";

const P11 = 494, P12 = 495, B12 = 496;

export interface ConsoleViewDeps { stage: HTMLElement; ui: () => Rs623Ui; layout: () => FrameLayout | undefined; console: DevConsole; active: () => boolean; onToggle?: (open: boolean) => void }

export class ConsoleView {
    private readonly canvas = document.createElement("canvas");
    private readonly thumb = document.createElement("div");
    private raf = 0;
    private lastCycle = 0;
    private readonly c: DevConsole;
    constructor(private readonly d: ConsoleViewDeps) {
        this.c = d.console;
        Object.assign(this.canvas.style, { position: "absolute", display: "none", pointerEvents: "none", zIndex: "3", transformOrigin: "0 0" });
        Object.assign(this.thumb.style, { position: "absolute", display: "none", pointerEvents: "none", zIndex: "3", mixBlendMode: "plus-lighter" });
        d.stage.append(this.canvas, this.thumb);
        window.addEventListener("keydown", this.onKeyDown, true);
        window.addEventListener("wheel", this.onWheel, { capture: true, passive: false });
        window.addEventListener("paste", this.onPaste, true);
        window.addEventListener("copy", this.onCopy, true);
    }
    get open() { return this.c.open; }

    /** Keyboard capture listener: registered before the game's own so a typed backquote never reaches plugins or chat. */
    private readonly onKeyDown = (e: KeyboardEvent) => {
        if (!this.d.active() || e.isComposing) return;
        const t = e.target as HTMLElement | null;
        if (!this.c.open && t && /^(input|textarea|select)$/i.test(t.tagName)) return;
        const bare = !e.ctrlKey && !e.metaKey && !e.altKey;
        if (bare && (TOGGLE_KEYS.has(e.key) || (e.key === "Dead" && e.code === "Backquote" && !e.shiftKey))) { this.swallow(e); this.toggle(); return; }
        if (!this.c.open) return;
        const clip = (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyC" || e.code === "KeyV");
        if (clip) { e.stopImmediatePropagation(); return; } // the browser fires copy / paste, handled below
        this.swallow(e);
        const c = this.c;
        switch (e.code) {
            case "Enter": case "NumpadEnter": c.submit(false); break;
            case "Tab": c.submit(true); break;
            case "Backspace": c.backspace(); break;
            case "Delete": c.del(); break;
            case "ArrowLeft": c.left(); break;
            case "ArrowRight": c.right(); break;
            case "Home": c.home(); break;
            case "End": c.end(); break;
            case "PageUp": case "ArrowUp": c.historyUp(); break; // original: PageUp/PageDown; the arrows are an added alias
            case "PageDown": case "ArrowDown": c.historyDown(); break;
            default: if (bare || e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) c.type(e.key);
        }
    };
    private swallow(e: Event) { e.preventDefault(); e.stopImmediatePropagation(); }
    private readonly onWheel = (e: WheelEvent) => { if (!this.c.open) return; this.swallow(e); this.c.wheel(e.deltaY); };
    private readonly onPaste = (e: ClipboardEvent) => { if (!this.c.open) return; this.swallow(e); this.c.paste(e.clipboardData?.getData("text/plain") ?? ""); };
    private readonly onCopy = (e: ClipboardEvent) => { if (!this.c.open) return; this.swallow(e); e.clipboardData?.setData("text/plain", this.c.transcript()); };

    toggle() {
        this.c.toggle();
        if (this.c.open) { this.lastCycle = performance.now(); this.loop(); }
        else { cancelAnimationFrame(this.raf); this.canvas.style.display = this.thumb.style.display = "none"; }
        this.d.onToggle?.(this.c.open);
    }
    private loop = () => {
        if (!this.c.open) return;
        const now = performance.now();
        for (; now - this.lastCycle >= 20; this.lastCycle += 20) this.c.cycle();
        if (now - this.lastCycle > 200) this.lastCycle = now;
        try { this.draw(Math.floor(now / 20)); } catch (e) { console.warn("[console] draw", e); }
        this.raf = requestAnimationFrame(this.loop);
    };

    /** lw.a */
    private draw(cycle: number) {
        const ui = this.d.ui(), f = this.d.layout(); if (!f) return;
        const W = f.logicalWidth, H = CONSOLE_HEIGHT;
        const cv = this.canvas;
        if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
        Object.assign(cv.style, { display: "block", left: `${f.left}px`, top: `${f.top}px`, width: `${W * f.scale}px`, height: `${H * f.scale}px`, imageRendering: f.crisp ? "pixelated" : "auto" });
        const ctx = cv.getContext("2d")!; ctx.clearRect(0, 0, W, H); ctx.imageSmoothingEnabled = false;
        const a = this.c.alpha / 255;
        ctx.fillStyle = `rgba(51,34,119,${a})`; ctx.fillRect(0, 0, W, H);
        const fonts = ui.painter.fonts, p11 = fonts.get(P11), p12 = fonts.get(P12), b12 = fonts.get(B12);
        const state = () => ({ c: 0xffffff, shadow: 0, base: 0xffffff });
        if (p12 && b12) {
            const lineH = p12.metrics.ascent + p12.metrics.descent + 2, rowH = b12.metrics.ascent + b12.metrics.descent + 2;
            const visible = Math.floor(H / lineH), count = this.c.lines.length;
            const thumbEl = this.thumb;
            if (count > 0) {
                const track = 346 - (lineH + 4), size = Math.trunc(track * visible / (count - 1 + visible));
                let y = 4; if (count > 1) y += Math.trunc((track - size) * (count - 1 - this.c.scroll) / (count - 1));
                Object.assign(thumbEl.style, { display: "block", left: `${f.left + (W - 16) * f.scale}px`, top: `${f.top + y * f.scale}px`, width: `${12 * f.scale}px`, height: `${size * f.scale}px`, background: `rgba(51,34,119,${a})` });
                for (let i = this.c.scroll; this.c.scroll + visible > i && count > i; i++) {
                    const base = H - p12.metrics.descent - rowH - 2 - (i - this.c.scroll) * lineH;
                    const segs = this.c.lines[i].split("\b"), step = Math.trunc((W - 16 - 8) / segs.length);
                    segs.forEach((seg, k) => {
                        const x = 8 + k * step;
                        ctx.save(); ctx.beginPath(); ctx.rect(x, 0, step, H); ctx.clip();
                        ui.painter.drawLine(ctx, p12, seg, x, base, state()); ctx.restore();
                    });
                }
            } else thumbEl.style.display = "none";
            ctx.fillStyle = "#fff"; ctx.fillRect(0, H - rowH, W, 1);
            const text = "--> " + DevConsole.mask(this.c.input);
            ui.painter.drawLine(ctx, b12, text, 10, H - 1 - b12.metrics.descent, state());
            if (cycle % 30 <= 15) { // opaque for the first 16 of 30 cycles (eba.t % 30 > 15 is the transparent half)
                const x = measureText(b12.metrics, "--> " + DevConsole.mask(this.c.input.slice(0, this.c.caret))) + 10;
                ctx.fillStyle = "#fff"; ctx.fillRect(x, H - 11 - b12.metrics.descent, 1, 12);
            }
        }
        if (p11) ui.painter.drawLine(ctx, p11, "Build: 623", W - 25 - measureText(p11.metrics, "Build: 623"), 330, state());
    }

    dispose() {
        cancelAnimationFrame(this.raf);
        window.removeEventListener("keydown", this.onKeyDown, true); window.removeEventListener("wheel", this.onWheel, true);
        window.removeEventListener("paste", this.onPaste, true); window.removeEventListener("copy", this.onCopy, true);
        this.canvas.remove(); this.thumb.remove();
    }
}
