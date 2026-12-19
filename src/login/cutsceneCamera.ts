/*
 * The scripted camera of the 623 client as the login screen uses it: `cam_moveto`/`cam_lookat` (modes 2) and the
 * two-spline "camera path" (mode 3), advanced once per client cycle (20 ms). Ported from the decompiled client:
 * `km.a` (mode 2 follow), `os.a`/`vj.a` (5500/5501), `vb.a(int)` (spline) and the 5405/5406/5502/5503 commands in
 * `ot.java`. Units are the client's: 512 per tile horizontally, heights as `ica.B` (positive = the camera
 * is that far below the ground reference, i.e. -height), angles in 1/16384 turns (14-bit). AGPL-3.0-only.
 */

export const TWO_PI_TO_UNITS = 2607.5945876176133; // 16384 / (2 * pi)

/** One camera pose in client units, plus roll. */
export interface CameraPose {
    /** World x/z in 1/512 tile; y is the client's `ica.B` (up is negative). */
    x: number; y: number; z: number;
    /** `jaa.n` pitch (1024..3072) and `kba.K` yaw (0..16383), `rm.y` roll. */
    pitch: number; yaw: number; roll: number;
}

type Spline = number[][];

export class CutsceneCamera {
    static trace = false;
    mode: 0 | 2 | 3 = 0;
    pose: CameraPose = { x: 0, y: 0, z: 0, pitch: 2048, yaw: 0, roll: 0 };
    /** `lda.a`/`qj.ob` target tile (z/x), `cc.x` height, `dm.f`/`aa.k` rates of cam_moveto. */
    private moveZ = 0; private moveX = 0; private moveHeight = 0; private moveRate = 0; private moveRate2 = 0;
    /** cam_lookat target tile, height, rates. */
    private lookZ = 0; private lookX = 0; private lookHeight = 0; private lookRate = 0; private lookRate2 = 0;
    private readonly splines: (Spline | null)[] = [null, null];
    private posSpline = -1; private lookSpline = -1;
    private posIndex = 0; private lookIndex = 0;
    private progress = 0; private speedMin = 0; private speedMax = 0;
    /** `pw.p`: the spline just finished (consumed once by the host to fire the widget hook). */
    splineFinished = false;
    private splineDone = false;
    /** Ground height at a position in 1/512 units (`tda.a`); the host provides it from the loaded scene. */
    groundHeight: (x: number, z: number) => number = () => 0;
    /** `vd.H` / `jt.w`: tile offset the script coordinates are relative to (0: they are absolute). */
    baseTileX = 0; baseTileZ = 0;

    reset() {
        this.mode = 0; this.posSpline = this.lookSpline = -1; this.splineDone = false; this.splineFinished = false;
        this.pose.roll = 0;
    }

    /** 5500: cam_moveto(coordinate, heightQuarter, rate2, rate) */
    moveTo(coord: number, height: number, rate: number, rate2: number) {
        if (CutsceneCamera.trace) console.log('cam moveTo', coord >> 14 & 16383, coord & 16383, 'plane', coord >> 28, 'h', height, rate, rate2);
        this.moveX = (coord >> 14 & 16383) - this.baseTileX;
        this.moveZ = (coord & 16383) - this.baseTileZ;
        this.moveHeight = height << 2; this.moveRate = rate; this.moveRate2 = rate2;
        if (rate2 >= 100) {
            this.pose.x = 256 + this.moveX * 512; this.pose.z = this.moveZ * 512 + 256;
            this.pose.y = this.groundHeight(this.pose.x, this.pose.z) - this.moveHeight;
        }
        this.mode = 2;
    }

