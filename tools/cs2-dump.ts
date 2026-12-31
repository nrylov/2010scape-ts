/** W05 helper: dump CS2 scripts / find callers. usage: bun tools/cs2-dump.ts <id>... | callers:<id> | op:<opcode>   (scratch server JS5, like audit-cs2.ts) */
import { CacheStream, cacheHandshake, cacheRequest } from '../src/net/js5.ts';
import { CacheRepository } from '../src/cache/repository.ts';
import { decodeClientScript } from '../src/ui/script.ts';
import { readFileSync } from 'node:fs';

const [host, portArg, rsaPath] = ['127.0.0.1', process.env.JS5_PORT ?? '59310', process.env.RSA_PATH ?? 'local/data/rsa.json']; const args = process.argv.slice(2);
const key = JSON.parse(readFileSync(rsaPath, 'utf8')).js5;
const pending = new Map<string, (b: Uint8Array) => void>();
let ready!: (s: number[]) => void;
const readyP = new Promise<number[]>(r => (ready = r));
const stream = new CacheStream(g => pending.get(`${g.archive}:${g.group}`)?.(g.container), s => ready(s));
const socket = await Bun.connect({ hostname: host, port: Number(portArg), socket: { open(s) { s.write(cacheHandshake()); }, data(_, d) { stream.receive(new Uint8Array(d)); }, error(_, e) { throw e; } } });
await readyP; socket.write(Uint8Array.of(6, 0, 0, 0));
const repo = new CacheRepository({ request: (a, g) => new Promise<Uint8Array>((res, rej) => {
  const k = `${a}:${g}`, t = setTimeout(() => rej(new Error(`timeout ${k}`)), 15000);
  pending.set(k, b => { clearTimeout(t); pending.delete(k); res(b); }); socket.write(cacheRequest(a, g));
}) }, key);
await repo.initialise();
const table = await repo.table(12);
const scripts = new Map<number, ReturnType<typeof decodeClientScript>>();
for (const id of [...table.groups.keys()]) { try { const b = (await repo.files(12, id)).get(0); if (b) scripts.set(id, decodeClientScript(id, b)); } catch {} }
const dump = (id: number) => { const s = scripts.get(id); if (!s) return console.log('no script', id); if ((s as any).switches) console.log(JSON.stringify((s as any).switches.map((t: any) => [...t])));  console.log(`--- script ${id} ${s.name ?? ''} ints ${s.intArgs}/${s.intLocals} strs ${s.stringArgs}/${s.stringLocals}`); s.opcodes.forEach((op, i) => console.log(String(i).padStart(3), op, s.stringOperands[i] !== null ? JSON.stringify(s.stringOperands[i]) : s.intOperands[i])); };
for (const a of args) {
  if (a.startsWith('callers:')) { const id = Number(a.slice(8)); for (const [k, s] of scripts) s.opcodes.forEach((op, i) => { if (op === 40 && s.intOperands[i] === id) console.log('caller', k, 'at', i); }); }
  else if (a.startsWith('const:')) { const c = Number(a.slice(6)); for (const [k, s] of scripts) s.opcodes.forEach((op, i) => { if (op === 0 && s.intOperands[i] === c) console.log('script', k, 'pc', i, 'next', s.opcodes.slice(i + 1, i + 5).join(',')); }); }
  else if (a.startsWith('str:')) { const q = a.slice(4); for (const [k, s] of scripts) s.stringOperands.forEach((o, i) => { if (o && o.includes(q)) console.log('script', k, 'pc', i, JSON.stringify(o)); }); }
  else if (a.startsWith('varc:')) { const c = Number(a.slice(5)); for (const [k, s] of scripts) s.opcodes.forEach((op, i) => { if ((op === 42 || op === 43) && s.intOperands[i] === c) console.log('script', k, 'pc', i, op === 42 ? 'reads' : 'WRITES', 'varc', c); }); }
  else if (a === 'varc5') { for (const [k, s] of scripts) s.opcodes.forEach((op, i) => { if (op === 43 && s.intOperands[i] === 5) console.log('script', k, 'sets varc5 =', s.opcodes[i - 1] === 0 ? s.intOperands[i - 1] : '?'); }); }
  else if (a.startsWith('op:')) { const o = Number(a.slice(3)); for (const [k, s] of scripts) { const n = s.opcodes.filter(x => x === o).length; if (n) console.log('script', k, 'uses', o, n, 'x'); } }
  else dump(Number(a));
}
socket.end(); process.exit(0);
