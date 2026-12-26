import { afterEach, expect, jest, test } from 'bun:test';
import { openGameSession, SILENCE_MS } from '../src/game/connect.ts';
import { Session } from '../src/game/session.ts';
import { retryWhile } from '../src/net/js5.ts';

const key = { modulus: 'f'.repeat(128) };
const credentials = { username: 'tester', password: 'pw' };
const real = globalThis.WebSocket;
afterEach(() => { globalThis.WebSocket = real; jest.useRealTimers(); });

class FakeSocket {
  static CLOSING = 2; static CLOSED = 3; static OPEN = 1;
  static last: FakeSocket;
  binaryType = ''; readyState = 1;
  onopen?: () => void; onmessage?: (e: { data: ArrayBuffer }) => void; onerror?: () => void; onclose?: (() => void) | null;
  constructor() { FakeSocket.last = this; }
  send() {}
  close() { this.readyState = 3; }
}
const fake = () => { globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket; };

test('a world login that gets no reply is a time-out; a closed connection is not', async () => {
  const silent = new Session({ send() {}, close() {} }, credentials, key, 1, undefined, 10);
  await expect(silent.loginReady).rejects.toThrow();
  expect([silent.timedOut, silent.responseCode]).toEqual([true, 0]);

  fake();
  const closed = openGameSession('ws://x', credentials, key);
  FakeSocket.last.onclose!();
  await expect(closed.loginReady).rejects.toThrow();
  expect([closed.timedOut, closed.responseCode]).toEqual([false, 0]);
});

test('a world that stays silent is treated as a lost connection', () => {
  jest.useFakeTimers();
  fake();
  let lost = 0;
  const session = openGameSession('ws://x', credentials, key, 1, { onLost: () => lost++ });
  clearTimeout((session as any).loginTimeout); // logged in
  session.status = 'playing';
  jest.advanceTimersByTime(SILENCE_MS - 2000);
  FakeSocket.last.onmessage!({ data: new ArrayBuffer(0) }); // any bytes start the count again
  jest.advanceTimersByTime(SILENCE_MS - 2000);
  expect(lost).toBe(0);
  jest.advanceTimersByTime(4000);
  expect([lost, session.status as string]).toEqual([1, 'reconnecting']);
  session.close();
});

test('boot loads are repeated until the server answers; later failures are not retried', async () => {
  let calls = 0;
  const states: boolean[] = [];
  const load = async () => { if (++calls < 3) throw new Error('Game server closed the cache connection'); return calls; };
  expect(await retryWhile(load, () => true, down => states.push(down), 1)).toBe(3);
  expect(states).toEqual([true, true, false]);
  await expect(retryWhile(async () => { throw new Error('gone'); }, () => false, () => {}, 1)).rejects.toThrow('gone');
});