    /** 5501: cam_lookat(coordinate, heightQuarter, rate2, rate) */
    lookAt(coord: number, height: number, rate: number, rate2: number) {
        if (CutsceneCamera.trace) console.log('cam lookAt', coord >> 14 & 16383, coord & 16383, 'plane', coord >> 28, 'h', height, rate, rate2);
        this.lookX = (coord >> 14 & 16383) - this.baseTileX;
        this.lookZ = (coord & 16383) - this.baseTileZ;
        this.lookHeight = height << 2; this.lookRate = rate; this.lookRate2 = rate2;
        if (rate2 >= 100) {
            const tx = this.lookX * 512 + 256, tz = this.lookZ * 512 + 256;
            const ty = this.groundHeight(tx, tz) - this.lookHeight;
            const dx = tx - this.pose.x, dy = -this.pose.y + ty, dz = tz - this.pose.z;
            const flat = Math.hypot(dx, dz);
            this.pose.pitch = Math.min(3072, Math.max(1024, Math.round(TWO_PI_TO_UNITS * Math.atan2(dy, flat)) & 0x3fff));
            this.pose.yaw = Math.round(-TWO_PI_TO_UNITS * Math.atan2(dx, dz)) & 0x3fff;
            this.pose.roll = 0;
        }
        this.mode = 2;
    }

    /** 5405: allocate spline `index` with `points` control segments. */
    allocSpline(index: number, points: number) {
        if (index >= 0 && index < 2) this.splines[index] = Array.from({ length: points << 1 }, () => [0, 0, 0, 0]);
    }

    /** 5406: set segment `at` of spline `index`. Coordinates are packed (x << 14 | z). */
    setSplinePoint(index: number, at: number, startCoord: number, startHeight: number, endCoord: number, endHeight: number, roll: number) {
        const sp = this.splines[index], i = at << 1;
        if (index < 0 || index > 1 || !sp || i < 0 || i >= sp.length) return;
        sp[i] = [(startCoord >> 14 & 16383) << 9, startHeight << 2, (startCoord & 16383) << 9, roll];
        sp[i + 1] = [(endCoord >> 14 & 16383) << 9, endHeight << 2, (endCoord & 16383) << 9, 0];
    }

    splineSegments(index: number) { return (this.splines[index]?.length ?? 0) >> 1; }

    /** 5502: start the camera path: position spline/segment, look spline/segment, speed range. */
    startSpline(posSpline: number, posSegment: number, speedMin: number, speedMax: number, lookSpline: number, lookSegment: number) {
        if (posSpline >= 2 || lookSpline >= 2) throw new Error("Invalid camera spline");
        this.posSpline = posSpline; this.posIndex = posSegment;
        this.progress = 0; this.speedMin = speedMin; this.speedMax = speedMax;
        this.lookSpline = lookSpline; this.lookIndex = lookSegment;
        this.splineDone = false; this.mode = 3;
    }

    /** One client cycle (20 ms). */
    cycle() {
        if (this.mode === 2) this.followCycle();
        else if (this.mode === 3) this.splineCycle();
    }

