/*
 * Mouse, wheel, drag and keyboard input for the native 623 widget tree. The dispatch follows the original client's
 * per-cycle widget walk (client.a in the decompiled gamepack): widgets are visited in paint order; every widget
 * under the pointer gets click (1400), held (1411), release (1402), click-repeat (1401), mouse-over (1403),
 * mouse-repeat (1412) and mouse-leave (1404) hooks; a noClickThrough widget cancels the events of those below it;
 * wheel -> onScroll (1417, delta in the mouse-Y slot); keys -> onKey (1419) on every visible widget that has the
 * hook, plus the widgets' own key bindings (ops 1-10 / "use"); a press on a draggable widget starts a drag after the
 * widget's dead zone/time (onDrag 1405 while dragging, onDragComplete 1410 + packet 46 on release).
 * Menu actions and IF_BUTTON packets use `Rs623Outgoing`. AGPL-3.0-only (same project as the runtime).
 */
import type { PaintHit } from "./painter";
import type { WidgetInstance } from "./state";
import type { NativeInterfaces } from "./runtime";
import type { Rs623Outgoing } from "./outgoing";
import { Rs623Menu, MenuOp, type MenuEntry } from "./menu";
import { baseAction } from "../menu/actions";
import { makeEntry } from "../menu/model";

/** AWT virtual key code -> Jagex key code (table gj.k of the decompiled client). */
export const JAGEX_KEYS: Readonly<Record<number, number>> = {
    8: 85, 9: 80, 10: 84, 12: 91, 16: 81, 17: 82, 18: 86, 27: 13, 32: 83, 33: 104, 34: 105, 35: 103, 36: 102, 37: 96, 38: 98, 39: 97, 40: 99,
    48: 25, 49: 16, 50: 17, 51: 18, 52: 19, 53: 20, 54: 21, 55: 22, 56: 23, 57: 24,
    65: 48, 66: 68, 67: 66, 68: 50, 69: 34, 70: 51, 71: 52, 72: 53, 73: 39, 74: 54, 75: 55, 76: 56, 77: 70, 78: 69, 79: 40, 80: 41, 81: 32,
    82: 35, 83: 49, 84: 36, 85: 38, 86: 67, 87: 33, 88: 65, 89: 37, 90: 64,
    96: 228, 97: 231, 98: 227, 99: 233, 100: 224, 101: 219, 102: 225, 103: 230, 104: 226, 105: 232, 106: 89, 107: 87, 109: 88, 110: 229, 111: 90,
    112: 1, 113: 2, 114: 3, 115: 4, 116: 5, 117: 6, 118: 7, 119: 8, 120: 9, 121: 10, 122: 11, 123: 12, 127: 101, 155: 100,
};
export const JK = { Shift: 81, Ctrl: 82, Alt: 86, Enter: 84, Backspace: 85, Esc: 13 } as const;

/** Hooks that make a widget interactive for pointer events. */
const POINTER_HOOKS = [1400, 1401, 1402, 1403, 1404, 1411, 1412, 1417] as const;

interface WState { armed: boolean; over: boolean }
interface Pending { widget: WidgetInstance; command: number; ctx: { mouseX?: number; mouseY?: number; operation?: number; keyCode?: number; keyChar?: number }; over?: WState }

/** Selected item/spell component (R70): `cursor` = pe.j (target cursor), `leaveCursor` = hba.b (default cursor of every entry while active). */
export interface TargetSource { hash: number; slot: number; item: number; verb: string; name: string; mask: number; widget: WidgetInstance; cursor: number; leaveCursor: number }
export interface DragState { source: WidgetInstance; startX: number; startY: number; frames: number; active: boolean; x: number; y: number }

