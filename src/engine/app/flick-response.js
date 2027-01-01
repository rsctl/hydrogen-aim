'use strict';

// Local edits of the recorded trajectory. Distances in the calibration
// tables are CSS pixels. The replay grid and live feedback use device pixels.
function unit(x) { return Math.max(0, Math.min(1, x)); }
function ease(x) { x = unit(x); return x * x * (3 - 2 * x); }
function length(x, y, i, j) { return Math.hypot(x[j] - x[i], y[j] - y[i]); }

// Find the first low-speed trough after the main pulse, not a slow point
// at the beginning of the take or a later stop during a correction.
function trough(p, grid, arrival) {
    const n = p.last, v = new Float64Array(n + 1);
    const h = Math.max(1, Math.round(grid / 120));
    let peak = 0;
    for (let i = h; i <= n - h; i++) {
        v[i] = length(p.xs, p.ys, i - h, i + h);
        if (i <= grid * (p.tj + 0.035) && v[i] > v[peak]) peak = i;
    }
    if (!peak || v[peak] <= 0) return 0;
    for (let i = peak + 2 * h; i < Math.min(n - h, (arrival + 0.055) * grid); i++) {
        if (v[i] <= 0.18 * v[peak] && v[i] <= v[i - 1] && v[i] <= v[i + 1]) return i;
    }
    return 0;
}

// Interpolate observed median and upper-decile excursions at four distances.
function band(d) {
    const bins = [[100, 4.57, 7.80], [250, 3.34, 7.27], [450, 2.85, 5.40], [700, 1.97, 4.43]];
    let i = 1;
    while (i < bins.length - 1 && d > bins[i][0]) i++;
    const a = bins[i - 1], b = bins[i], u = unit((d - a[0]) / (b[0] - a[0]));
    return [1, 2].map(k => d * (a[k] + u * (b[k] - a[k])) / 100);
}

function shape(p, o, grid, stop, px, d) {
    const x = p.xs, y = p.ys, frame = Math.round(grid / 60);
    const chord = length(x, y, 0, stop);
    if (stop < 3 * frame || chord < 0.5 * d * px) return;
    const nx = (y[0] - y[stop]) / chord, ny = (x[stop] - x[0]) / chord;
    const side = i => ((x[i] - x[0]) * nx + (y[i] - y[0]) * ny) / px;
    let hi = 0, lo = 0;
    for (let i = 1; i < stop; i++) {
        const s = side(i);
        hi = Math.max(hi, s); lo = Math.min(lo, s);
    }
    const signed = hi >= -lo ? hi : lo, dev = Math.abs(signed);
    const both = Math.min(hi, -lo) > Math.max(3, 0.012 * d);
    const [mid, upper] = band(d);
    const lateral = ((o.vx || 0) * nx + (o.vy || 0) * ny) / (60 * px);
    const entry = 0.5 * side(2 * frame);
    const support = ease((Math.sign(signed) * (0.7 * entry + 0.3 * lateral) - 0.5) / 3);
    const strength = unit(o.pathControl);
    // Keep the sign and zero crossings of both lobes. A real sideways
    // start supports a stronger bow. Never add a bow to a straight line.
    // The reference also contains large mid-flight bows without lateral entry.
    // Limit only the excess beyond that range, never the whole excursion.
    const excess = unit(1 - Math.max(1.8 * upper, 0.11 * d) / Math.max(dev, 0.01));
    const short = 1 - ease((d - 125) / 190), long = ease((d - 430) / 245);
    // Only support an existing bow on the side of a competing target.
    const bias = o.competition && o.next ? ((o.next[0] - o.tx) * nx + (o.next[1] - o.ty) * ny) / px : 0;
    const pull = 0.16 * (o.competition || 0) * ease(Math.sign(signed) * bias / 40) * support;
    const gain = 1 + (both ? 0 : (pull + 0.18 + 0.19 * short - 0.26 * long + 0.20 * support) * ease(dev / mid)
        * (1 - ease((dev - mid) / ((1.36 - 0.25 * short) * upper - mid)))) - 0.65 * excess * (1 - support);
    const linear = !both && dev < Math.max(3, 0.04 * d);
    const offset = Float64Array.from({ length: stop + 1 }, (_, i) => side(i));
    for (let i = 2; i <= stop - 2; i++) {
        const w = strength * ease((Math.min(i, stop - i) - 1) / (2 * frame));
        // Amplify the broad bend only. A short kink on a nearly straight
        // take should not also get amplified as part of that bend.
        const a = Math.max(0, i - frame), b = Math.min(stop, i + frame);
        const bend = (offset[a] + 2 * offset[i] + offset[b]) / 4;
        const delta = (gain - 1) * bend + (linear ? 0.38 * (bend - offset[i]) : 0);
        const shift = w * px * delta;
        x[i] += nx * shift; y[i] += ny * shift;
    }
    if (!linear) return;
    // Reduce an isolated step that is at least 40% faster than adjacent
    // steps. Keep broad peaks, acceleration and braking intact.
    const ox = x.slice(0, stop + 1), oy = y.slice(0, stop + 1);
    const h = Math.floor(frame / 2);
    let peak = 0;
    for (let i = frame; i <= stop; i++) peak = Math.max(peak, length(ox, oy, i - frame, i));
    const weights = new Float64Array(stop + 1);
    for (let i = frame; i <= stop - 2 * frame; i++) {
        const v = length(ox, oy, i, i + frame);
        if (v < 0.45 * peak) continue;
        const adjacent = length(ox, oy, i - frame, i) + length(ox, oy, i + frame, i + 2 * frame);
        const spike = ease((2 * v / Math.max(px, adjacent) - 1.4) / 0.35);
        if (!spike) continue;
        for (let j = i - frame; j <= i + 2 * frame; j++)
            weights[j] = Math.max(weights[j], spike * ease(1 - Math.abs(j - i - h) / (frame + h)));
    }
    for (let i = h; i <= stop - h; i++) {
        const k = (0.22 + 0.14 * (o.load || 0)) * strength * weights[i] * ease((Math.min(i, stop - i) - 1) / frame);
        x[i] += k * (ox[i - h] + ox[i + h] - 2 * ox[i]);
        y[i] += k * (oy[i - h] + oy[i + h] - 2 * oy[i]);
    }
}

