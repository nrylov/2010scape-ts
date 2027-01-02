/**
 * Headless playtest driver, the command shape of the Playwright one: POST the body of an async function of `h` (and `connect`)
 * to the port; the JSON result comes back. A body starting with //2 runs on the second character.
 *   RELAY=http://127.0.0.1:45720 NAME=tester PORT=45730 bun tools/headless/driver.ts
 */
import { connectRelay, login, type HeadlessClient } from './client.ts';

const relay = await connectRelay(process.env.RELAY ?? 'http://127.0.0.1:59320');
const log = console.log.bind(console), warn = console.warn.bind(console);
const warnings: string[] = [];
if (!process.env.HEADLESS_VERBOSE) { console.info = console.debug = () => {}; console.warn = (...a: unknown[]) => { warnings.push(a.map(String).join(' ')); if (warnings.length > 100) warnings.shift(); }; }

const clients = new Map<string, Promise<HeadlessClient>>();
/** The logged-in client of each slot, so that a body's `h` follows a connect() made inside that same body. */
const current = new Map<string, HeadlessClient>();
const names: Record<string, string> = { '1': process.env.NAME ?? `h${Math.floor(Math.random() * 1e6)}`, '2': process.env.NAME2 ?? `i${Math.floor(Math.random() * 1e6)}` };
function client(slot: string) {
  let c = clients.get(slot);
  if (!c) { c = login(relay, names[slot], process.env.PASSWORD); clients.set(slot, c); c.then(h => current.set(slot, h), () => clients.delete(slot)); }
  return c;
}
/** Log the slot out and in again (optionally as another name). */
async function connect(slot = '1', name?: string) {
  const old = await clients.get(slot)?.catch(() => undefined);
  await old?.logout().catch(() => {}); clients.delete(slot);
  if (name) names[slot] = name;
  await Bun.sleep(700);
  return (await client(slot)).me();
}

const AsyncFn = Object.getPrototypeOf(async () => {}).constructor;
Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.PORT ?? 45540), idleTimeout: 250, async fetch(req) {
  const code = await req.text();
  try {
    const slot = code.startsWith('//2') ? '2' : '1';
    if (/\bh\./.test(code)) await client(slot);
    else await clients.get(slot);
    const h = new Proxy({} as HeadlessClient, { get: (_, key) => Reflect.get(current.get(slot) ?? {}, key),
      set: (_, key, value) => Reflect.set(current.get(slot) ?? {}, key, value) });
    const r = await new AsyncFn('h', 'connect', 'warnings', code)(h, connect, warnings);
    return new Response(JSON.stringify(r ?? null) + '\n');
  } catch (e: any) { return new Response('ERR ' + String(e?.stack ?? e).split('\n').slice(0, 4).join(' | ') + '\n'); }
} });
try { await client('1'); log(`driver ready: ${names['1']}`); } catch (e) { warn('login failed', e); process.exit(1); }
