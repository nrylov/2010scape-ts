/** Cache storage panel (DOM overlay, outside the game interface): status, clear, export / import, optional disk folder. Opened from the
 *  mobile More menu, Ctrl+Shift+K, or `window.__cachePanel()`. */
import { cacheInfo, describe, exportCache, importCache, chooseFolder, regrantFolder, forgetFolder } from './manage.ts';
import { currentStore } from './store.ts';

let el: HTMLElement | undefined;
export function toggleCachePanel(force?: boolean) {
  if (el && force !== true) { el.remove(); el = undefined; return; }
  if (el) return;
  const box = el = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:200;left:50%;top:50%;transform:translate(-50%,-50%);width:min(440px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;box-sizing:border-box;padding:14px;background:#3e3529;border:2px solid #1c1812;border-radius:6px;color:#e8dcb8;font:14px Verdana,Arial,sans-serif;display:flex;flex-direction:column;gap:8px';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Cache storage');
  const line = document.createElement('div'), msg = document.createElement('div'); msg.style.color = '#ffcc55'; msg.style.minHeight = '1.2em';
  const title = document.createElement('b'); title.textContent = 'Game cache storage';
  const note = document.createElement('div'); note.style.cssText = 'font-size:12px;opacity:.8'; note.textContent = 'The game data downloaded once is kept on this device and only changed files are fetched again. A browser cannot write to a folder like ~/.2010scape by itself: the files live in the browser\'s private storage unless you pick a folder (Chrome/Edge on desktop).';
  const btn = (label: string, act: () => Promise<string | void>) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.style.cssText = 'min-height:40px;font:inherit;color:inherit;background:#5a4d3a;border:2px solid #1c1812;border-radius:5px;text-align:left;padding:0 10px'; b.onclick = async () => { b.disabled = true; try { const r = await act(); if (r) msg.textContent = r; } catch (e) { msg.textContent = String((e as Error)?.message ?? e); } b.disabled = false; void refresh(); }; return b; };
  const buttons = document.createElement('div'); buttons.style.cssText = 'display:flex;flex-direction:column;gap:6px';
  const refresh = async () => {
    const i = await cacheInfo(); line.textContent = describe(i); buttons.replaceChildren();
    buttons.append(btn('Clear cache and reload', async () => { const s = currentStore(); if (s && !confirm('Delete the downloaded game data? It is downloaded again on the next start.')) return; const r = await s?.clear(); if (r?.blocked.length) { msg.textContent = 'Close the other tabs of this game, then try again.'; return; } const u = new URL(location.href); u.searchParams.delete('clearcache'); location.replace(u.toString()); }));
    if (i && (i.backend === 'opfs' || i.backend === 'fsa')) {
      buttons.append(btn('Export cache (tar file)', exportCache));
      const file = document.createElement('input'); file.type = 'file'; file.accept = '.tar'; file.style.display = 'none';
      file.onchange = async () => { const f = file.files?.[0]; if (!f) return; try { msg.textContent = await importCache(f) + '. Reload the page to use it.'; } catch (e) { msg.textContent = String((e as Error)?.message ?? e); } file.value = ''; void refresh(); };
      buttons.append(file, btn('Import cache (tar file)', async () => { file.click(); }));
    }
    if (i?.fsaSupported) {
      if (i.folderNeedsPermission) buttons.append(btn(`Reconnect folder "${i.folder}"`, regrantFolder));
      buttons.append(btn(i.backend === 'fsa' ? 'Choose another folder on disk…' : 'Use a folder on disk (for example ~/.2010scape)…', chooseFolder));
      if (i.folder) buttons.append(btn('Forget the chosen folder', async () => { await forgetFolder(); return 'Folder forgotten; reload to use the browser storage'; }));
    }
    buttons.append(btn('Close', async () => { box.remove(); el = undefined; }));
  };
  box.append(title, line, note, msg, buttons); document.body.append(box); void refresh();
}
if (typeof window !== 'undefined') {
  (window as any).__cachePanel = toggleCachePanel;
  window.addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && (e.key === 'K' || e.key === 'k')) { e.preventDefault(); toggleCachePanel(); } });
}
