/** W13: social packets -> chat history records and CS2 state, with the byte layouts the scratch server writes (packets.ts / wire.ts). */
import { describe, expect, test } from "bun:test";
import { Writer, Reader } from "../src/game/shared/binary";
import { Huffman, encodeText } from "../src/game/shared/huffman";
import { ServerOp, ClientOp } from "../src/game/shared/protocol";
import { ChatHistory } from "../src/ui/chat";
import { SocialClient } from "../src/social/client";
import { socialOps, socialExtension } from "../src/social/commands";
import { base37Decode, displayName, nameKey } from "../src/social/names";

const huffman = new Huffman(new Uint8Array(256).fill(8));
const long = (w: Writer, hi: number, lo: number) => w.i32(hi).i32(lo);
function make(name = "Alice", rights = 0) {
    const chat = new ChatHistory(), sent: { op: number; body: Uint8Array }[] = [], transmits: string[] = [], timers: { fn: () => void; ms: number; live: boolean }[] = [];
    const filters = { pub: -1, priv: -1, trade: -1 };
    const social = new SocialClient({
        chat, huffman: () => huffman, localName: () => name, rights: () => rights, worldId: () => 7,
        send: (op, body) => sent.push({ op, body }), transmit: k => transmits.push(k),
        setFilters: (p, q, t) => { if (p !== undefined) filters.pub = p; if (q !== undefined) filters.priv = q; if (t !== undefined) filters.trade = t; },
        setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; }, clearTimer: h => { (h as { live: boolean }).live = false; },
    });
    return { chat, sent, transmits, social, filters, timers };
}
const friends = (e: { name: string; world: number; rank: number }[]) => { // packets.ts friends()
    const w = new Writer();
    for (const x of e) { w.u8(0).text(x.name).text("").u16(x.world).u8(x.rank); if (x.world > 0) w.text(`World ${x.world}`).u8(0); }
    return w.finish();
};
const huff = (w: Writer, text: string) => { const b = encodeText(text); return w.smart(b.length).raw(huffman.compress(b)); };

