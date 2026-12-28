/** Website pages the interface scripts open (clientscript 5421, ot.java: sp.a() + path). AGPL-3.0-only. */
let base = '';
/** Address of this server's website (`website` in /config.json); without one the links lead to the original site. */
export function setWebsite(url: unknown) { base = typeof url === 'string' && /^https?:\/\//.test(url) ? url.replace(/\/+$/, '') : ''; }

/** `members/members.ws`, `kbase/view.ws?guid=...`: the original address, or the page of our website that replaces it. */
export function websiteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path; // server packet 49 sends whole addresses
  if (!base) return new URL(path.replace(/^\/+/, ''), 'https://www.runescape.com/').href;
  const guide = /^kbase\/view\.ws\?guid=([\w-]+)$/.exec(path);
  if (guide) return `${base}/guide/${guide[1].toLowerCase().replace(/_/g, '-')}`;
  return `${base}/pages/${path.replace(/^\/+/, '').replace(/\.ws$/i, '')}`;
}
/** CS2 5400 (ot.java, client packet 59): the page is asked for from the server, which answers with server packet 49. */
export function siteRequest(site: string, page: string, flag: number): Uint8Array {
  const latin = (s: string) => [...s].map(c => c.charCodeAt(0) & 255).filter(Boolean);
  const body = [...latin(site), 0, ...latin(page), 0, flag & 255];
  return Uint8Array.from(body);
}
/** Server packet 49 (ii.java): the whole body is the address, zero bytes skipped. */
export function packetUrl(body: Uint8Array): string {
  return new TextDecoder('windows-1252').decode(body.filter(b => b !== 0));
}
/** Opens the page in a new tab; the running click allows it. */
export function openWebsite(path: string) {
  const tab = window.open(websiteUrl(path), '_blank');
  if (tab) tab.opener = null;
}
