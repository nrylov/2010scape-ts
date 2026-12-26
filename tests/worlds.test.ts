import { afterAll, expect, test } from 'bun:test';
import { forWorld } from '../src/defs/membersObject.ts';
import { worldUrl } from '../src/lobby/worldUrl.ts';

const stops: (() => void)[] = [];
afterAll(() => stops.forEach(s => s()));
const world = (name: string) => { const s = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data(c) { c.write(name); } } }); stops.push(() => s.stop(true)); return `127.0.0.1:${s.port}`; };
async function relay(env: Record<string, string>) {
  const p = Bun.spawn([process.execPath, 'tools/relay.ts'], { env: { PATH: process.env.PATH!, RELAY_PORT: '0', ...env }, stdout: 'pipe', stderr: 'ignore' });
  stops.push(() => p.kill());
  const { value } = await p.stdout.getReader().read();
  return `ws://127.0.0.1:${/127\.0\.0\.1:(\d+)/.exec(new TextDecoder().decode(value))![1]}/socket`;
}
/** What answers on this address; "refused" when the relay does not open it. */
const answer = (url: string) => new Promise<string>(done => {
  const ws = new WebSocket(url); ws.binaryType = 'arraybuffer';
  ws.onopen = () => ws.send(new Uint8Array([1]));
  ws.onmessage = e => { done(new TextDecoder().decode(e.data as ArrayBuffer)); ws.close(); };
  ws.onerror = ws.onclose = () => done('refused');
});

test('the relay sends each login to the chosen world and never to another one', async () => {
  const one = world('members'), two = world('f2p'), url = await relay({ TARGET: one, WORLDS: `1=${one},2=${two}` });
  expect(await answer(url)).toBe('members');
  expect(await answer(worldUrl(url, 1))).toBe('members');
  expect(await answer(worldUrl(url, 2))).toBe('f2p');
  expect(await answer(worldUrl(url, 3))).toBe('refused');
});
test('a relay with one server takes every world id', async () => {
  const url = await relay({ TARGET: world('only') });
  expect(await answer(worldUrl(url, 2))).toBe('only');
});
test("a members' item is a Members object on a free world only", () => {
  const whip = { name: 'Abyssal whip', members: true, exchangeable: true, team: 0, options: [null, 'Wield', null, null, 'Drop'], groundOptions: [null, null, 'Take', null, null] };
  expect(forWorld(whip, true)).toBe(whip);
  expect(forWorld(whip, false)).toMatchObject({ name: 'Members object', exchangeable: false, options: [null, null, null, null, 'Drop'] });
  const free = { ...whip, members: false };
  expect(forWorld(free, false)).toBe(free);
});