describe("friends and ignores", () => {
    test("friend list loads, sorts online first and drives 3600-3603 / 3610 / 3627 / 3628", () => {
        const { social, transmits } = make();
        social.packet(ServerOp.FriendsUpdate, friends([{ name: "Zed", world: 0, rank: 0 }, { name: "Bob", world: 7, rank: 3 }]));
        const ops = socialOps(social, () => "Alice", () => 0);
        const run = (op: number, ...a: (number | string)[]) => ops.get(op)!.run(a)!;
        expect(run(3600)).toEqual([2]);
        expect(run(3601, 0)).toEqual(["Bob", ""]);
        expect(run(3602, 0)).toEqual([7]); expect(run(3603, 0)).toEqual([3]); expect(run(3610, 0)).toEqual(["World 7"]);
        expect(run(3602, 1)).toEqual([0]);
        expect(run(3628, "<img=1>bob")).toEqual([0]); expect(run(3609, "zed")).toEqual([1]); expect(run(3609, "alice")).toEqual([1]); expect(run(3609, "nobody")).toEqual([0]);
        expect(run(3600).length).toBe(1); expect(transmits).toContain("friends");
    });
    test("before the list arrives 3600 is -2 and 3621 is -1", () => {
        const { social } = make(); const ops = socialOps(social, () => "Alice", () => 0);
        expect(ops.get(3600)!.run([])).toEqual([-2]); expect(ops.get(3621)!.run([])).toEqual([-1]);
    });
    test("login notice is delayed 5 s and cancelled by the opposite event", () => {
        const { social, chat, timers } = make();
        social.packet(ServerOp.FriendsUpdate, friends([{ name: "Bob", world: 0, rank: 0 }]));
        social.packet(ServerOp.FriendsUpdate, friends([{ name: "Bob", world: 7, rank: 0 }]));
        expect(chat.count).toBe(0); expect(timers.at(-1)!.ms).toBe(5000);
        timers.at(-1)!.fn(); timers.at(-1)!.live = false;
        expect(chat.line(0)).toMatchObject({ type: 5, text: "Bob has logged in." });
        social.packet(ServerOp.FriendsUpdate, friends([{ name: "Bob", world: 0, rank: 0 }]));
        social.packet(ServerOp.FriendsUpdate, friends([{ name: "Bob", world: 7, rank: 0 }]));
        expect(timers.filter(t => t.live).length).toBe(0); // logout then login inside 5 s: both dropped
    });
    test("ignore list, update and message filtering", () => {
        const { social, chat } = make();
        social.packet(ServerOp.FriendsUpdate, friends([]));
        const w = new Writer().u8(1).text("Troll").text("").text("").text("");
        social.packet(ServerOp.IgnoreList, w.finish());
        social.packet(ServerOp.IgnoreUpdate, new Writer().u8(0).text("Spam").text("").text("").text("").finish());
        expect(social.state.ignores.map(i => i.display)).toEqual(["Troll", "Spam"]);
        // Message 4 from an ignored player is dropped, others kept
        social.packet(ServerOp.Message, new Writer().smart(100).i32(0).u8(1).text("troll").text("wishes to trade with you.").finish());
        expect(chat.count).toBe(0);
        social.packet(ServerOp.Message, new Writer().smart(100).i32(0).u8(1).text("Bob").text("wishes to trade with you.").finish());
        expect(chat.line(0)).toMatchObject({ type: 100, text: "wishes to trade with you.", display: "Bob", prefixed: "Bob", raw: "Bob" });
        const ops = socialOps(social, () => "Alice", () => 0);
        expect(ops.get(3621)!.run([])).toEqual([2]); expect(ops.get(3623)!.run(["<img=0>TROLL"])).toEqual([1]); expect(ops.get(3622)!.run([0])).toEqual(["Troll", ""]);
    });
    test("client-side checks and packets for add/remove", () => {
        const { social, sent, chat } = make();
        social.packet(ServerOp.FriendsUpdate, friends([{ name: "Bob", world: 0, rank: 0 }]));
        social.packet(ServerOp.IgnoreList, new Writer().u8(1).text("Troll").text("").text("").text("").finish());
        social.addFriend("Bob"); expect(chat.line(0)!.text).toBe("Bob is already on your friends list.");
        social.addFriend("troll"); expect(chat.line(0)!.text).toBe("Please remove troll from your ignore list first.");
        social.addFriend("alice"); expect(chat.line(0)!.text).toBe("You can't add yourself to your own friends list.");
        expect(sent.length).toBe(0);
        social.addFriend("Carol"); expect(sent[0].op).toBe(ClientOp.AddFriend); expect(new Reader(sent[0].body).text()).toBe("Carol");
        social.addIgnore("Dave", false); expect(sent[1].op).toBe(ClientOp.AddIgnore); expect([...sent[1].body].slice(-1)).toEqual([0]);
        social.addIgnore("Bob"); expect(chat.line(0)!.text).toBe("Please remove Bob from your friends list first.");
        social.removeFriend("Bob"); expect(social.state.friends.length).toBe(0); expect(sent.at(-1)!.op).toBe(ClientOp.RemoveFriend);
        social.removeIgnore("Troll"); expect(social.state.ignores.length).toBe(0); expect(sent.at(-1)!.op).toBe(ClientOp.RemoveIgnore);
    });
});

describe("private messages", () => {
    test("From / To records, mod icons, duplicate ids", () => {
        const { social, chat } = make();
        const from = (name: string, rank: number, id: number) => huff(new Writer().u8(0).text(name).u16(0).u8(id >> 16).u16(id & 0xffff).u8(rank), "hi <b>");
        social.packet(ServerOp.PrivateMessageFrom, from("Bob", 0, 5).finish());
        expect(chat.line(0)).toMatchObject({ type: 3, text: "hi <lt>b<gt>", display: "Bob", prefixed: "Bob", raw: "Bob" });
        social.packet(ServerOp.PrivateMessageFrom, from("Bob", 0, 5).finish()); expect(chat.count).toBe(1);
        social.packet(ServerOp.PrivateMessageFrom, from("Mod", 1, 6).finish());
        expect(chat.line(0)).toMatchObject({ type: 7, display: "<img=0>Mod", prefixed: "<img=0>Mod", raw: "Mod" });
        social.packet(ServerOp.PrivateMessageFrom, from("Boss", 2, 7).finish());
        expect(chat.line(0)).toMatchObject({ type: 7, display: "<img=1>Boss" });
        social.packet(ServerOp.PrivateMessageTo, huff(new Writer().text("Bob"), "yo").finish());
        expect(chat.line(0)).toMatchObject({ type: 6, text: "yo", display: "Bob", raw: "Bob" });
    });
    test("ignored sender is dropped, private status updates filters", () => {
        const { social, chat, filters } = make();
        social.packet(ServerOp.IgnoreList, new Writer().u8(1).text("Troll").text("").text("").text("").finish());
        social.packet(ServerOp.PrivateMessageFrom, huff(new Writer().u8(0).text("Troll").u16(0).u8(0).u16(9).u8(0), "x").finish());
        expect(chat.count).toBe(0);
        social.packet(ServerOp.PrivateStatus, Uint8Array.of(2)); social.packet(ServerOp.PublicTradeStatus, new Writer().add8(1).sub8(3).finish());
        expect(filters).toEqual({ pub: 3, priv: 2, trade: 1 });
    });
    test("sendPrivate (5009) writes name + Huffman text", () => {
        const { social, sent } = make();
        socialOps(social, () => "Alice", () => 0).get(5009)!.run(["Bob", "hello"]);
        const r = new Reader(sent[0].body); expect(sent[0].op).toBe(ClientOp.PrivateMessage); expect(r.text()).toBe("Bob"); expect(r.smart()).toBe(5);
    });
});

