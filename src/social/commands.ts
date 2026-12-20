/*
 * CS2 commands 3600-3633 (friend list, ignore list, clan channel) and 5015/5020 (local player name) over the
 * SocialClient state. Stack effects follow ot.java; the table feeds both the ClientHost seam of clientCommands.ts
 * (ops that table lists) and an extension on the interface runtime (the others). AGPL-3.0-only.
 */
import type { ScriptStacks } from "../ui/vm";
import type { ClientHost } from "../ui/clientCommands";
import type { SocialClient } from "./client";
import { formatChannel, stripIcon, sameName } from "./names";

type Arg = number | string;
interface Op { sig: string; run(args: readonly Arg[]): readonly Arg[] | void }

export function socialOps(social: SocialClient, localName: () => string, rights: () => number): ReadonlyMap<number, Op> {
    const s = social.state;
    const loaded = () => s.listState === 2;
    const friend = (i: number) => (loaded() && i >= 0 && i < s.friends.length ? s.friends[i] : undefined);
    const ignore = (i: number) => (s.listState !== 0 && i >= 0 && i < s.ignores.length ? s.ignores[i] : undefined);
    const member = (i: number) => (s.clan && i >= 0 && i < s.clan.members.length ? s.clan.members[i] : undefined);
    const str = (a: readonly Arg[], i: number) => String(a[i] ?? "");
    const num = (a: readonly Arg[], i: number) => Number(a[i] ?? 0);
    const o = new Map<number, Op>();
    const q = (op: number, sig: string, run: Op["run"]) => o.set(op, { sig, run });
    q(3600, "", () => [s.listState === 0 ? -2 : s.listState === 1 ? -1 : s.friends.length]);
    q(3601, "i", a => { const f = friend(num(a, 0)); return f ? [f.name, f.prev] : ["", ""]; });
    q(3602, "i", a => [friend(num(a, 0))?.world ?? 0]);
    q(3603, "i", a => [friend(num(a, 0))?.rank ?? 0]);
    q(3604, "is", a => { social.setFriendRank(num(a, 0), str(a, 1)); return []; });
    q(3605, "s", a => { social.addFriend(str(a, 0)); return []; });
    q(3606, "s", a => { social.removeFriend(str(a, 0)); return []; });
    q(3607, "s", a => { social.addIgnore(str(a, 0), false); return []; });
    q(3608, "s", a => { social.removeIgnore(str(a, 0)); return []; });
    q(3609, "s", a => { const n = stripIcon(str(a, 0)); return [s.isFriend(n) || sameName(n, localName()) ? 1 : 0]; });
    q(3610, "i", a => [friend(num(a, 0))?.worldName ?? ""]);
    q(3611, "", () => [s.clan ? formatChannel(s.clan.channel) : ""]);
    q(3612, "", () => [s.clan ? s.clan.members.length : 0]);
    q(3613, "i", a => [member(num(a, 0))?.name ?? ""]);
    q(3614, "i", a => [member(num(a, 0))?.world ?? 0]);
    q(3615, "i", a => [member(num(a, 0))?.rank ?? 0]);
    q(3616, "", () => [s.clan?.kick ?? 0]);
    q(3617, "s", a => { social.kick(str(a, 0)); return []; });
    q(3618, "", () => [s.clanRank]);
    q(3619, "s", a => { social.joinClan(str(a, 0)); return []; });
    q(3620, "", () => { social.leaveClan(); return []; });
    q(3621, "", () => [s.listState === 0 ? -1 : s.ignores.length]);
    q(3622, "i", a => { const i = ignore(num(a, 0)); return i ? [i.name, i.prev] : ["", ""]; });
    q(3623, "s", a => [s.isIgnored(stripIcon(str(a, 0))) ? 1 : 0]);
    q(3624, "i", a => { const m = member(num(a, 0)); return [m && sameName(m.display, localName()) ? 1 : 0]; });
    q(3625, "", () => [s.clan?.owner ?? ""]);
    q(3626, "i", a => [member(num(a, 0))?.worldName ?? ""]);
    q(3627, "i", a => [friend(num(a, 0))?.flag ? 1 : 0]);
    q(3628, "s", a => [s.friendIndex(stripIcon(str(a, 0)))]);
    q(3630, "s", a => { social.addIgnore(str(a, 0), true); return []; });
    q(3631, "i", a => [ignore(num(a, 0))?.temporary ? 1 : 0]);
    q(3632, "i", a => [member(num(a, 0))?.display ?? ""]);
    q(3633, "i", a => [ignore(num(a, 0))?.display ?? ""]);
    // 5015: the local name as chat shows it, with the rights icon (<img=0> moderator, <img=1> administrator) in front.
    q(5015, "", () => { const r = rights(); return [(r >= 2 ? "<img=1>" : r === 1 ? "<img=0>" : "") + localName()]; });
    q(5020, "", () => [localName()]);
    q(5009, "ss", a => { social.sendPrivate(str(a, 0), str(a, 1)); return []; });
    return o;
}

/** ClientHost for ClientCommands: answers the social entries of CLIENT_SPECS from the same table. */
export function socialHost(ops: ReadonlyMap<number, Op>, fallback: ClientHost = {}): ClientHost {
    return {
        ...fallback,
        request(op, args) { const e = ops.get(op); if (!e) return fallback.request?.(op, args); e.run(args); return true; },
        query(op, args) { const e = ops.get(op); if (!e) return fallback.query?.(op, args); return e.run(args) ?? []; },
    };
}

/** Interface-runtime extension: pops the arguments, runs the op and pushes its results. */
export function socialExtension(ops: ReadonlyMap<number, Op>) {
    return (opcode: number, _secondary: boolean, st: ScriptStacks): boolean => {
        const e = ops.get(opcode);
        if (!e) return false;
        const args: Arg[] = new Array(e.sig.length);
        for (let i = e.sig.length - 1; i >= 0; i--) args[i] = e.sig[i] === "s" ? st.popString() ?? "" : st.popInt();
        for (const r of e.run(args) ?? []) typeof r === "string" ? st.pushString(r) : st.pushInt(r);
        return true;
    };
}
