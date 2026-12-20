/** Standalone renderer harness page (render.html): connects to the relay, loads a region and exposes window.__scene. */
import { CacheConnection } from '../net/js5.ts';
import { CacheRepository } from '../cache/repository.ts';
import { SceneRenderer, type Quality } from './index.ts';
import { MaterialTable } from '../scene/materials.ts';

const status = document.getElementById('status')!;
const canvas = document.getElementById('c') as HTMLCanvasElement;
const params = new URLSearchParams(location.search);

async function boot() {
  const config = await (await fetch('/config.json')).json();
  const keyList: { name: string; key: number[] }[] = await (await fetch('/__dev/623keys.json')).json();
  const keys = new Map<number, number[]>();
  for (const k of keyList) { const m = /^l(\d+)_(\d+)$/.exec(k.name); if (m) keys.set((Number(m[1]) << 8) | Number(m[2]), k.key); }
  const conn = new CacheConnection(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/socket`);
  const repo = new CacheRepository({ request: (a, g) => conn.request(a, g) }, config.js5);
  status.textContent = 'verifying cache…';
  await repo.initialise();
  const cache = { table: (a: number) => repo.table(a), files: (a: number, g: number, k?: readonly number[]) => repo.files(a, g, k), remote: () => repo.remote() };
  let materials: MaterialTable | undefined;
  try { materials = MaterialTable.decode((await repo.files(26, 0)).get(0)!); } catch (e) { console.warn('materials', e); }
  const quality = (params.get('quality') ?? 'high') as Quality;
  const dpr = Math.min(window.devicePixelRatio || 1, Number(params.get('dpr') ?? 2));
  const renderer = new SceneRenderer(canvas, cache, { quality, keys, materials });
  renderer.resize(window.innerWidth, window.innerHeight, dpr);
  window.addEventListener('resize', () => renderer.resize(window.innerWidth, window.innerHeight, dpr));
  (window as any).__scene = renderer;
  const rx = Number(params.get('rx') ?? 50), ry = Number(params.get('ry') ?? 50);
  status.textContent = 'loading region…';
  const t0 = performance.now();
  await renderer.loadRegion(rx, ry, { radius: Number(params.get('radius') ?? 1), onProgress: (d, t) => (status.textContent = `loading region ${d}/${t}…`) });
  (window as any).__loadMs = performance.now() - t0;
  renderer.setCamera({ x: Number(params.get('x') ?? 3222.5), y: Number(params.get('y') ?? 3218.5), yaw: Number(params.get('yaw') ?? 0.6), pitch: Number(params.get('pitch') ?? 0.75), distance: Number(params.get('dist') ?? 1300) });
  // simple controls: drag = rotate, wheel = zoom, WASD/arrows = move
  let drag: { x: number; y: number } | undefined;
  canvas.addEventListener('pointerdown', e => (drag = { x: e.clientX, y: e.clientY }));
  window.addEventListener('pointerup', () => (drag = undefined));
  window.addEventListener('pointermove', e => { if (!drag) return; const c = renderer.getCamera(); renderer.setCamera({ yaw: c.yaw - (e.clientX - drag.x) * 0.006, pitch: c.pitch + (e.clientY - drag.y) * 0.004 }); drag = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('wheel', e => { e.preventDefault(); renderer.setCamera({ distance: renderer.getCamera().distance * (1 + Math.sign(e.deltaY) * 0.1) }); }, { passive: false });
  const keysDown = new Set<string>();
  window.addEventListener('keydown', e => keysDown.add(e.key)); window.addEventListener('keyup', e => keysDown.delete(e.key));
  renderer.onFrame = dt => {
    const c = renderer.getCamera(), s = dt * 0.006;
    let dx = 0, dy = 0;
    if (keysDown.has('w') || keysDown.has('ArrowUp')) dy += 1; if (keysDown.has('s') || keysDown.has('ArrowDown')) dy -= 1;
    if (keysDown.has('d') || keysDown.has('ArrowRight')) dx += 1; if (keysDown.has('a') || keysDown.has('ArrowLeft')) dx -= 1;
    if (keysDown.has('q')) renderer.setCamera({ yaw: c.yaw - dt * 0.002 }); if (keysDown.has('e')) renderer.setCamera({ yaw: c.yaw + dt * 0.002 });
    if (dx || dy) renderer.setCamera({ x: c.x + (Math.sin(c.yaw) * dy + Math.cos(c.yaw) * dx) * s, y: c.y + (Math.cos(c.yaw) * dy - Math.sin(c.yaw) * dx) * s });
  };
  if (params.has('actors')) {
    // demo actors: a player standing at the fountain path and Hans / a cook walking along it (positions advance once per 600 ms tick)
    const bytes = [0, 255, 255, 255, 0]; // flags (male), title, skull, prayer icon, hidden
    const slots: Record<number, number> = { 8: 0, 11: 10, 4: 18, 6: 26, 9: 33, 7: 36, 10: 42 }; // identity-kit ids per appearance slot
    for (let slot = 0; slot < 12; slot++) { if (slot in slots) bytes.push((0x100 + slots[slot]) >> 8, (0x100 + slots[slot]) & 255); else bytes.push(0); }
    bytes.push(3, 5, 8, 4, 0, 1426 >> 8, 1426 & 255);
    const appearance = new Uint8Array([...bytes, 0x58, 0x00]);
    const t0 = performance.now();
    renderer.setActorProvider(() => {
      const tick = Math.floor((performance.now() - t0) / 600);
      const walk = (n: number, lo: number) => { const p = tick % (n * 2); return lo + (p < n ? p : n * 2 - p); };
      return [
        { id: 'p1', kind: 'player', x: 3222, y: 3218, appearance, faceDirection: 1024 },
        { id: 'n1', kind: 'npc', npcId: 0, x: walk(6, 3218), y: 3221 },
        { id: 'n2', kind: 'npc', npcId: 278, x: 3226, y: walk(5, 3215) },
      ];
    });
  }
  status.textContent = 'ready';
  (window as any).__ready = true;
  if (!params.has('still')) renderer.start(); else renderer.render();
}
boot().catch(e => { status.textContent = 'error: ' + (e as Error).message; console.error(e); (window as any).__bootError = String(e?.stack ?? e); });
