/*
 * Client side of friends, ignores, private messages, clan chat and chat history. Parses the server packets
 * FriendsUpdate 2, IgnoreList 57, IgnoreUpdate 108, PrivateStatus 89, PublicTradeStatus 44, PrivateMessageFrom 56,
 * PrivateMessageTo 103, ClanMembers 80, ClanMember 46, ClanMessage 109 and Message 4 exactly as the original
 * client's packet loop (ii.java) does and writes the chat-history records its te.a does. The outgoing side
 * mirrors cba.a / jca.a / uea.a / ml.a / gd.a / qfa.a / hq.a / fv.b and ot.java 5009. AGPL-3.0-only.
 */
import { Reader, Writer } from "../game/shared/binary";
import { ClientOp, ServerOp } from "../game/shared/protocol";
import { decodeText, type Huffman } from "../game/shared/huffman";
import type { ChatHistory } from "../ui/chat";
import { SocialState, MAX_FRIENDS, MAX_IGNORES, type Friend, type ClanMember } from "./state";
import { base37Decode, displayName, escapeMarkup, nameKey, sameName } from "./names";

/** Chat record types the client assigns (te.a callers in ii.java). */
export const ChatTypes = {
    Game: 0, ModPublic: 1, Public: 2, PrivateFrom: 3, Notice: 4, FriendStatus: 5, PrivateTo: 6, PrivateFromMod: 7,
    Clan: 9, AutoChat: 17, QuickPrivateFrom: 20,
} as const;

export interface SocialDeps {
    chat: ChatHistory;
    huffman(): Huffman | undefined;
    localName(): string;
    rights(): number;
    worldId(): number;
    send(opcode: number, body: Uint8Array): void;
    /** Chat history changed / friend list (nca.e) / clan channel (cr.h): run the widgets' transmit hooks. */
    transmit(kind: "chat" | "friends" | "clan"): void;
    /** CS2 chat filter state (public, private, trade) that packets 44/89 overwrite. */
    setFilters(publicChat: number | undefined, privateChat: number | undefined, trade: number | undefined): void;
    /** Quick chat text of a message id and its parameter bytes (cache tables); undefined when unavailable. */
    quickChat?(id: number, params: Uint8Array): Promise<string>;
    setTimer?(fn: () => void, ms: number): unknown;
    clearTimer?(handle: unknown): void;
}

/** Rights 4-6 are the server's Ironman, Hardcore and Ultimate helms (frames its cache adds to name_icons): players, not staff. */
const isIronRights = (rights: number) => rights >= 4 && rights <= 6;
export const iconFor = (rights: number) => (isIronRights(rights) ? `<img=${rights}>` : rights >= 2 ? "<img=1>" : rights === 1 ? "<img=0>" : "");
/** Only staff get past the ignore list. */
const ignorable = (rights: number) => rights <= 1 || isIronRights(rights);

export class SocialClient {
    readonly state = new SocialState();
    /** Presence notices waiting their 5 second delay (client list us.d of ni records). */
    /** Quick chat lines resolve their tables first; chaining keeps them in arrival order. */
    private quickLines: Promise<void> = Promise.resolve();
    private readonly notices: { name: string; online: boolean; handle: unknown }[] = [];
    constructor(private readonly deps: SocialDeps) {}

    // ------------------------------------------------------------------ incoming
    /** Returns true when the packet was consumed. */
    packet(op: number, body: Uint8Array): boolean {
        switch (op) {
            case ServerOp.Message: this.message(new Reader(body)); return true;
            case ServerOp.FriendsUpdate: this.friendsUpdate(new Reader(body)); return true;
            case ServerOp.IgnoreList: this.ignoreList(new Reader(body)); return true;
            case ServerOp.IgnoreUpdate: this.ignoreUpdate(new Reader(body)); return true;
            case ServerOp.PrivateStatus: { const s = new Reader(body).u8(); this.state.privateStatus = s; this.deps.setFilters(undefined, s, undefined); this.deps.transmit("friends"); return true; }
            case ServerOp.PublicTradeStatus: {
                const r = new Reader(body), trade = r.add8(), pub = r.sub8();
                this.state.tradeStatus = trade; this.state.publicStatus = pub; this.deps.setFilters(pub, undefined, trade); return true;
            }
            case ServerOp.PrivateMessageFrom: this.privateFrom(new Reader(body)); return true;
            case ServerOp.PrivateMessageTo: this.privateTo(new Reader(body)); return true;
            case ServerOp.ClanMembers: this.clanMembers(body); return true;
            case ServerOp.ClanMember: this.clanMember(new Reader(body)); return true;
            case ServerOp.ClanMessage: this.clanMessage(new Reader(body)); return true;
            case 18: case 23: case 29: case 32: case 65: this.chatVariant(op, body); return true;
            default: return false;
        }
    }

