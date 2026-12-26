import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/game/session.ts';
import { clientAddress, proxyPreface, trustedPeers } from '../tools/client-address.ts';
import { Writer } from '../src/game/shared/binary.ts';
import { Isaac } from '../src/game/shared/crypto.ts';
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
  test('9 and 16 keep their code, also when 9 is the whole answer to the handshake', async () => {
    const sock = new FakeSocket();
    const lobby = LobbyClient.connect({ url: 'ws://x', username: 'tester', password: 'pw', key, timeoutMs: 500, socketFactory: () => sock as unknown as WebSocket });
    sock.onopen!(); sock.serve(9); sock.close();
    expect((await lobby.then(() => undefined, (x) => x as LoginRefused))?.code).toBe(9);
    for (const answers of [[[9]], [[0, 1, 2, 3, 4, 5, 6, 7, 8], [16]]]) {
      const world = new Session({ send() {}, close() {} }, { username: 'tester', password: 'pw' }, key);
      for (const a of answers) world.receive(Uint8Array.from(a));
      await expect(world.loginReady).rejects.toThrow();
      expect(world.responseCode).toBe(answers.at(-1)![0]);
    }
  });
  test('a silent server is a connect failure (-5), not a hang', async () => {
    const sock = new FakeSocket();
    const e = await LobbyClient.connect({ url: 'ws://x', username: 'tester', password: 'pw', key, timeoutMs: 50, socketFactory: () => sock as unknown as WebSocket }).then(() => undefined, (x) => x as LoginRefused);
    expect(e?.code).toBe(-5);
  });
  test('socket closed before a response is -4 ("Error connecting to server.")', async () => {
    const sock = new FakeSocket();
    const pending = LobbyClient.connect({ url: 'ws://x', username: 'tester', password: 'pw', key, timeoutMs: 500, socketFactory: () => sock as unknown as WebSocket });
    sock.onopen!(); sock.close();
    expect((await pending.then(() => undefined, (x) => x as LoginRefused))?.code).toBe(-4);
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
    const cmds = new LoginCommands({ session, camera: {} as any, openSub: async () => {}, closeSub: async () => {}, fullscreen: { enter: () => false, leave() {} } });
    for (const op of [6001, 6002, 6011, 6021, 6035, 6039]) {
      const ints = [7, 1];
      const st = { popInt: () => { if (!ints.length) throw new Error('Integer stack underflow'); return ints.pop()!; }, pushInt: (v: number) => { ints.push(v); }, popString: () => '', pushString: () => {} } as any;
      expect(await cmds.execute(op, false, st)).toBe(true);
      expect(ints).toEqual([7]);
    }
  });
});

describe('members account and fullscreen in the lobby', () => {
  test('3325 follows the member days of the lobby block; before a login the page counts as a members page', async () => {
    const { LoginCommands } = await import('../src/login/loginCommands.ts');
    const { GameStateId } = await import('../src/login/session.ts');
    const session = new LoginSession(), out: number[] = [];
    const cmds = new LoginCommands({ session, camera: {} as any, openSub: async () => {}, closeSub: async () => {}, fullscreen: { enter: () => false, leave() {} } });
    const ask = async () => { await cmds.execute(3325, false, { pushInt: (v: number) => out.push(v), pushString() {}, popInt: () => 0, popString: () => '' } as any); return out.pop(); };
    expect(await ask()).toBe(1);
    session.lobby = parseLobbyDetails(detailsBlock()); session.setState(GameStateId.Lobby);
    expect(await ask()).toBe(1);
    session.lobby = { ...session.lobby, memberDays: 0 };
    expect(await ask()).toBe(0);
  });
  test('without element fullscreen (iPhone) the mode list is empty, with it 5300 asks the host', async () => {
    const { fullscreenCommand } = await import('../src/layout/fullscreen.ts');
    const g = globalThis as any, had = g.document, calls: string[] = [];
    const run = (op: number, ints: number[] = []) => { fullscreenCommand(op, { popInt: () => ints.pop()!, pushInt: (v: number) => ints.push(v) } as any, { enter: () => { calls.push('enter'); return true; }, leave: () => { calls.push('leave'); } }); return ints; };
    try {
      g.document = { fullscreenEnabled: undefined }; expect([run(5302), run(5305)]).toEqual([[0], [-1]]);
      g.document = { fullscreenEnabled: true }; expect([run(5302), run(5305), run(5300, [9, 1440, 900]), run(5301)]).toEqual([[1], [0], [9, 1], []]);
    } finally { if (had === undefined) delete g.document; else g.document = had; }
    expect(calls).toEqual(['enter', 'leave']);
  });
  test('website links: our own pages when a website is configured', async () => {
    const { setWebsite, websiteUrl } = await import('../src/ui/website.ts');
    setWebsite(undefined); expect(websiteUrl('members/members.ws')).toBe('https://www.runescape.com/members/members.ws');
    setWebsite('https://site.test:8480/');
    expect(websiteUrl('members/members.ws')).toBe('https://site.test:8480/pages/members/members');
    expect(websiteUrl('kbase/view.ws?guid=controls_display_options')).toBe('https://site.test:8480/guide/controls-display-options');
    setWebsite('javascript:alert(1)'); expect(websiteUrl('x.ws')).toStartWith('https://www.runescape.com/');
    setWebsite(undefined);
  });
});

