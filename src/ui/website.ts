/** Website pages the interface scripts open (clientscript 5421, ot.java: sp.a() + path). AGPL-3.0-only. */
let base = '';
/** Address of this server's website (`website` in /config.json); without one the links lead to the original site. */
export function setWebsite(url: unknown) { base = typeof url === 'string' && /^https?:\/\//.test(url) ? url.replace(/\/+$/, '') : ''; }

/** `members/members.ws`, `kbase/view.ws?guid=...`: the original address, or the page of our website that replaces it. */
export function websiteUrl(path: string): string {
  if (!base) return new URL(path.replace(/^\/+/, ''), 'https://www.runescape.com/').href;
  const guide = /^kbase\/view\.ws\?guid=([\w-]+)$/.exec(path);
  if (guide) return `${base}/guide/${guide[1].toLowerCase().replace(/_/g, '-')}`;
  return `${base}/pages/${path.replace(/^\/+/, '').replace(/\.ws$/i, '')}`;
}
/** Opens the page in a new tab; the running click allows it. */
export function openWebsite(path: string) {
  const tab = window.open(websiteUrl(path), '_blank');
  if (tab) tab.opener = null;
}