    private line(type: number, text: string, display = "", prefixed = "", raw = "", uid = 0, id = -1, name: string | null = null) {
        this.deps.chat.add(type, text, display, prefixed, raw, uid, id, name);
        this.deps.transmit("chat");
    }
    /** ru.a(4, text): a client-generated notice line (type 4). */
    notice(text: string) { this.line(ChatTypes.Notice, text); }

    /** Huffman text with the client's smart length prefix, markup escaped (sca.a(sb.a(..))). */
    private text(r: Reader): string {
        const h = this.deps.huffman();
        const length = r.smart();
        if (!h) { r.pos += length; return ""; }
        const decoded = h.decompress(r.data, r.pos, length);
        r.pos += decoded.read;
        return escapeMarkup(decodeText(decoded.text));
    }

    /** Message 4 (client gt.k): smart type, i32 uid, u8 flags, [name, [display]], text. Type 99 is a client command. */
    private message(r: Reader) {
        const type = r.smart(), uid = r.i32(), flags = r.u8();
        let name = "", display = "";
        if (flags & 1) { name = r.text(); display = flags & 2 ? r.text() : name; }
        const text = r.text();
        if (type === 99) return;
        if (display !== "" && this.state.isIgnored(display)) return;
        this.line(type, text, name, display, name, uid, -1, null);
    }

    /** Public chat line for the chat box (ii.java fg.o); false when the sender is ignored (overhead text is dropped too). */
    publicChat(name: string, effects: number, rights: number, text: string, own = false): boolean {
        if (!own && ignorable(rights) && this.state.isIgnored(name)) return false;
        const auto = (effects & 0x8000) !== 0;
        const type = rights === 1 || rights === 2 ? (auto ? ChatTypes.AutoChat : ChatTypes.ModPublic) : auto ? ChatTypes.AutoChat : ChatTypes.Public;
        const icon = iconFor(rights);
        this.line(type, escapeMarkup(text), icon + name, icon + name, name, 0, -1, null);
        return true;
    }

    private friendsUpdate(r: Reader) {
        const s = this.state, world = this.deps.worldId();
        while (r.pos < r.data.length) {
            const rename = r.u8() === 1; let name: string | null = r.text(); const prev = r.text();
            const w = r.u16(), rank = r.u8();
            let worldName = "", flag = false;
            if (w > 0) { worldName = r.text(); flag = r.u8() === 1; }
            for (let i = 0; i < s.friends.length && name !== null; i++) {
                const f = s.friends[i];
                if (rename) {
                    if (prev === f.name) { f.name = name; f.prev = prev; name = null; }
                } else if (name === f.name) {
                    if (w !== f.world) { this.presence(name, w); f.world = w; }
                    f.prev = prev; f.worldName = worldName; f.rank = rank; f.flag = flag; name = null;
                }
            }
            if (name === null || s.friends.length >= MAX_FRIENDS) continue;
            s.friends.push({ name, prev, world: w, worldName, rank, flag });
        }
        s.listState = 2;
        // Bubble sort of the client: friends on this world first, then other online friends, then offline.
        const a = s.friends;
        for (let n = a.length; n > 0; n--) {
            let sorted = true;
            for (let i = 0; i < n - 1; i++) {
                const x = a[i], y = a[i + 1];
                if ((x.world !== world && y.world === world) || (x.world === 0 && y.world !== 0)) { a[i] = y; a[i + 1] = x; sorted = false; }
            }
            if (sorted) break;
        }
        this.deps.transmit("friends");
    }

