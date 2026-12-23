/** What plugins may do to the game's interfaces (`ctx.interfaces`): the same actions a click performs, nothing else. See docs/PLUGINS.md. */
import type { Rs623Ui } from '../ui/Rs623Ui.ts';
import type { InterfaceApi, SideTab } from './api.ts';

/** Window event asking the mobile frame to draw the side panel (src/mobile/shell.ts). */
export const SHOW_SIDE_PANEL = 'rs623-show-side-panel';
const FIXED = 548, RESIZABLE = 746, WORLD_MAP = 755;
/** Frame slots that replace the side panel while a modal is open (bank side, shop inventory). The server closes them with the modal. */
const SIDE_SLOTS: readonly number[] = [(FIXED << 16) | 194, (RESIZABLE << 16) | 83];
/** Tutorial Island's instruction box sits in the chat box as a modal but is not the player's to dismiss. */
const PERSISTENT: ReadonlySet<number> = new Set([372]);
/** Button 182:6 of the logout panel: "Exit to Lobby". */
const EXIT_TO_LOBBY = (182 << 16) | 6;
/** The 16 stones in native order (two rows of eight). Fixed stones are 548:126..133 and 96..103, resizable 746:36..51; the tab hosts
 *  they switch are 548:199.. and 746:86.. in the same order (the server's gameframe slots). */
const TABS: readonly SideTab[] = ['Combat Styles', 'Stats', 'Quest List', 'Achievements', 'Inventory', 'Worn Equipment', 'Prayer List', 'Magic Spellbook',
  'Objectives', 'Friends List', 'Ignore List', 'Clan Chat', 'Options', 'Emotes', 'Music Player', 'Notes'];
/** The logout panel (182) opens from the Exit button into its own host. */
const EXIT_HOST = { [FIXED]: 217, [RESIZABLE]: 104 };

export type InterfaceUi = Pick<Rs623Ui, 'runtime' | 'input' | 'menu' | 'out' | 'repaint' | 'isActive'> & { closeModals(): Promise<void> };

export function interfaceControl(ui: InterfaceUi, showSidePanel: () => void = () => {}): InterfaceApi {
  const state = () => ui.runtime.state;
  const sideOverlay = () => SIDE_SLOTS.some(s => state().attachments.has(s));
  const hasClosable = () => {
    if (!ui.isActive) return false;
    if (state().top === WORLD_MAP || sideOverlay()) return true;
    return [...state().attachments].some(([parent, group]) => state().attachmentTypes.get(parent) === 0 && !PERSISTENT.has(group));
  };
  const inGame = () => ui.isActive && (state().top === FIXED || state().top === RESIZABLE || state().top === WORLD_MAP);
  return {
    logout: () => { if (!inGame()) return false; ui.out.ifButton(1, EXIT_TO_LOBBY); return true; },
    requestIdleLimit: minutes => { if (!ui.isActive) return false; ui.out.command(`idletimeout ${Math.round(minutes)}`); return true; },
    menuOpen: () => ui.menu.open,
    closeMenu: () => { if (!ui.menu.open) return; ui.menu.close(); ui.repaint(); },
    hasClosable,
    close: () => {
      if (!hasClosable()) return false;
      ui.out.closeInterface(); // client packet 42, then the modals close locally, exactly as CS2 3103 does for a close button
      void ui.closeModals().then(() => ui.repaint());
      return true;
    },
    openTab: tab => {
      const top = state().top;
      // not while a side overlay still covers the tabs (the server's close is on its way) or without a game frame (world map)
      if ((top !== FIXED && top !== RESIZABLE) || sideOverlay()) return false;
      const widgets = state().all().filter(w => w.childIndex < 0 && w.id >>> 16 === top);
      const i = TABS.indexOf(tab), fixed = top === FIXED;
      const host = (top << 16) | (i < 0 ? EXIT_HOST[top] : (fixed ? 199 : 86) + i);
      const panel = state().attachments.has(host) ? widgets.find(w => w.id === host) : undefined;
      // already showing: a second press on the open tab's stone would close the panel in the resizable frame
      if (!panel || !state().visible(panel)) {
        const id = (top << 16) | (fixed ? (i < 8 ? 126 + i : 96 + i - 8) : 36 + i);
        const stone = widgets.find(w => i < 0 ? w.options[0] === tab : w.id === id);
        if (!stone || !state().visible(stone)) return false;
        ui.input.operate(stone, 1);
      }
      showSidePanel();
      ui.repaint();
      return true;
    },
  };
}
