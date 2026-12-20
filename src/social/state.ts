/*
 * Friend, ignore and clan-chat state of the 623 client (static arrays im.h/kk.z/sc.q/jg.k/ne.j/of.C for friends,
 * uaa.c/ui.e/ks.A/te.t/mfa.c for ignores, pd.f/ts.x/bm.a/nj.b/ev.d for the clan channel, jea.m = list load state).
 * Read by the CS2 commands 3600-3633. AGPL-3.0-only.
 */
import { nameKey, sameName } from "./names";

export interface Friend { name: string; prev: string; world: number; worldName: string; rank: number; flag: boolean }
export interface Ignore { name: string; display: string; prev: string; prevDisplay: string; temporary: boolean }
export interface ClanMember { name: string; display: string; key: string; world: number; rank: number; worldName: string }
export interface ClanChannel { owner: string; channel: string; kick: number; members: ClanMember[] }

export const MAX_FRIENDS = 200, MAX_IGNORES = 100;

export class SocialState {
    /** jea.m: 0 = nothing received, 1 = loading, 2 = friend list loaded. */
    listState: 0 | 1 | 2 = 0;
    friends: Friend[] = [];
    ignores: Ignore[] = [];
    clan: ClanChannel | null = null;
    /** nj.b: the local player's rank in the clan channel. */
    clanRank = 0;
    /** CS2 5001 filters: public / private / trade (the packets 44 and 89 set them). */
    publicStatus = 0; privateStatus = 0; tradeStatus = 0;
    /** rca.rb / op.e: ids of the last 100 private/clan messages, a repeated id is dropped. */
    private readonly seen: number[] = [];

    reset() { this.listState = 0; this.friends = []; this.ignores = []; this.clan = null; this.clanRank = 0; this.seen.length = 0; }

    /** True when the message id was already shown (remembers it otherwise). */
    duplicate(id: number): boolean {
        if (this.seen.includes(id)) return true;
        this.seen.push(id); if (this.seen.length > 100) this.seen.shift();
        return false;
    }
    /** tl.a: ignore-list membership by display name (current or previous). */
    isIgnored(name: string | null | undefined): boolean {
        if (!name) return false;
        return this.ignores.some(i => sameName(name, i.display) || sameName(name, i.prevDisplay));
    }
    /** vb.a: friends by name (the caller handles the local player). */
    isFriend(name: string | null | undefined): boolean { return !!name && this.friends.some(f => sameName(name, f.name)); }
    /** nr.a: friend index or -1. */
    friendIndex(name: string | null | undefined): number { return name ? this.friends.findIndex(f => sameName(name, f.name)) : -1; }
    hasFriend(key: string): boolean { return this.friends.some(f => nameKey(f.name) === key || (f.prev !== "" && nameKey(f.prev) === key)); }
    hasIgnore(key: string): boolean { return this.ignores.some(i => nameKey(i.name) === key || (i.prev !== "" && nameKey(i.prev) === key)); }
}