    /** ii.java: a login/logout notice is held 5 s and cancelled by the opposite event (ni records). */
    private presence(name: string, world: number) {
        const online = world > 0, set = this.deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
        const clear = this.deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
        let cancelled = false;
        for (let i = this.notices.length - 1; i >= 0; i--) {
            const n = this.notices[i];
            if (n.name !== name) continue;
            if (online !== n.online) { clear(n.handle); this.notices.splice(i, 1); cancelled = true; }
        }
        if (cancelled) return;
        const entry = { name, online, handle: undefined as unknown };
        entry.handle = set(() => {
            const at = this.notices.indexOf(entry); if (at >= 0) this.notices.splice(at, 1);
            this.line(ChatTypes.FriendStatus, name + (online ? " has logged in." : " has logged out."));
        }, 5000);
        this.notices.push(entry);
    }

    private ignoreList(r: Reader) {
        const count = r.u8(), list: SocialState["ignores"] = [];
        for (let i = 0; i < count; i++) {
            const name = r.text(); let display = r.text(); const prev = r.text(); let prevDisplay = r.text();
            if (display === "") display = name;
            if (prevDisplay === "") prevDisplay = prev;
            list.push({ name, display, prev, prevDisplay, temporary: false });
        }
        this.state.ignores = list;
        this.deps.transmit("friends");
    }

    private ignoreUpdate(r: Reader) {
        const flags = r.u8(), rename = (flags & 1) === 1, name = r.text(); let display = r.text(); const prev = r.text(); let prevDisplay = r.text();
        if (display === "") display = name;
        if (prevDisplay === "") prevDisplay = prev;
        const list = this.state.ignores;
        if (!rename) { if (list.length < MAX_IGNORES) list.push({ name, display, prev, prevDisplay, temporary: (flags & 2) === 2 }); }
        else { const e = list.find(i => i.display === prevDisplay); if (e) { e.name = name; e.display = display; e.prev = prev; e.prevDisplay = prevDisplay; } }
        this.deps.transmit("friends");
    }

    private privateFrom(r: Reader) {
        const hasDisplay = r.u8() === 1, name = r.text(), display = hasDisplay ? r.text() : name;
        const hi = r.u16(), lo = (r.u8() << 16) | r.u16(), rights = r.u8();
        const id = hi * 2 ** 32 + lo;
        const text = this.text(r);
        if (this.state.duplicate(id)) return;
        if (ignorable(rights) && this.state.isIgnored(display)) return;
        const icon = iconFor(rights);
        this.line(rights >= 1 && !isIronRights(rights) ? ChatTypes.PrivateFromMod : ChatTypes.PrivateFrom, text, icon + name, icon + display, name, 0, -1, null);
    }

    /**
     * Chat variants the original ii.java reads (types 18-25 of te.a). 18/23: hasDisplay, names, rights, huffman or quick chat (types 24/25);
     * 29: name + quick chat sent to a friend (19); 32: names, u16 hi + u24 lo id, rights, quick chat (18); 65: as 32 with a leading long channel (20).
     * Quick chat text comes from `deps.quickChat` (social/quickchat.ts); without it the line is dropped.
     */
    private chatVariant(op: number, body: Uint8Array) {
        const r = new Reader(body);
        if (op === 29) {
            const name = r.text(), id = r.u16();
            this.quickLine(id, body.subarray(r.pos), text => this.line(19, text, name, name, name, 0, id, null));
            return;
        }
        const hasDisplay = r.u8() === 1, name = r.text(), display = hasDisplay ? r.text() : name;
        let channel: string | null = null, unique = -1;
        if (op === 65) { const hi = r.i32(), lo = r.i32(); const raw = base37Decode(hi, lo); channel = raw ? displayName(raw) : null; }
        if (op === 32 || op === 65) { const hi = r.u16(), lo = (r.u8() << 16) | r.u16(); unique = hi * 2 ** 32 + lo; }
        const rights = r.u8();
        if (unique >= 0 && this.state.duplicate(unique)) return;
        if (ignorable(rights) && this.state.isIgnored(display)) return;
        const icon = iconFor(rights);
        if (op === 18) { this.line(24, this.text(r), icon + name, icon + display, name, 0, -1, null); return; }
        const id = r.u16();
        this.quickLine(id, body.subarray(r.pos), text => this.line(op === 23 ? 25 : op === 32 ? 18 : 20, text, icon + name, icon + display, name, 0, id, channel));
    }

