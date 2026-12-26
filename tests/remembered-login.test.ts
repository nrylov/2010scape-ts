/** "Stay logged in" (docs/STAY-LOGGED-IN.md): login block encoding, token record, storage, and what each login result does. */
import { describe, expect, test } from 'bun:test';
import { Reader, Writer } from '../src/game/shared/binary.ts';
import { loginSecureBlock, maskLoginToken, readLoginToken } from '../src/game/shared/login-token.ts';
import { LoginAccount } from '../src/lobby/account.ts';
import { LobbyClient, type LoginRefused } from '../src/lobby/lobbyClient.ts';
import { REMEMBERED_KEY, RememberedLogins, sameAccount, type RememberedLogin } from '../src/login/remembered.ts';

const seeds = [1, -2, 0x7fffffff, -0x80000000], name = 0x123456789abn;
const token = (n: number) => new Uint8Array(32).fill(n);
const PASSWORD = 'secret12';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), dump: () => [...m].flat().join('\n') } as unknown as Storage & { dump(): string };
}

describe('login block', () => {
  test('a plain password login keeps the original bytes', () => {
    const w = new Writer().u8(10); for (const s of seeds) w.i32(s);
    w.i32(Number(name >> 32n)).i32(Number(name & 0xffffffffn)).text(PASSWORD).i32(0).i32(0).i32(0).i32(0);
    expect(loginSecureBlock(seeds, name, { username: 'a', password: PASSWORD })).toEqual(w.finish());
    expect(loginSecureBlock(seeds, name, { username: 'a', password: PASSWORD, remember: false })).toEqual(w.finish());
  });
  test('the extension uses block 11, its flags and nothing after the credential', () => {
    const ask = loginSecureBlock(seeds, name, { username: 'a', password: PASSWORD, remember: true });
    expect([ask[0], ask[25], ask.length]).toEqual([11, 1, 26 + PASSWORD.length + 1]);
    const use = loginSecureBlock(seeds, name, { username: 'a', password: PASSWORD, token: token(7) });
    expect([use[0], use[25], use.length]).toEqual([11, 2, 58]);
    expect(use.slice(26)).toEqual(token(7));
    expect(loginSecureBlock(seeds, name, { username: 'a', password: '', token: token(7) }, true)[25]).toBe(6);
  });
  test('every block fits a 512-bit key', () => {
    expect(loginSecureBlock(seeds, name, { username: 'a', password: 'x'.repeat(20), remember: true }).length).toBeLessThan(64);
  });
});

test('the token record is unmasked with the login seeds; anything else is left alone', () => {
  const record = new Writer().u8(1).raw(maskLoginToken(token(9), seeds)).finish();
  expect(record.slice(1)).not.toEqual(token(9));
  expect(readLoginToken(new Reader(record), seeds)).toEqual(token(9));
  expect(readLoginToken(new Reader(new Uint8Array(0)), seeds)).toBeUndefined();
  const other = new Reader(new Uint8Array(5));
  expect(readLoginToken(other, seeds)).toBeUndefined();
  expect(other.remaining).toBe(5);
});

describe('storage', () => {
  test('one account per server; clearing one leaves the others', () => {
    const s = memoryStorage(), a = new RememberedLogins('wss://a/socket', () => s), b = new RememberedLogins('wss://b/socket', () => s);
    a.set('Alice', token(1)); b.set('Bob', token(2));
    expect(a.get()).toEqual({ username: 'Alice', token: token(1) });
    a.clear();
    expect([a.get(), b.get()?.username]).toEqual([undefined, 'Bob']);
    b.clear(); expect(s.getItem(REMEMBERED_KEY)).toBeNull();
  });
  test('damaged entries are ignored and a refused storage lasts for the page', () => {
    const s = memoryStorage(), a = new RememberedLogins('x', () => s);
    for (const v of ['{', '[]', 'null', '{"x":{"username":"a","token":"zz"}}', '{"x":{"token":"00"}}']) { s.setItem(REMEMBERED_KEY, v); expect(a.get()).toBeUndefined(); }
    const blocked = new RememberedLogins('x', () => { throw new Error('denied'); });
    blocked.set('Al', token(3)); expect(blocked.get()?.token).toEqual(token(3));
    blocked.clear(); expect(blocked.get()).toBeUndefined();
  });
  test('names compare like the server does', () => { expect(sameAccount('Big Al', 'big_al')).toBe(true); expect(sameAccount('al', 'bal')).toBe(false); });
});

