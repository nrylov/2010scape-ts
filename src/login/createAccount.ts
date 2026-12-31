/*
 * The title screen's "Create Account" form (interface 673): the name check (CS2 5604) and the registration (5605) each
 * open their own connection, send one request and read a status byte (client `ub.a` / `lea.a` / `pc.b`, connection
 * types 21 and 22). AGPL-3.0-only.
 */
import { rsa } from "../game/shared/crypto.ts";
import { Writer } from "../game/shared/binary.ts";
import { ResponseCode } from "./session.ts";

export interface AccountKey { modulus: string; exponent?: string }

const BASE37 = "_abcdefghijklmnopqrstuvwxyz0123456789";

function nameLong(w: Writer, name: string): Writer {
    let v = 0n;
    for (const c of name.toLowerCase().slice(0, 12)) v = v * 37n + BigInt(Math.max(BASE37.indexOf(c === " " ? "_" : c), 0));
    while (v !== 0n && v % 37n === 0n) v /= 37n;
    return w.i32(Number(v >> 32n)).i32(Number(v & 0xffffffffn));
}

export function checkNamePacket(name: string): Uint8Array {
    return nameLong(new Writer().u8(21), name).u8(0).finish();
}

export function createAccountPacket(name: string, password: string, key: AccountKey): Uint8Array {
    const secure = nameLong(new Writer().u8(10).u16(Math.floor(Math.random() * 65536)), name).u16(0).text(password)
        .i32(0).i32(0).i32(0).i32(0).i32(0).i32(0).i32(0).finish();
    const block = rsa(secure, BigInt("0x" + (key.exponent ?? "10001")), BigInt("0x" + key.modulus));
    const body = new Writer().u16(623).u8(0).u8(0).raw(new Uint8Array(24)).u8(0).u16(block.length).raw(block).finish();
    return new Writer().u8(22).u16(body.length).raw(body).finish();
}

/** Send one registration request; resolves with the server's status byte or the client's own network error codes. */
export function requestAccount(url: string, packet: Uint8Array, timeoutMs = 15_000): Promise<number> {
    return new Promise((resolve) => {
        let socket: WebSocket;
        let settled = false;
        const done = (code: number) => {
            if (settled) return;
            settled = true; clearTimeout(timer);
            try { socket?.close(); } catch { /* already closed */ }
            resolve(code);
        };
        const timer = setTimeout(() => done(ResponseCode.CouldNotConnect), timeoutMs);
        try { socket = new WebSocket(url); }
        catch { done(ResponseCode.ConnectionError); return; }
        socket.binaryType = "arraybuffer";
        socket.onopen = () => socket.send(new Uint8Array(packet));
        socket.onmessage = (e) => { const b = new Uint8Array(e.data as ArrayBuffer); if (b.length) done(b[0]!); };
        socket.onerror = socket.onclose = () => done(ResponseCode.ConnectionError);
    });
}
