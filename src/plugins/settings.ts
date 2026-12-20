import type { ConfigValue } from './api.ts';
import type { PluginManager } from './manager.ts';

/** Pure helpers behind the plugin panel: settings export/import/reset and key-conflict detection (unit tested, no DOM). */
export const SETTINGS_FORMAT = 'rs623-plugin-settings';
export interface SettingsExport { format: typeof SETTINGS_FORMAT; version: 1; plugins: Record<string, { enabled: boolean; config: Record<string, ConfigValue> }> }
export interface Conflict { code: string; with: string[] }

export function exportSettings(m: PluginManager): SettingsExport {
  const plugins: SettingsExport['plugins'] = {};
  for (const p of m.list()) plugins[p.id] = { enabled: p.enabled || p.pending, config: { ...m.getConfig(p.id) } };
  return { format: SETTINGS_FORMAT, version: 1, plugins };
}

/** Applies exported settings to the plugins that are registered now; unknown plugins are reported, bad values fall back to defaults. Throws on a malformed document. */
export function importSettings(m: PluginManager, input: unknown): { applied: string[]; skipped: string[] } {
  let d = input;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { throw new Error('Not valid JSON'); } }
  const o = d as Partial<SettingsExport> | null;
  if (!o || typeof o !== 'object' || o.format !== SETTINGS_FORMAT || !o.plugins || typeof o.plugins !== 'object' || Array.isArray(o.plugins)) throw new Error('Not a plugin settings file');
  const applied: string[] = [], skipped: string[] = [], known = new Set(m.list().map(p => p.id));
  for (const [id, v] of Object.entries(o.plugins)) {
    if (!known.has(id) || !v || typeof v !== 'object') { skipped.push(id); continue; }
    const cfg = (v as { config?: unknown }).config;
    if (cfg && typeof cfg === 'object') for (const f of m.schemaOf(id)) if (f.key in (cfg as object)) m.setConfigValue(id, f.key, (cfg as Record<string, unknown>)[f.key]);
    if (typeof (v as { enabled?: unknown }).enabled === 'boolean') m.setEnabled(id, (v as { enabled: boolean }).enabled);
    applied.push(id);
  }
  return { applied, skipped };
}

/** Every plugin back to its defaults (config values and enabled state). Plugins loaded from code stay loaded. */
export function resetAll(m: PluginManager) { for (const p of m.list()) { m.resetConfig(p.id); m.setEnabled(p.id, p.enabledByDefault ?? false); } }

const UNBOUND = (c: unknown): c is string => typeof c === 'string' && c !== '' && c !== 'None';
/** Keys claimed by one plugin: its fixed `keys` plus the current value of every `ui: 'key'` field. */
export function claimedKeys(m: PluginManager, id: string): string[] {
  const p = m.list().find(x => x.id === id); if (!p) return [];
  const out = new Set<string>(p.keys ?? []), cfg = m.getConfig(id);
  for (const f of p.config ?? []) if (f.ui === 'key') { const v = cfg[f.key]; if (UNBOUND(v)) out.add(v); }
  return [...out];
}
/** Plugin id -> conflicts: another ENABLED plugin claims the same key. Only enabled plugins can conflict. */
export function findConflicts(m: PluginManager): Map<string, Conflict[]> {
  const byKey = new Map<string, string[]>();
  for (const p of m.list()) if (p.enabled) for (const c of claimedKeys(m, p.id)) byKey.set(c, [...(byKey.get(c) ?? []), p.id]);
  const out = new Map<string, Conflict[]>();
  for (const [code, ids] of byKey) if (ids.length > 1) for (const id of ids) out.set(id, [...(out.get(id) ?? []), { code, with: ids.filter(x => x !== id) }]);
  return out;
}
/** Plugins (other than `except`) claiming `code` right now, enabled or not; used to warn while capturing a key. */
export function claimants(m: PluginManager, code: string, except: string): string[] {
  return m.list().filter(p => p.id !== except && claimedKeys(m, p.id).includes(code)).map(p => p.name);
}
