/** Plugin API for the 623 web client (RuneLite-shaped, modelled on Scorpia's plugin host).
 *  Hooks are optional methods on a Plugin; the manager dispatches only to enabled plugins and isolates their errors. */

/** Camera pose in client units: yaw/pitch 0..2047 (2048 = full turn), zoom multiplier (1 = default). */
export interface CameraState { yaw: number; pitch: number; zoom: number }

export interface KeyInfo { code: string; key: string; shift: boolean; ctrl: boolean; alt: boolean; repeat: boolean; typing: boolean }

/** A scene right-click entry as plugins see it (top row first). Entries a plugin adds need only option, target and run;
 *  `action` is the client action code of built-in entries (src/menu/actions.ts) and defaults to the External code. */
export interface MenuEntry { option: string; target: string; action?: number; run(): void }

export interface PluginContext {
  /** Latest camera state and a setter; changes apply on the next frame. */
  readonly camera: CameraState;
  setCamera(patch: Partial<CameraState>): void;
  /** True while a text field (chat, login) owns the keyboard: plugins must not consume keys then. */
  isTyping(): boolean;
  /** Persistent per-plugin config in localStorage (`rs623-plugin:<id>`). */
  config<T extends object>(id: string, defaults: T): T;
  saveConfig(id: string): void;
  log(message: string): void;
}

export interface Plugin {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly enabledByDefault?: boolean;
  start?(ctx: PluginContext): void;
  stop?(): void;
  /** Return true to consume the key (stops the built-in handling). */
  onKeyDown?(key: KeyInfo): boolean | void;
  onKeyUp?(key: KeyInfo): boolean | void;
  /** Per client tick (20 ms), before the frame. dtMs is the real elapsed time. */
  onTick?(dtMs: number): void;
  /** Every frame, after the built-in camera update; may call ctx.setCamera. Return true to claim the camera. */
  onCameraUpdate?(dtMs: number): boolean | void;
  /** Called when the menu for a world click is built; plugins may reorder/add/remove entries. */
  onMenu?(entries: MenuEntry[]): MenuEntry[] | void;
  /** Outgoing/incoming game packets (opcode + body), read only. */
  onServerPacket?(opcode: number, body: Uint8Array): void;
  onClientPacket?(opcode: number, body: Uint8Array): void;
  onLogin?(): void;
  onLogout?(): void;
}
