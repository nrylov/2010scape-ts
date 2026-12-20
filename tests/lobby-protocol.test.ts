import { describe, expect, test } from 'bun:test';
import { Writer } from '../src/game/shared/binary.ts';
import { LobbyClient, LoginRefused, parseLobbyDetails } from '../src/lobby/lobbyClient.ts';
import { WorldListState } from '../src/lobby/worldList.ts';
import { systemUpdate } from '../src/lobby/systemUpdate.ts';
import { LoginSession, ResponseCode } from '../src/login/session.ts';

const jstr2 = (w: Writer, s: string) => w.u8(0).text(s);

/** The lobby details block exactly as server/lobby.ts writes it (client wa.a lobby branch). */
function detailsBlock() {
  const d = new Writer().u8(2).u8(0).u8(0).u8(0).u8(0).u16(1000).u16(3).u16(7).u16(12).i32(0x7f000001).u8(0).u16(0).u16(0).u8(0);
  jstr2(d, 'Zezima'); d.u8(0).i32(0).u16(7); jstr2(d, '127.0.0.1');
  return d.finish();
}

/** Packet 76 body as server/lobby.ts encodeWorldList writes it. */
function worldListBody(full: boolean, players: number) {
  const w = new Writer().u8(1).u8(2).u8(full ? 1 : 0);
  if (full) {
    w.smart(1).smart(0); jstr2(w, 'United Kingdom');
    w.smart(7).smart(8).smart(2);
    w.smart(0).u8(0).i32(1); jstr2(w, 'Main'); jstr2(w, 'h7');
    w.smart(1).u8(0).i32(0); jstr2(w, 'Free'); jstr2(w, 'h8');
    w.i32(0x2010);
  }
  w.smart(0).u16(players).smart(1).u16(0xffff);
  return w.finish();
}

describe('lobby details (6901-6912 feed)', () => {
  test('parses every field of the type-19 login block', () => {
    const d = parseLobbyDetails(detailsBlock());
    expect(d).toMatchObject({ rights: 2, memberDays: 1000, recoveryQuestionDays: 3, unreadMessages: 7, lastLoginDays: 12, lastLoginAddress: 0x7f000001, displayName: 'Zezima', worldId: 7, worldHost: '127.0.0.1' });
  });
});

describe('world list (packet 76)', () => {
  test('full list then a counts-only refresh', () => {
    const s = new WorldListState();
    expect(s.apply(worldListBody(true, 41), 1000)).toBe(true);
    expect(s.worlds.map(w => [w.id, w.players, w.activity, w.flags])).toEqual([[7, 41, 'Main', 1], [8, -1, 'Free', 0]]);
    expect(s.countries[0].name).toBe('United Kingdom');
    expect(s.checksum).toBe(0x2010);
    s.pending = true;
    s.apply(worldListBody(false, 52), 2000);
    expect(s.worlds[0].players).toBe(52);
    expect(s.pending).toBe(false);
    expect(s.refreshedAt).toBe(2000);
  });
  test('rejects an unknown version like the client (wi.a)', () => {
    expect(new WorldListState().apply(Uint8Array.of(1, 3, 0))).toBe(false);
  });
});

/** A WebSocket stand-in the test drives by hand. */
class FakeSocket {
  binaryType = ''; readyState = 1; sent: Uint8Array[] = [];
  onopen?: () => void; onmessage?: (e: { data: ArrayBuffer }) => void; onerror?: () => void; onclose?: () => void;
  send(b: Uint8Array) { this.sent.push(b); }
  close() { this.readyState = 3; this.onclose?.(); }
  serve(...bytes: number[]) { this.onmessage?.({ data: Uint8Array.from(bytes).buffer }); }
}
const key = { modulus: 'f'.repeat(128) }; // any odd 512-bit modulus: the fake server never decrypts the block

async function refuse(...response: number[]) {
  const sock = new FakeSocket();
  const pending = LobbyClient.connect({ url: 'ws://x', username: 'tester', password: 'pw', key, timeoutMs: 500, socketFactory: () => sock as unknown as WebSocket });
  sock.onopen!();
  expect(sock.sent[0][0]).toBe(14);
  sock.serve(0, 1, 2, 3, 4, 5, 6, 7, 8); // handshake status 0 + 64-bit challenge
  expect(sock.sent[1][0]).toBe(19); // the lobby login block is type 19
  sock.serve(...response);
  return pending.then(() => { throw new Error('login unexpectedly succeeded'); }, (e) => e as LoginRefused);
}

