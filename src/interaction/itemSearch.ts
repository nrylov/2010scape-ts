/*
 * CS2 4210 / 4211 (ot.java -> q.a -> fr.a): the item-name search behind the Grand Exchange / item-picker boxes.
 * fr.a walks every item definition and keeps those that are not note/lend variants (oba.k / oba.c == -1), have no team
 * (oba.D == 0), contain the lower-cased text in their name and, when asked, are exchangeable (oba.pb = opcode 65); with
 * 250 or more hits it answers "too many" (count -1, no list). Results are sorted by name (ae.a) and 4211 walks them,
 * answering -1 when exhausted. The sort order is the plain code-point order of the lower-cased names (assumed, the client
 * sorter ae.a was not traced further).
 */
import { decodeItemType } from '../game/definitions';
import { forWorld } from '../defs/membersObject';
import type { ScriptCache } from '../ui/script';

interface Entry { id: number; name: string; lower: string; exchangeable: boolean }

export class ItemSearch {
    private all: Promise<Entry[]> | null = null;
    private results: number[] | null = null;
    private cursor = 0;
    constructor(private readonly cache: ScriptCache, private readonly members: () => boolean = () => true) {}

    private load(): Promise<Entry[]> {
        return this.all ??= (async () => {
            const entries: Entry[] = [];
            let misses = 0;
            for (let group = 0; group < 1024 && misses < 4; group++) {
                let files: Map<number, Uint8Array>;
                try { files = await this.cache.files(19, group); } catch { files = new Map(); }
                if (!files.size) { misses++; continue; }
                misses = 0;
                for (const [file, bytes] of files) {
                    const id = group * 256 + file;
                    try {
                        const t = forWorld(decodeItemType(id, bytes), this.members());
                        if (t.noteTemplate !== -1 || t.lendTemplate !== -1 || t.team !== 0) continue;
                        entries.push({ id, name: t.name, lower: t.name.toLowerCase(), exchangeable: t.exchangeable });
                    } catch { /* unknown opcode: the item is not searchable */ }
                }
            }
            return entries;
        })();
    }

    /** Runs a search; returns the number of results, or -1 for "too many" (250 or more). */
    async run(text: string, exchangeable: boolean): Promise<number> {
        const needle = text.toLowerCase(), hits: Entry[] = [];
        for (const e of await this.load()) {
            if (exchangeable && !e.exchangeable) continue;
            if (!e.lower.includes(needle)) continue;
            if (hits.length >= 250) { this.results = null; this.cursor = 0; return -1; }
            hits.push(e);
        }
        hits.sort((a, b) => (a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : a.id - b.id));
        this.results = hits.map(h => h.id); this.cursor = 0;
        return hits.length;
    }

    next(): number { return this.results && this.cursor < this.results.length ? this.results[this.cursor++] : -1; }
}
