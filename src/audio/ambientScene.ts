/**
 * Keeps the ambient sound emitters (ambient.ts) in step with the scene: the locs of the streamed map squares with the server's changes applied,
 * the NPCs in view, and multi-state forms when a variable changes. The client lists these in dfa.G (js.a / jf.a), hi.K (uh.a / ks.b / sh.a) and
 * re-resolves them in ica.a. It drops and restarts every loc sound when it rebuilds the region; here a square that stays loaded keeps playing.
 */
import type { LocType, Placement } from "../scene/defs";
import type { NpcType } from "../defs/npc";
import { slice } from "../scene/sched";
import { Gait, npcHasSound, type AmbientEmitter } from "./ambient";
import type { AudioEngine } from "./engine";

export interface AmbientData {
    effectivePlacements(sx: number, sy: number): Promise<Placement[]>;
    locType(id: number): Promise<LocType | undefined>;
    resolveLoc(id: number): Promise<LocType | undefined>;
}
export interface AmbientActors {
    resolveNpcType(id: number): Promise<{ type: NpcType | null; multi: boolean }>;
    soundPose(id: string | number, out: { r: number; s: number; size: number; gait: Gait }): boolean;
}
export interface AmbientWorld { x: number; y: number; plane: number; npcs: ReadonlyMap<number, { index: number; id: number; x: number; y: number; plane: number }> }

const CYCLE_MS = 20;
/** Cycles counted at most for one frame, so a page that was hidden does not start every random sound at once. */
const MAX_CYCLES = 25;

interface LocEmitter { emitter: AmbientEmitter; id: number; multi: boolean }
interface NpcEmitter { id: number; type: NpcType | null; multi: boolean; /** null: silent definition, or not loaded yet */ emitter: AmbientEmitter | null }

export class AmbientScene {
    /** Map square -> placement -> emitter. */
    private readonly squares = new Map<number, Map<string, LocEmitter>>();
    /** Latest refresh of a square; an older one that is still loading gives up. */
    private readonly revisions = new Map<number, number>();
    private readonly npcs = new Map<number, NpcEmitter>();
    private revision = 0;
    private readonly dirty = new Set<number>();
    private varsChanged = false; private resolving = false;
    private cycle = -1;
    private disposed = false;
    private readonly pose = { r: 0, s: 0, size: 512, gait: Gait.Stand };

    constructor(private readonly engine: Pick<AudioEngine, "ambient" | "updateAmbient">, private readonly data: AmbientData, private readonly actors: AmbientActors, private readonly world: AmbientWorld) {}

    /** The locs of a square were loaded or changed. Emitters of unchanged locs keep playing. */
    async refreshSquare(sx: number, sy: number): Promise<void> {
        const key = (sx << 8) | sy, revision = ++this.revision; this.revisions.set(key, revision);
        const placements = await this.data.effectivePlacements(sx, sy);
        const sounding = new Map<number, LocType>();
        for (const id of new Set(placements.map(p => p.id))) {
            const t = await this.data.locType(id);
            if (t && await this.hasSound(t)) sounding.set(id, t);
            await slice();
        }
        const found: { key: string; p: Placement; t: LocType; now: LocType | undefined }[] = [];
        for (const p of placements) {
            const t = sounding.get(p.id); if (!t) continue;
            found.push({ key: `${p.plane}:${p.x}:${p.y}:${p.shape}:${p.rotation}:${p.id}`, p, t, now: t.transforms ? await this.data.resolveLoc(p.id) : t });
        }
        if (this.disposed || this.revisions.get(key) !== revision) return;
        const old = this.squares.get(key), next = new Map<string, LocEmitter>(), { ambient } = this.engine;
        for (const f of found) {
            const have = old?.get(f.key);
            if (have) { old!.delete(f.key); if (have.multi) have.emitter.setLoc(f.now?.sound ?? null); next.set(f.key, have); continue; }
            const turned = (f.p.rotation & 1) === 1, { t } = f;
            next.set(f.key, { id: f.p.id, multi: !!t.transforms, emitter: ambient.addLoc(f.p.x, f.p.y, turned ? t.sizeY : t.sizeX, turned ? t.sizeX : t.sizeY, f.p.plane, f.now?.sound ?? null) });
        }
        if (old) for (const e of old.values()) ambient.remove(e.emitter);
        if (next.size) this.squares.set(key, next); else this.squares.delete(key);
    }
    /** fga.d: the type or any of its forms has a sound. */
    private async hasSound(t: LocType): Promise<boolean> {
        if (!t.transforms) return !!t.sound;
        for (const id of t.transforms) if (id !== -1 && (await this.data.locType(id))?.sound) return true;
        return false;
    }
    removeSquare(sx: number, sy: number) {
        const key = (sx << 8) | sy, list = this.squares.get(key);
        this.revisions.delete(key); this.squares.delete(key);
        if (list) for (const e of list.values()) this.engine.ambient.remove(e.emitter);
    }
    /** Server changes to a tile or zone; applied with the next frame (they come in bursts). */
    changed(x: number, y: number) { this.dirty.add(((x >> 6) << 8) | (y >> 6)); }
    varChanged() { this.varsChanged = true; }

