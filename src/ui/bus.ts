/**
 * Hand-off between the network layer and the native 623 interface host: packets that arrive before the
 * host exists (right after the handshake) are queued and flushed when it subscribes.
 */
type Listener = (opcode: number, data: Uint8Array) => void;
class Rs623Bus {
    private listener?: Listener;
    private queue: { opcode: number; data: Uint8Array }[] = [];
    /** Pseudo-opcodes the login host consumes before the game interface host sees the packet. */
    private readonly interceptors = new Set<(opcode: number, data: Uint8Array) => boolean>();
    intercept(fn: (opcode: number, data: Uint8Array) => boolean): () => void {
        this.interceptors.add(fn);
        return () => { this.interceptors.delete(fn); };
    }
    push(opcode: number, data: Uint8Array): void {
        for (const fn of this.interceptors) if (fn(opcode, data)) return;
        if (this.listener) this.listener(opcode, data);
        else this.queue.push({ opcode, data });
    }
    subscribe(listener: Listener): () => void {
        this.listener = listener;
        const pending = this.queue;
        this.queue = [];
        for (const p of pending) listener(p.opcode, p.data);
        return () => { if (this.listener === listener) this.listener = undefined; };
    }
    reset(): void { this.queue = []; }
}
export const rs623Bus = new Rs623Bus();
