/** Menu text rules: level colours (rn.a), mouse-over text (eh.a). */
import { defaultEntry, entryText, type MenuEntry } from './model.ts';

/** rn.a(other, own): colour tag for another actor's combat level compared with ours (R51). */
export function levelColour(other: number, own: number): string {
  const d = own - other;
  if (d < -9) return '<col=ff0000>';
  if (d < -6) return '<col=ff3000>';
  if (d < -3) return '<col=ff7000>';
  if (d < 0) return '<col=ffb000>';
  if (d > 9) return '<col=00ff00>';
  if (d > 6) return '<col=40ff00>';
  if (d > 3) return '<col=80ff00>';
  if (d > 0) return '<col=c0ff00>';
  return '<col=ffff00>';
}

/** NPC display name with the combat level suffix (fe.a:41-44). */
export function npcName(name: string, level: number, ownLevel: number): string {
  return level !== 0 ? `${name}${levelColour(level, ownLevel)} (level: ${level})` : name;
}

/** "<default option> <target>[ / N more options]" (eh.a:20-60); `entries` includes Cancel. */
export function hoverText(entries: readonly MenuEntry[]): string | undefined {
  const top = defaultEntry(entries); if (!top) return undefined;
  let text = entryText(top);
  if (entries.length > 2) text += `<col=ffffff> / ${entries.length - 2} more options`;
  return text;
}
