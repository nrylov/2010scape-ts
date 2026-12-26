/** Relay address of one world: the relay maps the id to that world's server (tools/relay.ts, WORLDS). Without an id, its default. */
export function worldUrl(url: string, id?: number): string {
    if (id === undefined) return url;
    const u = new URL(url, typeof location === "undefined" ? undefined : location.href);
    u.searchParams.set("world", String(id));
    return u.toString();
}
