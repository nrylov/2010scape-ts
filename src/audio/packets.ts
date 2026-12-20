/**
 * Server audio packets of revision 623 (ii.java handlers, local reference 623-clean-cfr; field order from
 * docs/protocol-623.md and the decompiled readers). Pure functions: no engine state.
 */
import { Reader } from "../game/shared/binary";
import { ServerOp } from "../game/shared/protocol";

/** Music 62 (size 4): add8 delay, addLe16 track (65535 = none), sub8 volume. ok.a(delay, volume, _, track). */
export interface MusicPacket { delay: number; track: number; volume: number }
export function decodeMusic(body: Uint8Array): MusicPacket {
    const r = new Reader(body);
    const delay = r.add8();
    let track = r.addLe16(); if (track === 65535) track = -1;
    const volume = r.sub8();
    return { delay, track, volume };
}

/** Jingle 85 (size 6): le16 id (65535 = none), neg8 volume, u24 ignored. bh.a(_, volume, _, id). */
export interface JinglePacket { id: number; volume: number }
export function decodeJingle(body: Uint8Array): JinglePacket {
    const r = new Reader(body);
    let id = r.le16(); if (id === 65535) id = -1;
    const volume = r.neg8();
    return { id, volume };
}

/** SoundEffect 92 (size 8): u16 id, u8 repeat, u16 delay, u8 volume, u16 rate (ie.a); VorbisSound 37 (size 6) has no rate (hi.a, rate 256). */
export interface SoundPacket { vorbis: boolean; id: number; repeat: number; delay: number; volume: number; rate: number }
export function decodeSound(op: number, body: Uint8Array): SoundPacket {
    const r = new Reader(body);
    let id = r.u16(); if (id === 65535) id = -1;
    const repeat = r.u8(), delay = r.u16(), volume = r.u8();
    const vorbis = op === ServerOp.VorbisSound;
    return { vorbis, id, repeat, delay, volume, rate: vorbis ? 256 : r.u16() };
}

export const AUDIO_OPS: ReadonlySet<number> = new Set([ServerOp.Music, ServerOp.Jingle, ServerOp.SoundEffect, ServerOp.VorbisSound]);
