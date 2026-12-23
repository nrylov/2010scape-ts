/**
 * Countdown of the server's SystemUpdate packet (client `rh.C`), read by CS2 command 3317. The original takes one off every 20 ms client
 * cycle; here it follows the clock, because browsers slow the timers of hidden tabs down and the server does not wait for them.
 */
export const systemUpdate = {
    start: 0,
    startedAt: 0,
    shown: 0,
    /** In the world the u16 counts 600 ms ticks (30 cycles each); on the lobby screen the client scales by 2.5 (ii.java handler). 0 cancels. */
    set(value: number, lobby = false, now = performance.now()) { this.start = lobby ? Math.floor(value * 2.5) : value * 30; this.startedAt = now; this.shown = -1; },
    /** Cycles left; the original stops at 1, so the text stays at 0:00 until the server ends the session. */
    left(now = performance.now()) { return this.start > 1 ? Math.max(1, this.start - Math.floor(Math.max(0, now - this.startedAt) / 20)) : this.start; },
    get cycles() { return this.left(); },
    /** True when the text of the countdown (whole seconds) changed: its interfaces listen to the misc transmit (`ku.g`, hook 1422). */
    tick(now = performance.now()) {
        const left = this.left(now), second = left ? 1 + Math.floor(left / 50) : 0, changed = second !== this.shown;
        this.shown = second;
        return changed;
    },
    clear() { this.start = 0; },
};
