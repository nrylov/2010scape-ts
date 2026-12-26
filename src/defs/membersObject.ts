/**
 * Client `qk`: on a free-to-play world (login block members flag, sea.h) a members' item (opcode 16) is shown as "Members object" with only
 * Take and Drop, cannot be searched for on the exchange, has no team, and keeps only the params whose definition says so (opcode 4, fq.c).
 */
export interface MembersFields {
  name: string; members: boolean; exchangeable: boolean; team: number;
  options: (string | null)[]; groundOptions: (string | null)[];
}
export const hiddenItem = (item: { members: boolean }, membersWorld: boolean) => item.members && !membersWorld;
export function forWorld<T extends MembersFields>(item: T, membersWorld: boolean): T {
  if (!hiddenItem(item, membersWorld)) return item;
  return { ...item, name: 'Members object', exchangeable: false, team: 0, options: [null, null, null, null, 'Drop'], groundOptions: [null, null, 'Take', null, null] };
}
