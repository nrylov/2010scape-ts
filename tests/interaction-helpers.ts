/** Shared WebKit harness for the W05 interaction flows (scratch server 59310 / preview 59331). Patches a copy of the rights-2 save so the console can spawn items. */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export async function start(name: string, base = process.argv[2] ?? 'http://127.0.0.1:59331/', pos?: { x: number; y: number }) {
  const file = `local/data/players/${name}.json`;
  if (!existsSync(file)) {
    const d = JSON.parse(readFileSync('local/data/players/menutgt.json', 'utf8'));
    d.name = name; d.rights = 2; d.x = pos?.x ?? 3222; d.y = pos?.y ?? 3218; d.plane = 0;
    writeFileSync(file, JSON.stringify(d));
  }
  const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
  const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
  const errors: string[] = [];
  const warns: string[] = []; p.on('console', m => { if (m.type() === 'warning' && m.text().includes('rs623 ui') && !m.text().includes('unhandled server opcode')) warns.push(m.text()); });
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.goto(base + '?debug&directlogin=1');
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
  await p.waitForTimeout(7000);
  await p.mouse.click(512, 308); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.mouse.click(512, 401);
  // The lobby (W11) sits between login and world: press "Click Here To Play" until the world is entered.
  for (let i = 0; i < 12; i++) {
    if (await p.evaluate(() => document.getElementById('status')!.textContent === 'in world')) break;
    await p.waitForTimeout(2500); await p.mouse.click(450, 593);
  }
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
  await p.waitForTimeout(3000);
  // record every packet the client sends
  await p.evaluate(() => { const s = (window as any).__session, o = s.send.bind(s); (window as any).__sent = []; s.send = (op: number, body?: Uint8Array) => { (window as any).__sent.push({ op, body: [...(body ?? [])] }); return o(op, body); }; });
  await p.evaluate(() => { const w = window as any; w.__recv = []; w.__session.onPacket((op: number, body: Uint8Array) => { if (op !== 4 && op !== 5) w.__recv.push({ op, body: [...body].slice(0, 40) }); if (w.__recv.length > 400) w.__recv.shift(); }); });
  const api = {
    recv: (clear = false) => p.evaluate(c => { const w = window as any, r = [...w.__recv]; if (c) w.__recv.length = 0; return r as { op: number; body: number[] }[]; }, clear),
    b, p, errors, warns,
    cmd: (c: string) => p.evaluate(c => (window as any).__session.command(c), c),
    sent: (clear = false) => p.evaluate(c => { const w = window as any, r = [...w.__sent]; if (c) w.__sent.length = 0; return r as { op: number; body: number[] }[]; }, clear),
    chat: (n = 6) => p.evaluate(n => (window as any).__view.ui.commands.chat.lines.slice(0, n).map((l: any) => l.text), n),
    shot: (n: string) => p.screenshot({ path: `local/interaction-${n}.png` }),
    /** Open interface groups (top + attached subs). */
    open: () => p.evaluate(() => { const s = (window as any).__view.ui.runtime.state; return { top: s.top, att: [...s.attachments.entries()].map(([k, v]: any) => `${k >>> 16}:${k & 0xffff}=${v}`) }; }),
    /** Screen point of Hans etc.: the first visible npc with `id`. */
    npcAt: (id: number) => p.evaluate(id => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); const n: any = [...w.npcs.values()].find((m: any) => m.id === id); if (!n) return null; const q = v.scene.actors.positionOf('n' + n.index) ?? n, s = v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 45); return s && { x: r.left + s.x, y: r.top + s.y, index: n.index, tx: n.x, ty: n.y }; }, id),
    /** Teleport next to the npc, then left-click it until `verb` is the hover default and a click was sent. */
    async talkTo(id: number, verb = 'Talk-to', dy = -3) {
      const pos: any = await p.evaluate(id => { const n: any = [...(window as any).__session.world.npcs.values()].find((m: any) => m.id === id); return n && { x: n.x, y: n.y }; }, id);
      if (!pos) throw new Error('npc ' + id + ' not in view');
      await api.cmd(`tele ${pos.x} ${pos.y + dy}`); await p.waitForTimeout(4000);
      for (let i = 0; i < 6; i++) {
        const h = await api.npcAt(id); if (!h) { await p.waitForTimeout(500); continue; }
        await p.mouse.move(h.x, h.y); await p.waitForTimeout(500);
        const hover: string = await p.evaluate(() => (window as any).__view.ui.hoverText ?? '');
        if (!hover.startsWith(verb)) continue;
        await p.mouse.click(h.x, h.y); await p.waitForTimeout(2500);
        return true;
      }
      return false;
    },
    /** Right-click at (x,y) and click the menu row whose option starts with `option` (target must contain `target` if given). */
    async menuPick(x: number, y: number, option: string, target = '') {
      await p.mouse.click(x, y, { button: 'right' }); await p.waitForTimeout(500);
      const pt = await p.evaluate(([o, tg]) => { const v = (window as any).__view, m = v.ui.menu, r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765, strip = (x: string) => x.replace(/<[^>]*>/g, ''), exact = m.entries.findIndex((e: any) => strip(e.option) === o && e.target.includes(tg)), i = exact >= 0 ? exact : m.entries.findIndex((e: any) => e.option.startsWith(o) && e.target.includes(tg)); return i < 0 ? null : { x: r.left + (m.x + 20) * s, y: r.top + (m.baseline(i) - 5) * s, rows: m.entries.map((e: any) => `${e.option} ${e.target}`) }; }, [option, target]);
      if (!pt) { const rows = await p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option} ${e.target}`)); await p.mouse.move(5, 5); throw new Error(`menu has no "${option}": ${JSON.stringify(rows)}`); }
      await p.mouse.click(pt.x, pt.y); await p.waitForTimeout(1500); return true;
    },
    /** Teleport relative to the first npc with `id`, then run a right-click menu option on it. */
    async npcOption(id: number, option: string, dx = 0, dy = -3) {
      const pos: any = await p.evaluate(id => { const n: any = [...(window as any).__session.world.npcs.values()].find((m: any) => m.id === id); return n && { x: n.x, y: n.y }; }, id);
      if (!pos) throw new Error('npc ' + id + ' not in view');
      await api.cmd(`tele ${pos.x + dx} ${pos.y + dy}`); await p.waitForTimeout(4000);
      for (let i = 0; i < 6; i++) {
        const h = await api.npcAt(id); if (!h) { await p.waitForTimeout(500); continue; }
        await p.mouse.move(h.x, h.y); await p.waitForTimeout(400);
        try { return await api.menuPick(h.x, h.y, option); } catch (e) { if (i === 5) throw e; await p.mouse.move(5, 5); await p.waitForTimeout(300); }
      }
      return false;
    },
    /** Hover-scan the 3D view (step px) for a point whose hover text starts with `prefix` and contains `contains`. */
    async scan(prefix: string, contains = '', step = 14) {
      for (let y = 60; y < 495; y += step) for (let x = 8; x < 690; x += step) {
        await p.mouse.move(x, y); await p.waitForTimeout(25);
        const h: string = await p.evaluate(() => (window as any).__view.ui.hoverText ?? '');
        if (h.startsWith(prefix) && h.includes(contains)) return { x, y, hover: h };
      }
      return null;
    },
    /** Group attached to the chatbox dialogue slot 752:13 (or null) and its visible texts. */
    async dialogue() { const o = await api.open(); const g = o.att.find((a: string) => a.startsWith('752:13=')); const id = g ? +g.split('=')[1] : -1; return { group: id, texts: id < 0 ? [] : await api.texts(id) }; },
    widgetPoint: (pred: string) => p.evaluate(pred => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(new Function('h', 'return ' + pred) as any); if (!h) return null; const r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * s, y: r.top + (h.clip[1] + h.clip[3]) / 2 * s }; }, pred),
    /** Visible widget texts of an interface group. */
    texts: (group: number) => p.evaluate(g => ((window as any).__view.ui.painter.hits as any[]).filter(h => h.widget.id >>> 16 === g && h.widget.text).map(h => `${h.widget.id & 0xffff}:${h.widget.text}`), group),
    groups: () => p.evaluate(() => [...new Set(((window as any).__view.ui.painter.hits as any[]).map(h => h.widget.id >>> 16))]),
  };
  return api;
}
