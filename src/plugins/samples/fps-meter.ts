import type { Plugin } from '../api.ts';
import { fpsMeter, type FpsMeter } from '../../ui/fpsMeter.ts';

/** Frame-rate / dropped-frame overlay. Enabling the plugin shows the meter, disabling hides it (Ctrl+Shift+F toggles the same state). */
export class FpsMeterPlugin implements Plugin {
  readonly id = 'fps-meter';
  readonly name = 'FPS meter';
  readonly description = 'Shows fps, frame time and dropped frames (also toggled with Ctrl+Shift+F, or ?fps=1).';
  readonly version = '1.0.0';
  readonly tags = ['debug'];
  constructor(private readonly meter: FpsMeter = fpsMeter) {}
  start() { if (!this.meter.on) this.meter.set(true); }
  stop() { if (this.meter.on) this.meter.set(false); }
}
