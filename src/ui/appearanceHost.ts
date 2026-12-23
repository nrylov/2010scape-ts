/*
 * CS2 403 / 404 / 410 / 411: the character design and makeover scripts preview every choice by editing the local player's appearance
 * object (ot.java -> jda.v.Od, class jaa); there is no separate preview model. The server's next appearance update replaces the edit
 * (it re-sends one when the interface closes). Here the edit is made on the appearance block the world keeps, so the preview widgets and
 * the player's own avatar both follow it.
 */
import type { ClientHost } from './clientCommands.ts';

/** 403 body part ids: bf.d (male) and ik.g (female); the index in either list is the body part. */
const MALE_PARTS = [0, 1, 2, 3, 4, 5, 6, 14], FEMALE_PARTS = [7, 8, 9, 10, 11, 12, 13, 15];
/** wf.b: body part -> appearance slot (hair, jaw, torso, arms, hands, legs, feet, then slot 0 for the eighth). */
const PART_SLOT = [8, 11, 4, 6, 9, 7, 10, 0];
const SLOTS = 12, COLOURS = 5, FLAG_BYTES = 5;

export type AppearanceEdit = { kit: [part: number, id: number] } | { colour: [index: number, value: number] } | { female: boolean } | { item: [slot: number, index: number] };

/** The edited copy of a wire appearance block, or undefined when the edit does not apply. */
export function editAppearance(data: Uint8Array, edit: AppearanceEdit): Uint8Array | undefined {
  const slots: number[] = [];
  let at = FLAG_BYTES;
  for (let i = 0; i < SLOTS; i++) {
    const high = data[at++];
    const value = high ? (high << 8) | data[at++] : 0;
    if (i === 0 && value === 0xffff) return undefined; // drawn as an NPC: no parts to edit
    slots.push(value);
  }
  const head = data.slice(0, FLAG_BYTES), rest = data.slice(at);
  if ('female' in edit) head[0] = (head[0] & ~1) | (edit.female ? 1 : 0);
  else if ('colour' in edit) {
    const [index, value] = edit.colour;
    if (index < 0 || index >= COLOURS) return undefined;
    rest[index] = value;
  } else if ('item' in edit) {
    const [slot, index] = edit.item; // wire items are wearable appearance indices, not item ids
    if (slot < 0 || slot >= SLOTS) return undefined;
    slots[slot] = index < 0 ? 0 : 0x8000 + index;
  } else {
    const [type, id] = edit.kit;
    let part = MALE_PARTS.indexOf(type);
    if (part < 0) part = FEMALE_PARTS.indexOf(type);
    if (part < 0 || id < 0) return undefined; // the client ignores a kit it has no definition for
    slots[PART_SLOT[part]] = 0x100 + id;
  }
  const out = [...head];
  for (const v of slots) if (v) out.push(v >> 8, v & 255); else out.push(0);
  out.push(...rest);
  return Uint8Array.from(out);
}

function editFor(op: number, a: number, b: number): AppearanceEdit | undefined {
  if (op === 403) return { kit: [a, b] };
  if (op === 404) return { colour: [a, b] };
  if (op === 410) return { female: a !== 0 };
  if (op === 411) return { item: [a, b] };
  return undefined;
}

/**
 * @param wearableIndex item id -> appearance index (the cache's wearable list). Item edits wait for it; later edits queue behind them so
 * the script's order is kept.
 */
export function appearanceHost(player: { appearance?: Uint8Array }, wearableIndex: (itemId: number) => Promise<number>, changed: () => void, fallback: ClientHost = {}): ClientHost {
  let pending: Promise<void> | undefined;
  const apply = (edit: AppearanceEdit) => {
    const next = player.appearance && editAppearance(player.appearance, edit);
    if (next) { player.appearance = next; changed(); }
  };
  return {
    ...fallback,
    request(op, args) {
      const edit = editFor(op, Number(args[0]), Number(args[1]));
      if (!edit) return fallback.request?.(op, args);
      const lookup = 'item' in edit && edit.item[1] >= 0 ? edit.item : undefined;
      if (!lookup && !pending) { apply(edit); return true; }
      const job: Promise<void> = (pending ?? Promise.resolve())
        .then(async () => apply(lookup ? { item: [lookup[0], await wearableIndex(lookup[1])] } : edit))
        .catch(e => console.warn('appearance edit failed', op, args, e))
        .then(() => { if (pending === job) pending = undefined; });
      pending = job;
      return true;
    },
  };
}
