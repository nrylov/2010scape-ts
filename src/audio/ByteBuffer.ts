/**
 * Minimal big-endian reader for the audio decoders (SoundEffect/Instrument/Vorbis/patch/MIDI).
 * Method names follow the tsps ByteBuffer (BSD-2-Clause, see TSPS-LICENSE.txt) the decoders were adapted from.
 */
export class ByteBuffer {
    offset = 0;
    readonly _data: Uint8Array;
    constructor(data: Uint8Array | Int8Array) {
        this._data = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    get length() { return this._data.length; }
    private need(n: number) { if (this.offset + n > this._data.length) throw new RangeError('Audio data truncated'); }
    getUnsignedByte(at: number) { return this._data[at]; }
    getByte(at: number) { return (this._data[at] << 24) >> 24; }
    readUnsignedByte() { this.need(1); return this._data[this.offset++]; }
    readByte() { this.need(1); return (this._data[this.offset++] << 24) >> 24; }
    readUnsignedShort() { this.need(2); const d = this._data, o = this.offset; this.offset += 2; return (d[o] << 8) | d[o + 1]; }
    readMedium() { this.need(3); const d = this._data, o = this.offset; this.offset += 3; return (d[o] << 16) | (d[o + 1] << 8) | d[o + 2]; }
    readInt() { this.need(4); const d = this._data, o = this.offset; this.offset += 4; return (d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]; }
    readUnsignedSmart() { return this.getUnsignedByte(this.offset) < 128 ? this.readUnsignedByte() : this.readUnsignedShort() - 0x8000; }
    readSmart2() { return this.getByte(this.offset) >= 0 ? this.readUnsignedByte() - 64 : this.readUnsignedShort() - 49152; }
    /** MIDI-style variable-length quantity (client un.m). */
    readVarInt() {
        let value = 0;
        for (;;) {
            const b = this.readUnsignedByte();
            if (b & 0x80) value = (value | (b & 0x7f)) << 7; else return value | b;
        }
    }
}
