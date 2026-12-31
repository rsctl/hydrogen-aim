'use strict';

const { createHistogram } = require('node:perf_hooks');

class MotionWindow {
    constructor(id, t, x, y) {
        this.rows = new Float64Array(3 * 128);
        this.clear(id, t, x, y);
    }
    clear(id, t, x, y) {
        this.id = id;
        this.first = this.count = 0;
        this.originT = this.lastT = t;
        this.originX = this.lastX = x;
        this.originY = this.lastY = y;
        this.t = this.x = this.y = this.tt = this.tx = this.ty = 0;
    }
    add(i, sign) {
        const t = this.rows[i] - this.originT;
        const x = this.rows[i + 1] - this.originX;
        const y = this.rows[i + 2] - this.originY;
        this.t += sign * t;
        this.x += sign * x;
        this.y += sign * y;
        this.tt += sign * t * t;
        this.tx += sign * t * x;
        this.ty += sign * t * y;
    }
    push(id, t, x, y, span) {
        if (id !== this.id || t < this.lastT || t - this.lastT > span ||
            Math.hypot(x - this.lastX, y - this.lastY) > 60) this.clear(id, t, x, y);
        while (this.count && t - this.rows[this.first] > span) {
            this.add(this.first, -1);
            this.first = (this.first + 3) % this.rows.length;
            this.count--;
        }
        if (this.count * 3 === this.rows.length) {
            const grown = new Float64Array(this.rows.length * 2);
            grown.set(this.rows.subarray(this.first));
            grown.set(this.rows.subarray(0, this.first), this.rows.length - this.first);
            this.rows = grown;
            this.first = 0;
        }
        if (t - this.originT >= 1000) {
            this.originT = t; this.originX = x; this.originY = y;
            this.t = this.x = this.y = this.tt = this.tx = this.ty = 0;
            for (let j = 0; j < this.count; j++) this.add((this.first + j * 3) % this.rows.length, 1);
        }
        const i = (this.first + this.count * 3) % this.rows.length;
        this.rows[i] = this.lastT = t;
        this.rows[i + 1] = this.lastX = x;
        this.rows[i + 2] = this.lastY = y;
        this.add(i, 1);
        const n = ++this.count;
        if (n < 2 || t - this.rows[this.first] < 12) return { x: 0, y: 0 };
        const denom = n * this.tt - this.t * this.t;
        if (denom <= 0) return { x: 0, y: 0 };
        const vx = (n * this.tx - this.t * this.x) / denom;
        const vy = (n * this.ty - this.t * this.y) / denom;
        return Math.abs(vx) < 6 && Math.abs(vy) < 6 ? { x: vx, y: vy } : { x: 0, y: 0 };
    }
}

function createScanMeter() {
    const hist = typeof createHistogram === 'function' ? createHistogram() : null;
    let start = null, last = null, summary = null;
    return {
        record(from, to) {
            if (!hist || !Number.isFinite(to - from) || to < from) return;
            if (start === null || from - last > 1500) {
                start = from; hist.reset(); summary = null;
            }
            last = to;
            hist.record(Math.max(1, Math.round((to - from) * 1e6)));
            if (to - start < 1000) return;
            summary = { median: +(hist.percentile(50) / 1e6).toFixed(2),
                p95: +(hist.percentile(95) / 1e6).toFixed(2) };
            hist.reset();
            start = to;
        },
        current(t) { return last !== null && t - last < 1500 ? summary : null; }
    };
}
module.exports = { MotionWindow, createScanMeter };