describe('lobby login refusals', () => {
  test('plain response codes reach the scripts unchanged', async () => {
    for (const code of [3, 4, 5, 6, 7, 8, 9, 10, 13, 14, 16]) {
      const e = await refuse(code);
      expect(e).toBeInstanceOf(LoginRefused);
      expect(e.code).toBe(code);
    }
  });
  test('response 21 carries the wait: 60 * (3 + n) (client wa.a state 8)', async () => {
    const e = await refuse(21, 2);
    expect([e.code, e.extra]).toEqual([21, 300]);
  });
  test('response 29 carries the lock detail byte (state 14)', async () => {
    const e = await refuse(29, 9);
    expect([e.code, e.extra]).toEqual([29, 9]);
  });
  test('response 21 split across frames still resolves', async () => {
    const sock = new FakeSocket();
    const pending = LobbyClient.connect({ url: 'ws://x', username: 'tester', password: 'pw', key, timeoutMs: 500, socketFactory: () => sock as unknown as WebSocket });
    sock.onopen!(); sock.serve(0, 1, 2, 3, 4, 5, 6, 7, 8); sock.serve(21); sock.serve(1);
    const e = await pending.then(() => undefined, (x) => x as LoginRefused);
    expect([e?.code, e?.extra]).toEqual([21, 240]);
  });
  test('a silent server is a connect failure (-5), not a hang', async () => {
    const sock = new FakeSocket();
    const e = await LobbyClient.connect({ url: 'ws://x', username: 'tester', password: 'pw', key, timeoutMs: 50, socketFactory: () => sock as unknown as WebSocket }).then(() => undefined, (x) => x as LoginRefused);
    expect(e?.code).toBe(-5);
  });
  test('socket closed before a response is -5', async () => {
    const sock = new FakeSocket();
    const pending = LobbyClient.connect({ url: 'ws://x', username: 'tester', password: 'pw', key, timeoutMs: 500, socketFactory: () => sock as unknown as WebSocket });
    sock.onopen!(); sock.close();
    expect((await pending.then(() => undefined, (x) => x as LoginRefused))?.code).toBe(-5);
  });
});

describe('login session responses', () => {
  test('retry and account-detail extras are published for 5608 / 5611', () => {
    const s = new LoginSession();
    s.attemptType = 1; s.receiveResponse(ResponseCode.RetryAfter, 300);
    expect([s.lobbyResponse, s.retrySeconds, s.busy]).toEqual([21, 300, false]);
    s.attemptType = 2; s.receiveResponse(ResponseCode.AccountDetail, 4);
    expect([s.worldResponse, s.extraResponse]).toEqual([29, 4]);
  });
  test('6001-6039 setters pop exactly one int, modelled or not (script 2710 underflow regression)', async () => {
    const { LoginCommands } = await import('../src/login/loginCommands.ts');
    const session = new LoginSession();
    const cmds = new LoginCommands({ session, camera: {} as any, openSub: async () => {}, closeSub: async () => {} });
    for (const op of [6001, 6002, 6011, 6021, 6035, 6039]) {
      const ints = [7, 1];
      const st = { popInt: () => { if (!ints.length) throw new Error('Integer stack underflow'); return ints.pop()!; }, pushInt: (v: number) => { ints.push(v); }, popString: () => '', pushString: () => {} } as any;
      expect(await cmds.execute(op, false, st)).toBe(true);
      expect(ints).toEqual([7]);
    }
  });
});

describe('system update countdown (3317)', () => {
  test('world ticks are 30 client cycles, the lobby scales by 2.5, and it counts down', () => {
    systemUpdate.set(10); expect(systemUpdate.cycles).toBe(300);
    systemUpdate.tick(); expect(systemUpdate.cycles).toBe(299);
    systemUpdate.set(4, true); expect(systemUpdate.cycles).toBe(10);
    systemUpdate.clear(); systemUpdate.tick(); expect(systemUpdate.cycles).toBe(0);
  });
});