    private followCycle() {
        const p = this.pose;
        const tx = 512 * this.moveX + 256, tz = this.moveZ * 512 + 256;
        const ty = this.groundHeight(tx, tz) - this.moveHeight;
        if (this.moveRate2 < 100) {
            const step = (delta: number) => Math.floor(delta * this.moveRate2 / 1000) + this.moveRate;
            if (tx > p.x) { p.x += step(tx - p.x); if (p.x > tx) p.x = tx; }
            if (tx < p.x) { p.x -= step(p.x - tx); if (p.x < tx) p.x = tx; }
            if (p.y < ty) { p.y += step(ty - p.y); if (p.y > ty) p.y = ty; }
            if (ty < p.y) { p.y -= step(p.y - ty); if (p.y < ty) p.y = ty; }
            if (p.z < tz) { p.z += step(tz - p.z); if (p.z > tz) p.z = tz; }
            if (p.z > tz) { p.z -= step(p.z - tz); if (p.z < tz) p.z = tz; }
        } else {
            p.x = tx; p.z = tz; p.y = ty;
        }
        const lx = 512 * this.lookX + 256, lz = this.lookZ * 512 + 256;
        const ly = this.groundHeight(lx, lz) - this.lookHeight;
        const dx = lx - p.x, dy = -p.y + ly, dz = lz - p.z;
        const flat = Math.floor(Math.sqrt(dx * dx + dz * dz));
        let pitch = Math.trunc(TWO_PI_TO_UNITS * Math.atan2(dy, flat)) & 0x3fff;
        const yawTarget = Math.trunc(-TWO_PI_TO_UNITS * Math.atan2(dx, dz)) & 0x3fff;
        pitch = Math.min(3072, Math.max(1024, pitch));
        const rate = this.lookRate, rate2 = this.lookRate2;
        if (pitch > p.pitch) { p.pitch += ((Math.floor((-p.pitch + pitch >> 3) * rate2 / 1000) + rate) << 3); if (p.pitch > pitch) p.pitch = pitch; }
        if (p.pitch > pitch) { p.pitch -= ((rate + Math.floor(((p.pitch - pitch) >> 3) * rate2 / 1000)) << 3); if (p.pitch < pitch) p.pitch = pitch; }
        let delta = yawTarget - p.yaw;
        if (delta > 8192) delta -= 16384;
        if (delta < -8192) delta += 16384;
        const d8 = delta >> 3;
        if (d8 > 0) { p.yaw += (Math.floor(rate2 * d8 / 1000) + rate) << 3; p.yaw &= 0x3fff; }
        if (d8 < 0) { p.yaw -= (rate + Math.floor(rate2 * -d8 / 1000)) << 3; p.yaw &= 0x3fff; }
        let after = yawTarget - p.yaw;
        if (after > 8192) after -= 16384;
        if (after < -8192) after += 16384;
        if (after < 0 && d8 > 0 || after > 0 && d8 < 0) p.yaw = yawTarget;
        p.roll = 0;
    }

    /** Position on the cubic of control rows `base`..`base+3` (the quirky Hermite-like form `vb.a` evaluates). */
    private cubic(spline: Spline, base: number, t: number): [number, number, number] {
        const out: [number, number, number] = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
            const p0 = spline[base][k], p1 = spline[base + 1][k], p2 = spline[base + 2][k], p3 = spline[base + 3][k];
            const reflected = 3 * (2 * p2 - p3);
            const c0 = p0, c1 = 3 * p1 - 3 * p0;
            const c2 = 3 * p0 - 6 * p1 + reflected;
            const c3 = -reflected - p0 + (p2 + 3 * p1);
            out[k] = t * (t * (c3 * t + c2) + c1) + c0;
        }
        return out;
    }

    private splineCycle() {
        const pos = this.splines[this.posSpline], look = this.splines[this.lookSpline];
        if (!pos || !look) return;
        const speed = (((this.speedMax - this.speedMin) * this.progress) >> 16) + this.speedMin;
        this.progress += speed;
        if (this.progress < 65535) { this.splineFinished = false; this.splineDone = false; }
        else { this.progress = 65535; this.splineFinished = !this.splineDone; this.splineDone = true; }
        const t = this.progress / 65535;
        const base = 2 * this.posIndex;
        const a = this.cubic(pos, base, t);
        const p = this.pose;
        p.y = -Math.trunc(a[1]);
        p.x = Math.trunc(a[0]) - this.baseTileX * 512;
        p.z = Math.trunc(a[2]) - this.baseTileZ * 512;
        const b = this.cubic(look, 2 * this.lookIndex, t);
        const dx = b[0] - a[0], dz = b[2] - a[2];
        // pitch: positive looks down: camera height above the look target over the flat distance.
        const down = a[1] - b[1];
        const flat = Math.sqrt(dx * dx + dz * dz);
        p.pitch = Math.trunc(TWO_PI_TO_UNITS * Math.atan2(down, flat)) & 0x3fff;
        p.yaw = Math.trunc(-Math.atan2(dx, dz) * TWO_PI_TO_UNITS) & 0x3fff;
        p.roll = (((pos[base + 2][3] - pos[base][3]) * this.progress) >> 16) + pos[base][3];
    }

    /** Consumes the one-shot "spline finished" flag. */
    takeSplineFinished(): boolean { const v = this.splineFinished; this.splineFinished = false; return v; }
}
