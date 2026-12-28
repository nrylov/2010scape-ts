/*
 * Ported from 2010scape-client src/interfaces/layout.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import type { WidgetDefinition } from './widget';

export interface WidgetBox { x: number; y: number; width: number; height: number; }
export interface WidgetLayoutState extends WidgetBox { aspectWidth: number; aspectHeight: number; }
const proportional = (raw: number, parent: number) => Math.imul(raw, parent) >> 14;
function dimension(mode: number, raw: number, parent: number, previous: number): number {
  switch (mode) {
    case 0: return raw;
    case 1: return parent - raw;
    case 2: return proportional(raw, parent);
    // Native mode 3 retains the current dimension, while 4 is evaluated after the other axis.
    case 3: case 4: return previous;
    default: throw new Error(`Invalid native widget size mode ${mode}`);
  }
}
function position(mode: number, raw: number, size: number, parent: number): number {
  const center = Math.trunc((parent - size) / 2);
  switch (mode) {
    case 0: return raw;
    case 1: return raw + center;
    case 2: return parent - size - raw;
    case 3: return proportional(raw, parent);
    case 4: return proportional(raw, parent) + center;
    case 5: return parent - size - proportional(raw, parent);
    default: throw new Error(`Invalid native widget position mode ${mode}`);
  }
}
/** One native layout algorithm for desktop and phone viewports. No device-specific interface IDs or action substitutes. */
export function layoutWidget(widget: WidgetDefinition, parentWidth: number, parentHeight: number, previous?: WidgetLayoutState): WidgetLayoutState {
  // Scripts may leave a closed panel with a negative scroll size (the quest list 190:18 does). The original client just does the
  // arithmetic; throwing here failed every later layout pass and froze the whole interface.
  if (!Number.isInteger(parentWidth) || Math.abs(parentWidth) > 65535 || !Number.isInteger(parentHeight) || Math.abs(parentHeight) > 65535) throw new Error('Invalid parent dimensions');
  const aspectWidth = previous?.aspectWidth ?? 1, aspectHeight = previous?.aspectHeight ?? 1;
  if (!Number.isInteger(aspectWidth) || !Number.isInteger(aspectHeight) || aspectWidth <= 0 || aspectHeight <= 0) throw new Error('Invalid widget aspect ratio');
  let width = dimension(widget.widthMode, widget.rawWidth, parentWidth, previous?.width ?? 0);
  let height = dimension(widget.heightMode, widget.rawHeight, parentHeight, previous?.height ?? 0);
  if (widget.widthMode === 4) width = Math.trunc(Math.imul(height, aspectWidth) / aspectHeight);
  if (widget.heightMode === 4) height = Math.trunc(Math.imul(width, aspectHeight) / aspectWidth);
  return { x: position(widget.xMode, widget.rawX, width, parentWidth), y: position(widget.yMode, widget.rawY, height, parentHeight), width, height, aspectWidth, aspectHeight };
}
