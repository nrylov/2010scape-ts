/**
 * Revision-623 cache-defined loading screens (archive 33), decoded from the original client:
 *  - index  33/0      : decompiled `sh.<init>(er,int,jn)`
 *  - screen 33/1/<id> : `sh.a(int,int)` -> `ne.a(byte,un)`; each element is dispatched through `aca.b()` order to the
 *                       per-type decoders qm/oda/ur/jh/wm/oe/caa/cc/dga/lv (`ne.a(un,sq,int)`).
 * Field names below mirror what the drawable classes (`aj.a(wba,int)` -> sn/cc/oda/ms/sv/nj/th/ll/dt/oca) do with them.
 */
import { Reader } from '../ui/binary';

/** `aca.b()` order; the index byte in a screen file selects the element type. */
export const ELEMENT_KINDS = ['fill', 'solidBar', 'spriteBar', 'frameBar', 'news', 'image', 'rotatingImage', 'text', 'background', 'animatedBar'] as const;
export type ElementKind = typeof ELEMENT_KINDS[number];
/** `sq.f` of aca.b()'s types, validated against the index header (`sh.<init>`). */
const TYPE_SIGNATURE = [1, 2, 2, 2, 1, 1, 1, 2, 1, 2];

/** Horizontal anchor `jfa.a()` = [ps.n left, rb.y centre, ud.z right]; vertical `iga.c()` = [top, centre, bottom]. */
export interface Placement { h: number; v: number; x: number; y: number }
/** `fs` (vea.a): placement plus width/height, text baseline offset, font group and text colour. */
export interface BoxElement extends Placement { width: number; height: number; textY: number; font: number; textColour: number }

export type Element =
  | { kind: 'fill'; colour: number }
  | ({ kind: 'solidBar'; fillColour: number; borderColour: number } & BoxElement)
  | ({ kind: 'spriteBar'; borderColour: number; fill: number } & BoxElement)
  | ({ kind: 'frameBar' | 'animatedBar'; fill: number; trough: number; left: number; right: number; top: number; bottom: number; speed: number } & BoxElement)
  | ({ kind: 'news'; slot: number; width: number; height: number; font: number; colour: number; ruleColour: number; rule: boolean } & Placement)
  | ({ kind: 'image'; sprite: number } & Placement)
  | ({ kind: 'rotatingImage'; sprite: number; step: number } & Placement)
  | ({ kind: 'text'; text: string; alignX: number; alignY: number; lineHeight: number; width: number; height: number; font: number; colour: number; shadow: number } & Placement)
  | { kind: 'background'; sprite: number };

export interface ScreenDef { id: number; durationMs: number; fadeMs: number; elements: Element[] }
export interface ScreenIndex { lists: number[][]; shuffle: boolean[]; fixedFirst: number }

const i24 = (r: Reader) => (r.u8() << 16) | (r.u8() << 8) | r.u8();
const i16 = (r: Reader) => (r.u16() << 16) >> 16;

/** `sh.<init>`: version byte (>3 -> empty), type signature, lists of screen ids (u16 each, optionally with a fixed first id). */
export function decodeIndex(bytes: Uint8Array): ScreenIndex {
  const r = new Reader(bytes);
  const version = r.u8();
  if (version > 3) return { lists: [], shuffle: [], fixedFirst: -1 };
  const count = r.u8();
  if (count !== TYPE_SIGNATURE.length) throw new Error('Loading screen index has an unexpected element-type count');
  for (const sig of TYPE_SIGNATURE) if (r.u8() !== sig) throw new Error('Loading screen index type signature mismatch');
  const entries = r.u8(), maxList = r.u8();
  const fixedFirst = version > 2 ? i16(r) : -1;
  const shuffle: boolean[] = new Array(maxList + 1).fill(false);
  const lists: (number[] | undefined)[] = new Array(maxList + 1);
  for (let n = 0; n < entries; n++) {
    const list = r.u8();
    shuffle[list] = r.u8() === 1;
    const length = r.u16(), ids: number[] = fixedFirst === -1 ? [] : [fixedFirst];
    for (let i = 0; i < length; i++) ids.push(r.u16());
    lists[list] = ids;
  }
  return { lists: lists.map(l => l ?? (fixedFirst === -1 ? [] : [fixedFirst])), shuffle, fixedFirst };
}