export interface InputHost {
    readonly runtime: NativeInterfaces;
    readonly out: Rs623Outgoing;
    readonly menu: Rs623Menu;
    hits(): readonly PaintHit[];
    /** Called whenever input changed what must be drawn (hover menu text, drag icon, open menu). */
    invalidate(): void;
    /** Runs the entry of a widget op locally (onOp hook) and tells the server (IF_BUTTON). */
    frameSize(): { width: number; height: number };
    /** Opens `menu` at the point (a left click whose default entry is op 6-10 behaves as a right click, R10). */
    openMenu?(menu: Rs623Menu, x: number, y: number): void;
    /** Options > Number of mouse buttons = one (varp 170). */
    oneButtonMouse?(): boolean;
    /**
     * Entries a content-type component adds in the widget walk right after its own widget entries (client.java:1512-1558: the minimap's
     * Walk here, R58), so components painted above it still end up on top of the menu.
     */
    contentEntries?(menu: Rs623Menu, hit: PaintHit, x: number, y: number): void;
    /** Entries added after the whole walk (rba.a -> rw.a: world-map element ops, R67). */
    afterWalk?(menu: Rs623Menu, x: number, y: number): void;
}

export class Rs623Input {
    pointer = { x: -1, y: -1, down: false, inside: false };
    target: TargetSource | null = null;
    drag: DragState | null = null;
    private readonly states = new WeakMap<WidgetInstance, WState>();
    private pressQueue: { x: number; y: number }[] = [];
    private wheel = 0;
    private keyQueue: { code: number; char: number; mods: number }[] = [];
    /** Plugin hook (src/plugins/host.ts): final reorder of a finished menu (bottom -> top) for the pointer position. */
    reorder?: (entries: MenuEntry[], x: number, y: number) => MenuEntry[];
    /** Set by the host while typed characters must not reach the widgets' key hooks (chat gated behind Enter; key codes still pass). */
    textBlocked = false;
    private readonly held = new Set<number>();
    private readonly bindingNext = new WeakMap<WidgetInstance, number[]>();
    private cycle = 0;
    private busy = false;
    /** Number of widget events fired (diagnostics / tests). */
    fired = 0;

    constructor(private readonly host: InputHost) {}

    // ---------------------------------------------------------------- DOM ingestion
    move(x: number, y: number) { this.pointer.x = x; this.pointer.y = y; this.pointer.inside = true; }
    leave() { this.pointer.inside = false; this.pointer.down = false; }
    press(x: number, y: number) { this.move(x, y); this.pointer.down = true; this.pressQueue.push({ x, y }); }
    release(x: number, y: number) { this.move(x, y); this.pointer.down = false; }
    wheelBy(delta: number) { this.wheel += delta > 0 ? 1 : -1; }
    keyDown(awtCode: number, char: number, mods: number, repeat = false) {
        const code = JAGEX_KEYS[awtCode] ?? 0;
        if (code && !repeat) this.reportKey(code);
        if (code) { this.held.add(code); this.keyQueue.push({ code, char: 0, mods }); }
        if (char && !this.textBlocked) this.keyQueue.push({ code: -1, char, mods });
    }
    /** Key presses are reported to the server once per cycle (client uba.a, packet 19: Jagex code + delay in 50 ms units); the server uses them for the dialogue shortcuts. */
    private readonly reports: { code: number; delay: number }[] = [];
    private lastReport = 0;
    private reportKey(code: number) {
        if (this.reports.length >= 75) return; // the client queues at most 75 per cycle (client.k)
        const now = performance.now();
        this.reports.push({ code, delay: this.lastReport ? Math.floor((now - this.lastReport) / 50) : 0 });
        this.lastReport = now;
    }
    private flushKeyReports() {
        if (!this.reports.length) return;
        const batch = this.reports.splice(0);
        this.host.out.keys(batch);
    }
    keyUp(awtCode: number) { const code = JAGEX_KEYS[awtCode]; if (code) this.held.delete(code); }
    blur() { this.held.clear(); this.pointer.down = false; }
    isHeld(jagexCode: number) { return this.held.has(jagexCode); }
    get modifiers() { return (this.held.has(JK.Ctrl) ? 1 : 0) | (this.held.has(JK.Alt) ? 2 : 0) | (this.held.has(JK.Shift) ? 4 : 0); }

