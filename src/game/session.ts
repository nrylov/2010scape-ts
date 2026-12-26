/**
 * Adapted from 2010scape revision-623 client session code.
 * Copyright (C) 2026 Nikolai Rylov. AGPL-3.0-only; derived work.
 */
import { isAccountedFor, opcodeInfo } from './shared/opcodes';
import { concat, Reader, Writer } from './shared/binary.ts';
import { Isaac, rsa } from './shared/crypto.ts';
import { CLIENT_PACKET_SIZES, SERVER_PACKET_SIZES } from './shared/packet-sizes.ts';
import { ClientOp, IF_BUTTON_OPS, ServerOp } from './shared/protocol.ts';
import { loginSecureBlock, readLoginToken, type LoginCredentials } from './shared/login-token.ts';
import { ClientWorld } from './world.ts';

/** Byte transport (TCP socket in Node/Bun, WebSocket relay in the browser). */
export interface ClientTransport {
  send(bytes: Uint8Array): void;
  close(): void;
}

export type Credentials = LoginCredentials;
export interface ServerKey { modulus: string; exponent?: string; }

export type SessionStatus = 'connecting' | 'login' | 'playing' | 'reconnecting' | 'closed' | 'error';
export interface BrowserSessionOptions {
  /** Same-origin binary WebSocket relay URL; destination selection is server-side allowlisted. */
  url: string;
  username: string;
  password: string;
  key: ServerKey;
  displayMode?: number;
  connectTimeoutMs?: number;
  loginTimeoutMs?: number;
}

const BASE37 = '_abcdefghijklmnopqrstuvwxyz0123456789';
function base37(name: string): bigint {
  let v = 0n;
  for (const c of name.toLowerCase().slice(0, 12)) v = v * 37n + BigInt(Math.max(BASE37.indexOf(c === ' ' ? '_' : c), 0));
  while (v !== 0n && v % 37n === 0n) v /= 37n;
  return v;
}

const KEEPALIVE_MS = 5000;

/**
 * A revision-623 game session speaking the same bytes as the original client
 * (client classes wa, ii, dc): handshake 14, game login 16, ISAAC framing.
 */
export class Session {
  readonly world: ClientWorld;
  status: SessionStatus = 'connecting';
  error: string | null = null;
  /** Login response byte when the server rejected the login (3 invalid credentials, 5 already online, ...). */
  responseCode = 0;
  /** Extra byte of response 21 (wait minutes) / 29 (account detail), client wa.a states 8 and 14. */
  responseExtra = 0;
  /** Token the server issued with this login ("Stay logged in"). */
  loginToken?: Uint8Array;
  /** Set when the server ended the session on purpose: Logout 19 -> login screen, LogoutToLobby 45 -> lobby. */
  logoutTarget?: 'login' | 'lobby';
  /** A type-18 reconnect handshake is in flight on this session (client state 13). */
  private resuming = false;
  /** The login was given up because no reply arrived in time (rather than a refused or broken connection). */
  timedOut = false;
  private buffer = new Uint8Array(0);
  private stage: 'handshake' | 'response' | 'game' = 'handshake';
  private seeds: number[];
  private outCipher!: Isaac;
  private inCipher: Isaac | null = null;
  private opcode = -1;
  /** Opcodes already reported as unhandled (each is logged once). */
  private readonly unhandledSeen = new Set<number>();
  private size = -1;
  private listeners = new Set<() => void>();
  private packetListeners = new Set<(op: number, body: Uint8Array) => void>();
  private keepalive?: ReturnType<typeof setInterval>;
  private lastKeepAlive = 0;
  private loginTimeout?: ReturnType<typeof setTimeout>;
  private credentials: Credentials | null;
  readonly ready: Promise<void>;
  readonly loginReady: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (e: Error) => void;
  /** Window size reported in the login block and DisplayMode 58 (W14: the interface space of resizable mode). */
  windowWidth = 765; windowHeight = 503;
  private resolveLoginReady!: () => void;
  private rejectLoginReady!: (e: Error) => void;