    /** ica.a: forms of multi-state locs and NPCs after variable changes (one pass per frame at most). */
    private async resolveForms() {
        this.resolving = true; this.varsChanged = false;
        try {
            for (const list of [...this.squares.values()]) for (const e of [...list.values()]) if (e.multi) e.emitter.setLoc((await this.data.resolveLoc(e.id))?.sound ?? null);
            for (const e of [...this.npcs.values()]) if (e.multi) e.type = (await this.actors.resolveNpcType(e.id)).type;
        } catch (err) { console.debug('ambient forms skipped', (err as Error).message); }
        this.resolving = false;
    }

    private async loadNpc(e: NpcEmitter, index: number) {
        try {
            const r = await this.actors.resolveNpcType(e.id);
            if (this.disposed || this.npcs.get(index) !== e) return;
            e.type = r.type; e.multi = r.multi;
            if (r.multi || (r.type && npcHasSound(r.type))) e.emitter = this.engine.ambient.addNpc();
        } catch (err) { console.debug('ambient NPC skipped', e.id, (err as Error).message); }
    }
    private dropNpc(index: number, e: NpcEmitter) { if (e.emitter) this.engine.ambient.remove(e.emitter); this.npcs.delete(index); }

    /** qs.a, once per drawn frame. */
    frame(now: number) {
        const to = Math.floor(now / CYCLE_MS), cycles = this.cycle < 0 ? 0 : Math.min(MAX_CYCLES, Math.max(0, to - this.cycle)); this.cycle = to;
        if (this.varsChanged && !this.resolving) void this.resolveForms();
        if (this.dirty.size) {
            for (const sq of this.dirty) if (this.revisions.has(sq)) this.refreshSquare(sq >> 8, sq & 255).catch(err => console.debug('ambient sounds skipped', (err as Error).message)); // else: not loaded yet
            this.dirty.clear();
        }
        const w = this.world, p = this.pose;
        for (const [index, e] of this.npcs) if (w.npcs.get(index)?.id !== e.id) this.dropNpc(index, e);
        for (const n of w.npcs.values()) {
            let e = this.npcs.get(n.index);
            if (!e) { this.npcs.set(n.index, e = { id: n.id, type: null, multi: false, emitter: null }); void this.loadNpc(e, n.index); }
            const a = e.emitter; if (!a) continue;
            if (!this.actors.soundPose(`n${n.index}`, p)) { p.r = n.x * 512 + 256; p.s = n.y * 512 + 256; p.size = 256; p.gait = Gait.Stand; }
            a.setNpc(e.type, p.gait);
            a.x0 = p.r; a.x1 = p.r + p.size; a.y0 = p.s; a.y1 = p.s + p.size; a.plane = n.plane;
        }
        if (!w.x) return;
        if (!this.actors.soundPose('self', p)) { p.r = w.x * 512 + 256; p.s = w.y * 512 + 256; p.size = 256; }
        this.engine.updateAmbient(p.r + p.size, p.s + p.size, w.plane, cycles);
    }
    dispose() { this.disposed = true; this.squares.clear(); this.revisions.clear(); this.npcs.clear(); this.engine.ambient.clear(); }
}
