import type { Session } from './game/session.ts';
import type { ScriptCache } from './ui/script.ts';
import { Rs623Ui, FIXED_WIDTH, FIXED_HEIGHT } from './ui/Rs623Ui.ts';

/** In-world view: the original cache-driven game frame (interfaces + CS2) fed by the live session packets.
 *  Created as soon as the login is requested so no packet from the login burst is lost; shown once logged in. */
export class GameView {
  readonly ui: Rs623Ui;
  private readonly hud = document.createElement('pre');
  private readonly off: () => void;
  private readonly offPackets: () => void;
  private readonly onResize = () => this.layout();
  constructor(private readonly stage: HTMLElement, private readonly session: Session, cache: ScriptCache) {
    this.ui = new Rs623Ui(cache, () => undefined, (op, body) => session.send(op, body), {}, {});
    Object.assign(this.ui.canvas.style, { display: 'none', imageRendering: 'auto', transformOrigin: '0 0', zIndex: '2' });
    stage.appendChild(this.ui.canvas);
    this.ui.attachInput(stage);
    Object.assign(this.hud.style, { position: 'absolute', left: '8px', top: '8px', margin: '0', color: '#ff0', font: '12px monospace', zIndex: '3', display: 'none', pointerEvents: 'none' });
    stage.appendChild(this.hud);
    this.offPackets = session.onPacket((op, body) => { void this.ui.packet(op, body); });
    this.off = session.subscribe(() => this.update());
    window.addEventListener('resize', this.onResize);
  }
  show() { this.ui.canvas.style.display = ''; this.hud.style.display = ''; this.layout(); this.update(); }
  /** Fixed 765x503 frame, aspect-fitted and centred. (Resizable mode comes with the interface-size milestone.) */
  private layout() {
    const s = Math.min(this.stage.clientWidth / FIXED_WIDTH, this.stage.clientHeight / FIXED_HEIGHT);
    const c = this.ui.canvas.style;
    c.position = 'absolute'; c.width = `${FIXED_WIDTH * s}px`; c.height = `${FIXED_HEIGHT * s}px`;
    c.left = `${(this.stage.clientWidth - FIXED_WIDTH * s) / 2}px`; c.top = `${(this.stage.clientHeight - FIXED_HEIGHT * s) / 2}px`;
  }
  private update() {
    const w = this.session.world;
    this.hud.textContent = `tile ${w.x},${w.y} plane ${w.plane}`;
  }
  dispose() { this.off(); this.offPackets(); window.removeEventListener('resize', this.onResize); this.hud.remove(); this.ui.dispose(); }
}