function prepare(p, o, grid, arrival) {
    p.brake = null;
    if (o.end || !(o.pathControl > 0 || o.brakeControl > 0)) return;
    const px = o.dpr || 1, d = Math.hypot(o.tx, o.ty) / px;
    if (d < 40) return;
    const stop = trough(p, grid, arrival);
    if (o.pathControl > 0) shape(p, o, grid, stop || p.last, px, d);
    if (o.brakeControl > 0 && stop && p.T - stop / grid >= 0.025) {
        p.grid = grid;
        p.brake = stop / grid;
    }
}

// Once per flick. Only touch samples beyond the interpolation support of
// the last emitted position. The next take and the time of the click stay put.
function settle(p, time, dx, dy, radius, predicted) {
    if (p.brake == null || time < p.brake || (p.shift && time < p.shift.to)) return;
    const late = time - p.brake;
    p.brake = null;
    if (late > 0.025 || ![time, dx, dy, radius, predicted].every(Number.isFinite)) return;
    const px = p.o.dpr || 1, grid = p.grid, k = Math.floor(time * grid) + 2;
    const duration = p.T - k / grid;
    if (duration < 0.016 || Math.min(radius, predicted) < 2 * px) return;
    const x = p.xs, y = p.ys, last = p.last;
    let arc = Math.hypot(p.end[0] - x[last], p.end[1] - y[last]);
    for (let i = k + 1; i <= last; i++) arc += length(x, y, i - 1, i);
    if (arc < 2 * px) return;
    const amount = unit(p.o.brakeControl);
    const ex = p.end[0] - x[k], ey = p.end[1] - y[k], chord = Math.hypot(ex, ey);
    const travel = length(x, y, k - 2, k);
    const error = Math.hypot(dx, dy);
    const gap = (error + travel - Math.min(radius, predicted)) / px;
    // With room to spare, suppress the extra pulse. The original endpoint
    // is kept for rim hits, outside returns and targets shrinking under us.
    const inside = ease((-gap - 1.75) / 4.5);
    const budget = 3.65 * px + Math.min(3.0 * px, 0.23 * error);
    const scale = 1 - amount * inside * unit(1 - budget / arc);
    // Remove a detour only when the recorded return is wasteful. Preserve
    // the full correction vector, including overshoot and lateral returns.
    const direct = chord > 0 ? Math.max(0, (ex * dx + ey * dy) / chord) : 0;
    const excess = ease((arc - chord - px) / Math.max(3 * px, 0.45 * arc));
    const weight = amount * (1 - inside) * excess * (0.10 + 0.25 * unit(direct / Math.max(px, error)))
        * (1 - ease((gap - 10) / 15));
    if (scale === 1 && !weight) return;
    for (let i = k + 1; i <= last; i++) {
        const u = (i - k) / (duration * grid), s = ease(u);
        const gain = 1 + (scale - 1) * ease((i - k) / 3);
        const mix = weight * ease(Math.min(u, 1 - u) * 5);
        x[i] = x[k] + gain * ((1 - mix) * (x[i] - x[k]) + mix * s * ex);
        y[i] = y[k] + gain * ((1 - mix) * (y[i] - y[k]) + mix * s * ey);
    }
    if (scale === 1) return;
    // Translate both post-click continuations and restore the departure
    // tangent gradually so the next recorded take can still link to it.
    for (let j = 0; j < 2; j++) {
        const old = p.end[j], end = old + (scale - 1) * (j ? ey : ex);
        for (const a of [p.stay[j], p.on[j]]) for (let i = 0; i < a.length; i++)
            a[i] = end + (a[i] - old) * (scale + (1 - scale) * ease(i / (0.032 * grid)));
        p.end[j] = end;
    }
}

module.exports = { prepare, settle };