describe('system update countdown (3317)', () => {
  test('world ticks are 30 client cycles, the lobby scales by 2.5, and it counts down', () => {
    systemUpdate.set(10, false, 1000); expect(systemUpdate.left(1000)).toBe(300);
    expect(systemUpdate.left(1020)).toBe(299);
    systemUpdate.set(4, true, 1000); expect(systemUpdate.left(1000)).toBe(10);
    // 30 seconds as the server sends them, and a hidden tab whose timers slept meanwhile
    for (const [value, lobby] of [[50, false], [600, true]] as const) { systemUpdate.set(value, lobby, 0); expect(systemUpdate.left(0)).toBe(1500); expect(systemUpdate.left(20_000)).toBe(500); }
    expect(systemUpdate.left(60_000)).toBe(1); // stays at 0:00 until the server ends the session
    systemUpdate.clear(); expect(systemUpdate.left(60_000)).toBe(0);
  });
  test('reports each second once, the cancellation too', () => {
    systemUpdate.set(5, false, 0);
    const changes: number[] = [];
    for (let t = 0; t <= 4000; t += 100) if (systemUpdate.tick(t)) changes.push(Math.floor(systemUpdate.left(t) / 50));
    expect(changes).toEqual([3, 2, 1, 0]);
    systemUpdate.set(0, false, 4000); expect(systemUpdate.tick(4000)).toBe(true); expect(systemUpdate.tick(4100)).toBe(false);
  });
  test('the lobby connection hands over the countdown, and a server logout is not a lost connection', async () => {
    const key = { modulus: 'f'.repeat(256), exponent: '10001' }, events: string[] = [];
    let ws: any;
    const connecting = LobbyClient.connect({ url: 'ws://x', key, username: 'zezima', password: 'x', socketFactory: () => (ws = { readyState: 1, send() {}, close() { this.onclose?.(); } }) as any });
    const feed = (bytes: Uint8Array) => ws.onmessage({ data: bytes.slice().buffer });
    ws.onopen(); feed(new Uint8Array(9));
    const details = detailsBlock();
    feed(Uint8Array.of(2, details.length, ...details));
    const client = await connecting;
    client.onSystemUpdate = v => events.push(`update ${v}`); client.onLogout = () => events.push('logout'); client.onClose = () => events.push('lost');
    const cipher = new Isaac((client as any).seeds.map((s: number) => (s + 50) | 0));
    const frame = (op: number, ...body: number[]) => Uint8Array.of((op + cipher.next()) & 255, ...body);
    feed(frame(5, 2, 88)); feed(frame(19));
    expect(events).toEqual(['update 600', 'logout']);
    expect(client.closed).toBe(true);
  });
});

