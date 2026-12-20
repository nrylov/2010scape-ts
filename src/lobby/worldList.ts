/*
 * Client-side world list of the original 623 lobby (client wi.a / tda.a / or.a, classes `io`, `mfa`, `ac.g`).
 * The server sends packet 76 on the lobby connection after a world-list request (opcode 49 carrying the cached
 * checksum): a processing flag byte, version 2, a "full" flag, optionally the country table, world range and
 * per-world records plus the checksum, and always the per-world player counts. AGPL-3.0-only.
 */
import { Reader } from "../game/shared/binary.ts";

export interface WorldCountry { flag: number; name: string }

/** One world (client `io`): `flags` bit 0 = members, `players` = `io.i` (-1 unknown), `ping` = `io.m` (-1 unknown). */
export interface WorldEntry {
    id: number; host: string; activity: string; flags: number; country: number; players: number; ping: number;
}

/** `un.r` / gjstr2: a version byte (0) followed by a terminated string. */
function jstr2(r: Reader): string { r.u8(); return r.text(); }

export class WorldListState {
    countries: WorldCountry[] = [];
    worlds: WorldEntry[] = [];
    /** `bq.T`: checksum of the full list, echoed in the next request so the server can skip the static part. */
    checksum = 0;
    /** `ap.x`: a request is in flight. */
    pending = false;
    /** `pca.F`: when the last list arrived (ms). */
    refreshedAt = 0;
    loaded = false;
    /** Applied by the lobby packet pump; returns false for an unsupported version like `wi.a`. */
    apply(body: Uint8Array, now = Date.now()): boolean {
        const r = new Reader(body);
        r.u8(); // processing flag (iq.a's `bl2`)
        if (r.u8() !== 2) return false;
        const full = r.u8() === 1;
        if (full) {
            this.countries = Array.from({ length: r.smart() }, () => ({ flag: r.smart(), name: jstr2(r) }));
            const min = r.smart(); r.smart(); const count = r.smart();
            this.worlds = [];
            for (let i = 0; i < count; i++) {
                const index = r.smart(), country = r.u8(), flags = r.i32(), activity = jstr2(r), host = jstr2(r);
                this.worlds.push({ id: min + index, country, flags, activity, host, players: -1, ping: -1 });
            }
            this.checksum = r.i32();
            this.loaded = true;
        }
        const min = this.worlds.reduce((m, w) => Math.min(m, w.id), Infinity);
        for (let i = 0; i < this.worlds.length; i++) {
            const index = r.smart(), count = r.u16();
            const world = this.worlds.find((w) => w.id === min + index);
            if (world) world.players = count === 0xffff ? -1 : count;
        }
        this.pending = false;
        this.refreshedAt = now;
        return true;
    }
    byId(id: number) { return this.worlds.find((w) => w.id === id); }
    country(index: number): WorldCountry { return this.countries[index] ?? { flag: 0, name: "" }; }
}
