/*
 * Name helpers of the original 623 client. rba.a: trim, 1..12 characters, spaces/hyphens/nbsp -> '_', lower case
 * (used for every friend/ignore comparison). dga.a: base37 -> display name, '_' becomes a no-break space (char 160)
 * and the first letter and every letter after a separator is upper-cased. AGPL-3.0-only.
 */
const ALPHABET = "_abcdefghijklmnopqrstuvwxyz0123456789";

/** rba.a: comparison key of a player name, or null when it is not a valid name. */
export function nameKey(name: string | null | undefined): string | null {
    if (name == null) return null;
    const trimmed = name.replace(/^[\s_ -]+|[\s_ -]+$/g, "");
    if (trimmed.length < 1 || trimmed.length > 12) return null;
    let out = "";
    for (const ch of trimmed) {
        const c = ch === " " || ch === " " || ch === "-" ? "_" : ch.toLowerCase();
        if (/[a-z0-9_]/.test(c)) out += c;
    }
    return out || null;
}

/** Strip the rights icon prefixes the client strips before friend/ignore lookups (ot.java 3609/3623/3628), and the server's Ironman ones (4-6). */
export function stripIcon(name: string): string { return /^<img=[01456]>/.test(name) ? name.slice(7) : name; }

/** Case-insensitive equality that treats the no-break space the client puts into display names as a space. */
export const sameName = (a: string | null | undefined, b: string | null | undefined) =>
    a != null && b != null && a.replace(/ /g, " ").toLowerCase() === b.replace(/ /g, " ").toLowerCase();

/** The clan channel name arrives as a base37 long (two i32). */
export function base37Decode(high: number, low: number): string | null {
    let v = (BigInt(high >>> 0) << 32n) | BigInt(low >>> 0);
    if (v <= 0n || v >= 6582952005840035281n || v % 37n === 0n) return null;
    let out = "";
    while (v !== 0n) { out = ALPHABET[Number(v % 37n)] + out; v /= 37n; }
    return out;
}
/** dga.a: display form of a base37 name. */
export function displayName(raw: string): string {
    let out = "", upper = true;
    for (const ch of raw) {
        if (ch === "_") { out += " "; upper = true; continue; }
        out += upper ? ch.toUpperCase() : ch; upper = false;
    }
    return out;
}
/** nt.a: tt.a (base37 encode) then dga.a: how the clan channel name is shown. */
export function formatChannel(name: string): string {
    const key = nameKey(name.length > 12 ? name.slice(0, 12) : name);
    return key ? displayName(key) : "";
}
/** sca.a: chat text is shown with markup characters escaped. */
export const escapeMarkup = (text: string) => text.replace(/[<>]/g, c => (c === "<" ? "<lt>" : "<gt>"));
