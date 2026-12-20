/**
 * Imports an optional overlay sprite pack (OSRS-Mobile / Scorpia / RuneLite style icons) into ignored local/mobile-assets/.
 *   bun tools/import-mobile-assets.ts <sourceDir> [--out local/mobile-assets] [--map aliases.json] [--only <regex>] [--clean] [--dry]
 * Copies every PNG under <sourceDir> (recursively, read only) to flat files, names them (alias table below, then the file's own
 * name when it is already canonical, else import-<name>), assigns sprite ids >= 4000 (src/cache/overlayManifest.ts) and writes
 * manifest.json. Existing entries keep their ids; re-running with another source adds to the pack unless --clean is given.
 * --map takes {"relative/path.png": "canonical-name"} and wins over the built-in aliases. Non-PNG files are skipped and listed.
 * Licence: the output is NEVER committed (local/ is git-ignored); see docs/MOBILE-PLAN.md section 9.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { FIXED_IDS, OVERLAY_MANIFEST_VERSION, assignIds, parseManifest, pngSize, sanitizeName, type OverlayManifest } from '../src/cache/overlayManifest.ts';

/** Known RuneLite/Scorpia/tsps file names -> canonical pack names. Matched against the path relative to the source dir (last segments). */
export const ALIASES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/(?:^|\/)skill_icons_small\/([a-z]+)\.png$/, m => `skill-${m[1]}`],
  [/(?:^|\/)config_icon\.png$/, () => 'plugin-config'],
  [/(?:^|\/)config_edit_icon\.png$/, () => 'plugin-config-edit'],
  [/(?:^|\/)notes_icon\.png$/, () => 'plugin-notes'],
  [/(?:^|\/)search\.png$/, () => 'plugin-search'],
  [/(?:^|\/)star_on\.png$/, () => 'plugin-star'],
  [/(?:^|\/)switcher_on\.png$/, () => 'plugin-switcher'],
  [/(?:^|\/)menu_swapper_icon\.png$/, () => 'plugin-menu-swapper'],
  [/(?:^|\/)tile_packs_icon\.png$/, () => 'plugin-tile-packs'],
  [/(?:^|\/)open_rs\.png$/, () => 'plugin-open-rs'],
  [/(?:^|\/)xp_overall\.png$/, () => 'plugin-xp-overall'],
  [/(?:^|\/)quest_helper_([a-z_]+)\.png$/, m => `plugin-quest-helper-${sanitizeName(m[1])}`],
  [/(?:^|\/)banktags\/([a-z-]+)\.png$/, m => `plugin-banktags-${sanitizeName(m[1])}`],
  [/(?:^|\/)osrs_(account|clan|friends)\.png$/, m => `tab-${m[1]}`],
  [/(?:^|\/)redstone([123])\.png$/, m => `stone-redstone-${m[1]}`],
  [/(?:^|\/)(?:tap_marker|tap-marker)\.png$/, () => 'tap-marker'],
  [/(?:^|\/)icon-(192|512)\.png$/, m => `app-icon-${m[1]}`],
];

export function nameFor(rel: string, map: Record<string, string> = {}): string {
  const key = rel.replace(/\\/g, '/');
  if (map[key]) return sanitizeName(map[key]);
  for (const [re, f] of ALIASES) { const m = key.match(re); if (m) return f(m); }
  const own = sanitizeName(basename(key));
  return own in FIXED_IDS || /^(hotkey|stone|plugin|skill|prayer|status|tab|tap|long|app)-/.test(own) ? own : `import-${own}`;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.isFile()) out.push(p);
  }
  return out.sort();
}

export interface ImportResult { manifest: OverlayManifest; imported: string[]; skipped: string[]; collisions: string[] }

