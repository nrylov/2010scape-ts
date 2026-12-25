/** Hotkey glyphs drawn in TS (no Jagex art): simple strokes in the 623 stone palette, rendered into a canvas at device resolution.
 *  An overlay asset pack (docs/MOBILE-PLAN.md section 9) may replace them later. */
export type Glyph = 'keyboard' | 'chat' | 'panel' | 'drag' | 'plugins' | 'more' | 'collapse' | 'expand' | 'fullscreen' | 'settings' | 'logout' | 'world-switch'
  | 'run' | 'tapdrop' | 'npc' | 'ground-edit' | 'tiles' | 'ground-items' | 'special' | 'quickprayer' | 'up' | 'down';
export const STONE_BG = '#3e3529', STONE_EDGE = '#1c150c', STONE_HI = '#5a4a36', GOLD = '#ff981f', PARCH = '#e8d9b0';

export function drawGlyph(c: CanvasRenderingContext2D, g: Glyph, size: number, on = false) {
  const s = size;
  c.clearRect(0, 0, s, s);
  c.lineWidth = Math.max(1.5, s / 18); c.strokeStyle = on ? GOLD : PARCH; c.fillStyle = on ? GOLD : PARCH; c.lineCap = 'round'; c.lineJoin = 'round';
  const u = s / 24; // drawn on a 24-unit grid
  const P = (x: number, y: number) => [x * u, y * u] as const;
  c.beginPath();
  switch (g) {
    case 'keyboard': {
      c.strokeRect(...P(3, 7), 18 * u, 11 * u);
      for (let r = 0; r < 2; r++) for (let k = 0; k < 5; k++) c.fillRect(...P(5 + k * 3.1, 9 + r * 3), 1.8 * u, 1.8 * u);
      c.fillRect(...P(8, 15), 8 * u, 1.6 * u); break;
    }
    case 'chat': {
      c.moveTo(...P(4, 6)); c.lineTo(...P(20, 6)); c.lineTo(...P(20, 16)); c.lineTo(...P(11, 16)); c.lineTo(...P(6, 20)); c.lineTo(...P(7, 16)); c.lineTo(...P(4, 16)); c.closePath(); c.stroke();
      c.beginPath(); c.moveTo(...P(7, 10)); c.lineTo(...P(17, 10)); c.moveTo(...P(7, 13)); c.lineTo(...P(14, 13)); c.stroke(); break;
    }
    case 'panel': {
      c.arc(10 * u, 10 * u, 6 * u, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(...P(14.5, 14.5)); c.lineTo(...P(20, 20)); c.stroke();
      c.beginPath(); c.moveTo(...P(7, 10)); c.lineTo(...P(13, 10)); c.moveTo(...P(10, 7)); c.lineTo(...P(10, 13)); c.stroke(); break;
    }
    case 'drag': {
      const arrow = (x1: number, y1: number, x2: number, y2: number) => { c.moveTo(...P(x1, y1)); c.lineTo(...P(x2, y2)); };
      arrow(12, 3, 12, 21); arrow(3, 12, 21, 12); c.stroke();
      c.beginPath();
      for (const [x, y, dx, dy] of [[12, 3, 1, 1], [12, 21, 1, -1], [3, 12, 1, 1], [21, 12, -1, 1]] as const) {
        if (x === 12) { c.moveTo(...P(x - 3, y + 3 * dy)); c.lineTo(...P(x, y)); c.lineTo(...P(x + 3, y + 3 * dy)); }
        else { c.moveTo(...P(x + 3 * dx, y - 3)); c.lineTo(...P(x, y)); c.lineTo(...P(x + 3 * dx, y + 3)); }
      }
      c.stroke(); break;
    }
    case 'plugins': {
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; c.moveTo(12 * u + Math.cos(a) * 6 * u, 12 * u + Math.sin(a) * 6 * u); c.lineTo(12 * u + Math.cos(a) * 9 * u, 12 * u + Math.sin(a) * 9 * u); }
      c.stroke(); c.beginPath(); c.arc(12 * u, 12 * u, 6 * u, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(12 * u, 12 * u, 2.5 * u, 0, Math.PI * 2); c.stroke(); break;
    }
    case 'fullscreen': {
      for (const [x, y, dx, dy] of [[4, 4, 1, 1], [20, 4, -1, 1], [4, 20, 1, -1], [20, 20, -1, -1]] as const) { c.moveTo(...P(x + 6 * dx, y)); c.lineTo(...P(x, y)); c.lineTo(...P(x, y + 6 * dy)); }
      c.stroke(); break;
    }
    case 'settings': {
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; c.moveTo(12 * u + Math.cos(a) * 6.5 * u, 12 * u + Math.sin(a) * 6.5 * u); c.lineTo(12 * u + Math.cos(a) * 9 * u, 12 * u + Math.sin(a) * 9 * u); }
      c.stroke(); c.beginPath(); c.arc(12 * u, 12 * u, 6 * u, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(12 * u, 12 * u, 2.5 * u, 0, Math.PI * 2); c.stroke(); break;
    }
    case 'logout': {
      c.moveTo(...P(10, 4)); c.lineTo(...P(4, 4)); c.lineTo(...P(4, 20)); c.lineTo(...P(10, 20)); c.moveTo(...P(9, 12)); c.lineTo(...P(20, 12)); c.moveTo(...P(16, 8)); c.lineTo(...P(20, 12)); c.lineTo(...P(16, 16)); c.stroke(); break;
    }
    case 'world-switch': {
      c.arc(12 * u, 12 * u, 8 * u, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.ellipse(12 * u, 12 * u, 3.5 * u, 8 * u, 0, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.moveTo(...P(4, 12)); c.lineTo(...P(20, 12)); c.stroke(); break;
    }
    case 'more': { for (const x of [6, 12, 18]) { c.beginPath(); c.arc(x * u, 12 * u, 2 * u, 0, Math.PI * 2); c.fill(); } break; }
    case 'run': { c.moveTo(...P(8, 3)); c.lineTo(...P(14, 3)); c.lineTo(...P(14, 13)); c.lineTo(...P(20, 16)); c.lineTo(...P(20, 20)); c.lineTo(...P(7, 20)); c.lineTo(...P(9, 12)); c.closePath(); c.stroke(); break; }
    case 'tapdrop': { c.moveTo(...P(7, 3)); c.lineTo(...P(7, 14)); c.moveTo(...P(3, 10)); c.lineTo(...P(7, 15)); c.lineTo(...P(11, 10)); c.stroke(); c.beginPath(); c.arc(16 * u, 16 * u, 5 * u, 0, Math.PI * 2); c.stroke(); break; }
    case 'npc': { c.moveTo(...P(12, 2)); c.lineTo(...P(16, 8)); c.lineTo(...P(8, 8)); c.closePath(); c.stroke(); c.beginPath(); c.arc(12 * u, 11 * u, 3 * u, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.moveTo(...P(6, 21)); c.lineTo(...P(8, 15)); c.lineTo(...P(16, 15)); c.lineTo(...P(18, 21)); c.stroke(); break; }
    case 'ground-edit': case 'ground-items': {
      c.moveTo(...P(6, 18)); c.lineTo(...P(18, 9)); c.stroke(); for (const [x, y] of [[5, 16], [7, 20], [17, 7], [19, 11]]) { c.beginPath(); c.arc(x * u, y * u, 2 * u, 0, Math.PI * 2); c.stroke(); }
      if (g === 'ground-edit') { c.beginPath(); c.moveTo(...P(4, 6)); c.lineTo(...P(10, 6)); c.moveTo(...P(7, 3)); c.lineTo(...P(7, 9)); c.stroke(); } break;
    }
    case 'tiles': { c.moveTo(...P(12, 10)); c.lineTo(...P(21, 15)); c.lineTo(...P(12, 20)); c.lineTo(...P(3, 15)); c.closePath(); for (const x of [8, 12, 16]) { c.moveTo(...P(x, 4)); c.lineTo(...P(x, 8)); } c.stroke(); break; }
    case 'special': { c.moveTo(...P(4, 4)); c.lineTo(...P(20, 20)); c.moveTo(...P(20, 4)); c.lineTo(...P(4, 20)); c.moveTo(...P(14, 20)); c.lineTo(...P(20, 14)); c.moveTo(...P(4, 14)); c.lineTo(...P(10, 20)); c.stroke(); break; }
    case 'quickprayer': { for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; c.moveTo(12 * u, 12 * u); c.lineTo(12 * u + Math.cos(a) * 9 * u, 12 * u + Math.sin(a) * 9 * u); } c.stroke(); c.beginPath(); c.arc(12 * u, 12 * u, 3 * u, 0, Math.PI * 2); c.fill(); break; }
    case 'up': case 'down': { const d = g === 'up' ? -1 : 1; c.moveTo(...P(5, 12 - 4 * d)); c.lineTo(...P(12, 12 + 4 * d)); c.lineTo(...P(19, 12 - 4 * d)); c.closePath(); c.fill(); break; }
    case 'collapse': case 'expand': {
      const d = g === 'collapse' ? 1 : -1;
      c.moveTo(...P(12 - 3 * d, 5)); c.lineTo(...P(12 + 3 * d, 12)); c.lineTo(...P(12 - 3 * d, 19)); c.stroke(); break;
    }
  }
}