    private quickLine(id: number, params: Uint8Array, add: (text: string) => void) {
        const render = this.deps.quickChat;
        if (!render) return;
        const bytes = params.slice();
        this.quickLines = this.quickLines.then(async () => add(await render(id, bytes))).catch(e => console.warn("[rs623 social] quick chat line dropped", e));
    }
    /** Resolves once the quick chat lines received so far are in the history (tests). */
    settled(): Promise<void> { return this.quickLines; }

    private privateTo(r: Reader) {
        const name = r.text(), text = this.text(r);
        this.line(ChatTypes.PrivateTo, text, name, name, name, 0, -1, null);
    }

    private clanMessage(r: Reader) {
        const hasDisplay = r.u8() === 1, name = r.text(), display = hasDisplay ? r.text() : name;
        const channelHi = r.i32(), channelLo = r.i32();
        const hi = r.u16(), lo = (r.u8() << 16) | r.u16(), rights = r.u8();
        const id = hi * 2 ** 32 + lo;
        const text = this.text(r);
        if (this.state.duplicate(id)) return;
        if (ignorable(rights) && this.state.isIgnored(display)) return;
        const raw = base37Decode(channelHi, channelLo);
        const icon = isIronRights(rights) ? iconFor(rights) : rights === 2 || rights === 3 ? "<img=1>" : rights === 1 ? "<img=0>" : "";
        this.line(ChatTypes.Clan, text, icon + name, icon + display, name, 0, -1, raw ? displayName(raw) : null);
    }

    private clanMembers(body: Uint8Array) {
        const s = this.state;
        this.deps.transmit("clan");
        if (body.length === 0) { s.clan = null; return; }
        const r = new Reader(body), owner = r.text();
        if (r.u8() === 1) r.text();
        const channelRaw = base37Decode(r.i32(), r.i32()) ?? "";
        const kick = (r.u8() << 24) >> 24, count = r.u8();
        if (count === 255) { s.clan = { owner, channel: channelRaw, kick, members: [] }; return; }
        const members: ClanMember[] = [];
        for (let i = 0; i < count; i++) {
            const name = r.text(), alias = r.u8() === 1, display = alias ? r.text() : name;
            const world = r.u16(), rank = (r.u8() << 24) >> 24, worldName = r.text();
            members.push({ name, display, key: nameKey(display) ?? display, world, rank, worldName });
        }
        members.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        s.clan = { owner, channel: channelRaw, kick, members };
        this.updateOwnRank();
    }

    private updateOwnRank() {
        const me = this.deps.localName(), m = this.state.clan?.members.find(x => x.display === me);
        if (m) this.state.clanRank = m.rank;
    }

    private clanMember(r: Reader) {
        const clan = this.state.clan;
        const name = r.text(), alias = r.u8() === 1, display = alias ? r.text() : name;
        const world = r.u16(), rank = (r.u8() << 24) >> 24;
        this.deps.transmit("clan");
        if (!clan) return;
        if (rank === -128) {
            const i = clan.members.findIndex(m => m.display === display && m.world === world);
            if (i >= 0) clan.members.splice(i, 1);
            return;
        }
        const worldName = r.text(), key = nameKey(display) ?? display;
        const existing = clan.members.find(m => m.key === key);
        if (existing) { existing.world = world; existing.rank = rank; existing.worldName = worldName; }
        else if (clan.members.length < 100) {
            const entry: ClanMember = { name, display, key, world, rank, worldName };
            let at = clan.members.length;
            while (at > 0 && clan.members[at - 1].key > key) at--;
            clan.members.splice(at, 0, entry);
        }
        this.updateOwnRank();
    }

    // ------------------------------------------------------------------ outgoing
    private out(op: number, body: Uint8Array) { this.deps.send(op, body); }

