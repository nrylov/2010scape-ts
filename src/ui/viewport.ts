/*
 * Ported from 2010scape-client src/interfaces/viewport.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import type { ScriptStacks } from './vm';
import { InterfaceState } from './state';
const short = (value: number) => value << 16 >> 16;
const div = (a:number,b:number) => { if (!b) throw new Error('Native viewport division by zero'); return Math.trunc(a / b) | 0; };
export interface ViewportProjection { x:number; y:number; width:number; height:number; scale:number; }
/** Native 623 camera/viewport parameters. Layout and rendering consume the same fitted rectangle. */
export class ViewportCommands {
  fovLow = 256; fovHigh = 205;
  zoomLow = 256; zoomHigh = 320;
  minimumFov = 1; maximumFov = 32767;
  minimumAspect = 1; maximumAspect = 32767;
  constructor(private readonly state: InterfaceState) {}
  fit(width:number,height:number): ViewportProjection {
    width = Math.max(1,width); height = Math.max(1,height);
    let x = 0,y = 0;
    const delta = Math.min(100,Math.max(0,height - 334));
    let fov = div(Math.imul(delta,this.fovHigh - this.fovLow),100) + this.fovLow;
    fov = Math.max(this.minimumFov,Math.min(this.maximumFov,fov));
    const ratio = div(Math.imul(512,Math.imul(height,fov)),Math.imul(width,334));
    if (ratio < this.minimumAspect) {
      fov = div(Math.imul(334,Math.imul(this.minimumAspect,width)),Math.imul(512,height));
      if (fov > this.maximumFov) {
        fov = this.maximumFov;
        const fitted = div(Math.imul(512,Math.imul(fov,height)),Math.imul(this.minimumAspect,334));
        x = div(width - fitted,2); width -= 2 * x;
      }
    } else if (ratio > this.maximumAspect) {
      fov = div(Math.imul(334,Math.imul(this.maximumAspect,width)),Math.imul(512,height));
      if (fov < this.minimumFov) {
        fov = this.minimumFov;
        const fitted = div(Math.imul(this.maximumAspect,Math.imul(width,334)),Math.imul(512,fov));
        y = div(height - fitted,2); height -= 2 * y;
      }
    }
    return {x,y,width:short(width),height:short(height),scale:div(Math.imul(fov,height),334)};
  }
  execute(opcode:number,_:boolean,stack:ScriptStacks): boolean {
    switch (opcode) {
      case 6200: {
        const high = short(stack.popInt()), low = short(stack.popInt());
        this.fovLow = low > 0 ? low : 256; this.fovHigh = high > 0 ? high : 205; return true;
      }
      case 6201: {
        const high = short(stack.popInt()), low = short(stack.popInt());
        this.zoomLow = low > 0 ? low : 256; this.zoomHigh = high > 0 ? high : 320; return true;
      }
      case 6202: {
        const maximumAspect = short(stack.popInt()), minimumAspect = short(stack.popInt()), maximumFov = short(stack.popInt()), minimumFov = short(stack.popInt());
        this.minimumFov = minimumFov > 0 ? minimumFov : 1;
        this.maximumFov = maximumFov > 0 ? Math.max(this.minimumFov,maximumFov) : 32767;
        this.minimumAspect = minimumAspect > 0 ? minimumAspect : 1;
        this.maximumAspect = maximumAspect > 0 ? Math.max(this.minimumAspect,maximumAspect) : 32767;
        return true;
      }
      case 6203: {
        this.state.flushLayout();
        const viewport = this.state.all().find(widget => widget.id >>> 16 === this.state.top && widget.contentType === 1337);
        if (!viewport) throw new Error('Native scene viewport has not loaded');
        const fit = this.fit(viewport.layout.width,viewport.layout.height); stack.pushInt(fit.width); stack.pushInt(fit.height); return true;
      }
      case 6204: stack.pushInt(this.zoomLow); stack.pushInt(this.zoomHigh); return true;
      case 6205: stack.pushInt(this.fovLow); stack.pushInt(this.fovHigh); return true;
      default: return false;
    }
  }
}