export function importPack(src: string, out: string, opts: { map?: Record<string, string>; clean?: boolean; dry?: boolean; only?: RegExp } = {}): ImportResult {
  if (!existsSync(src) || !statSync(src).isDirectory()) throw new Error(`source dir not found: ${src}`);
  let previous: OverlayManifest | undefined;
  const mf = join(out, 'manifest.json');
  if (!opts.clean && existsSync(mf)) { try { previous = parseManifest(JSON.parse(readFileSync(mf, 'utf8'))); } catch { /* start fresh */ } }
  const found = new Map<string, { path: string; w: number; h: number }>(), imported: string[] = [], skipped: string[] = [], collisions: string[] = [];
  for (const path of walk(src)) {
    const rel = relative(src, path).replace(/\\/g, '/');
    if (opts.only && !opts.only.test(rel)) continue;
    if (!/\.png$/i.test(path)) { if (/\.(svg|webp|gif|jpe?g)$/i.test(path)) skipped.push(`${rel} (not PNG: convert first)`); continue; }
    const bytes = new Uint8Array(readFileSync(path)), size = pngSize(bytes);
    if (!size) { skipped.push(`${rel} (not a valid PNG)`); continue; }
    if (size.w > 1024 || size.h > 1024) { skipped.push(`${rel} (${size.w}x${size.h} exceeds 1024)`); continue; }
    const name = nameFor(rel, opts.map);
    if (!name) { skipped.push(`${rel} (empty name)`); continue; }
    if (found.has(name)) { collisions.push(`${rel} -> ${name} (kept ${relative(src, found.get(name)!.path)})`); continue; }
    found.set(name, { path, ...size });
  }
  const sprites: OverlayManifest['sprites'] = {};
  for (const [n, e] of Object.entries(previous?.sprites ?? {})) sprites[n] = e;
  const all = [...new Set([...Object.keys(sprites), ...found.keys()])];
  const ids = assignIds(all, previous);
  if (!opts.dry) { if (opts.clean) rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true }); }
  for (const [name, f] of found) {
    const file = `${name}.png`;
    if (!opts.dry) copyFileSync(f.path, join(out, file));
    sprites[name] = { file, w: f.w, h: f.h, id: ids.get(name)! }; imported.push(name);
  }
  for (const n of Object.keys(sprites)) sprites[n].id = ids.get(n)!;
  const ordered = Object.fromEntries(Object.entries(sprites).sort((a, b) => a[1].id - b[1].id));
  const manifest: OverlayManifest = { version: OVERLAY_MANIFEST_VERSION, sprites: ordered };
  if (!opts.dry) writeFileSync(mf, JSON.stringify(manifest, null, 2) + '\n');
  return { manifest, imported, skipped, collisions };
}

if (import.meta.main) {
  const a = process.argv.slice(2), flag = (f: string) => a.includes(f), val = (f: string) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };
  const src = a.find((x, i) => !x.startsWith('--') && a[i - 1] !== '--out' && a[i - 1] !== '--map' && a[i - 1] !== '--only');
  if (!src) { console.error('usage: bun tools/import-mobile-assets.ts <sourceDir> [--out local/mobile-assets] [--map aliases.json] [--only <regex>] [--clean] [--dry]'); process.exit(2); }
  const repo = resolve(import.meta.dir, '..'), out = resolve(repo, val('--out') ?? 'local/mobile-assets');
  if (!out.startsWith(join(repo, 'local') + '/') && !flag('--allow-outside-local')) { console.error(`refusing to write outside local/ (assets are never committed): ${out}`); process.exit(2); }
  const map = val('--map') ? JSON.parse(readFileSync(resolve(val('--map')!), 'utf8')) as Record<string, string> : undefined;
  const r = importPack(resolve(src), out, { map, only: val('--only') ? new RegExp(val('--only')!) : undefined, clean: flag('--clean'), dry: flag('--dry') });
  console.log(`${flag('--dry') ? 'would import' : 'imported'} ${r.imported.length} sprite(s) into ${relative(repo, out)}; pack now holds ${Object.keys(r.manifest.sprites).length}`);
  for (const n of r.imported) { const e = r.manifest.sprites[n]; console.log(`  ${e.id}  ${n}  ${e.w}x${e.h}`); }
  for (const s of r.skipped) console.log(`  skipped: ${s}`);
  for (const s of r.collisions) console.log(`  name collision: ${s}`);
  const missing = ['hotkey-keyboard', 'hotkey-chat', 'hotkey-panel', 'hotkey-drag', 'hotkey-plugins', 'hotkey-more', 'hotkey-collapse', 'hotkey-expand', 'hotkey-fullscreen', 'stone-bg', 'stone-bg-selected', 'tap-marker', 'long-press-ring'].filter(n => !r.manifest.sprites[n]);
  if (missing.length) console.log(`  not in pack (code-drawn fallbacks stay): ${missing.join(', ')}`);
}
