import type { ConfigField, ConfigSchema, ConfigValue } from './api.ts';

/** Validates one value against its field; invalid input falls back to the default (numbers are clamped). */
export function coerceField(f: ConfigField, v: unknown): ConfigValue {
  switch (f.type) {
    case 'boolean': return typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : f.default;
    case 'number': {
      let n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
      if (!Number.isFinite(n)) return f.default;
      if (f.integer) n = Math.round(n);
      if (f.min !== undefined) n = Math.max(f.min, n);
      if (f.max !== undefined) n = Math.min(f.max, n);
      return n;
    }
    case 'string': return typeof v === 'string' ? v.slice(0, f.maxLength ?? 2000) : f.default;
    case 'select': return typeof v === 'string' && f.options.includes(v) ? v : f.default;
    case 'color': return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : f.default;
  }
}

export function defaultsOf(schema: ConfigSchema | undefined): Record<string, ConfigValue> {
  const o: Record<string, ConfigValue> = {}; for (const f of schema ?? []) o[f.key] = f.default; return o;
}
/** Stored JSON merged over the defaults; unknown keys are dropped and bad values replaced. */
export function loadValues(schema: ConfigSchema | undefined, stored: unknown): Record<string, ConfigValue> {
  const o = defaultsOf(schema), s = stored && typeof stored === 'object' ? stored as Record<string, unknown> : {};
  for (const f of schema ?? []) if (f.key in s) o[f.key] = coerceField(f, s[f.key]);
  return o;
}
/** Rejects malformed schemas early (duplicate keys, empty selects) so a bad dynamic plugin fails at registration. */
export function validateSchema(schema: ConfigSchema | undefined) {
  const seen = new Set<string>();
  for (const f of schema ?? []) {
    if (!f.key || seen.has(f.key)) throw new Error(`Config key missing or duplicate: ${f.key}`);
    seen.add(f.key);
    if (f.type === 'select' && (!f.options.length || !f.options.includes(f.default))) throw new Error(`Config select ${f.key} needs options including its default`);
  }
}
