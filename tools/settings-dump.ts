/** Settings audit helper: lists every interface widget whose hooks reach a client-preference CS2 command (6001-6039, 6101-6145, 7000-7008, 5300-5309, 4xx prefs),
 *  with the script, its arguments and transmit triggers. usage: bun tools/settings-dump.ts [port=59810] [rsa=local/set-data/rsa.json] [--scripts]  (scratch server JS5) */
import { CacheStream, cacheHandshake, cacheRequest } from '../src/net/js5.ts';
import { CacheRepository } from '../src/cache/repository.ts';
import { decodeClientScript, type ClientScript } from '../src/ui/script.ts';
import { decodeWidget } from '../src/ui/widget.ts';
import { readFileSync } from 'node:fs';

const [portArg = '59810', rsaPath = 'local/set-data/rsa.json'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const showScripts = process.argv.includes('--scripts');
const ifaceArg = process.argv.find(a => a.startsWith('--iface='))?.slice(8);
const key = JSON.parse(readFileSync(rsaPath, 'utf8')).js5;
const pending = new Map<string, (b: Uint8Array) => void>();
let ready!: (s: number[]) => void; const readyP = new Promise<number[]>(r => (ready = r));
const stream = new CacheStream(g => pending.get(`${g.archive}:${g.group}`)?.(g.container), s => ready(s));
const socket = await Bun.connect({ hostname: '127.0.0.1', port: Number(portArg), socket: { open(s) { s.write(cacheHandshake()); }, data(_, d) { stream.receive(new Uint8Array(d)); }, error(_, e) { throw e; } } });
await readyP; socket.write(Uint8Array.of(6, 0, 0, 0));
const repo = new CacheRepository({ request: (a, g) => new Promise<Uint8Array>((res, rej) => {
  const k = `${a}:${g}`, t = setTimeout(() => rej(new Error(`timeout ${k}`)), 15000);
  pending.set(k, b => { clearTimeout(t); pending.delete(k); res(b); }); socket.write(cacheRequest(a, g));
}) }, key);
await repo.initialise();
const isPrefOp = (o: number) => (o >= 6001 && o <= 6039) || (o >= 6101 && o <= 6145) || (o >= 7000 && o <= 7008) || (o >= 5300 && o <= 5309 && o !== 5306) || (o >= 400 && o <= 411) || o === 6504 || o === 6505;
const scripts = new Map<number, ClientScript>();
for (const id of [...(await repo.table(12)).groups.keys()]) { try { const b = (await repo.files(12, id)).get(0); if (b) scripts.set(id, decodeClientScript(id, b)); } catch {} }
// scripts reaching a pref op, transitively (op 40 = gosub)
const direct = new Map<number, Set<number>>();
for (const [id, s] of scripts) { const ops = new Set<number>(); s.opcodes.forEach(o => { if (isPrefOp(o)) ops.add(o); }); if (ops.size) direct.set(id, ops); }
const reach = new Map<number, Set<number>>(direct);
for (let changed = true; changed;) { changed = false;
  for (const [id, s] of scripts) { s.opcodes.forEach((o, i) => { if (o !== 40) return; const t = reach.get(s.intOperands[i]); if (!t) return; const cur = reach.get(id) ?? new Set<number>(); const before = cur.size; t.forEach(x => cur.add(x)); if (cur.size !== before || !reach.has(id)) { reach.set(id, cur); changed = true; } }); } }
if (showScripts) for (const [id, ops] of [...reach].sort((a, b) => a[0] - b[0])) console.log('script', id, scripts.get(id)?.name ?? '', 'ops', [...ops].sort((a, b) => a - b).join(','), direct.has(id) ? '(direct)' : '');
const HOOK = ['onLoad', 'onMouseOver', 'onMouseLeave', 'onTargetLeave', 'onTargetEnter', 'onVarTransmit', 'onInvTransmit', 'onStatTransmit', 'onTimer', 'onOp', 'onClick', 'onClickRepeat', 'onRelease', 'onHold', 'onDrag', 'onDragComplete', 'onScrollWheel', 'onVarcTransmit', 'onVarcstrTransmit', 'onKey', 'x20'];
if (ifaceArg) {
  for (const g of ifaceArg.split(',').map(Number)) { console.log('interface', g);
    for (const [f, bytes] of [...await repo.files(3, g)].sort((a, b) => a[0] - b[0])) { let w; try { w = decodeWidget(g, f, bytes); } catch { continue; }
      const hs = w.hooks.map((h, slot) => h ? `${HOOK[slot] ?? slot}->s${h[0]}(${h.slice(1).join(',')})` : '').filter(Boolean).join(' ');
      const trig = w.triggers.map((t, i) => t ? `t${i}:${t.join('/')}` : '').filter(Boolean).join(' ');
      console.log(`  ${g}:${f} t${w.type} par${w.parent & 0xffff} ${w.name ?? ''} ${JSON.stringify(w.text || '')} ops=${JSON.stringify(w.options)} ${w.opBase} spr${w.sprite} ${hs} ${trig}`); } }
  socket.end(); process.exit(0);
}
for (const g of [...(await repo.table(3)).groups.keys()].sort((a, b) => a - b)) {
  let files; try { files = await repo.files(3, g); } catch { continue; }
  const lines: string[] = [];
  for (const [f, bytes] of [...files].sort((a, b) => a[0] - b[0])) {
    let w; try { w = decodeWidget(g, f, bytes); } catch { continue; }
    const hs: string[] = [];
    w.hooks.forEach((h, slot) => { if (h && reach.has(h[0] as number)) hs.push(`${HOOK[slot] ?? slot}->s${h[0]}(${h.slice(1).join(',')})[${[...reach.get(h[0] as number)!].join(',')}]`); });
    if (!hs.length) continue;
    const trig = w.triggers.map((t, i) => t ? `t${i}:${t.join('/')}` : '').filter(Boolean).join(' ');
    lines.push(`  ${g}:${f} type${w.type} ${w.name ?? ''} ${JSON.stringify(w.text || w.options.join('|') || w.opBase)} ${hs.join(' ')} ${trig}`);
  }
  if (lines.length) { console.log(`interface ${g}`); lines.forEach(l => console.log(l)); }
}
socket.end(); process.exit(0);
