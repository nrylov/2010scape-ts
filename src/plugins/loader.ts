import type { Plugin } from './api.ts';
import type { PluginManager } from './manager.ts';

/** Dynamic plugin loading (see docs/PLUGINS.md "Dynamic loading").
 *  - 'sandbox' (pasted code): the source is a function body evaluated with the usual browser globals shadowed to undefined and a
 *    blocklist for the obvious escape routes. It must `return` a plugin object or call `definePlugin({...})`. BEST EFFORT, not a
 *    security boundary: hooks run synchronously in the page realm, so a determined script can still reach the page.
 *  - 'module' (URL or pasted ES module): imported with full page privileges. Only for code the user trusts; the panel asks first. */
export type LoadMode = 'sandbox' | 'module';
export interface DynamicSource { kind: 'url' | 'code'; source: string; mode: LoadMode; /** load again on the next start */ autoload: boolean; id?: string }

export const MAX_SOURCE_BYTES = 200_000;
const SHADOWED = ['window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'ServiceWorker', 'BroadcastChannel', 'importScripts', 'Function', 'navigator', 'location', 'history', 'open', 'postMessage', 'Reflect', 'Proxy', 'process', 'require', 'Bun', 'Deno'];
const BLOCKED = [/\bimport\s*\(/, /\bimport\s*\./, /\.\s*constructor\b/, /__proto__/, /\bFunction\s*\(/, /\beval\s*\(/];

const HOOKS = ['start', 'stop', 'onKeyDown', 'onKeyUp', 'onMouse', 'onTick', 'onCameraUpdate', 'onRender', 'onMenu', 'onServerPacket', 'onClientPacket', 'onLogin', 'onLogout', 'onConfigChanged'] as const;
/** Throws unless the value looks like a plugin (metadata and hook types). */
export function validatePlugin(p: unknown): Plugin {
  if (!p || typeof p !== 'object') throw new Error('Plugin must be an object');
  const o = p as Record<string, unknown>;
  if (typeof o.id !== 'string' || typeof o.name !== 'string') throw new Error('Plugin needs string id and name');
  for (const h of HOOKS) if (o[h] !== undefined && typeof o[h] !== 'function') throw new Error(`Plugin hook ${h} must be a function`);
  if (o.tags !== undefined && !(Array.isArray(o.tags) && o.tags.every(t => typeof t === 'string'))) throw new Error('Plugin tags must be strings');
  if (o.dependencies !== undefined && !(Array.isArray(o.dependencies) && o.dependencies.every(t => typeof t === 'string'))) throw new Error('Plugin dependencies must be strings');
  return p as Plugin;
}

export function evaluateSandboxed(code: string): Plugin {
  if (new TextEncoder().encode(code).length > MAX_SOURCE_BYTES) throw new Error('Plugin source is too large');
  for (const re of BLOCKED) if (re.test(code)) throw new Error(`Sandboxed plugins may not use ${re.source.replace(/\\b|\\s\*|\\/g, '')}; load it as a trusted module instead`);
  let defined: unknown;
  const definePlugin = (p: unknown) => { defined = p; return p; };
  const fn = new Function('definePlugin', ...SHADOWED, `"use strict";\n${code}`);
  const returned = fn(definePlugin, ...SHADOWED.map(() => undefined));
  return validatePlugin(returned ?? defined);
}

async function importModule(url: string): Promise<Plugin> {
  const mod = await import(/* @vite-ignore */ url) as { default?: unknown; plugin?: unknown };
  return validatePlugin(mod.default ?? mod.plugin);
}
export async function loadPlugin(d: Pick<DynamicSource, 'kind' | 'source' | 'mode'>): Promise<Plugin> {
  if (d.kind === 'url') {
    if (!/^(https?:|blob:|data:text\/javascript)/i.test(d.source) && !d.source.startsWith('/')) throw new Error('Plugin URL must be http(s) or same-origin');
    return importModule(d.source);
  }
  if (d.mode === 'sandbox') return evaluateSandboxed(d.source);
  if (new TextEncoder().encode(d.source).length > MAX_SOURCE_BYTES) throw new Error('Plugin source is too large');
  const url = URL.createObjectURL(new Blob([d.source], { type: 'text/javascript' }));
  try { return await importModule(url); } finally { URL.revokeObjectURL(url); }
}

const KEY = 'rs623-plugins:dynamic';
const read = (): DynamicSource[] => { try { const v = JSON.parse((globalThis as { localStorage?: Storage }).localStorage?.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (l: DynamicSource[]) => { try { (globalThis as { localStorage?: Storage }).localStorage?.setItem(KEY, JSON.stringify(l)); } catch { /* storage unavailable */ } };
export const storedDynamic = () => read();

/** Loads, registers (disabled until the caller enables it, unless it asks for `enabledByDefault`) and optionally remembers a plugin. */
export async function addDynamicPlugin(m: PluginManager, d: DynamicSource): Promise<Plugin> {
  const p = await loadPlugin(d);
  m.register(p, 'dynamic');
  if (d.autoload) write([...read().filter(x => x.id !== p.id), { ...d, id: p.id }]);
  return p;
}
export function removeDynamicPlugin(m: PluginManager, id: string) { m.unregister(id); write(read().filter(x => x.id !== id)); }
/** Re-loads the remembered plugins at startup; failures are reported and skipped. */
export async function restoreDynamicPlugins(m: PluginManager, onError: (d: DynamicSource, e: Error) => void = () => {}) {
  for (const d of read()) if (d.autoload) { try { m.register(await loadPlugin(d), 'dynamic'); } catch (e) { onError(d, e as Error); } }
}
