/** Test helper: a read-only 623 cache over raw JS5 TCP against the scratch server (59310 by default); null if unreachable. */
import { CacheStream, cacheHandshake, cacheRequest } from '../src/net/js5.ts';
import { CacheRepository } from '../src/cache/repository.ts';
import type { AudioCache } from '../src/audio/bank.ts';

export async function openCache(host = '127.0.0.1', port = Number(process.env.AUDIO_JS5_PORT ?? 59310)): Promise<(AudioCache & { close(): void }) | null> {
  try {
    const key = JSON.parse(await Bun.file(new URL('../local/data/rsa.json', import.meta.url).pathname).text()).js5;
    const pending = new Map<string, (b: Uint8Array) => void>();
    let ready!: () => void; const handshake = new Promise<void>(r => (ready = r));
    const stream = new CacheStream(g => pending.get(`${g.archive}:${g.group}`)?.(g.container), () => ready());
    const socket = await Promise.race([
      Bun.connect({ hostname: host, port, socket: { open(s) { s.write(cacheHandshake()); }, data(_, d) { stream.receive(new Uint8Array(d)); }, error() {} } }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('connect timeout')), 3000)),
    ]);
    await handshake; socket.write(Uint8Array.of(6, 0, 0, 0));
    const repo = new CacheRepository({ request: (a, g) => new Promise<Uint8Array>((res, rej) => { const k = `${a}:${g}`, t = setTimeout(() => rej(new Error('timeout ' + k)), 20000); pending.set(k, b => { clearTimeout(t); pending.delete(k); res(b); }); socket.write(cacheRequest(a, g)); }) }, key);
    await repo.initialise();
    return { files: (a: number, g: number, key?: readonly number[]) => repo.files(a, g, key), table: a => repo.table(a), close() { socket.end(); } };
  } catch { return null; }
}