/** `sh.a(int,byte)`: the screen ids of one list; shuffled (keeping a fixed first id) when the list is flagged. */
export function listScreens(index: ScreenIndex, list: number, random: () => number = Math.random): number[] {
  if (list < 0 || list >= index.lists.length) return index.fixedFirst === -1 ? [] : [index.fixedFirst];
  const ids = index.lists[list].slice();
  if (!index.shuffle[list] || ids.length <= 1) return ids;
  const first = index.fixedFirst === -1 ? 0 : 1;
  for (let i = first; i < ids.length; i++) {
    const j = first + Math.floor(random() * (ids.length - first));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids;
}

function box(r: Reader): BoxElement {
  const h = r.u8(), v = r.u8();
  const x = i16(r), y = i16(r), width = r.u16(), height = r.u16(), textY = i16(r), font = r.i32(), textColour = r.i32();
  return { h, v, x, y, width, height, textY, font, textColour };
}
function frame(r: Reader, kind: 'frameBar' | 'animatedBar', b: BoxElement): Element {
  const fill = r.u16(), trough = r.u16(), left = r.u16(), right = r.u16(), top = r.u16(), bottom = r.u16();
  return { kind, ...b, fill, trough, left, right, top, bottom, speed: kind === 'animatedBar' ? i16(r) : 0 };
}

/** `ne.a(byte,un)`: duration (u24 ms the screen stays), fade (u16 ms), then the typed elements in draw order. */
export function decodeScreen(id: number, bytes: Uint8Array): ScreenDef {
  const r = new Reader(bytes);
  const durationMs = i24(r), fadeMs = r.u16(), count = r.u8();
  const elements: Element[] = [];
  for (let n = 0; n < count; n++) {
    const type = r.u8();
    switch (ELEMENT_KINDS[type]) {
      case 'fill': elements.push({ kind: 'fill', colour: r.i32() }); break;                      // qm.a / sn
      case 'solidBar': {                                                                          // oda.a / cc
        const b = box(r), fillColour = r.i32(), borderColour = r.i32();
        elements.push({ kind: 'solidBar', ...b, fillColour, borderColour }); break;
      }
      case 'spriteBar': {                                                                         // ur.a / oda
        const b = box(r); r.i32(); const borderColour = r.i32(), fill = r.u16();                  // first int is not stored by pv
        elements.push({ kind: 'spriteBar', ...b, borderColour, fill }); break;
      }
      case 'frameBar': elements.push(frame(r, 'frameBar', box(r))); break;                         // jh.a / ms
      case 'animatedBar': elements.push(frame(r, 'animatedBar', box(r))); break;                   // lv.a / oca
      case 'news': {                                                                              // wm.a / sv
        const slot = r.u8(), h = r.u8(), v = r.u8(), x = i16(r), y = i16(r), width = r.u16(), height = r.u16();
        const font = r.i32(), colour = r.i32(), ruleColour = r.i32(), rule = r.u8() === 1;
        elements.push({ kind: 'news', slot, h, v, x, y, width, height, font, colour, ruleColour, rule }); break;
      }
      case 'image': {                                                                             // oe.a / nj
        const sprite = r.u16(), h = r.u8(), v = r.u8(), x = i16(r), y = i16(r);
        elements.push({ kind: 'image', sprite, h, v, x, y }); break;
      }
      case 'rotatingImage': {                                                                     // caa.a / th
        const sprite = r.u16(), h = r.u8(), v = r.u8(), x = i16(r), y = i16(r);
        let step = (r.u8() << 16) | (r.u8() << 8) | r.u8(); if (step > 0x7fffff) step -= 0x1000000;   // un.a(byte): signed u24
        elements.push({ kind: 'rotatingImage', sprite, h, v, x, y, step }); break;
      }
      case 'text': {                                                                              // cc.a / ll
        const text = r.text(), h = r.u8(), v = r.u8(), x = i16(r), y = i16(r);
        const alignX = r.u8(), alignY = r.u8(), lineHeight = r.u8(), width = r.u16(), height = r.u16();
        const font = r.i32(), colour = r.i32(), shadow = r.i32();
        elements.push({ kind: 'text', text, h, v, x, y, alignX, alignY, lineHeight, width, height, font, colour, shadow }); break;
      }
      case 'background': elements.push({ kind: 'background', sprite: r.u16() }); break;           // dga.a / dt
      default: throw new Error(`Loading screen ${id} has unknown element type ${type}`);
    }
  }
  if (r.remaining) throw new Error(`Loading screen ${id} has ${r.remaining} trailing bytes`);
  return { id, durationMs, fadeMs, elements };
}

/** Archive-32 sprite groups and font groups a screen needs (`rs/ms/nj/dt/ll.b(-29791)` readiness checks). */
export function screenAssets(screen: ScreenDef): { sprites: Set<number>; fonts: Set<number> } {
  const sprites = new Set<number>(), fonts = new Set<number>();
  for (const e of screen.elements) {
    switch (e.kind) {
      case 'solidBar': fonts.add(e.font); break;
      case 'spriteBar': fonts.add(e.font); sprites.add(e.fill); break;
      case 'frameBar': case 'animatedBar': fonts.add(e.font); for (const s of [e.fill, e.trough, e.left, e.right, e.top, e.bottom]) sprites.add(s); break;
      case 'image': case 'rotatingImage': case 'background': sprites.add(e.sprite); break;
      case 'text': fonts.add(e.font); break;
      default: break; // fill and news need no cache data
    }
  }
  return { sprites, fonts };
}