  constructor(private transport: ClientTransport, credentials: Credentials, private readonly key: ServerKey, public displayMode = 1,
    private readonly reconnect?: Session, loginTimeoutMs = 15_000) {
    this.world = reconnect?.world ?? new ClientWorld();
    this.credentials = { ...credentials };
    this.seeds = Array.from(crypto.getRandomValues(new Int32Array(4)));
    this.ready = new Promise((res, rej) => { this.resolveReady = res; this.rejectReady = rej; });
    this.ready.catch(() => {});
    this.loginReady = new Promise((res, rej) => { this.resolveLoginReady = res; this.rejectLoginReady = rej; });
    this.loginReady.catch(() => {});
    this.loginTimeout = setTimeout(() => { this.timedOut = true; this.fail('Timed out waiting for revision-623 login response'); }, loginTimeoutMs);
    const hash = Number((base37(credentials.username) >> 16n) & 31n);
    try { transport.send(Uint8Array.of(14, hash)); }
    catch (e) { this.fail(`Could not start login handshake: ${(e as Error).message}`); }
  }

  subscribe(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  onPacket(fn: (op: number, body: Uint8Array) => void) { this.packetListeners.add(fn); return () => this.packetListeners.delete(fn); }
  private notify() { for (const fn of this.listeners) fn(); }

  /** Feed bytes received from the transport. */
  receive(bytes: Uint8Array) {
    if (this.status === 'closed' || this.status === 'error') return;
    this.buffer = this.buffer.length ? concat(this.buffer, bytes) : bytes.slice();
    try { this.process(); } catch (e) { this.fail((e as Error).message); }
  }

  private take(n: number) { const out = this.buffer.slice(0, n); this.buffer = this.buffer.subarray(n); return out; }

  private process() {
    if (this.stage === 'handshake') {
      // A refusal (9: too many connections) is this one byte; only 0 is followed by the challenge (client wa.a state 3).
      if (this.buffer.length < 1) return;
      if (this.buffer[0] !== 0) { this.responseCode = this.buffer[0]; throw new Error(`Handshake rejected (${this.responseCode})`); }
      if (this.buffer.length < 9) return;
      this.take(1);
      const challenge = new Reader(this.take(8));
      this.seeds[2] = challenge.i32(); this.seeds[3] = challenge.i32();
      this.outCipher = new Isaac(this.seeds);
      const loginPacket = this.loginPacket();
      // Drop credentials as soon as the RSA block has been created; they are never persisted.
      this.credentials = null;
      this.transport.send(loginPacket);
      this.status = 'login';
      this.stage = 'response';
    }
    if (this.stage === 'response') {
      if (this.buffer.length < 1) return;
      const code = this.buffer[0];
      if (code === 15 && (this.reconnect || this.resuming)) {
        if (this.buffer.length < 3) return;
        const length = (this.buffer[1] << 8) | this.buffer[2];
        if (this.buffer.length < 3 + length) return;
        this.take(3);
        const gpi = this.take(length);
        if (this.world.initialisePlayers(gpi) !== length) throw new Error('Incorrect reconnect GPI length');
        this.beginGame();
      } else {
        if (code === 21 || code === 29) {
          if (this.buffer.length < 2) return;
          this.responseExtra = this.buffer[1];
          this.responseCode = code;
          this.take(2);
          throw new Error(code === 21 ? 'You have only just left another world. Your profile will be transferred shortly.' : 'This account is locked.');
        }
        if (code !== 2) {
          this.responseCode = code;
          const messages: Record<number, string> = { 3: 'Invalid username or password.', 4: 'This account has been disabled.', 5: 'Your account is already logged in. Please try again shortly.', 6: 'This world requires a different client revision.', 7: 'This world is full. Please try again shortly.', 8: 'The login server is unavailable.', 9: 'Login limit exceeded: too many connections from your address.', 10: 'Your login session expired. Please try again.', 13: 'The server could not complete your login.', 14: 'This world is being updated.', 16: 'Too many incorrect logins from your address. Please wait 5 minutes before trying again.', 17: 'You are standing in a members-only area. To play on this world, move to a free area first.' };
          throw new Error(messages[code] ?? `Login rejected (response ${code})`);
        }
        if (this.reconnect || this.resuming) throw new Error('Reconnect received a normal login response');
        if (this.buffer.length < 2) return;
        const length = this.buffer[1];
        if (this.buffer.length < 2 + length) return;
        this.take(2);
        const details = new Reader(this.take(length));
        this.world.rights = details.u8();
        this.world.loginFlags.splice(0, this.world.loginFlags.length, ...details.take(5));
        this.world.index = details.u16();
        this.world.accountFlag = details.u8() === 1;
        const credit = details.u8() << 16 | details.u16();
        this.world.accountCredit = credit << 8 >> 8;
        this.world.members = details.u8() === 1;
        this.loginToken = readLoginToken(details, this.seeds);
        if (details.remaining) throw new Error('Unexpected revision-623 login detail bytes');
        this.beginGame();
      }
    }
    if (this.stage === 'game') this.frames();
  }

  private beginGame() {
    clearTimeout(this.loginTimeout);
    this.loginTimeout = undefined;
    this.inCipher = new Isaac(this.seeds.map(s => (s + 50) | 0));
    this.stage = 'game';
    this.status = 'playing';
    this.resuming = false;
    this.resolveLoginReady();
    this.resolveResumed?.();
    this.lastKeepAlive = Date.now();
    this.keepalive = setInterval(() => this.sendKeepAlive(), KEEPALIVE_MS);
    this.notify();
  }

  private sendKeepAlive() {
    this.lastKeepAlive = Date.now();
    this.send(ClientOp.KeepAlive);
  }

  private frames() {
    // A hidden tab may run timers only once a minute, which is the server's silence limit; its packets still wake us every cycle.
    if (Date.now() - this.lastKeepAlive >= KEEPALIVE_MS) this.sendKeepAlive();
    for (;;) {
      if (this.opcode < 0) {
        if (this.buffer.length < 1) return;
        this.opcode = (this.take(1)[0] - this.inCipher!.next()) & 0xff;
        const size = SERVER_PACKET_SIZES[this.opcode];
        if (size === undefined) throw new Error(`Unknown server opcode ${this.opcode}`);
        this.size = size;
      }
      if (this.size < 0) {
        const n = -this.size;
        if (this.buffer.length < n) return;
        const h = this.take(n);
        this.size = n === 1 ? h[0] : (h[0] << 8) | h[1];
      }
      if (this.buffer.length < this.size) return;
      const op = this.opcode, body = this.take(this.size);
      this.opcode = -1;
      this.size = -1;
      this.world.apply(op, body);
      if (!isAccountedFor(op) && !this.unhandledSeen.has(op)) { this.unhandledSeen.add(op); console.warn(`[rs623] unhandled server opcode ${op} (${opcodeInfo(op)?.name ?? 'unnamed'}), ${body.length} bytes: skipped by the size table`); }
      for (const fn of this.packetListeners) fn(op, body);
      if (op === ServerOp.Logout || op === ServerOp.LogoutToLobby) { this.logoutTarget = op === ServerOp.Logout ? 'login' : 'lobby'; this.close(); return; }
      if (this.world.index && this.world.x && this.status === 'playing') this.resolveReady();
      this.notify();
    }
  }

  /** The game login block, as the client writes it (wa.a, lw.L == 2). */
  private loginPacket(): Uint8Array {
    const credentials = this.credentials;
    if (!credentials) throw new Error('Login credentials are no longer available');
    const encrypted = rsa(loginSecureBlock(this.seeds, base37(credentials.username), credentials), BigInt('0x' + (this.key.exponent ?? '10001')), BigInt('0x' + this.key.modulus));
    const body = new Writer().i32(623).u8(0).u8(this.displayMode).u16(this.windowWidth).u16(this.windowHeight).u8(0)
      .raw(new Uint8Array(24)).text('').i32(0).u8(0).raw(new Uint8Array(19)).u16(0).i32(0).i32(0).u8(0);
    for (let i = 0; i < 34; i++) body.i32(0);
    body.u16(encrypted.length).raw(encrypted);
    const payload = body.finish();
    return new Writer().u8(this.reconnect || this.resuming ? 18 : 16).u16(payload.length).raw(payload).finish();
  }

  /** Send a framed client packet; body length must match the opcode's size type. */
  send(opcode: number, body: Uint8Array = new Uint8Array(0)) {
    if (this.status !== 'playing') return;
    const size = CLIENT_PACKET_SIZES[opcode];
    if (size === undefined) throw new Error(`Unknown client opcode ${opcode}`);
    const op = (opcode + this.outCipher.next()) & 0xff;
    let header: Uint8Array;
    if (size >= 0) {
      if (body.length !== size) throw new Error(`Client packet ${opcode} must be ${size} bytes`);
      header = Uint8Array.of(op);
    } else if (size === -1) header = Uint8Array.of(op, body.length);
    else header = Uint8Array.of(op, body.length >> 8, body.length & 0xff);
    this.transport.send(concat(header, body));
  }

  // ----- Actions (layouts from the client's menu handlers, uba/ae/ag) -----

  walk(x: number, y: number, run = false) {
    this.send(ClientOp.Walk, new Writer().u8(run ? 1 : 0).add16(x).u16(y).finish());
  }

  /** Minimap click walk (client uba.java action 60 key 1): the walk bytes plus 13 minimap state bytes, local fine position r/s. */
  minimapWalk(x: number, y: number, tail: number[], run = false) {
    this.send(ClientOp.MinimapWalk, new Writer().u8(run ? 1 : 0).add16(x).u16(y).raw(Uint8Array.from(tail)).finish());
  }

  command(text: string) {
    this.send(ClientOp.Command, new Writer().u8(0).u8(0).text(text).finish());
  }

  button(iface: number, component: number, option = 0, slot = -1, item = -1) {
    this.send(IF_BUTTON_OPS[option], new Writer().i32((iface << 16) | component).add16(slot & 0xffff).addLe16(item & 0xffff).finish());
  }

  objectOption(option: number, id: number, x: number, y: number) {
    const w = new Writer();
    switch (option) {
      case 0: w.addLe16(id).add16(x).addLe16(y).neg8(0); this.send(ClientOp.ObjectOp1, w.finish()); break;
      case 1: w.neg8(0).add16(id).le16(y).add16(x); this.send(ClientOp.ObjectOp2, w.finish()); break;
      case 2: w.sub8(0).addLe16(id).le16(x).u16(y); this.send(ClientOp.ObjectOp3, w.finish()); break;
      case 3: w.add16(x).addLe16(id).sub8(0).addLe16(y); this.send(ClientOp.ObjectOp4, w.finish()); break;
      default: w.neg8(0).addLe16(id).addLe16(y).le16(x); this.send(ClientOp.ObjectOp5, w.finish()); break;
    }
  }

  npcOption(option: number, index: number) {
    const w = new Writer();
    switch (option) {
      case 0: w.sub8(0).addLe16(index); this.send(ClientOp.NpcOp1, w.finish()); break;
      case 1: w.le16(index).sub8(0); this.send(ClientOp.NpcOp2, w.finish()); break;
      case 2: w.sub8(0).add16(index); this.send(ClientOp.NpcOp3, w.finish()); break;
      case 3: w.addLe16(index).sub8(0); this.send(ClientOp.NpcOp4, w.finish()); break;
      default: w.add16(index).u8(0); this.send(ClientOp.NpcOp5, w.finish()); break;
    }
  }

  /** Click a "pause button" (dialogue continue / make-X choice). */
  resume(iface: number, component: number, slot = -1) {
    this.send(ClientOp.ResumePauseButton, new Writer().addLe16(slot & 0xffff).inverse32((iface << 16) | component).finish());
  }

  /** Use the inventory item in `usedSlot` on the one in `targetSlot`. */
  itemOnItem(usedSlot: number, usedId: number, targetSlot: number, targetId: number) {
    const inv = 149 << 16;
    this.send(ClientOp.ItemOnItem, new Writer().i32(inv).addLe16(usedId).add16(usedSlot).addLe16(targetId).le16(targetSlot).le32(inv).finish());
  }

  /** Report key presses like the real client (packet 19: u8 Jagex key code + u16 time per key). */
  keys(...codes: number[]) {
    const w = new Writer();
    for (const code of codes) w.u8(code).u16(0);
    this.send(19, w.finish());
  }

  /** Right-click option `slot` (1-8) on another player. */
  playerOption(slot: number, index: number) {
    const w = new Writer();
    switch (slot) {
      case 1: w.u8(0).addLe16(index); break;
      case 2: w.u8(0).u16(index); break;
      case 3: w.u16(index).neg8(0); break;
      case 4: w.sub8(0).add16(index); break;
      case 5: w.neg8(0).le16(index); break;
      case 6: case 7: w.add8(0).add16(index); break;
      default: w.u8(0).addLe16(index); break;
    }
    const ops = [ClientOp.PlayerOp1, ClientOp.PlayerOp2, ClientOp.PlayerOp3, ClientOp.PlayerOp4, ClientOp.PlayerOp5, ClientOp.PlayerOp6, ClientOp.PlayerOp7, ClientOp.PlayerOp8];
    this.send(ops[slot - 1], w.finish());
  }

  addFriend(name: string) { this.send(ClientOp.AddFriend, new Writer().text(name).finish()); }

  /** Ordinary private message, matching the client's CS2 5009 (5060 is quick chat). */
  privateMessage(huffman: { compress(b: Uint8Array): Uint8Array }, to: string, text: string) {
    const bytes = new TextEncoder().encode(text);
    this.send(ClientOp.PrivateMessage, new Writer().text(to).smart(bytes.length).raw(huffman.compress(bytes)).finish());
  }

  /** Use an interface component (e.g. a spell) on an NPC. */
  interfaceOnNpc(iface: number, component: number, npcIndex: number, slot = -1, item = -1) {
    this.send(ClientOp.ItemOnNpc, new Writer().sub8(0).add16(item & 0xffff).inverse32((iface << 16) | component).addLe16(slot & 0xffff).add16(npcIndex).finish());
  }

  /** Use an interface component (e.g. familiar Attack) on a player (client uba.a action 16). */
  interfaceOnPlayer(iface: number, component: number, index: number, slot = -1, item = -1) {
    this.send(ClientOp.InterfaceOnPlayer, new Writer().neg8(0).addLe16(index).add16(item & 0xffff).addLe16(slot & 0xffff).i32((iface << 16) | component).finish());
  }

  /** Use an interface component (e.g. a spell) on an inventory item. */
  interfaceOnItem(iface: number, component: number, targetSlot: number, targetId: number) {
    this.send(ClientOp.ItemOnItem, new Writer().i32(149 << 16).addLe16(0xffff).add16(0xffff).addLe16(targetId).le16(targetSlot).le32((iface << 16) | component).finish());
  }

  /** Client uba.a menu action58: spell/interface selection on a ground item. */
  interfaceOnGroundItem(iface: number, component: number, id: number, x: number, y: number, slot = -1, item = -1) {
    this.send(ClientOp.ItemOnGroundItem, new Writer().neg8(0).add16(slot & 0xffff).u16(y).addLe16(x).le16(id)
      .inverse32((iface << 16) | component).add16(item & 0xffff).finish());
  }

  /**
   * Drag one component onto another (client vo.a, packet 46): i32 source hash, u16 target item,
   * u16 target slot, addLe16 source slot, le16 source item, le32 target hash.
   */
  drag(fromIface: number, fromComponent: number, fromSlot: number, fromItem: number, toIface: number, toComponent: number, toSlot = -1, toItem = -1) {
    this.send(46, new Writer().i32((fromIface << 16) | fromComponent).u16(toItem & 0xffff).u16(toSlot & 0xffff)
      .addLe16(fromSlot & 0xffff).le16(fromItem & 0xffff).le32((toIface << 16) | toComponent).finish());
  }

  /** Use the inventory item in `slot` on an object. */
  itemOnObject(slot: number, itemId: number, objId: number, x: number, y: number) {
    this.send(ClientOp.ItemOnObject, new Writer().i32(149 << 16).u16(objId).le16(x).u16(y).u16(itemId).addLe16(slot).neg8(0).finish());
  }

  groundItemOption(option: number, id: number, x: number, y: number) {
    const w = new Writer();
    switch (option) {
      case 0: w.neg8(0).add16(x).addLe16(id).le16(y); this.send(ClientOp.GroundItemOp1, w.finish()); break;
      case 1: w.u16(id).neg8(0).add16(x).le16(y); this.send(ClientOp.GroundItemOp2, w.finish()); break;
      case 2: w.le16(y).le16(id).u8(0).le16(x); this.send(ClientOp.GroundItemOp3, w.finish()); break;
      case 3: w.add16(id).le16(y).u8(0).le16(x); this.send(ClientOp.GroundItemOp4, w.finish()); break;
      default: w.le16(y).u8(0).addLe16(x).addLe16(id); this.send(ClientOp.GroundItemOp5, w.finish()); break;
    }
  }

  /** Inventory item option (149:0), using the interface option index (see World.INVENTORY_OPTIONS). */
  itemOption(option: number, slot: number, id: number) { this.button(149, 0, option, slot, id); }

  private resolveResumed?: () => void;

  /** The socket dropped while playing: stop sending and wait for reconnectWith() (client state 13, tda.H). The world state is kept. */
  suspend() {
    if (this.status !== 'playing') return;
    clearInterval(this.keepalive);
    this.status = 'reconnecting';
    this.notify();
  }

  /**
   * Reconnect (reconnectWith) on a fresh transport with login type 18 (client wa.a state 13): new handshake, fresh ISAAC seeds, no
   * cipher continuation. Response 15 re-initialises the local player list in place, so every subscriber (view, UI,
   * plugins) keeps its session object. Rejects with `responseCode` set when the server refuses.
   */
  reconnectWith(transport: ClientTransport, credentials: Credentials, loginTimeoutMs = 15_000): Promise<void> {
    if (this.status !== 'reconnecting' && this.status !== 'playing') return Promise.reject(new Error('Session is not resumable'));
    clearInterval(this.keepalive);
    clearTimeout(this.loginTimeout);
    this.transport = transport;
    this.credentials = { ...credentials };
    this.seeds = Array.from(crypto.getRandomValues(new Int32Array(4)));
    this.buffer = new Uint8Array(0);
    this.opcode = -1; this.size = -1; this.inCipher = null;
    this.stage = 'handshake'; this.resuming = true; this.responseCode = 0; this.error = null;
    this.status = 'reconnecting';
    const done = new Promise<void>((res, rej) => {
      this.resolveResumed = () => { this.resolveResumed = undefined; this.rejectResumed = undefined; res(); };
      this.rejectResumed = (e) => { this.resolveResumed = undefined; this.rejectResumed = undefined; rej(e); };
    });
    done.catch(() => {});
    this.loginTimeout = setTimeout(() => this.failResume('Timed out waiting for reconnect response'), loginTimeoutMs);
    try { transport.send(Uint8Array.of(14, Number((base37(credentials.username) >> 16n) & 31n))); }
    catch (e) { this.failResume(`Could not start reconnect handshake: ${(e as Error).message}`); }
    return done;
  }
  private rejectResumed?: (e: Error) => void;

  /** A failed resume leaves the session suspended (still resumable) rather than closing the world state. */
  private failResume(reason: string) {
    clearTimeout(this.loginTimeout);
    this.error = reason;
    this.resuming = false; this.credentials = null;
    this.status = 'reconnecting';
    try { this.transport.close(); } catch { /* already closed */ }
    this.rejectResumed?.(new Error(reason));
  }

  close() {
    clearInterval(this.keepalive);
    clearTimeout(this.loginTimeout);
    this.credentials = null;
    if (this.status !== 'error') this.status = 'closed';
    this.transport.close();
    this.rejectReady(new Error('Session closed'));
    this.rejectLoginReady(new Error('Session closed'));
    this.notify();
  }

  /** Transport close event hook; avoids recursively closing an already closed socket. */
  transportClosed(reason = 'Transport closed') {
    if (this.status === 'closed' || this.status === 'error') return;
    clearInterval(this.keepalive);
    clearTimeout(this.loginTimeout);
    this.credentials = null;
    this.status = 'closed';
    this.error = reason;
    this.rejectReady(new Error(reason));
    this.rejectLoginReady(new Error(reason));
    this.notify();
  }

  fail(reason: string) {
    if (this.resuming) { this.failResume(reason); return; }
    this.error = reason;
    this.status = 'error';
    clearInterval(this.keepalive);
    clearTimeout(this.loginTimeout);
    this.credentials = null;
    this.rejectReady(new Error(reason));
    this.rejectLoginReady(new Error(reason));
    this.transport.close();
    this.notify();
  }

  /** Resolve once `predicate` holds (checked after each packet), or reject after `ms`. */
  waitFor(predicate: (w: ClientWorld) => boolean, ms = 5000): Promise<void> {
    if (predicate(this.world)) return Promise.resolve();
    return new Promise((res, rej) => {
      const t = setTimeout(() => { off(); rej(new Error('Timed out waiting for game state')); }, ms);
      const off = this.subscribe(() => { if (predicate(this.world)) { clearTimeout(t); off(); res(); } });
    });
  }
}

/** Open a browser WebSocket to the configured same-origin relay, then begin native 623 login. */
export async function connectBrowserSession(options: BrowserSessionOptions): Promise<Session> {
  const timeoutMs = options.connectTimeoutMs ?? 10_000;
  const socket = new WebSocket(options.url);
  socket.binaryType = 'arraybuffer';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('Timed out connecting to game relay')); }, timeoutMs);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); socket.close(); reject(new Error('Could not connect to game relay')); }, { once: true });
  });
  const transport: ClientTransport = {
    send(bytes) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error('Game relay is not open');
      socket.send(bytes);
    },
    close() { if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close(1000, 'game session closed'); },
  };
  const session = new Session(transport, { username: options.username, password: options.password }, options.key,
    options.displayMode ?? 1, undefined, options.loginTimeoutMs ?? 15_000);
  socket.addEventListener('message', event => {
    const data = event.data;
    if (data instanceof ArrayBuffer) session.receive(new Uint8Array(data));
    else if (ArrayBuffer.isView(data)) session.receive(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    else session.fail('Game relay sent a non-binary frame');
  });
  socket.addEventListener('close', event => session.transportClosed(event.reason || 'Game relay closed'));
  socket.addEventListener('error', () => session.fail('Game relay error'));
  return session;
}
