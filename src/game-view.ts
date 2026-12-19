import type { Session } from './game/session.ts';
import type { ScriptCache } from './ui/script.ts';

/** In-world view. Placeholder HUD until the scene renderer and the native game frame are integrated. */
export class GameView {
  private readonly hud = document.createElement('pre');
  private readonly off: () => void;
  constructor(private readonly stage: HTMLElement, private readonly session: Session, _cache: ScriptCache) {
    Object.assign(this.hud.style, { position: 'absolute', left: '8px', top: '8px', margin: '0', color: '#ff0', font: '12px monospace', zIndex: '3' });
    stage.appendChild(this.hud);
    this.off = session.subscribe(() => this.update());
    this.update();
  }
  private update() {
    const w = this.session.world;
    this.hud.textContent = `623 world login ok\nplayer index ${w.index}  rights ${w.rights}  members ${w.members}\ntile ${w.x},${w.y} plane ${w.plane}`;
  }
  dispose() { this.off(); this.hud.remove(); }
}