    // ---------------------------------------------------------------- queries
    private inside(h: PaintHit, x = this.pointer.x, y = this.pointer.y) { return x >= h.clip[0] && y >= h.clip[1] && x < h.clip[2] && y < h.clip[3]; }
    /** Hits under the pointer, bottom -> top. */
    hitsAt(x: number, y: number): PaintHit[] { return this.host.hits().filter((h) => h.widget.alive && this.inside(h, x, y)); }

    /** Ops enabled for a widget: [opNumber 1-10, text]; mirrors saa.a (bit n+1 of the settings and a non-blank text). */
    opsOf(w: WidgetInstance): [number, string][] {
        const settings = this.host.runtime.settings(w), out: [number, string][] = [];
        for (let n = 0; n < 10; n++) {
            if (!((settings >>> (n + 1)) & 1) && !this.hasHook(w, 1409)) continue; // saa.a: events bit or an onOp hook (R62)
            const text = w.options[n];
            if (text && text.trim() !== "") out.push([n + 1, text]);
        }
        return out;
    }
    targetMask(w: WidgetInstance) { return (this.host.runtime.settings(w) >>> 11) & 127; }
    dragDepth(w: WidgetInstance) { return (this.host.runtime.settings(w) >>> 18) & 7; }
    isDropTarget(w: WidgetInstance) { return ((this.host.runtime.settings(w) >>> 21) & 1) !== 0; }
    /** True when some visible widget wants key events (a 1419 hook), e.g. the chat box. */
    wantsKeys(): boolean { return this.host.hits().some((h) => h.widget.alive && (this.hasHook(h.widget, 1419) || h.widget.keyBindings.size > 0)); }
    /** True when a visible widget has a key binding for this AWT key, so the browser's own action (F1 help, F5 reload) must not run. */
    bindsKey(awtCode: number): boolean { const code = JAGEX_KEYS[awtCode]; return !!code && this.host.hits().some((h) => h.widget.alive && [...h.widget.keyBindings.values()].some((b) => b.key === code)); }
    private isUseTarget(w: WidgetInstance) { return ((this.host.runtime.settings(w) >>> 22) & 1) !== 0; }

    /** Adds the menu entries of one widget (ag.a:117-157): target, ops 10..6, Use, ops 5..1, Continue. Later = higher. */
    addWidgetEntries(menu: Rs623Menu, w: WidgetInstance) {
        const q = w.childIndex, item = w.itemId, s = w.id, base = { widget: w, q, s, item };
        const e = (option: string, target: string, action: number, key = 0) => menu.add(makeEntry({ option, target, action, key, ...base }));
        const cursorOf = (n: number) => w.cursors.get(n - 1) ?? -1;
        if (this.target && this.isUseTarget(w) && (this.target.mask & 0x20) !== 0)
            menu.add(makeEntry({ option: this.target.verb, target: `${this.target.name} -> ${w.opBase}`, action: MenuOp.UseOnWidget, cursor: this.target.cursor, ...base }));
        const ops = this.opsOf(w);
        for (let n = 10; n >= 6; n--) { const op = ops.find((o) => o[0] === n); if (op) menu.add(makeEntry({ option: op[1], target: w.opBase, action: MenuOp.IfOpLow, key: n, cursor: cursorOf(n), ...base })); }
        // R61c: the "Use" entry needs a target mask AND a non-blank target verb Xc (cache or CS2 cc_settargetverb); there is no fallback.
        if (this.targetMask(w) !== 0 && w.targetVerb.trim() !== "") menu.add(makeEntry({ option: w.targetVerb, target: w.opBase, action: MenuOp.Use, cursor: w.pauseCursor, ...base }));
        for (let n = 5; n >= 1; n--) { const op = ops.find((o) => o[0] === n); if (op) menu.add(makeEntry({ option: op[1], target: w.opBase, action: MenuOp.IfOp, key: n, cursor: cursorOf(n), ...base })); }
        if ((this.host.runtime.settings(w) & 1) !== 0) e(w.pauseText ?? "Continue", "", MenuOp.Continue);
    }

