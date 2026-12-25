/**
 * On-screen keyboard bridge (docs/MOBILE-PLAN.md section 5): a hidden text input summons the OS keyboard; what is typed is turned into
 * window keydown/keypress/keyup events (dispatched on document.body so the game's "not from a text field" checks accept them) with
 * AWT-compatible keyCode/code values. The input is emptied after every character and nothing is stored.
 */
import { SHELL_ATTR } from './touch.ts';

export interface KeySpec { key: string; code: string; keyCode: number; shift: boolean }
const PUNCT: Record<string, [string, number, boolean]> = {
  ' ': ['Space', 32, false], '.': ['Period', 190, false], ',': ['Comma', 188, false], '-': ['Minus', 189, false], '=': ['Equal', 187, false],
  '/': ['Slash', 191, false], ';': ['Semicolon', 186, false], "'": ['Quote', 222, false], '[': ['BracketLeft', 219, false], ']': ['BracketRight', 221, false],
  '\\': ['Backslash', 220, false], '`': ['Backquote', 192, false], '>': ['Period', 190, true], '<': ['Comma', 188, true], '_': ['Minus', 189, true],
  '+': ['Equal', 187, true], '?': ['Slash', 191, true], ':': ['Semicolon', 186, true], '"': ['Quote', 222, true], '{': ['BracketLeft', 219, true],
  '}': ['BracketRight', 221, true], '|': ['Backslash', 220, true], '~': ['Backquote', 192, true],
};
const SHIFT_DIGITS = ')!@#$%^&*(';
const SPECIAL: Record<string, [string, number]> = { Enter: ['Enter', 13], Backspace: ['Backspace', 8], Tab: ['Tab', 9], Escape: ['Escape', 27], ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40], Delete: ['Delete', 46] };

/** US-layout key identity of a typed character or a named key (Enter, Backspace...). */
export function keySpec(k: string): KeySpec {
  const sp = SPECIAL[k]; if (sp) return { key: k, code: sp[0], keyCode: sp[1], shift: false };
  if (/^[a-z]$/.test(k)) return { key: k, code: `Key${k.toUpperCase()}`, keyCode: k.toUpperCase().charCodeAt(0), shift: false };
  if (/^[A-Z]$/.test(k)) return { key: k, code: `Key${k}`, keyCode: k.charCodeAt(0), shift: true };
  if (/^[0-9]$/.test(k)) return { key: k, code: `Digit${k}`, keyCode: k.charCodeAt(0), shift: false };
  const d = SHIFT_DIGITS.indexOf(k); if (d >= 0) return { key: k, code: `Digit${d}`, keyCode: 48 + d, shift: true };
  const p = PUNCT[k]; if (p) return { key: k, code: p[0], keyCode: p[1], shift: p[2] };
  return { key: k, code: '', keyCode: 0, shift: false };
}

function keyEvent(type: 'keydown' | 'keypress' | 'keyup', s: KeySpec): KeyboardEvent {
  const ev = new KeyboardEvent(type, { key: s.key, code: s.code, shiftKey: s.shift, bubbles: true, cancelable: true, composed: true, view: window });
  const kc = type === 'keypress' ? (s.key.length === 1 ? s.key.charCodeAt(0) : s.keyCode) : s.keyCode;
  // keyCode/which/charCode are not settable through the init dictionary in every engine
  Object.defineProperty(ev, 'keyCode', { get: () => kc }); Object.defineProperty(ev, 'which', { get: () => kc });
  Object.defineProperty(ev, 'charCode', { get: () => (type === 'keypress' ? kc : 0) });
  return ev;
}
/** Presses and releases one key as the game would see it from a hardware keyboard. */
export function pressKey(k: string, target: EventTarget = document.body) {
  const s = keySpec(k);
  const down = keyEvent('keydown', s); target.dispatchEvent(down);
  // characters also get keypress (the login screen reads typed characters from it; nothing in the world view listens to it)
  if (k.length === 1) target.dispatchEvent(keyEvent('keypress', s));
  target.dispatchEvent(keyEvent('keyup', s));
}

const BRIDGE_ATTR = 'data-mobile-kbd';
let guarded = false;
/**
 * Must run before the title screen and the world register their window key listeners (main.ts does it first thing in mobile mode):
 * native key events whose target is the bridge input never reach the game directly; keys with an identity (iOS, hardware keyboards)
 * are re-sent once as body events, IME/Android "Unidentified" (229) input is left to the beforeinput path. One source, no doubles.
 */
