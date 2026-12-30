/**
 * The photo booth's forum portrait. The server sends a one-use token in the reserved ClientScript below (no cache asset
 * backs it); the client draws the character's head and uploads it to the same origin as a 128x128 PNG.
 */
export const PORTRAIT_SCRIPT = 0x2010623;
export const PORTRAIT_SIZE = 128;

/** The game accepts only IHDR, IDAT and IEND; some browsers add colour or metadata chunks, which are dropped. */
export function plainPng(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts = [bytes.subarray(0, 8)];
    for (let at = 8; at + 12 <= bytes.length;) {
        const end = at + 12 + view.getUint32(at);
        const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
        if (type === "IHDR" || type === "IDAT" || type === "IEND") parts.push(bytes.subarray(at, end));
        at = end;
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
}

/** A failed upload needs no handling here: the server tells the player and lets them try again. */
export async function uploadPortrait(token: string, canvas: HTMLCanvasElement): Promise<void> {
    if (!/^[a-f0-9]{48}$/.test(token)) throw new Error("Invalid portrait token");
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/png"));
    if (!blob) throw new Error("The portrait could not be encoded");
    const response = await fetch(`/photos/capture/${token}`, { method: "POST", headers: { "content-type": "image/png" }, body: plainPng(new Uint8Array(await blob.arrayBuffer())) });
    if (!response.ok) throw new Error(`Portrait upload refused (HTTP ${response.status})`);
}
