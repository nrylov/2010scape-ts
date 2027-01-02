/**
 * Headless 623 client: the client's own session, cache, interface runtime, input and scene-menu code without a renderer.
 * Every packet is built by that code, never here. Dev tooling for private test servers; not bundled (see docs/testing-headless.md).
 */
import './dom.ts';
import { CacheConnection } from '../../src/net/js5.ts';
import { CacheRepository } from '../../src/cache/repository.ts';
import { openGameSession } from '../../src/game/connect.ts';
import type { Session } from '../../src/game/session.ts';
import { Rs623Ui } from '../../src/ui/Rs623Ui.ts';
import { Rs623Menu } from '../../src/ui/menu.ts';
import { Reader } from '../../src/ui/binary.ts';
import { decodeText, Huffman } from '../../src/game/shared/huffman.ts';
import { nameHash } from '../../src/cache/reference.ts';
import { SocialClient } from '../../src/social/client.ts';
import { socialExtension, socialHost, socialOps } from '../../src/social/commands.ts';
import { SceneData } from '../../src/scene/region.ts';
import { MenuDefs } from '../../src/menu/defs.ts';
import { SceneMenu } from '../../src/menu/index.ts';
import { makeEntry, type MenuEntry } from '../../src/menu/model.ts';
import type { PlayerOption, SceneHit } from '../../src/menu/scene.ts';
import { JAGEX_KEYS } from '../../src/ui/input.ts';
import type { PaintHit } from '../../src/ui/painter.ts';

export interface RelayConfig { url: string; config: any; cache: CacheRepository }

const strip = (s: string) => s.replace(/<[^>]*>/g, '');
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** The relay serves the public keys and carries both the cache and the game connection, exactly as for the browser. */
export async function connectRelay(base: string): Promise<RelayConfig> {
  const config: any = await (await fetch(new URL('/config.json', base))).json();
  const url = new URL('/socket', base).href.replace(/^http/, 'ws');
  const conn = new CacheConnection(url);
  const cache = new CacheRepository({ request: (a, g) => conn.request(a, g) }, config.js5, null);
  await cache.initialise();
  return { url, config, cache };
}

