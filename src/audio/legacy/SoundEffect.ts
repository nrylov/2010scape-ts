import { ByteBuffer } from "../ByteBuffer";
import { Instrument } from "./Instrument";

export interface RawSoundData {
    sampleRate: number;
    samples: Int8Array;
    start: number;
    end: number;
    /** Onset trimmed by calculateDelay(), in client cycles (20ms each); re-added as a play delay. */
    delayCycles?: number;
}

export class SoundEffect {
    private readonly instruments: Array<Instrument | undefined> = new Array(10);
    private start = 0;
    private end = 0;

    static decode(buffer: ByteBuffer): SoundEffect {
        const effect = new SoundEffect();
        for (let i = 0; i < 10; i++) {
            const active = buffer.readUnsignedByte();
            if (active !== 0) {
                buffer.offset--;
                effect.instruments[i] = Instrument.decode(buffer);
            } else {
                effect.instruments[i] = undefined;
            }
        }
        effect.start = buffer.readUnsignedShort();
        effect.end = buffer.readUnsignedShort();
        return effect;
    }

    calculateDelay(): number {
        let delay = Number.MAX_SAFE_INTEGER;
        for (let i = 0; i < 10; i++) {
            const instrument = this.instruments[i];
            if (instrument && Math.floor(instrument.offset / 20) < delay) {
                delay = Math.floor(instrument.offset / 20);
            }
        }
        if (this.start < this.end && Math.floor(this.start / 20) < delay) {
            delay = Math.floor(this.start / 20);
        }
        if (delay === Number.MAX_SAFE_INTEGER || delay === 0) {
            return 0;
        }
        for (let i = 0; i < 10; i++) {
            const instrument = this.instruments[i];
            if (instrument) {
                instrument.offset -= delay * 20;
            }
        }
        if (this.start < this.end) {
            this.start -= delay * 20;
            this.end -= delay * 20;
        }
        return delay;
    }

    private *mix(): Generator<void, Int8Array> {
        let duration = 0;
        for (let i = 0; i < 10; i++) {
            const instrument = this.instruments[i];
            if (instrument) {
                duration = Math.max(duration, instrument.duration + instrument.offset);
            }
        }
        if (duration === 0) {
            return new Int8Array(0);
        }
        const sampleCount = Math.floor((duration * 22050) / 1000);
        const mixed = new Int8Array(sampleCount);
        for (let i = 0; i < 10; i++) {
            const instrument = this.instruments[i];
            if (!instrument) continue;
            const soundLength = Math.floor((instrument.duration * 22050) / 1000);
            const delay = Math.floor((instrument.offset * 22050) / 1000);
            const samples = yield* instrument.synthesize(soundLength, instrument.duration);
            for (let sample = 0; sample < soundLength; sample++) {
                const idx = (sample + delay) | 0;
                if (idx >= mixed.length) break;
                let value = ((samples[sample] >> 8) + mixed[idx]) | 0;
                if (((value + 128) & ~255) !== 0) {
                    value = (value >> 31) ^ 127;
                }
                mixed[idx] = value;
            }
        }
        return mixed;
    }

    toRawSound(): RawSoundData {
        const steps = this.toRawSoundSteps();
        let step = steps.next();
        while (!step.done) step = steps.next();
        return step.value;
    }

    /** The same, for callers that spread the synthesis over several tasks; one at a time (static work buffers). */
    *toRawSoundSteps(): Generator<void, RawSoundData> {
        const samples = yield* this.mix();
        const startSample = Math.floor((this.start * 22050) / 1000);
        const endSample = Math.floor((this.end * 22050) / 1000);

        return {
            sampleRate: 22050,
            samples,
            start: startSample,
            end: endSample,
        };
    }
}
