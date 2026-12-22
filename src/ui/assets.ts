/*
 * Ported from 2010scape-client src/interfaces/assets.ts (project-authored, AGPL-3.0-only,
 * Copyright (C) 2026 Nikolai Rylov). Adapted for the tsps browser client (rs623 native UI).
 */
import { decodeSprites, type SpriteSheet } from './sprite';
import type { ScriptCache } from './script';
import { decodeFontMetrics, type NativeFontMetrics } from './font';
import { overlaySprites } from '../cache/overlaySprites';
import { OVERLAY_MIN_ID } from '../cache/overlayManifest';
export interface NativeFont { id: number; metrics: NativeFontMetrics; glyphs: SpriteSheet; }
export class InterfaceAssets {
  private readonly sprites = new Map<number,Promise<SpriteSheet>>();
  private readonly fonts = new Map<number,Promise<NativeFont>>();
  constructor(private readonly cache: ScriptCache) {}
  sprite(id: number): Promise<SpriteSheet> {
    let value = this.sprites.get(id); if (value) return value;
    value = id >= OVERLAY_MIN_ID ? overlaySprites.ready.then(ok => ok && overlaySprites.has(id) ? overlaySprites.sheet(id) : this.cacheSprite(id)) : this.cacheSprite(id);
    if (this.sprites.size >= 512) this.sprites.delete(this.sprites.keys().next().value!);
    this.sprites.set(id,value); value.catch(() => { if (this.sprites.get(id) === value) this.sprites.delete(id); }); return value;
  }
  private cacheSprite(id: number): Promise<SpriteSheet> {
    return this.cache.files(8,id).then(files => { const bytes = files.get(0); if (!bytes) throw new Error(`Sprite ${id} is absent`); return decodeSprites(bytes); });
  }
  font(id: number): Promise<NativeFont> {
    let value = this.fonts.get(id); if (value) return value;
    value = Promise.all([this.cache.files(13,id),this.sprite(id)]).then(([files,glyphs]) => {
      const bytes = files.get(0); if (!bytes || glyphs.frames.length !== 256) throw new Error(`Font ${id} is absent or has invalid glyphs`);
      return {id,metrics:decodeFontMetrics(bytes),glyphs};
    });
    if (this.fonts.size >= 16) this.fonts.delete(this.fonts.keys().next().value!);
    this.fonts.set(id,value); value.catch(() => { if (this.fonts.get(id) === value) this.fonts.delete(id); }); return value;
  }
}
