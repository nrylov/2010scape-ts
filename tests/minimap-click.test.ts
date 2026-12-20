import { expect, test } from 'bun:test';
import { clientAngle, minimapClickTile, minimapToScreen, minimapWalkTail } from '../src/ui/minimapClick.ts';

// Independent transcription of client.java:1738-1760 (hu.g = client angle, li.v/li.y = sin/cos * 16384, X = 0).
function original(lx: number, ly: number, w: number, h: number, hug: number, r: number, s: number) {
  const dx = lx - Math.trunc(w / 2), dy = ly - Math.trunc(h / 2), a = hug & 16383;
  const sn = Math.trunc(Math.sin(a * 3.834951969714103e-4) * 16384), cs = Math.trunc(16384 * Math.cos(a * 3.834951969714103e-4));
  const v28 = Math.floor((dy * sn + dx * cs) / 16384), v29 = Math.floor((dy * cs - dx * sn) / 16384);
  return { x: Math.floor(r / 512) + Math.floor(v28 / 4), y: Math.floor(s / 512) - Math.floor(v29 / 4) };
}

test('click tile equals the original formula at many yaws and offsets', () => {
  for (const yaw of [0, 100, 256, 511, 512, 1000, 1024, 1500, 1800, 2047.5]) {
    for (let lx = 0; lx < 150; lx += 7) for (let ly = 0; ly < 150; ly += 11) {
      const r = (3222 << 9) + 256 + lx * 3, s = (3218 << 9) + 256 + ly * 5;
      expect(minimapClickTile({ lx, ly, width: 146, height: 151, yaw, fineX: r, fineY: s })).toEqual(original(lx, ly, 146, 151, clientAngle(yaw), r, s));
    }
  }
});

test('yaw 0: centre pixel is the player tile; north is up', () => {
  const o = { width: 146, height: 151, yaw: 0, fineX: (3222 << 9) + 256, fineY: (3218 << 9) + 256 };
  expect(minimapClickTile({ ...o, lx: 73, ly: 75 })).toEqual({ x: 3222, y: 3218 });
  expect(minimapClickTile({ ...o, lx: 73, ly: 75 - 40 })).toEqual({ x: 3222, y: 3228 });
  expect(minimapClickTile({ ...o, lx: 73 + 40, ly: 75 })).toEqual({ x: 3232, y: 3218 });
});

test('drawn tile centre maps back within the original 2px bias', () => {
  for (const yaw of [0, 300, 700, 1024, 1700]) for (const [tx, ty] of [[3230, 3225], [3215, 3210], [3222, 3240]]) {
    const p = minimapToScreen(yaw, 3222.5, 3218.5, tx + 0.5, ty + 0.5);
    const t = minimapClickTile({ lx: 73 + Math.round(p.x), ly: 75 + Math.round(p.y), width: 146, height: 151, yaw, fineX: 3222.5 * 512, fineY: 3218.5 * 512 });
    expect(Math.abs(t.x - tx)).toBeLessThanOrEqual(1); expect(Math.abs(t.y - ty)).toBeLessThanOrEqual(1);
  }
});

test('flag anchored to its world tile: constant tile, screen position is the dot transform at every yaw', () => {
  const flag = { x: 3230, y: 3225 }, px = 3222.5, py = 3218.5;
  const seen = new Set<string>();
  for (let yaw = 0; yaw < 2048; yaw += 128) {
    const p = minimapToScreen(yaw, px, py, flag.x + 0.5, flag.y + 0.5);
    // radius from the player is invariant under rotation; the angle moves with the yaw
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(Math.hypot(8 * 4, 7 * 4), 1);
    // inverse transform recovers the same world tile every time
    const wx = px + (p.x * Math.cos(-clientAngle(yaw) * 2 * Math.PI / 16384) + -p.y * Math.sin(-clientAngle(yaw) * 2 * Math.PI / 16384)) / 4;
    seen.add(`${Math.floor(wx)}`);
  }
  expect(seen.size).toBe(1);
});

test('walk tail is the original 13 bytes', () => {
  const t = minimapWalkTail(0, (5 << 9) + 256, (6 << 9) + 256);
  expect(t.length).toBe(13);
  expect(t.slice(0, 2)).toEqual([255, 255]);
  expect([t[4], t[7], t[12]]).toEqual([57, 89, 63]);
  expect((t[8] << 8) | t[9]).toBe((5 << 9) + 256);
});
