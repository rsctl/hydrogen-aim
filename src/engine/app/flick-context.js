'use strict';

// All thresholds below are practice-model assumptions in CSS pixels and seconds.
// Evidence about a second target expires as soon as the live snapshot changes.
const unit = x => Math.min(1, Math.max(0, x));
const enabled = c => c.smoothMode === 'flicking' && c.fmSource === 'recorded' && c.fmScenario === 'exactAiming';

function rival(f, snap, sec) {
    const a = snap.next, k = f.px;
    if (!a || a.id == null || a.id === f.id || !(a.r > 0)) return null;
    const x = a.x - f.tx / k, y = a.y - f.ty / k, d = Math.hypot(x, y);
    const r = a.r / k, current = f.r / k;
    if (!(d >= Math.max(38, r + current + 4) && d < 230 && r >= 0.65 * current)) return null;
    const prev = f.rival;
    const same = prev && prev.id === a.id && Math.hypot(x - prev.x, y - prev.y) < 6;
    const weight = unit((230 - d) / 130) * unit(r / Math.max(2, current) - 0.35);
    return { id: a.id, x, y, r, d, weight, since: same ? prev.since : sec };
}

function difficulty(f, dx, dy, predicted) {
    const d = Math.hypot(dx, dy) / f.px, r = Math.max(2, predicted / f.px);
    const reach = unit(Math.log2(1 + d / (2 * r)) / 6);
    const small = unit((20 - r) / 13), shrink = unit(3 * (1 - predicted / f.r));
    const forward = (dx * f.cvx + dy * f.cvy) / (f.px * f.px * Math.max(1, d));
    const sideways = Math.abs(dx * f.cvy - dy * f.cvx) / (f.px * f.px * Math.max(1, d));
    const carry = unit((Math.max(0, forward) + sideways) / 500);
    const tie = f.rival ? f.rival.weight : 0;
    const risk = Math.min(1.55, 0.78 * reach + 0.56 * small + 0.48 * shrink + 0.35 * tie + 0.18 * carry);
    const kind = shrink > 0.35 || d <= 40 ? 'early' : forward > 230 && forward > sideways ? 'overshoot' : 'short';
    return { risk: risk < 0.32 ? 0 : risk, kind, reach, tie, shrink, carry };
}

// Same accuracy bonus per hit as the reference, with the requested miss budget.
// The score alone does not identify reaction time or a unique movement profile.
function cadence(goal, misses, weight) {
    if (!(goal > 0 && goal < 42612 && weight > 0)) return 0;
    const hits = (goal + 50 * Math.max(0, misses)) / (100 + 9912 / 331);
    return unit((331 / hits - 1) / 0.09) * unit(weight);
}
function pace(o, load, ctx, retry) {
    if (!load) return;
    // Prefer preserving the start of the recorded take to stretching its peak.
    const cost = unit(0.30 + 0.35 * ctx.reach + 0.25 * ctx.tie + (retry ? 0.25 : 0));
    o.skip *= 1 - load * cost;
    const excess = Math.max(0, o.speed - 103);
    o.speed -= load * cost * excess * excess / (excess + 5);
    o.load = load;
}

function review(f, sec, last, strength) {
    const a = f.rival, e = f.residual;
    if (!a || !e || !(strength > 0) || sec - a.since < 0.033 || sec - last < 5 ||
        sec - e.at > 0.06 || f.reviewed || f.leaveAt || f.initial || f.rate < -f.r * 2) return null;
    // The attempted click has to be close to the rim and on the rival's side,
    // or the last motion must already have a component towards it.
    const error = Math.hypot(e.x, e.y), r = f.r / f.px;
    if (error < 0.65 * r || error > r + 14) return null;
    const alignment = -(e.x * a.x + e.y * a.y) / Math.max(1, error * a.d);
    const along = (f.lvx * a.x + f.lvy * a.y) / (f.px * a.d);
    const evidence = unit(0.65 * Math.max(0, alignment) + 0.35 * unit(along / 240) + 0.40 * a.weight);
    if (alignment < -0.25 || evidence * strength < 0.57) return null;
    const x = a.x + e.x, y = a.y + e.y, d = Math.hypot(x, y);
    const travel = Math.min(180, d - a.r - 3 - 8 * (1 - evidence));
    if (!(travel > 14)) return null;
    const duration = Math.max(0.08 + 0.00044 * travel, 1.9 * travel / 2400);
    return { id: a.id, at: sec, duration, x: f.px * travel * x / d, y: f.px * travel * y / d, u: 0 };
}

module.exports = { enabled, rival, difficulty, cadence, pace, review };
