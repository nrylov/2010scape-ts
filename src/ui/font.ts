/*
 * Ported from 2010scape-client src/interfaces/font.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import { Reader } from './binary';
/** Revision-623 font metrics, including optional contour kerning. */
export interface NativeFontMetrics { advances: Uint8Array; kerning?: Int8Array; baseline: number; ascent: number; descent: number; }
export function decodeFontMetrics(bytes: Uint8Array): NativeFontMetrics {
  const r = new Reader(bytes);
  if (r.u8() !== 0) throw new Error('Unsupported native font metrics version');
  const hasKerning = r.u8(); if (hasKerning > 1) throw new Error('Invalid native font flags');
  const advances = r.take(256).slice();
  let baseline: number, kerning: Int8Array | undefined;
  if (!hasKerning) baseline = r.u8();
  else {
    const lengths = r.take(256), offsets = r.take(256);
    const contours = () => Array.from(lengths, length => {
      const values = new Int8Array(length); let value = 0;
      for (let i = 0; i < length; i++) { value = value + r.u8() << 24 >> 24; values[i] = value; }
      return values;
    });
    const left = contours(), right = contours(); kerning = new Int8Array(65536);
    for (let first = 0; first < 256; first++) for (let second = 0; second < 256; second++) {
      if (first === 32 || first === 160 || second === 32 || second === 160) continue;
      let gap = Math.min(advances[first],advances[second]);
      const start = Math.max(offsets[first],offsets[second]), end = Math.min(offsets[first] + lengths[first],offsets[second] + lengths[second]);
      for (let at = start; at < end; at++) gap = Math.min(gap,right[first][at - offsets[first]] + left[second][at - offsets[second]]);
      kerning[first << 8 | second] = -gap;
    }
    baseline = lengths[32] + offsets[32];
  }
  r.take(2); const ascent = r.u8(), descent = r.u8();
  if (r.remaining) throw new Error('Trailing native font metrics');
  return { advances, kerning, baseline, ascent, descent };
}
const extended: Record<string,number> = { '€':128,'‚':130,'ƒ':131,'„':132,'…':133,'†':134,'‡':135,'ˆ':136,'‰':137,'Š':138,'‹':139,'Œ':140,'Ž':142,'‘':145,'’':146,'“':147,'”':148,'•':149,'–':150,'—':151,'˜':152,'™':153,'š':154,'›':155,'œ':156,'ž':158,'Ÿ':159 };
export function fontCharacter(character: string): number { const n = character.charCodeAt(0); return n > 0 && n < 256 ? n : extended[character] ?? 63; }
export type FontToken = { character: number; source: string } | { tag: string; source: string };
export function fontTokens(text: string): FontToken[] {
  const tokens: FontToken[] = []; let tagStart = -1;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (character === '<') { tagStart = i; continue; }
    if (character === '>' && tagStart !== -1) {
      const tag = text.slice(tagStart + 1,i), source = text.slice(tagStart,i + 1); tagStart = -1;
      const entity: Record<string,number> = {lt:60,gt:62,nbsp:160,shy:173,times:215,euro:128,copy:169,reg:174};
      tokens.push(Object.hasOwn(entity,tag) ? {character:entity[tag],source} : {tag,source});
    } else if (tagStart === -1) tokens.push({character:fontCharacter(character),source:character});
  }
  return tokens;
}
export function measureText(font: NativeFontMetrics, text: string, imageWidth?: (id: number) => number): number {
  let width = 0, previous = -1;
  for (const token of fontTokens(text)) {
    if ('character' in token) {
      width += font.advances[token.character] + (previous === -1 ? 0 : font.kerning?.[previous << 8 | token.character] ?? 0); previous = token.character;
    } else if (token.tag.startsWith('img=')) {
      if (!imageWidth) throw new Error('Native inline-image metrics are not connected');
      width += imageWidth(Number(token.tag.slice(4))); previous = -1;
    }
  }
  return width;
}
/** Native wrapping at spaces/hyphens, retaining style tags for the renderer. */
export function wrapText(font: NativeFontMetrics, text: string, width?: number, imageWidth?: (id:number)=>number): string[] {
  const lines: string[] = []; let line = '', breakAt = -1, breakSkip = 0, currentWidth = 0, previous = -1;
  for (const token of fontTokens(text)) {
    line += token.source;
    if ('tag' in token) {
      if (token.tag === 'br') { lines.push(line); line = ''; breakAt = -1; currentWidth = 0; previous = -1; continue; }
      if (token.tag.startsWith('img=')) { if (!imageWidth) throw new Error('Native inline-image metrics are not connected'); currentWidth += imageWidth(Number(token.tag.slice(4))); previous = -1; }
    } else {
      currentWidth += font.advances[token.character] + (previous === -1 ? 0 : font.kerning?.[previous << 8 | token.character] ?? 0); previous = token.character;
      if (token.character === 32 || token.character === 45) { breakAt = line.length; breakSkip = token.character === 32 ? 1 : 0; }
    }
    if (width !== undefined && currentWidth > width && breakAt !== -1) {
      lines.push(line.slice(0,breakAt - breakSkip)); line = line.slice(breakAt); breakAt = -1; currentWidth = measureText(font,line,imageWidth); previous = -1;
      for (const rest of fontTokens(line)) if ('character' in rest) previous = rest.character;
    }
  }
  if (line.length) lines.push(line);
  return lines;
}