describe('client address for the login limits', () => {
  test('only the last entry of a trusted peer counts', () => {
    const none = trustedPeers(undefined, 'none'), lan = trustedPeers('10.0.0.0/8, fd00::/8', 'none'), loopback = trustedPeers(undefined, 'loopback');
    expect(clientAddress('203.0.113.1', '198.51.100.1', none)).toBe('203.0.113.1');
    expect(clientAddress('::ffff:203.0.113.1', null, lan)).toBe('203.0.113.1');
    expect(clientAddress('10.0.0.2', '198.51.100.66, 203.0.113.1', lan)).toBe('203.0.113.1'); // the browser wrote the first
    expect(clientAddress('10.0.0.2', '198.51.100.66, 10.0.0.1', lan)).toBeUndefined(); // behind a NAT: unknown, not the forged one
    for (const bad of [null, '', 'unknown', '1.2.3.4:99']) expect(clientAddress('127.0.0.1', bad, loopback)).toBeUndefined();
    expect(clientAddress('::1', '2001:db8::1', loopback)).toBe('2001:db8::1');
    for (const bad of ['10.0.0.0/0', '10.0.0.0/33', 'x']) expect(() => trustedPeers(bad, 'none')).toThrow('TRUSTED_PROXY_CIDRS');
  });
  test('PROXY v2 bytes', () => {
    const hex = (b: Uint8Array) => Buffer.from(b).toString('hex'), head = '0d0a0d0a000d0a515549540a';
    expect(hex(proxyPreface(undefined, 'k'))).toBe(head + '20000000');
    expect(hex(proxyPreface('203.0.113.1'))).toBe(head + '2111000ccb007101' + '00'.repeat(8));
    expect(hex(proxyPreface('2001:db8::1', 'ab'))).toBe(head + '21210029' + '20010db8000000000000000000000001' + '00'.repeat(20) + 'e000026162');
  });
  test('a server that refuses the connection costs that socket only; the relay keeps running', async () => {
    const port = 59700 - 2 * (1 + Math.floor(Math.random() * 4)), relay = Bun.spawn(['bun', 'tools/relay.ts'], { env: { ...process.env, TARGET: `127.0.0.1:${port}`, RELAY_PORT: String(port + 1) }, stdout: 'pipe', stderr: 'ignore' });
    const dial = () => new Promise<string>(done => {
      const ws = new WebSocket(`ws://127.0.0.1:${port + 1}/socket`);
      ws.onopen = () => ws.send(Uint8Array.of(14, 0));
      ws.onmessage = () => { done('answer'); ws.close(); };
      ws.onclose = () => done('closed');
    });
    let game: { stop(force?: boolean): void } | undefined;
    try {
      await (relay.stdout as ReadableStream<Uint8Array>).getReader().read();
      expect(await Promise.all([dial(), dial()])).toEqual(['closed', 'closed']);
      expect(relay.exitCode).toBeNull();
      game = Bun.listen({ hostname: '127.0.0.1', port, socket: { data(s) { s.write(Uint8Array.of(9)); } } });
      expect(await dial()).toBe('answer');
    } finally { relay.kill(); game?.stop(true); }
  }, 10000);
  test('browser -> HTTPS proxy -> relay -> server: a forged header does not get through', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'client-address-')), base = 59620 + Math.floor(Math.random() * 20) * 4, received: Buffer[] = [];
    const run = (cmd: string[], env: Record<string, string>) => Bun.spawn(cmd, { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'ignore' });
    expect(await run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], {}).exited).toBe(0);
    const game = Bun.listen({ hostname: '127.0.0.1', port: base, socket: { data(s, d) { received.push(Buffer.from(d)); s.write(Uint8Array.of(9)); } } });
    const procs: ReturnType<typeof run>[] = [];
    const listening = async (p: ReturnType<typeof run>) => { procs.push(p); await (p.stdout as ReadableStream<Uint8Array>).getReader().read(); };
    /** What the server gets when a browser at 127.0.0.1 sends `forwarded`; `front`: the peers the proxy trusts. */
    const through = async (port: number, front: string | undefined, forwarded: string) => {
      await listening(run(['bun', 'tools/official-proxy.ts'], { PORT: String(port), RELAY: `127.0.0.1:${base + 1}`, TLS_CERT: join(dir, 'c'), TLS_KEY: join(dir, 'k'), LOG_DIR: dir, ...(front ? { TRUSTED_PROXY_CIDRS: front } : {}) }));
      received.length = 0;
      const answer = await new Promise<Uint8Array>((ok, fail) => {
        const ws = new WebSocket(`wss://127.0.0.1:${port}/socket`, { headers: { 'x-forwarded-for': forwarded }, tls: { rejectUnauthorized: false } } as never);
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => ws.send(Uint8Array.of(14, 0));
        ws.onmessage = e => { ok(new Uint8Array(e.data as ArrayBuffer)); };
        ws.onerror = () => fail(new Error('socket failed'));
      });
      expect(answer[0]).toBe(9);
      await Bun.sleep(50);
      return Buffer.concat(received).toString('hex');
    };
    try {
      await listening(run(['bun', 'tools/relay.ts'], { TARGET: `127.0.0.1:${base}`, RELAY_PORT: String(base + 1), PROXY_PROTOCOL: '1', PROXY_SECRET: 'ab' }));
      const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
      expect(await through(base + 2, undefined, '198.51.100.66')).toBe(hex(proxyPreface(undefined)) + '0e00'); // nobody may name a client: loopback itself, unknown
      expect(await through(base + 3, '127.0.0.1', '198.51.100.66, 203.0.113.1')).toBe(hex(proxyPreface('203.0.113.1', 'ab')) + '0e00');
    } finally { for (const p of procs) p.kill(); game.stop(true); rmSync(dir, { recursive: true, force: true }); }
  }, 20000);
});
