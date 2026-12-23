import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { ICON_FILES } from '../tools/pwa-icons.ts';
import { createInstaller, type InstallPrompt } from '../src/pwa/install.ts';
import { pngSize } from '../src/cache/overlayManifest.ts';

const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
const index = readFileSync('index.html', 'utf8');

describe('manifest and icons', () => {
  test('install members', () => {
    expect(manifest).toMatchObject({ id: '/', name: '2010scape', short_name: '2010scape', start_url: '/', scope: '/', display: 'standalone', orientation: 'any' });
    expect(manifest.start_url).not.toContain('mobile='); // an installed desktop app must not be forced into mobile mode
  });
  test('every named icon is generated, with the declared size', () => {
    for (const icon of manifest.icons) {
      const make = ICON_FILES[icon.src.slice(1)];
      expect(make).toBeDefined();
      if (icon.type !== 'image/png') continue;
      const { w, h } = pngSize(make() as Uint8Array)!;
      expect(`${w}x${h}`).toBe(icon.sizes);
    }
    for (const purpose of ['any', 'maskable']) for (const size of ['192x192', '512x512'])
      expect(manifest.icons.some((i: any) => i.purpose === purpose && i.sizes === size)).toBe(true);
    for (const m of index.matchAll(/rel="(?:icon|apple-touch-icon)"[^>]*href="\/([^"]+)"/g)) expect(ICON_FILES[m[1]]).toBeDefined();
  });
  test('maskable and apple icons are opaque to the corners, "any" corners are transparent', () => {
    const corner = (name: string) => { const png = ICON_FILES[name]() as Buffer; const len = png.readUInt32BE(33); return inflateSync(png.subarray(41, 41 + len))[4]; };
    expect(corner('icons/maskable-192.png')).toBe(255);
    expect(corner('apple-touch-icon.png')).toBe(255);
    expect(corner('icons/icon-192.png')).toBe(0);
  });
});

describe('installer', () => {
  const env = (ios = false, standalone = false) => { const target = new EventTarget(); return { target, installer: createInstaller({ target, ios: () => ios, standalone: () => standalone }) }; };
  test('keeps the browser prompt until asked, and uses it once', async () => {
    const { target, installer } = env();
    let prompted = 0, changes = 0;
    installer.onChange(() => changes++);
    expect(installer.state()).toBe('none');
    const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => { prompted++; } }) as InstallPrompt;
    target.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(installer.state()).toBe('prompt');
    await installer.prompt(); await installer.prompt();
    expect(prompted).toBe(1);
    expect(installer.state()).toBe('none');
    expect(changes).toBe(2);
  });
  test('iOS: hint in the browser, nothing once on the home screen', () => {
    expect(env(true).installer.state()).toBe('ios');
    expect(env(true, true).installer.state()).toBe('none');
  });
});
