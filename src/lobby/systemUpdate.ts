/** Countdown of the server's SystemUpdate packet (client `rh.C`), read by CS2 command 3317 and decremented every 20 ms client cycle. */
export const systemUpdate = {
    cycles: 0,
    /** In the world the u16 counts 600 ms ticks (30 cycles each); on the lobby screen the client scales by 2.5 (ii.java handler). */
    set(value: number, lobby = false) { this.cycles = lobby ? Math.floor(value * 2.5) : value * 30; },
    tick() { if (this.cycles > 1) this.cycles--; },
    clear() { this.cycles = 0; },
};
