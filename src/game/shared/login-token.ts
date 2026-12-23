/**
 * "Stay logged in" login extension of the 2010scape server (docs/protocol-623.md there, docs/STAY-LOGGED-IN.md here).
 * It is not part of the original protocol: only a login that ticks the box, or that uses a saved token, sends the
 * extended block, and only those logins get a token back. Copyright (C) 2026 Nikolai Rylov. AGPL-3.0-only.
 */
import { Writer, type Reader } from './binary.ts';
import { Isaac } from './crypto.ts';

export interface LoginCredentials {
  username: string;
  password: string;
  /** Ask the server for a token ("Stay logged in"). */
  remember?: boolean;
  /** Log in with this token instead of the password. */
  token?: Uint8Array;
}

/** First byte of the RSA login block: 10 in the original protocol, 11 for the extension. */
const BLOCK_ORIGINAL = 10, BLOCK_EXTENDED = 11;
const FLAG_REMEMBER = 1, FLAG_TOKEN = 2, FLAG_FORGET = 4;
export const LOGIN_TOKEN_BYTES = 32;
const TOKEN_RECORD = 1;

/** The plaintext of the RSA login block (client wa.a); byte for byte the original one unless the extension is used. */
export function loginSecureBlock(seeds: readonly number[], name: bigint, c: LoginCredentials, forget = false): Uint8Array {
  const extended = !!c.token || !!c.remember;
  const w = new Writer().u8(extended ? BLOCK_EXTENDED : BLOCK_ORIGINAL);
  for (const s of seeds) w.i32(s);
  w.i32(Number(name >> 32n)).i32(Number(name & 0xffffffffn));
  if (c.token) w.u8(FLAG_TOKEN | (forget ? FLAG_FORGET : 0)).raw(c.token);
  else if (c.remember) w.u8(FLAG_REMEMBER).text(c.password);
  else w.text(c.password).i32(0).i32(0).i32(0).i32(0);
  return w.finish();
}

/** The token record after the original login details, or undefined when the server sent none. */
export function readLoginToken(details: Reader, seeds: readonly number[]): Uint8Array | undefined {
  if (details.remaining !== 1 + LOGIN_TOKEN_BYTES || details.u8() !== TOKEN_RECORD) return undefined;
  return maskLoginToken(details.take(LOGIN_TOKEN_BYTES), seeds);
}

/** The token travels XORed with its own ISAAC stream, so a hop without TLS does not show it. */
export function maskLoginToken(token: Uint8Array, seeds: readonly number[]): Uint8Array {
  const stream = new Isaac(seeds.map(s => (s + 0x5c5c5c5c) | 0));
  return token.map(b => b ^ (stream.next() & 0xff));
}