export async function until<T>(what: string, f: () => T | undefined | null | false, ms = 15000): Promise<T> {
  for (const end = Date.now() + ms; ;) {
    const v = f(); if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

export async function login(relay: RelayConfig, name: string, password = 'secret12') {
  const { url, config, cache } = relay;
  const session = openGameSession(url, { username: name, password }, config.login, 1);
  const w = session.world;
  const sent: string[] = [];
  const ui = new Rs623Ui(cache, () => undefined, (op, body) => session.send(op, body), { player: () => (w.x ? { x: w.x, y: w.y, plane: w.plane } : null) }, {});
  const anyUi = ui as any;
  ui.onOutgoing = (op, body) => { sent.push(`${op}:${[...body].join(',')}`); if (sent.length > 200) sent.shift(); };
  ui.membersWorld = () => w.members;
  ui.commands.localNameProvider = () => w.name || name;
  ui.commands.localCombatProvider = () => w.combat;
  const consoleLines: string[] = [];
  ui.onConsoleMessage = t => consoleLines.push(t);
  let huffman: Huffman | undefined;
  const social = new SocialClient({
    chat: ui.commands.chat, huffman: () => huffman, localName: () => w.name || name, rights: () => w.rights, worldId: () => 1,
    send: (op, body) => session.send(op, body), quickChat: (id, values) => ui.commands.quickChat.render(id, values),
    transmit: kind => { if (kind === 'chat') ui.runtime.markChat(); else ui.runtime.markTransmit(kind === 'friends' ? 1420 : 1421); },
    setFilters: (pub, priv, trade) => { const f = ui.commands.chatFilters; ui.commands.chatFilters = { publicChat: pub ?? f.publicChat, privateChat: priv ?? f.privateChat, trade: trade ?? f.trade }; },
  });
  ui.commands.quickChat.send = ui.commands.send = (op, body) => session.send(op, body);
  const socialTable = socialOps(social, () => w.name || name, () => w.rights);
  ui.commands.client.host = socialHost(socialTable, ui.commands.client.host);
  ui.extensions.push(socialExtension(socialTable));
  const playerOptions = new Map<number, PlayerOption>();
  session.onPacket((op, body) => {
    if (social.packet(op, body)) return;
    if (op === 61) { publicChat(body); return; }
    if (op === 11) playerOption(body);
    void ui.packet(op, body);
  });
  function publicChat(body: Uint8Array) {
    const r = new Reader(body), index = r.u16(), effects = r.u16(), rights = r.u8();
    if (effects & 0x8000 || !huffman) return;
    const length = r.smart();
    social.publicChat(w.players.get(index)?.name ?? (index === w.index ? name : ''), effects, rights, decodeText(huffman.decompress(body, r.pos, length).text), index === w.index);
  }
  function playerOption(body: Uint8Array) {
    const r = new Reader(body), text = r.text(), cursor = r.le16(), priority = r.u8() !== 0, slot = r.sub8();
    if (!text || text.toLowerCase() === 'null') playerOptions.delete(slot); else playerOptions.set(slot, { text, priority, cursor: cursor === 65535 ? -1 : cursor });
  }

  await session.loginReady.catch(e => { ui.dispose(); throw e; });
  const group = (await cache.table(10)).names.get(nameHash('huffman'))!;
  huffman = new Huffman((await cache.files(10, group)).values().next().value!);
  ui.setHuffman(huffman);

  // ---- scene: no picking, the caller names the entity; the menu and its packets are the client's ----
  const data = new SceneData(cache as never, { keys: w.regionKeys, varp: (id: number) => w.varps.get(id) ?? 0 } as never);
  // As game-view / RegionStreamer: take over what the world model already holds, then follow it.
  const live = (o: Parameters<SceneData['setLive']>[0]) => { data.setLive(o); };
  for (const o of w.objects.values()) live(o);
  w.onObject = live;
  w.onZoneClear = (x, y, plane) => { data.clearLiveZone(x, y, plane); };
  const defs = new MenuDefs(cache as never, () => data, id => w.varps.get(id) ?? 0, () => w.members, id => w.varbits.get(id));
  let hits: SceneHit[] = [];
  const sceneMenu = new SceneMenu({
    session, picker: { defs, pick: () => hits } as never, plugins: { menu: <T>(e: T) => e } as never, playerOptions,
    target: () => { const t = ui.input.target; return t ? { verb: t.verb, name: t.name, mask: t.mask } : undefined; },
    dispatch: {
      ctrl: () => ui.input.isHeld(82),
      source: () => { const t = ui.input.target; return t ? { hash: t.hash, slot: t.slot, item: t.item } : undefined; },
    },
  });

  const label = (e: MenuEntry) => strip(`${e.option} ${e.target}`).trim();
  function choose(entries: MenuEntry[], want: string | undefined, what: string): MenuEntry {
    const list = [...entries].reverse(); // top entry first, as the menu shows them
    const e = want === undefined ? list[0] : list.find(x => strip(x.option).toLowerCase() === want.toLowerCase()) ?? list.find(x => new RegExp(want, 'i').test(label(x)));
    if (!e) throw new Error(`no "${want ?? 'default'}" on ${what}; menu: ${list.map(label).join(' | ') || '(empty; definitions may still be loading, retry)'}`);
    return e;
  }
  /** Builds the scene menu for chosen entities; definitions load lazily, so wait until they are there. */
  async function sceneEntries(picked: SceneHit[], ready: () => boolean) {
    await until('definitions', () => { hits = picked; sceneMenu.build(0, 0, undefined); return ready(); }, 10000);
    await sleep(100);
    hits = picked;
    return sceneMenu.build(0, 0, undefined);
  }
  function sceneRun(e: MenuEntry) { e.run?.(); ui.input.cancelTarget(); return label(e); }

  const dist = (x: number, y: number) => Math.max(Math.abs(x - w.x), Math.abs(y - w.y));
  async function npcList(r = 12) {
    const near = [...w.npcs.values()].filter(n => n.plane === w.plane && dist(n.x, n.y) <= r);
    await until('npc definitions', () => near.filter(n => defs.npc(n.id) === undefined).length === 0, 10000).catch(() => {});
    // A multi-form npc whose current form is hidden (definition resolves to null) is not drawn or clickable for a player.
    return near.filter(n => defs.npc(n.id) !== null).sort((a, b) => dist(a.x, a.y) - dist(b.x, b.y)).map(n => ({ index: n.index, id: n.id, name: defs.npc(n.id)?.name, x: n.x, y: n.y, options: defs.npc(n.id)?.options.filter(Boolean) }));
  }
  /** Loc placements within `r` tiles with the server's changes applied. */
  async function locList(r = 8, match?: string | number) {
    const found = new Map<string, { id: number; x: number; y: number; plane: number; shape: number }>();
    const layer = (s: number) => s <= 3 ? 0 : s <= 8 ? 1 : s <= 21 ? 2 : 3;
    // The scene's own live-loc and bridge rules: the server's plane is one below the map's on a bridge deck.
    const sx0 = (w.x - r) >> 6, sx1 = (w.x + r) >> 6, sy0 = (w.y - r) >> 6, sy1 = (w.y + r) >> 6;
    await data.syncTerrain(sx0, sy0, sx1, sy1);
    for (let sx = sx0; sx <= sx1; sx++) for (let sy = sy0; sy <= sy1; sy++)
      for (const p of await data.effectivePlacements(sx, sy))
        if (p.plane - (data.bridged(p.x, p.y) ? 1 : 0) === w.plane && dist(p.x, p.y) <= r) found.set(`${p.x},${p.y},${layer(p.shape)}`, p);
    const list = [...found.values()];
    await until('loc definitions', () => list.filter(p => defs.loc(p.id) === undefined).length === 0, 10000).catch(() => {});
    return list.sort((a, b) => dist(a.x, a.y) - dist(b.x, b.y)).flatMap(p => {
      const d = defs.loc(p.id); if (!d) return [];
      if (match !== undefined && (typeof match === 'number' ? p.id !== match && d.id !== match : !new RegExp(match, 'i').test(d.name))) return [];
      const options = d.actions.filter(Boolean);
      if (match === undefined && !options.length) return [];
      return [{ id: p.id, name: d.name, x: p.x, y: p.y, plane: p.plane, options }];
    });
  }

  const hitsNow = () => ui.input['host'].hits() as readonly PaintHit[];
  const group_ = (h: PaintHit) => h.widget.id >>> 16;
  const comp = (h: PaintHit) => h.widget.id & 0xffff;
  const visible = (h: PaintHit) => h.widget.alive && h.clip[2] > h.clip[0] && h.clip[3] > h.clip[1];
  const centre = (h: PaintHit) => ({ x: (h.clip[0] + h.clip[2]) / 2, y: (h.clip[1] + h.clip[3]) / 2 });
  function entriesAt(h: PaintHit) {
    const menu = new Rs623Menu();
    ui.input.addWidgetEntries(menu, h.widget);
    menu.finalize();
    return menu.entries.filter(e => strip(e.option) !== 'Cancel');
  }
  const describe = (h: PaintHit) => ({ w: `${group_(h)}:${comp(h)}${h.widget.childIndex >= 0 ? `[${h.widget.childIndex}]` : ''}`, ...(h.widget.text ? { text: strip(h.widget.text) } : {}), ...(h.widget.itemId >= 0 ? { item: h.widget.itemId } : {}), ops: entriesAt(h).map(label) });
  function find(group: number, match?: string | number) {
    // "8[19]" picks child 19 of component 8 (prayer buttons and other child grids carry no text of their own)
    const child = typeof match === 'string' ? /^(\d+)\[(\d+)\]$/.exec(match) : null;
    if (child) return hitsNow().filter(h => visible(h) && group_(h) === group && comp(h) === Number(child[1]) && h.widget.childIndex === Number(child[2]));
    return hitsNow().filter(h => visible(h) && group_(h) === group && (match === undefined || (typeof match === 'number' ? comp(h) === match : new RegExp(match, 'i').test(strip(`${h.widget.text} ${h.widget.opBase} ${h.widget.options.join(' ')}`)))));
  }
  async function idle() { await sleep(150); await ui.runtime.idle(); await sleep(150); }
  function perform(h: PaintHit, want?: string) { const e = choose(entriesAt(h), want, `widget ${group_(h)}:${comp(h)}`); ui.input.perform(e); return label(e); }

  function inventory() {
    const items = (anyUi.inventories.get(93) ?? []) as ({ id: number; amount: number } | null)[];
    return items.flatMap((i, slot) => { if (!i) return []; const d = defs.item(i.id); return [{ slot, id: i.id, name: d?.name, amount: i.amount }]; });
  }
  /** The inventory widget showing `item` (name pattern, item id or {slot}). */
  async function itemHit(item: string | number) {
    await until('item names', () => inventory().every(i => i.name !== undefined), 10000).catch(() => {});
    const entry = inventory().find(i => typeof item === 'number' ? i.id === item : new RegExp(item, 'i').test(i.name ?? ''));
    if (!entry) throw new Error(`no ${item} in the inventory: ${inventory().map(i => i.name).join(', ')}`);
    const hit = hitsNow().find(h => visible(h) && h.widget.itemId === entry.id && h.widget.childIndex === entry.slot);
    if (!hit) throw new Error('the item is not on screen; open the inventory tab (h.find / h.click) first');
    return hit;
  }

  const h = {
    session, ui, world: w, sent, console: consoleLines,
    me: () => ({ x: w.x, y: w.y, plane: w.plane, anim: w.playerAnimation?.id, energy: w.runEnergy, rights: w.rights, status: session.status }),
    chat: (n = 6) => ui.commands.chat.lines.slice(0, n).map((l: any) => strip(l.text)),
    open: () => ({ top: ui.runtime.state.top, attached: [...ui.runtime.state.attachments.entries()].map(([k, v]) => `${k >>> 16}:${k & 0xffff}=${v}`) }),
    /** Visible widgets of an interface that have text, an item or a menu option. */
    widgets: (group: number, match?: string) => find(group, match).map(describe).filter(d => d.text || d.item !== undefined || d.ops.length),
    texts: (group: number) => find(group).filter(x => x.widget.text).map(x => `${comp(x)}:${strip(x.widget.text)}`),
    /** Visible widgets anywhere whose text or options match. */
    search: (re: string) => hitsNow().filter(x => visible(x) && new RegExp(re, 'i').test(strip(`${x.widget.text} ${x.widget.opBase} ${x.widget.options.join(' ')}`))).map(describe),
    async click(group: number, match?: string | number, option?: string) {
      const list = find(group, match).filter(x => entriesAt(x).length);
      if (!list.length) throw new Error(`nothing clickable ${group}:${match}`);
      const r = perform(list[list.length - 1], option); await idle(); return r;
    },
    /** The chatbox or full-screen dialogue: its texts and option rows. */
    dialogue: () => {
      const att = [...ui.runtime.state.attachments.entries()].find(([k]) => k >>> 16 === 752 && (k & 0xffff) === 13);
      if (!att) return null;
      return { group: att[1], texts: find(att[1]).filter(x => x.widget.text).map(x => `${comp(x)}:${strip(x.widget.text)}`) };
    },
    /** Click here to continue, or pick the dialogue option whose text matches. */
    async continue(match?: string) {
      const group = h.dialogue()?.group;
      const list = hitsNow().filter(x => visible(x) && (group === undefined || group_(x) === group) && entriesAt(x).some(e => /continue/i.test(e.option) || match !== undefined)
        && (match === undefined || new RegExp(match, 'i').test(strip(x.widget.text))));
      if (!list.length) throw new Error(`no ${match ?? 'continue'} in dialogue ${JSON.stringify(h.dialogue())}`);
      const r = perform(list[list.length - 1]); await idle(); return r;
    },
    npcs: npcList,
    locs: locList,
    ground: async (r = 10) => {
      const near = w.groundItems.filter(g => g.plane === w.plane && dist(g.x, g.y) <= r);
      await until('item definitions', () => near.every(g => defs.item(g.id) !== undefined), 10000).catch(() => {});
      return near.map(g => ({ id: g.id, name: defs.item(g.id)?.name, amount: g.amount, x: g.x, y: g.y }));
    },
    players: () => [...w.players.values()].filter(p => p.index !== w.index).map(p => ({ index: p.index, name: p.name, x: p.x, y: p.y })),
    async npc(who: string | number, option?: string) {
      const n = (await npcList(30)).find(x => typeof who === 'number' ? x.id === who || x.index === who : new RegExp(who, 'i').test(x.name ?? ''));
      if (!n) throw new Error(`no npc ${who} nearby`);
      const entries = await sceneEntries([{ kind: 'npc', index: n.index }], () => defs.npc(n.id) !== undefined);
      return sceneRun(choose(entries, option, `npc ${n.name}`));
    },
    async loc(which: string | number, option?: string, x?: number, y?: number) {
      const at = (await locList(30, which)).filter(p => x === undefined || (p.x === x && p.y === y));
      // A tile can hold two locs of one name (Puro-Puro's wheat), only one of them with the option.
      const l = at.find(p => option !== undefined && p.options.some(o => o?.toLowerCase() === option.toLowerCase())) ?? at[0];
      if (!l) throw new Error(`no loc ${which} nearby`);
      const entries = await sceneEntries([{ kind: 'loc', id: l.id, x: l.x, y: l.y, plane: l.plane }], () => defs.loc(l.id) !== undefined);
      return sceneRun(choose(entries, option, `loc ${l.name}`));
    },
    /** `option` 'Cast' or 'Use' acts on the ground item with a selected spell or item. */
    async take(which: string | number, option = 'Take') {
      const g = (await h.ground(30)).find(x => typeof which === 'number' ? x.id === which : new RegExp(which, 'i').test(x.name ?? ''));
      if (!g) throw new Error(`no ground item ${which}`);
      const entries = await sceneEntries([{ kind: 'ground', x: g.x, y: g.y, plane: w.plane }], () => defs.item(g.id) !== undefined);
      return sceneRun(choose(entries.filter(e => strip(e.target).includes(g.name!)), option, g.name!));
    },
    async player(name: string, option?: string) {
      const p = h.players().find(x => x.name.toLowerCase() === name.toLowerCase());
      if (!p) throw new Error(`no player ${name}`);
      return sceneRun(choose(await sceneEntries([{ kind: 'player', index: p.index }], () => true), option, name));
    },
    /** "Walk here" on a tile; resolves when the player arrives or stops moving. */
    async walk(x: number, y: number, ms = 30000) {
      sceneMenu.run(makeEntry({ option: 'Walk here', action: 60, q: x, s: y }));
      let last = '', still = Date.now();
      for (const end = Date.now() + ms; Date.now() < end && !(w.x === x && w.y === y); await sleep(200)) {
        const now = `${w.x},${w.y}`;
        if (now !== last) { last = now; still = Date.now(); } else if (Date.now() - still > 1500) break;
      }
      return h.me();
    },
    inv: async () => { await until('item names', () => inventory().every(i => i.name !== undefined), 10000).catch(() => {}); return inventory(); },
    async item(item: string | number, option?: string) { const r = perform(await itemHit(item), option); await idle(); return r; },
    /** Use an inventory item on another item, then `npc`/`loc` with option "Use" for the scene. */
    async use(item: string | number, on?: string | number) {
      const first = await itemHit(item);
      const use = entriesAt(first).find(e => /^use$/i.test(strip(e.option)));
      if (!use) throw new Error('item has no Use');
      ui.input.perform(use); await idle();
      if (on === undefined) return `selected ${strip(use.target)}`;
      const r = perform(await itemHit(on), 'Use'); await idle(); return r;
    },
    /** A key press through the widgets' key hooks (chat box, amount prompts). Enter = 10, Escape = 27. */
    async key(code: number, char = 0) { ui.input.keyDown(code, char, 0); await sleep(40); ui.input.keyUp(code); await sleep(40); },
    async type(text: string, enter = true) {
      for (const c of text) { const u = c.toUpperCase().charCodeAt(0); await h.key(JAGEX_KEYS[u] ? u : 0, c.charCodeAt(0)); }
      if (enter) await h.key(10);
      await idle();
    },
    /** Developer console command (rights 2), as the backtick console sends it. */
    async command(text: string) { consoleLines.length = 0; ui.out.command(text); await sleep(900); return consoleLines.slice(); },
    /** Logs out with the logout tab's button, as a player does (a dropped socket would leave the character in the world for a while). */
    async logout() {
      try {
        if (session.status === 'playing') { await h.click(548, 'Exit'); await h.click(182, 'Logout'); await until('logout', () => session.status !== 'playing', 10000); }
      } finally { h.drop(); }
    },
    /** Drop the connection without logging out (reconnect and combat-logout checks). */
    drop() { ui.dispose(); session.close(); },
    wait: sleep, until, idle,
  };
  await until('the game interface', () => w.x && hitsNow().length > 0, 60000);
  await sleep(1200);
  return h;
}
export type HeadlessClient = Awaited<ReturnType<typeof login>>;
