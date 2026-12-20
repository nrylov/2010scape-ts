/** Test helper: player appearance blocks in the server's wire format. */
/** Appearance block as the server writes it (Player.appearance): flags, title, skull, prayer, hidden, 12 slots, 5 colours, BAS. */
export function appearanceBlock(slots: (number | null)[], renderAnim: number, female = false): Uint8Array {
  const out: number[] = [female ? 1 : 0, 255, 255, 255, 0];
  for (let i = 0; i < 12; i++) { const v = slots[i]; if (v == null) out.push(0); else out.push(v >> 8, v & 255); }
  out.push(0, 0, 0, 0, 0, renderAnim >> 8, renderAnim & 255);
  return Uint8Array.from(out);
}