    /** cba.a (CS2 3605). */
    addFriend(name: string | null) {
        if (!name) return;
        const s = this.state;
        if (s.friends.length >= MAX_FRIENDS) { this.notice("Your friends list is full, max of 200 for free users, and 200 for members."); return; }
        const key = nameKey(name); if (!key) return;
        if (s.hasFriend(key)) { this.notice(`${name} is already on your friends list.`); return; }
        if (s.hasIgnore(key)) { this.notice(`Please remove ${name} from your ignore list first.`); return; }
        if (key === nameKey(this.deps.localName())) { this.notice("You can't add yourself to your own friends list."); return; }
        this.out(ClientOp.AddFriend, new Writer().text(name).finish());
    }
    /** uea.a (CS2 3607 permanent, 3630 temporary). */
    addIgnore(name: string | null, temporary = false) {
        if (!name) return;
        const s = this.state;
        if (s.ignores.length >= MAX_IGNORES) { this.notice("Your ignore list is full. Max of 100 users."); return; }
        const key = nameKey(name); if (!key) return;
        if (s.hasIgnore(key)) { this.notice(`${name} is already on your ignore list.`); return; }
        if (s.hasFriend(key)) { this.notice(`Please remove ${name} from your friends list first.`); return; }
        if (key === nameKey(this.deps.localName())) { this.notice("You can't add yourself to your own ignore list."); return; }
        this.out(ClientOp.AddIgnore, new Writer().text(name).u8(temporary ? 1 : 0).finish());
    }
    /** jca.a (CS2 3606): removed from the list at once, the server sends no confirmation. */
    removeFriend(name: string | null) {
        if (!name) return;
        const clean = name.startsWith("*") ? name.slice(1) : name, key = nameKey(clean); if (!key) return;
        const i = this.state.friends.findIndex(f => nameKey(f.name.startsWith("*") ? f.name.slice(1) : f.name) === key);
        if (i < 0) return;
        this.state.friends.splice(i, 1);
        this.deps.transmit("friends");
        this.out(ClientOp.RemoveFriend, new Writer().text(clean).finish());
    }
    /** ml.a (CS2 3608). */
    removeIgnore(name: string | null) {
        if (!name) return;
        const clean = name.startsWith("*") ? name.slice(1) : name, key = nameKey(clean); if (!key) return;
        const i = this.state.ignores.findIndex(e => nameKey(e.name.startsWith("*") ? e.name.slice(1) : e.name) === key);
        if (i < 0) return;
        this.state.ignores.splice(i, 1);
        this.deps.transmit("friends");
        this.out(ClientOp.RemoveIgnore, new Writer().text(clean).finish());
    }
    /** gd.a (CS2 3604): clan rank of a friend. */
    setFriendRank(rank: number, name: string) { this.out(ClientOp.ClanRank, new Writer().text(name).add8(rank).finish()); }
    /** qfa.a (CS2 3617): only while a channel is joined. */
    kick(name: string) { if (this.state.clan) this.out(ClientOp.ClanKick, new Writer().text(name).finish()); }
    /** hq.a (3619) joins, fv.b (3620) leaves (empty body). */
    joinClan(owner: string) { if (owner !== "") this.out(ClientOp.ClanJoin, new Writer().text(owner).finish()); }
    leaveClan() { this.out(ClientOp.ClanJoin, new Uint8Array(0)); }
    /** CS2 5009 chat_sendprivate: name, smart length, Huffman text. */
    sendPrivate(name: string, text: string) {
        const h = this.deps.huffman();
        if (!h) { console.warn("[rs623 social] chat Huffman table unavailable; private message not sent"); return; }
        const bytes = Uint8Array.from(Array.from(text.slice(0, 80), ch => ch.charCodeAt(0) & 255));
        this.out(ClientOp.PrivateMessage, new Writer().text(name).smart(bytes.length).raw(h.compress(bytes)).finish());
    }
    /** Packet-less helpers for tests. */
    friend(name: string): Friend | undefined { return this.state.friends.find(f => sameName(f.name, name)); }
    dispose() { const clear = this.deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)); for (const n of this.notices) clear(n.handle); this.notices.length = 0; }
}
