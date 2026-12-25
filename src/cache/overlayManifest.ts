/**
 * Overlay sprite pack manifest (docs/MOBILE-PLAN.md section 9). Pure and shared by tools/import-mobile-assets.ts and the browser loader.
 * The pack itself (PNG files + manifest.json) lives in ignored local/mobile-assets/ and is never committed.
 */
export const OVERLAY_MIN_ID = 4000;
export const OVERLAY_MAX_ID = 65535;
export const OVERLAY_MANIFEST_VERSION = 1;

export interface OverlayEntry { file: string; w: number; h: number; id: number }
export interface OverlayManifest { version: 1; sprites: Record<string, OverlayEntry> }

/** Fixed ids for the names the client itself knows (hotkey bar, stones, plugin toolbar, skills); other names are allocated from 4300 up. */
export const SKILL_NAMES = ['attack', 'defence', 'strength', 'hitpoints', 'ranged', 'prayer', 'magic', 'cooking', 'woodcutting', 'fletching', 'fishing', 'firemaking', 'crafting', 'smithing', 'mining', 'herblore', 'agility', 'thieving', 'slayer', 'farming', 'runecraft', 'hunter', 'construction', 'summoning', 'dungeoneering'] as const;
const FIXED_LIST = [
  'hotkey-keyboard', 'hotkey-chat', 'hotkey-panel', 'hotkey-drag', 'hotkey-plugins', 'hotkey-more', 'hotkey-collapse', 'hotkey-expand', 'hotkey-fullscreen', 'hotkey-settings', 'hotkey-logout', 'hotkey-world-switch',
  'hotkey-run', 'hotkey-tapdrop', 'hotkey-npc', 'hotkey-ground-edit', 'hotkey-tiles', 'hotkey-ground-items', 'hotkey-special', 'hotkey-quickprayer',
];
export const FIXED_IDS: Readonly<Record<string, number>> = (() => {
  const m: Record<string, number> = {};
  FIXED_LIST.forEach((n, i) => { m[n] = 4000 + i; });
  ['stone-bg', 'stone-bg-selected', 'tap-marker', 'long-press-ring', 'app-icon-192', 'app-icon-512'].forEach((n, i) => { m[n] = 4020 + i; });
  ['plugin-config', 'plugin-config-edit', 'plugin-notes', 'plugin-search', 'plugin-hide', 'plugin-star', 'plugin-switcher', 'plugin-menu-swapper', 'plugin-tile-packs', 'plugin-open-rs', 'plugin-xp-overall'].forEach((n, i) => { m[n] = 4030 + i; });
  SKILL_NAMES.forEach((n, i) => { m[`skill-${n}`] = 4100 + i; });
  return m;
})();
export const DYNAMIC_ID_START = 4300;

/** Lower-case a-z0-9 and dashes only (names double as manifest keys and URL-safe ids). */
export function sanitizeName(raw: string): string {
  return raw.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Validates untrusted manifest JSON; returns undefined for anything malformed (the pack is then treated as absent). Bad entries are dropped. */
export function parseManifest(json: unknown): OverlayManifest | undefined {
  if (!json || typeof json !== 'object') return undefined;
  const o = json as { version?: unknown; sprites?: unknown };
  if (o.version !== OVERLAY_MANIFEST_VERSION || !o.sprites || typeof o.sprites !== 'object') return undefined;
  const sprites: Record<string, OverlayEntry> = {}, seen = new Set<number>();
  for (const [name, e] of Object.entries(o.sprites as Record<string, unknown>)) {
    if (!e || typeof e !== 'object') continue;
    const { file, w, h, id } = e as Record<string, unknown>;
    if (typeof file !== 'string' || !/^[A-Za-z0-9._-]+$/.test(file) || file.startsWith('.')) continue; // flat file names only: no traversal
    if (!Number.isInteger(w) || !Number.isInteger(h) || !Number.isInteger(id)) continue;
    const W = w as number, H = h as number, ID = id as number;
    if (W < 1 || H < 1 || W > 1024 || H > 1024 || ID < OVERLAY_MIN_ID || ID > OVERLAY_MAX_ID || seen.has(ID)) continue;
    seen.add(ID); sprites[name] = { file, w: W, h: H, id: ID };
  }
  return { version: 1, sprites };
}

/** PNG dimensions from the IHDR chunk, or undefined when the bytes are not a PNG. */
export function pngSize(b: Uint8Array): { w: number; h: number } | undefined {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (b.length < 24 || sig.some((v, i) => b[i] !== v)) return undefined;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(12) !== 0x49484452) return undefined;
  const w = dv.getUint32(16), h = dv.getUint32(20);
  return w > 0 && h > 0 ? { w, h } : undefined;
}

/** Assigns an id to every name: fixed ids for known names, a previous manifest's id when the name was imported before, else the next free one from 4300. */
export function assignIds(names: readonly string[], previous?: OverlayManifest): Map<string, number> {
  const out = new Map<string, number>(), used = new Set<number>();
  for (const n of names) { const id = FIXED_IDS[n]; if (id !== undefined) { out.set(n, id); used.add(id); } }
  for (const n of names) { const id = previous?.sprites[n]?.id; if (!out.has(n) && id !== undefined && !used.has(id) && id >= DYNAMIC_ID_START) { out.set(n, id); used.add(id); } }
  let next = DYNAMIC_ID_START;
  for (const n of [...names].sort()) {
    if (out.has(n)) continue;
    while (used.has(next)) next++;
    if (next > OVERLAY_MAX_ID) throw new Error('overlay sprite id space exhausted');
    out.set(n, next); used.add(next);
  }
  return out;
}
