/**
 * ActorSystem animation/appearance state with real 623 cache data and a stub GL context: a server animation plays once and returns
 * to the render set; anim -1 stops it; an appearance change rebuilds the model in place (facing, position and entry kept, old model
 * drawn until the new one is ready) and applies the new weapon's render set; emotes hide the held weapon (seq op 6/7) while playing.
 * Needs the scratch 623 server's JS5 port (tests/audio-cache.ts); skips when unreachable.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { ActorSystem, type ActorInput } from '../src/render/actors/index.ts';
import { openCache } from './audio-cache.ts';
import { appearanceBlock } from './appearance-helpers.ts';

const cache = await openCache();
const cached = cache ? test : test.skip;
afterAll(() => cache?.close());

const gl = new Proxy({}, { get: (_, k) => (typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 0 : () => ({})) }) as unknown as WebGL2RenderingContext;
const scene = { groundHeight: () => 0, varbitValue: () => 0, varpValue: () => 0 } as any;
const textures = { prepare: async () => {}, remap: () => {} } as any;
const TORSO = 0x100 + 18;
const bronze = appearanceBlock([null, null, null, 0x8000 + 315, TORSO, null, null, null, null, null, null, null], 1381);
const korasi = appearanceBlock([null, null, null, 0x8000 + 5010, TORSO, null, null, null, null, null, null, null], 1582);
const until = async (f: () => boolean, ms = 60_000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await Bun.sleep(20); } };

function system() {
  const s = new ActorSystem(gl, cache as any, scene, textures);
  const entry = () => (s as any).entries.get('self');
  let anim: ActorInput['animation'] = null, appearance = korasi, now = 0;
  const input = (): ActorInput => ({ id: 'self', kind: 'player', x: 3200, y: 3200, appearance, animation: anim, faceDirection: 512 });
  return {
    s, entry,
    set(a: Partial<{ anim: ActorInput['animation']; appearance: Uint8Array }>) { if ('anim' in a) anim = a.anim!; if (a.appearance) appearance = a.appearance; s.setActors([input()], now); },
    tick(ms: number) { for (let t = 0; t < ms; t += 20) { now += 20; s.setActors([input()], now); s.update(now); } },
  };
}

describe('actor animation state', () => {
  cached('Korasi: visible with BAS 1582; special 14788 plays once then returns to the Korasi stand', async () => {
    const t = system(); t.set({});
    await until(() => t.entry().ready || t.entry().failed);
    expect(t.entry().failed).toBe(false);
    expect(t.entry().models).toMatchObject({ idle: 12021, walk: 12024, run: 12023 });
    t.tick(100); expect(t.entry().seqKey).toBe('12021:l');
    t.set({ anim: { id: 14788, version: 1 } }); await until(() => !!t.entry().action?.seq);
    t.tick(100); expect(t.entry().seqKey).toBe('14788:1');
    t.tick(73 * 20); // 14788 lasts 73 client cycles
    expect(t.entry().seqKey).toBe('12021:l');
    t.tick(2000); expect(t.entry().seqKey).toBe('12021:l');
  }, 120_000);

  cached('anim -1 (65535) stops the playing sequence', async () => {
    const t = system(); t.set({}); await until(() => t.entry().ready);
    t.set({ anim: { id: 14788, version: 1 } }); await until(() => !!t.entry().action?.seq);
    t.tick(100); expect(t.entry().seqKey).toBe('14788:1');
    t.set({ anim: { id: 0xffff, version: 2 } }); t.tick(40);
    expect(t.entry().seqKey).toBe('12021:l');
  }, 120_000);

  cached('appearance change keeps the entry, facing and old model until the new one is ready, then applies the new render set', async () => {
    const t = system(); t.set({}); await until(() => t.entry().ready);
    t.tick(400);
    const e = t.entry(), yaw = e.yaw, gpu = e.gpu;
    expect(yaw).not.toBe(0);
    t.set({ anim: { id: 14788, version: 1 } }); await until(() => !!t.entry().action?.seq); t.tick(200);
    t.set({ appearance: bronze });
    expect(t.entry()).toBe(e); // not destroyed / recreated
    expect(e.gpu).toBe(gpu); // still drawn while the new model loads
    expect(e.ready).toBe(true);
    await until(() => e.models.idle === 813);
    expect(e.models).toMatchObject({ idle: 813, walk: 1205, run: 824 });
    expect(e.yaw).toBe(yaw);
    t.tick(73 * 20); // the special finishes once and is not replayed by the appearance change
    expect(e.seqKey).toBe('813:l');
    t.tick(3000); expect(e.seqKey).toBe('813:l');
  }, 120_000);

  cached('emote (bow 858) hides the held weapon while playing and restores it afterwards', async () => {
    const t = system(); t.set({ appearance: bronze }); await until(() => t.entry().ready);
    const e = t.entry(), base = e.baseGpu, faces = base.vertexCount;
    t.set({ anim: { id: 858, version: 1 } }); await until(() => !!e.action?.seq);
    t.tick(40); await until(() => e.variants.get('65535,65535')); t.tick(40);
    expect(e.seqKey).toBe('858:1');
    expect(e.gpu).not.toBe(base);
    expect(e.gpu.vertexCount).toBeLessThan(faces); // the sword's faces are gone
    t.tick(5000);
    expect(e.seqKey).toBe('813:l');
    expect(e.gpu).toBe(base);
  }, 120_000);
});