export function installKeyGuard() {
  if (guarded) return; guarded = true;
  const guard = (e: KeyboardEvent) => {
    const t = e.target as Element | null;
    if (!e.isTrusted || !t || !(t instanceof Element) || !t.hasAttribute(BRIDGE_ATTR)) return;
    e.stopImmediatePropagation();
    if (e.type !== 'keydown' || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey) return;
    if (SPECIAL[e.key] || e.key.length === 1) { e.preventDefault(); (t as HTMLElement & { bridgeSend?: (k: string) => void }).bridgeSend?.(e.key); }
  };
  for (const type of ['keydown', 'keypress', 'keyup'] as const) window.addEventListener(type, guard, true);
}

export class VirtualKeyboard {
  readonly input = document.createElement('input');
  /** typed keys, for tests */
  readonly log: string[] = [];
  private composing = false;
  /** visual viewport height when focused, and whether the OS keyboard has shrunk it since */
  private fullHeight = 0; private raised = false;
  private readonly offs: (() => void)[] = [];
  constructor(private readonly sent?: (k: string) => void) {
    const i = this.input;
    i.type = 'text'; i.setAttribute(SHELL_ATTR, ''); i.setAttribute(BRIDGE_ATTR, '');
    (i as HTMLInputElement & { bridgeSend?: (k: string) => void }).bridgeSend = k => this.send(k);
    installKeyGuard(); i.setAttribute('aria-label', 'Game keyboard');
    i.autocomplete = 'off'; i.setAttribute('autocorrect', 'off'); i.setAttribute('autocapitalize', 'off'); i.spellcheck = false; i.enterKeyHint = 'send';
    // on screen (iOS only raises the keyboard for a visible, focusable field) but transparent; 16px font avoids the focus zoom
    Object.assign(i.style, { position: 'fixed', left: '0', bottom: '0', width: '1px', height: '1px', opacity: '0', fontSize: '16px', border: '0', padding: '0', zIndex: '0', pointerEvents: 'none', caretColor: 'transparent' });
    document.body.append(i);
    i.addEventListener('beforeinput', e => {
      const t = e.inputType;
      if (t === 'insertText' || t === 'insertReplacementText') { e.preventDefault(); for (const ch of e.data ?? '') this.send(ch); }
      else if (t === 'deleteContentBackward') { e.preventDefault(); this.send('Backspace'); }
      else if (t === 'insertLineBreak' || t === 'insertParagraph') { e.preventDefault(); this.send('Enter'); }
    });
    i.addEventListener('compositionstart', () => { this.composing = true; });
    i.addEventListener('compositionend', e => { this.composing = false; for (const ch of e.data ?? '') this.send(ch); i.value = ''; });
    // engines without beforeinput: whatever landed in the field is sent and cleared
    i.addEventListener('input', () => { if (this.composing) return; const v = i.value; i.value = ''; for (const ch of v) this.send(ch); });
    // iOS can put the keyboard away and leave the field focused, and then raises it again on any later tap: give the focus up with it
    const listen = (target: EventTarget | null | undefined, type: string, f: () => void) => { if (!target) return; target.addEventListener(type, f); this.offs.push(() => target.removeEventListener(type, f)); };
    listen(window.visualViewport, 'resize', () => this.viewportResized(window.visualViewport!.height));
    listen(document, 'visibilitychange', () => { if (document.hidden) this.hide(); });
  }
  /** The visual viewport changed height: full height again after the keyboard had shrunk it means the keyboard was dismissed. */
  viewportResized(height: number) {
    if (!this.open) return;
    if (height < this.fullHeight - 120) this.raised = true;
    else if (this.raised && height > this.fullHeight - 60) this.hide();
  }
  get open() { return document.activeElement === this.input; }
  show() { this.input.value = ''; this.raised = false; this.fullHeight = window.visualViewport?.height ?? innerHeight; this.input.focus({ preventScroll: true }); }
  hide() { this.input.blur(); }
  toggle() { if (this.open) this.hide(); else this.show(); }
  send(k: string) { this.log.push(k); if (this.log.length > 200) this.log.splice(0, 100); pressKey(k); this.sent?.(k); }
  dispose() { for (const f of this.offs) f(); this.input.remove(); }
}