describe("clan chat", () => {
    const channel = (w: Writer) => long(w, 0, 0) ; void channel;
    // base37("my clan") with the client alphabet
    const enc = (s: string) => { let v = 0n; for (const c of s) v = v * 37n + BigInt("_abcdefghijklmnopqrstuvwxyz0123456789".indexOf(c)); return [Number(v >> 32n), Number(v & 0xffffffffn)] as const; };
    test("roster, member updates, 3611-3626 and messages", () => {
        const { social, chat } = make("Alice");
        const [hi, lo] = enc("my_clan");
        expect(base37Decode(hi, lo)).toBe("my_clan"); expect(displayName("my_clan")).toBe("My Clan");
        const roster = new Writer().text("Boss").u8(0); long(roster, hi, lo).u8(3).u8(2);
        for (const m of [["Zed", 5], ["Alice", 7]] as const) roster.text(m[0]).u8(0).u16(7).u8(m[1]).text("World 7");
        social.packet(ServerOp.ClanMembers, roster.finish());
        const ops = socialOps(social, () => "Alice", () => 0), run = (op: number, ...a: (number | string)[]) => ops.get(op)!.run(a)!;
        expect(run(3611)).toEqual(["My Clan"]); expect(run(3612)).toEqual([2]); expect(run(3625)).toEqual(["Boss"]);
        expect(run(3613, 0)).toEqual(["Alice"]); expect(run(3624, 0)).toEqual([1]); expect(run(3615, 1)).toEqual([5]); expect(run(3616)).toEqual([3]); expect(run(3618)).toEqual([7]);
        social.packet(ServerOp.ClanMember, new Writer().text("Bob").u8(0).u16(7).u8(1).text("World 7").finish());
        expect(run(3612)).toEqual([3]); expect(run(3632, 1)).toEqual(["Bob"]);
        social.packet(ServerOp.ClanMember, new Writer().text("Bob").u8(0).u16(7).u8(-128).finish());
        expect(run(3612)).toEqual([2]);
        const msg = new Writer().u8(0).text("Zed"); long(msg, hi, lo).u16(0).u8(0).u16(11).u8(1);
        social.packet(ServerOp.ClanMessage, huff(msg, "gl all").finish());
        expect(chat.line(0)).toMatchObject({ type: 9, text: "gl all", display: "<img=0>Zed", raw: "Zed", name: "My Clan" });
        social.packet(ServerOp.ClanMembers, new Uint8Array(0)); expect(run(3612)).toEqual([0]);
        run(3619, "Boss"); run(3620); run(3604, 2, "Zed");
    });
    test("5015 carries the rights icon, 5020 does not; extension pops by signature", () => {
        const { social } = make("Alice", 2);
        const ops = socialOps(social, () => "Alice", () => 2);
        expect(ops.get(5015)!.run([])).toEqual(["<img=1>Alice"]); expect(ops.get(5020)!.run([])).toEqual(["Alice"]);
        const ints: number[] = [], strs: string[] = ["Bob"];
        const ext = socialExtension(ops);
        expect(ext(3609, false, { popInt: () => 0, popString: () => strs.pop() ?? "", pushInt: (v: number) => ints.push(v), pushString: () => {} } as any)).toBe(true);
        expect(ints).toEqual([0]); expect(nameKey("Mr  X")).toBe("mr__x");
    });
});
