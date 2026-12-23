/*
 * Ported from 2010scape-client src/interfaces/widget-commands.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import type { ItemDefinition } from './items';
import type { ScriptStacks } from './vm';
import { InterfaceState, type WidgetInstance } from './state';
import type { WidgetHook } from './widget';

const SETTERS = new Set([1000,1001,1003,1004,1005,1100,1101,1102,1103,1104,1105,1106,1107,1108,1109,1110,1111,1112,1113,1114,1115,1116,1117,1118,1119,1120,1122,1123,1124,1125,1126,
  1200,1201,1202,1203,1204,1205,1208,1209,1212,1213,1300,1301,1302,1303,1304,1305,1306,1307,1308,1309,1310,1311,1312,1313,1314,1499]);
const LISTENERS = new Set([1400,1401,1402,1403,1404,1405,1406,1407,1408,1409,1410,1411,1412,1414,1415,1416,1417,1418,1419,1420,1421,1422,1423,1424,1425,1426,1427,1428,1429,1430]);
const GETTERS = new Set([1500,1501,1502,1503,1504,1505,1600,1601,1602,1603,1604,1605,1606,1607,1608,1609,1610,1611,1612,1614,1700,1701,1702,1800,1801,1802]);
export interface WidgetCommandServices {
  item?(id: number): Promise<ItemDefinition>;
  resizeEvent?(widget: WidgetInstance): void;
  settings?(widget: WidgetInstance): number;
}

/** Native 623 component commands. Every accepted command changes or observes real widget state. */
export class WidgetCommands {
  constructor(readonly state: InterfaceState, private readonly services: WidgetCommandServices = {}) {}
  async execute(opcode: number, secondary: boolean, stack: ScriptStacks): Promise<boolean> {
    const pop = () => stack.popInt(), push = (value: number) => stack.pushInt(value);
    const args = (count: number) => { const values = Array<number>(count); for (let i = count - 1; i >= 0; i--) values[i] = pop(); return values; };
    const text = () => { const value = stack.popString(); if (value === null) throw new Error('Null widget text'); return value; };
    if (opcode === 5424) { this.state.graphicsSprites = args(11); this.state.graphicsRevision++; return true; }
    // ot.java 202 / 203: draw a component after / before the other components of its interface
    if (opcode === 202 || opcode === 203) { this.state.restack(await this.state.require(pop()), opcode === 202); return true; }
    if (opcode === 100) {
      const [id, type, child] = args(3), parent = await this.state.require(id);
      this.state.select(this.state.create(parent, type, child), secondary); this.state.relayout(); return true;
    }
    if (opcode === 101) { this.state.remove(this.state.active(secondary)); return true; }
    if (opcode === 102) { this.state.clearChildren(await this.state.require(pop())); return true; }
    if (opcode === 200 || opcode === 201) {
      const [id, child] = opcode === 200 ? args(2) : [pop(), -1];
      const widget = await this.state.find(id, child);
      if (widget && (opcode === 201 || child !== -1)) { this.state.select(widget, secondary); push(1); } else push(0);
      return true;
    }
    if (opcode === 2702) { push(this.state.attachments.has(pop()) ? 1 : 0); return true; }
    if (opcode === 2704 || opcode === 2705) { const [parent, group] = args(2); push(this.state.attachments.get(parent) === group ? 1 : 0); return true; }
    if (opcode === 2703) { const owner = await this.state.require(pop()), gap = owner.children.findIndex(child => !child); push(gap === -1 ? owner.children.length : gap); return true; }
    if (opcode === 1927 || opcode === 2927) {
      const widget = opcode === 2927 ? await this.state.require(pop()) : this.state.active(secondary);
      if (widget.listeners.get(1427)) {
        if (!this.services.resizeEvent) throw new Error('Native resize event scheduler is not connected');
        this.services.resizeEvent(widget);
      }
      return true;
    }
    // ot.java 3108 (x, y, component) / 3109 (x, y; active widget): pick the component up at that offset (ae.a)
    if (opcode === 3108 || opcode === 3109) {
      const id = opcode === 3108 ? pop() : -1, [x, y] = args(2);
      this.state.dragPickup = { widget: id === -1 && opcode === 3109 ? this.state.active(secondary) : await this.state.require(id), x, y };
      return true;
    }
    const original = opcode;
    let explicit = false;
    if (opcode >= 2000 && opcode < 2500) { opcode -= 1000; explicit = true; }
    else if (opcode >= 2500 && opcode <= 2505 || opcode >= 2600 && opcode <= 2612 || opcode >= 2700 && opcode <= 2701 || opcode >= 2800 && opcode <= 2802) { opcode -= 1000; explicit = true; }
    // Native explicit 2613/2614 differ from implicit 1613/1614.
    else if (opcode === 2613 || opcode === 2614) explicit = true;
    if (!SETTERS.has(opcode) && !LISTENERS.has(opcode) && !GETTERS.has(opcode) && original !== 2613 && original !== 2614) return false;
    const widget = explicit ? await this.state.require(pop()) : this.state.active(secondary);
    if (original === 2613) { push(widget.spriteAngle); return true; }
    if (original === 2614) { push(widget.modelType === 1 ? widget.model : -1); return true; }
    if (LISTENERS.has(opcode)) {
      let signature = text(), triggers: number[] | null = null;
      if (signature.endsWith('Y')) {
        signature = signature.slice(0, -1); const count = pop();
        if (count < 0 || count > 1000) throw new Error('Invalid widget trigger count');
        triggers = count ? args(count) : null;
      }
      if (signature.length > 1000) throw new Error('Invalid widget listener signature');
      const values: (number | string)[] = Array(signature.length + 1);
      for (let i = signature.length - 1; i >= 0; i--) values[i + 1] = signature[i] === 's' ? (stack.popString() ?? '') /* hook string arguments may be null in the original (missing server script args) */ : pop();
      values[0] = pop();
      const hook: WidgetHook | null = values[0] === -1 ? null : values;
      widget.listeners.set(opcode, hook);
      if ([1407,1414,1415,1428,1429].includes(opcode)) widget.listenerTriggers.set(opcode, triggers);
      this.state.changed(widget); return true;
    }
    if (GETTERS.has(opcode)) {
      if (opcode >= 1500 && opcode <= 1503) this.state.layoutChain(widget); else this.state.flushLayout();
      switch (opcode) {
        case 1500: push(widget.layout.x); break; case 1501: push(widget.layout.y); break;
        case 1502: push(widget.layout.width); break; case 1503: push(widget.layout.height); break;
        case 1504: push(widget.hidden ? 1 : 0); break; case 1505: push(widget.parent); break;
        case 1600: push(widget.scrollX); break; case 1601: push(widget.scrollY); break;
        case 1602: stack.pushString(widget.text); break; case 1603: push(widget.scrollWidth); break; case 1604: push(widget.scrollHeight); break;
        case 1605: push(widget.modelZoom); break; case 1606: push(widget.modelAngleX); break; case 1607: push(widget.modelAngleZ); break; case 1608: push(widget.modelAngleY); break;
        case 1609: push(widget.transparency); break; case 1610: push(widget.projectionOffsetX); break; case 1611: push(widget.projectionOffsetY); break;
        case 1612: push(widget.sprite); break; case 1614: push(widget.spriteAngle); break;
        case 1700: push(widget.itemId); break; case 1701: push(widget.itemId === -1 ? 0 : widget.itemCount); break; case 1702: push(widget.childIndex); break;
        case 1800: push((this.services.settings?.(widget) ?? widget.settings) >>> 11 & 127); break;
        case 1801: stack.pushString(widget.options[pop() - 1] ?? ''); break;
        case 1802: stack.pushString(widget.opBase ?? ''); break;
      }
      return true;
    }
    let layout = false;
    switch (opcode) {
      case 1000: { const [x,y,xMode,yMode] = args(4); Object.assign(widget,{rawX:x,rawY:y,xMode:Math.max(0,Math.min(5,xMode)),yMode:Math.max(0,Math.min(5,yMode))}); layout = true; break; }
      case 1001: { const [width,height,widthMode,heightMode] = args(4); Object.assign(widget,{rawWidth:width,rawHeight:height,widthMode:Math.max(0,Math.min(4,widthMode)),heightMode:Math.max(0,Math.min(4,heightMode)),modelWidth:0,modelHeight:0}); layout = true; break; }
      case 1003: widget.hidden = pop() === 1; break;
      case 1004: { const [width,height] = args(2); widget.layout.aspectWidth = width; widget.layout.aspectHeight = height; layout = true; break; }
      case 1005: widget.noClickThrough = pop() === 1; break;
      case 1100: [widget.scrollX,widget.scrollY] = args(2); layout = true; break;
      case 1101: widget.colour = pop(); break; case 1102: widget.filled = pop() === 1; break;
      case 1103: widget.transparency = pop(); break; case 1104: widget.lineWidth = pop(); break;
      case 1105: widget.sprite = pop(); break; case 1106: widget.spriteAngle = pop(); break; case 1107: widget.tiled = pop() === 1; break;
      case 1108: widget.modelType = 1; widget.model = pop(); break;
      case 1109: [widget.projectionOffsetX,widget.projectionOffsetY,widget.modelAngleX,widget.modelAngleY,widget.modelAngleZ,widget.modelZoom] = args(6); break;
      case 1110: { const id = pop(); if (widget.animation !== id) { widget.animation = id; widget.animationFrame = widget.animationCycle = 0; } break; }
      case 1111: widget.modelFlags = widget.modelFlags & ~4 | (pop() === 1 ? 4 : 0); break;
      case 1112: widget.text = text(); break; case 1113: widget.font = pop(); break;
      case 1114: [widget.textAlignX,widget.textAlignY,widget.lineHeight] = args(3); break;
      case 1115: widget.textShadow = pop() === 1; break; case 1116: widget.outline = pop(); break; case 1117: widget.shadow = pop(); break;
      case 1118: widget.flipVertical = pop() === 1; break; case 1119: widget.flipHorizontal = pop() === 1; break;
      case 1120: [widget.scrollWidth,widget.scrollHeight] = args(2); layout = true; break;
      case 1122: widget.spriteAlpha = pop() === 1; break; case 1123: widget.modelZoom = pop(); break;
      case 1124: widget.lineDirection = pop() === 1; break; case 1125: [widget.modelOffsetX,widget.modelOffsetY] = args(2); break;
      case 1126: widget.maxLines = pop(); break;
      case 1200: case 1205: case 1208: case 1209: case 1212: case 1213: {
        const [id,count] = args(2);
        if (id === -1) { widget.modelType = 1; widget.model = widget.itemId = -1; break; }
        if (!this.services.item) throw new Error('Native item definition service is not connected');
        const item = await this.services.item(id);
        widget.itemId = id; widget.itemCount = count;
        widget.modelAngleX = item.rotationX; widget.modelAngleY = item.rotationY; widget.modelAngleZ = item.rotationZ;
        widget.projectionOffsetX = item.offsetX; widget.projectionOffsetY = item.offsetY;
        widget.modelZoom = item.zoom;
        if (widget.modelWidth > 0) widget.modelZoom = Math.trunc(Math.imul(widget.modelZoom,32) / widget.modelWidth);
        else if (widget.rawWidth > 0) widget.modelZoom = Math.trunc(Math.imul(widget.modelZoom,32) / widget.rawWidth);
        widget.itemCountMode = opcode === 1205 || opcode === 1209 ? 0 : opcode === 1212 || opcode === 1213 ? 1 : 2;
        // Native O controls the alternate item render path, independently of the model projection flags.
        widget.itemAlternate = opcode === 1208 || opcode === 1209;
        break;
      }
      case 1201: widget.modelType = 2; widget.model = pop(); break;
      case 1202: widget.modelType = 3; widget.model = -1; break;
      case 1203: widget.modelType = 6; widget.model = pop(); break;
      case 1204: widget.modelType = 5; widget.model = pop(); break;
      case 1300: { const index = pop() - 1, value = stack.popString() ?? ""; /* ot.java 1300 stores a null option text as 'no option' (the shop-side grid script 150 passes 5 of its 9) */ if (index >= 0 && index <= 9) widget.options[index] = value; break; }
      case 1301: { const [id,child] = args(2); widget.dragParent = id === -1 && child === -1 ? null : await this.state.find(id,child); break; }
      case 1302: { const value = pop(); if (value >= 0 && value <= 2) widget.dragRenderBehavior = value; break; }
      case 1303: widget.dragDeadZone = pop(); break; case 1304: widget.dragDeadTime = pop(); break;
      case 1305: widget.opBase = text(); break; case 1306: widget.targetVerb = text(); break;
      case 1307: widget.options = []; break;
      case 1308: [widget.targetOverCursor,widget.targetLeaveCursor] = args(2); break;
      case 1309: { const [index,cursor] = args(2); if (index >= 1 && index <= 10) widget.cursors.set(index - 1,cursor); break; }
      case 1310: widget.pauseText = text(); break; case 1311: widget.pauseCursor = pop(); break;
      case 1312: case 1313: {
        // ot.java 1312 / 1313: (slot, key code, modifier); the repeat rate only comes from the cache
        const [slot,key,modifier] = opcode === 1312 ? args(3) : [11,...args(2)];
        if (slot < 1 || slot > 11) throw new Error('Invalid widget keyboard slot');
        widget.keyBindings.set(slot - 1,{key:key << 24 >> 24,modifier:modifier << 24 >> 24,rate:widget.keyBindings.get(slot - 1)?.rate ?? 0}); break;
      }
      case 1314: widget.mouseOverCursor = pop(); break;
      case 1499: widget.listeners.clear(); widget.listenerTriggers.clear(); break;
    }
    this.state.changed(widget); if (layout) this.state.relayout(); return true;
  }
}