describe('credentials through a login', () => {
  function setup() {
    const storage = memoryStorage(), revoked: RememberedLogin[] = [], saved = new RememberedLogins('ws://s', () => storage);
    return { storage, revoked, saved, account: new LoginAccount(saved, l => void revoked.push(l)) };
  }
  test('without the box: password for lobby and world, nothing stored', () => {
    const { account, storage } = setup();
    account.withPassword('al', PASSWORD, false);
    for (let i = 0; i < 2; i++) { expect(account.credentials()).toEqual({ username: 'al', password: PASSWORD, remember: false }); account.accepted(undefined); }
    expect(storage.dump()).toBe('');
  });
  test('with the box: the lobby login gets a token, the world login uses it, the password is never stored', () => {
    const { account, storage, saved } = setup();
    account.withPassword('al', PASSWORD, true);
    expect(account.credentials().remember).toBe(true);
    account.accepted(token(1));
    expect(account.credentials()).toEqual({ username: 'al', password: '', token: token(1) });
    account.accepted(token(2));
    expect(saved.get()?.token).toEqual(token(2));
    expect(account.credentials().token).toEqual(token(2));
    expect(storage.dump()).not.toContain(PASSWORD);
  });
  test('a new account replaces the remembered one and revokes its token', () => {
    const { account, saved, revoked } = setup();
    saved.set('old', token(1));
    account.withPassword('al', PASSWORD, true); account.credentials(); account.accepted(token(2));
    expect(saved.get()?.username).toBe('al');
    expect(revoked).toEqual([{ username: 'old', token: token(1) }]);
  });
  test('a token replaced by another tab is used instead of the stale one', () => {
    const { account, saved } = setup();
    saved.set('al', token(1)); expect(account.withSaved()).toBe(true); account.credentials();
    saved.set('al', token(5));
    expect(account.refused(3)).toBe('retry');
    expect(account.credentials().token).toEqual(token(5));
  });
  test('a refused token is dropped once and asks for the password', () => {
    const { account, saved } = setup();
    saved.set('al', token(1)); account.withSaved(); account.credentials();
    expect(account.refused(3)).toBe('expired');
    expect(saved.get()).toBeUndefined();
    expect(account.withSaved()).toBe(false);
  });
  test('a token refused later in a password session falls back to the password in memory', () => {
    const { account } = setup();
    account.withPassword('al', PASSWORD, true); account.credentials(); account.accepted(token(1)); account.credentials();
    expect(account.refused(3)).toBe('retry');
    expect(account.credentials()).toEqual({ username: 'al', password: PASSWORD, remember: false });
    expect(account.refused(3)).toBeUndefined();
  });
  test('other refusals keep the saved login', () => {
    const { account, saved } = setup();
    saved.set('al', token(1)); account.withSaved(); account.credentials();
    for (const code of [-4, -5, 5, 7, 9, 14]) expect(account.refused(code)).toBeUndefined();
    expect(saved.get()?.token).toEqual(token(1));
  });
  test('a server without the extension: one retry with the original block', () => {
    const { account } = setup();
    account.withPassword('al', PASSWORD, true); account.credentials();
    expect(account.refused(10)).toBe('retry');
    expect(account.credentials().remember).toBe(false);
    expect(account.refused(10)).toBeUndefined();
  });
  test('forgetting during play does not bring the login back at the next one', () => {
    const { account, saved, revoked } = setup();
    saved.set('al', token(1)); account.withSaved(); account.credentials(); account.forget();
    account.accepted(token(2));
    expect(saved.get()).toBeUndefined();
    expect(revoked.length).toBe(1);
  });
  test('back at the title nothing typed is kept', () => {
    const { account } = setup();
    account.withPassword('al', PASSWORD, true); account.clear();
    expect(JSON.stringify(account)).not.toContain(PASSWORD);
  });
});

test('revoking waits for the confirmation of a type-19 login and opens no lobby', async () => {
  const sent: Uint8Array[] = []; let closed = false;
  const sock: any = { readyState: 1, send: (b: Uint8Array) => sent.push(b), close: () => { closed = true; sock.onclose?.(); } };
  const serve = (...b: number[]) => sock.onmessage({ data: Uint8Array.from(b).buffer });
  const done = LobbyClient.revoke({ url: 'ws://x', username: 'al', token: token(1), key: { modulus: 'f'.repeat(128) }, timeoutMs: 500, socketFactory: () => sock });
  sock.onopen(); serve(0, 1, 2, 3, 4, 5, 6, 7, 8);
  expect(sent[1][0]).toBe(19);
  serve(2); await done;
  expect(closed).toBe(true);
  const lost = LobbyClient.revoke({ url: 'ws://x', username: 'al', token: token(1), key: { modulus: 'f'.repeat(128) }, timeoutMs: 500, socketFactory: () => sock });
  sock.onopen(); sock.onclose();
  expect((await lost.then(() => undefined, e => e as LoginRefused))?.code).toBe(-4);
});