    /** Rebuilds the menu list for the pointer position (everything under it, parents first), then reorders it (R5). */
    buildMenu(menu: Rs623Menu = this.host.menu, x = this.pointer.x, y = this.pointer.y): Rs623Menu {
        menu.defaultCursor = this.target?.leaveCursor ?? -1; // hba.b is only kept while a target is active (uba.a:497)
        menu.reset();
        for (const h of this.hitsAt(x, y)) {
            if (h.widget.noClickThrough) { menu.reset(); } // R4 (client.java:1408-1429): a click-blocking component wipes everything below it
            this.addWidgetEntries(menu, h.widget);
            this.host.contentEntries?.(menu, h, x, y);
        }
        this.host.afterWalk?.(menu, x, y);
        menu.finalize();
        if (this.reorder) menu.entries = this.reorder(menu.entries, x, y);
        return menu;
    }

    // ---------------------------------------------------------------- menu actions
    /** Executes a menu entry the way uba.a does (R80), then leaves target mode (R60) unless it only selected one. */
    perform(e: MenuEntry) {
        const w = e.widget, code = baseAction(e.action);
        switch (code) {
            case MenuOp.IfOp: case MenuOp.IfOpLow:
                if (w) this.operate(w, e.key, e.q, e.item);
                break;
            case MenuOp.Continue: this.host.out.resumePauseButton(e.s, e.q); break;
            case MenuOp.Use: if (w) this.selectTarget(w); break;
            case MenuOp.UseOnWidget:
                if (this.target) {
                    const t = this.target;
                    this.host.out.widgetOnWidget(t.hash, t.slot, t.item, e.s, e.q, e.item);
                }
                break;
            case MenuOp.Cancel: break;
            default: e.run?.();
        }
        if (code !== MenuOp.Use) this.cancelTarget();
        this.host.invalidate();
    }
    /** bda.a: runs the widget's onOp hook with the op number, then sends IF_BUTTON<op>. */
    operate(w: WidgetInstance, op: number, slot = w.childIndex, item = w.itemId) {
        const hook = w.listeners.get(1409);
        if (hook && hook[0] !== -1) this.fire({ widget: w, command: 1409, ctx: { operation: op } });
        this.host.out.ifButton(op, w.id, slot, item);
    }
    /** A key binding's op (bda.a): the onOp hook always runs, the click is sent only when the server or cache enabled that op. */
    private keyOperate(w: WidgetInstance, op: number) {
        const hook = w.listeners.get(1409);
        if (hook && hook[0] !== -1) this.fire({ widget: w, command: 1409, ctx: { operation: op } });
        if ((this.host.runtime.settings(w) >>> op) & 1) this.host.out.ifButton(op, w.id, -1, -1);
    }
    /** wa.a + ml.a: the widget becomes the "use" source. */
    selectTarget(w: WidgetInstance) {
        this.cancelTarget(); // uba.a:674 clears a previous selection first (qd.a)
        this.target = { hash: w.id, slot: w.childIndex, item: w.itemId, verb: w.targetVerb.trim() !== "" ? w.targetVerb : "Null", name: `${w.opBase}<col=ffffff>`, mask: this.targetMask(w), widget: w, cursor: w.targetOverCursor, leaveCursor: w.targetLeaveCursor };
        // Target-mode cursor/verb come from the widget; onTargetEnter (1416) hooks run on it.
        const enter = w.listeners.get(1416);
        if (enter && enter[0] !== -1) this.fire({ widget: w, command: 1416, ctx: {} });
    }
    cancelTarget() {
        if (!this.target) return;
        const w = this.target.widget; this.target = null;
        if (w.alive) { const leave = w.listeners.get(1406); if (leave && leave[0] !== -1) this.fire({ widget: w, command: 1406, ctx: {} }); }
    }

    // ---------------------------------------------------------------- the per-cycle walk
    private fire(p: Pending) {
        this.fired++;
        this.host.runtime.event(p.widget, p.command, p.ctx).catch(() => {});
    }
    private state(w: WidgetInstance): WState { let s = this.states.get(w); if (!s) this.states.set(w, s = { armed: false, over: false }); return s; }
    private hasHook(w: WidgetInstance, cmd: number) { const h = w.listeners.get(cmd); return !!h && h[0] !== -1; }

    /** One game cycle (20 ms): hover/click/hold/scroll hooks, key bindings and key hooks, drag tracking. */
    step() {
        if (this.busy) return;
        this.cycle++;
        if (this.target && !this.target.widget.alive) this.cancelTarget(); // client.java:1764: the selected component is gone (interface closed) -> qd.a
        const hits = this.host.hits();
        const menuOpen = this.host.menu.open;
        const dragging = !!this.drag?.active;
        const press = this.pressQueue.shift();
        this.pressQueue.length = 0;
        const wheel = this.wheel; this.wheel = 0;
        const { x, y } = this.pointer;
        const events: Pending[] = [];
        const pointerLive = this.pointer.inside && !menuOpen && !dragging;
        for (const h of hits) {
            const w = h.widget;
            if (!w.alive) continue;
            const inside = pointerLive && this.inside(h);
            const clicked = !!press && !menuOpen && !dragging && this.inside(h, press.x, press.y);
            if (inside && w.noClickThrough) {
                for (const p of events) if (p.over) p.over.over = false;
                events.length = 0;
            }
            // Cheap exit: widgets without pointer hooks hold no state.
            let any = false;
            for (const c of POINTER_HOOKS) if (this.hasHook(w, c)) { any = true; break; }
            if (!any) continue;
            const st = this.state(w);
            const ctx = { mouseX: x - h.x, mouseY: y - h.y };
            const held = inside && this.pointer.down;
            if (inside && wheel !== 0 && this.hasHook(w, 1417)) events.push({ widget: w, command: 1417, ctx: { mouseX: ctx.mouseX, mouseY: wheel } });
            if (!st.armed && clicked) { st.armed = true; if (this.hasHook(w, 1400)) events.push({ widget: w, command: 1400, ctx: { mouseX: press!.x - h.x, mouseY: press!.y - h.y } }); }
            if (st.armed && held && this.hasHook(w, 1411)) events.push({ widget: w, command: 1411, ctx });
            if (st.armed && !held && !this.pointer.down) { st.armed = false; if (this.hasHook(w, 1402)) events.push({ widget: w, command: 1402, ctx }); }
            else if (st.armed && !held && this.pointer.down && !inside) { /* stays armed until release */ }
            if (held && this.hasHook(w, 1401)) events.push({ widget: w, command: 1401, ctx });
            if (!st.over && inside) { st.over = true; if (this.hasHook(w, 1403)) events.push({ widget: w, command: 1403, ctx, over: st }); }
            else if (st.over && inside) { if (this.hasHook(w, 1412)) events.push({ widget: w, command: 1412, ctx, over: st }); }
            else if (st.over && !inside) { st.over = false; if (this.hasHook(w, 1404)) events.push({ widget: w, command: 1404, ctx }); }
        }
        // Keys: widget key bindings (ops/use) and onKey hooks.
        const keys = this.keyQueue; this.keyQueue = [];
        this.flushKeyReports();
        if (hits.length) this.processKeys(hits, keys);
        for (const p of events) this.fire(p);
        this.stepDrag();
        if (events.length || keys.length) this.host.invalidate();
    }

    private processKeys(hits: readonly PaintHit[], keys: { code: number; char: number; mods: number }[]) {
        const shift = this.held.has(JK.Shift), ctrl = this.held.has(JK.Ctrl), alt = this.held.has(JK.Alt);
        for (const h of hits) {
            const w = h.widget;
            if (!w.alive) continue;
            if (w.keyBindings.size) {
                let next = this.bindingNext.get(w); if (!next) this.bindingNext.set(w, next = []);
                for (const [slot, b] of w.keyBindings) {
                    // a tap released before this cycle ran is still in the queue
                    if (b.key <= 0 || !(this.held.has(b.key) || keys.some((k) => k.code === b.key))) { next[slot] = 0; continue; }
                    if ((next[slot] ?? 0) > this.cycle) continue;
                    const m = b.modifier;
                    if (m !== 0 && (((m & 8) !== 0 && (alt || ctrl || shift)) || ((m & 2) !== 0 && !alt) || ((m & 1) !== 0 && !ctrl) || ((m & 4) !== 0 && !shift))) continue;
                    next[slot] = b.rate !== 0 ? this.cycle + b.rate : Infinity; // client.java: rate 0 fires once per press
                    if (slot < 10) this.keyOperate(w, slot + 1);
                    else if (slot === 10) this.selectTarget(w);
                }
            }
            if (keys.length && this.hasHook(w, 1419)) for (const k of keys) this.fire({ widget: w, command: 1419, ctx: { keyCode: k.code, keyChar: k.char } });
        }
    }

    // ---------------------------------------------------------------- drag and drop (rm.a / vo.a)
    /** Called on left press: starts tracking a drag when the widget under the pointer is a drag source. */
    beginPress(x: number, y: number): WidgetInstance | null {
        const hits = this.hitsAt(x, y);
        for (let i = hits.length - 1; i >= 0; i--) {
            const w = hits[i].widget;
            if (this.dragDepth(w) > 0 && w.type !== 0) { this.drag = { source: w, startX: x, startY: y, frames: 0, active: false, x, y }; return w; }
        }
        return null;
    }
    private stepDrag() {
        const d = this.drag; if (!d) return;
        if (!d.source.alive) { this.drag = null; return; }
        d.frames++; d.x = this.pointer.x; d.y = this.pointer.y;
        if (this.pointer.down) {
            if (!d.active && d.frames > d.source.dragDeadTime) {
                const dx = d.x - d.startX, dy = d.y - d.startY, z = d.source.dragDeadZone;
                if (z < dx || -z > dx || z < dy || -z > dy) d.active = true;
            }
            if (d.active && this.hasHook(d.source, 1405)) this.fire({ widget: d.source, command: 1405, ctx: { mouseX: d.x, mouseY: d.y } });
            this.host.invalidate();
        }
    }
    /** Called on left release. Returns true when it consumed the click (it was a drag, or a deferred op ran). */
    endPress(x: number, y: number): boolean {
        const d = this.drag; this.drag = null;
        if (!d) return false;
        if (d.active) this.cancelTarget(); // rm.a:83 leaves target mode when a drag completes
        if (!d.active) {
            // No drag happened: the click performs the default entry (deferred from the press).
            const menu = this.buildMenu(this.host.menu, x, y);
            const top = menu.top;
            if (top && (top.action % 2000 === MenuOp.IfOpLow || (this.host.oneButtonMouse?.() && menu.count > 2)) && this.host.openMenu) this.host.openMenu(menu, x, y); // one-button mouse (varp 170): a choice opens the menu
            else if (top) this.perform(top);
            return true;
        }
        const hits = this.hitsAt(x, y);
        let target: WidgetInstance | null = null;
        for (let i = hits.length - 1; i >= 0; i--) { const w = hits[i].widget; if (w !== d.source && this.isDropTarget(w)) { target = w; break; } }
        if (this.hasHook(d.source, 1410)) this.host.runtime.event(d.source, 1410, { mouseX: x, mouseY: y, target: target ? { id: target.id, child: target.childIndex } : null }).catch(() => {});
        if (target && this.dragDepth(d.source) > 0) {
            this.host.out.drag(d.source.id, d.source.childIndex, d.source.itemId, target.id, target.childIndex, target.itemId);
        }
        this.host.invalidate();
        return true;
    }
}
