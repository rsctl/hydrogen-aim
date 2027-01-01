'use strict';

const LIB = require('./flick-library.js');
const RATE = 120;
const { prepare, settle } = require('./flick-response.js');
const GRID = 240;
const TIME = [0.2819, 0.0617, 0.783, 0.0013, 0.0051, -0.0046];
const MOVE = [0.1479, 0.0227, 0.0556, -0.0041, 0.003, -0.0105];
const KEEP = 0.9;
const CALM = 0.4;
const CORE = 0.034;
const LEAD = [0.0873, 0.0258, 0.0002, 0.0082, -0.0034, 0.0123];
const REST = [0.1964, 0.0327, 0.0005, -0.0033, -0.0005, 0.0502];
const START_LATE = 0.0063;
const RISE = [-2.6919, 0.2241, 0, -0.0485, 0.017, -0.0836, 0.07];
const BRAKE = [-2.7118, 0.2469, 0.0439, -0.0166, -0.0044, -0.1085, 0.0309];
const MOVE_SHARE = 0.7;
const BLEND = 0.038;
const GLIDE = 0.028;
const TAIL = 0.07;
const LEAVE = 0.03;
const CROSS = 0.042;
const RATE_IN = 0.05;
const JOINT = 0.7;
const NEXT_SIZE = 0.7;
const SOFTEN = 3;
const SETTLE = 0.5;
const H0 = 0.15, H1 = 0.012;
const WAIT_LOW = 0.5, WAIT_HIGH = 1.9;

function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
function smooth01(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
function smoother01(x) { x = clamp(x, 0, 1); return x * x * x * (10 - 15 * x + 6 * x * x); }
function wrap(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function small(r) { return 12 / Math.max(3, r) - 1; }
function law(D, r, ang) {
    const a = Number.isFinite(ang) ? TIME[3] * Math.cos(ang) + TIME[4] * Math.sin(ang) + TIME[5] * Math.cos(2 * ang) : 0;
    return Math.max(0.1, TIME[0] + TIME[1] * Math.log(Math.max(8, D) / 300) + TIME[2] * small(r) / 12 + a);
}
function moveTime(D, r, ang) {
    return Math.max(0.07, MOVE[0] + MOVE[1] * Math.log(Math.max(8, D) / 300) + MOVE[2] * (1 / Math.max(3, r) - 1 / 12) + MOVE[3] * Math.cos(ang) + MOVE[4] * Math.sin(ang) + MOVE[5] * Math.cos(2 * ang));
}

function half(k, D, ang, r) { const l = Math.log(Math.max(20, D) / 300); return k[0] + k[1] * l + k[2] * l * l + k[3] * Math.cos(ang) + k[4] * Math.sin(ang) + k[5] * Math.cos(2 * ang) + k[6] * small(r); }
function moment(k, D, ang, r) { return k[0] + k[1] * Math.log(Math.max(20, D) / 300) + k[2] * Math.cos(ang) + k[3] * Math.sin(ang) + k[4] * Math.cos(2 * ang) + k[5] * small(r); }


function bend(y) {
    const n = y.length, m = new Float64Array(n), c = new Float64Array(n), h = 1 / RATE;
    for (let i = 1; i < n - 1; i++) {
        const k = 4 - c[i - 1];
        c[i] = 1 / k;
        m[i] = (6 * (y[i + 1] - 2 * y[i] + y[i - 1]) / (h * h) - m[i - 1]) / k;
    }
    for (let i = n - 2; i > 0; i--) m[i] -= c[i] * m[i + 1];
    return m;
}
function value(y, m, f) {
    const n = y.length, h = 1 / RATE, g = clamp(f, 0, n - 1.000001), i = Math.floor(g), b = g - i, a = 1 - b;
    return a * y[i] + b * y[i + 1] + ((a * a * a - a) * m[i] + (b * b * b - b) * m[i + 1]) * h * h / 6;
}
function slope(y, m, f) {
    const n = y.length, h = 1 / RATE, g = clamp(f, 0, n - 1.000001), i = Math.floor(g), b = g - i, a = 1 - b;
    return (y[i + 1] - y[i]) * RATE + ((1 - 3 * a * a) * m[i] + (3 * b * b - 1) * m[i + 1]) * h / 6;
}
function spot(e, t) { const f = e.n0 + t * RATE; return [value(e.x, e.mx, f), value(e.y, e.my, f)]; }
function pace(e, t) { const f = e.n0 + t * RATE; return [slope(e.x, e.mx, f), slope(e.y, e.my, f)]; }
function turned(z, p) { return [z[0] * p[0] - z[1] * p[1], z[1] * p[0] + z[0] * p[1]]; }
function ratio(p, q) { const d = Math.max(1e-6, q[0] * q[0] + q[1] * q[1]); return [(p[0] * q[0] + p[1] * q[1]) / d, (p[1] * q[0] - p[0] * q[1]) / d]; }
function mixed(a, b, w) { return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w]; }

for (const e of LIB) {
    e.mx = bend(e.x); e.my = bend(e.y);
    e.turn = wrap(e.aout - e.ain);
    const top = (t, D, a, from) => {
        const p = spot(e, t), w = pace(e, t), ux = Math.cos(a), uy = Math.sin(a);
        return { part: from + (p[0] * ux + p[1] * uy) / D, side: (p[1] * ux - p[0] * uy) / D, speed: Math.hypot(w[0], w[1]) / D, lean: wrap(Math.atan2(w[1], w[0]) - a), brisk: Math.log(Math.hypot(w[0], w[1]) / D * moveTime(D, 12, a)) };
    };
    e.lateOut = clamp(e.pout - moment(LEAD, e.Dout, e.aout, e.rout), -0.035, 0.035);
    e.lateIn = clamp(-e.pin - moment(REST, e.Dc, e.ain, e.r0), -0.05, 0.05);
    e.slowOut = clamp(Math.log(Math.max(0.02, e.pout - e.on)) - half(RISE, e.Dout, e.aout, e.rout), -0.4, 0.4);
    e.slowIn = clamp(Math.log(Math.max(0.02, e.land - e.pin)) - half(BRAKE, e.Din, e.ain, e.r1), -0.4, 0.4);
    e.go = top(e.pout, e.Dout, e.aout, 0); e.come = top(e.pin, e.Din, e.ain, 1);
    const v = pace(e, 0), c = Math.cos(e.aout), s = Math.sin(e.aout);
    e.vu = v[0] * c + v[1] * s; e.vv = -v[0] * s + v[1] * c;
}

function best(scored, variety) {
    scored.sort((a, b) => a[0] - b[0]);
    const k = Math.max(1, Math.round(1 + variety / 100 * 7));
    const pool = scored.slice(0, k).filter(x => x[0] <= scored[0][0] + 0.4 + variety / 100 * 1.5);
    const pick = pool[Math.floor(Math.random() * pool.length)] || scored[0];
    return { index: pick[1], cost: pick[0], entry: LIB[pick[1]] };
}
function used(recent, i) { const n = LIB.count; return recent && recent.some(k => k % n === i % n) ? 1.5 : 0; }
function leaving(live, variety, recent) {
    const scored = [];
    for (let i = 0; i < LIB.length; i++) {
        const e = LIB[i], d = Math.log(live.D / e.Dout) / 0.3, u = (live.vu - e.vu) / 1300, v = (live.vv - e.vv) / 1300;
        scored.push([d * d + (1 - Math.cos(live.ang - e.aout)) / 0.35 + u * u + v * v + (e.mirrored ? 2.5 : 0) + used(recent, i), i]);
    }
    return best(scored, variety);
}
function arriving(live, from, variety, recent) {
    const scored = [];
    for (let i = 0; i < LIB.length; i++) {
        const e = LIB[i], d = Math.log(live.D / e.Din) / 0.33, r = Math.log(live.r / e.r1) / 0.35;
        let c = d * d + r * r + (1 - Math.cos(live.ang - e.ain)) / 0.4 + (e.mirrored ? 2.5 : 0) + used(recent, i);
        if (Number.isFinite(live.turn)) {
            const t = wrap(live.turn - e.turn) / 0.36, o = Math.log(live.Dnext / e.Dout) / 0.5;
            c += t * t + o * o;
            if (live.rnext > 0) { const q = Math.log(live.rnext / e.rout) / NEXT_SIZE; c += q * q; }
        }
        if (from) {
            const a = from.go, b = e.come, side = (b.side - a.side) / 0.05, lean = wrap(b.lean - a.lean) / 0.12, size = Math.log(a.part + 1 - b.part) / 0.07, fast = (b.brisk - a.brisk) / 0.12;
            c += JOINT * (side * side + lean * lean + size * size + fast * fast);
        }
        scored.push([c, i]);
    }
    return best(scored, variety);
}

function gauss2() {
    let u = 0;
    while (u === 0) u = Math.random();
    return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()), -2.2, 2.2);
}
function vary(k, land) {
    return { b1: 0.006 * k * gauss2(), b2: 0.003 * k * gauss2(), ox: (land || 0) * gauss2(), oy: (land || 0) * gauss2() };
}

function corner(e, o) {
    const extra = Number.isFinite(o.turn) ? clamp(wrap(o.turn - e.turn), -0.7, 0.7) / 2 : 0;
    const a = wrap(o.ang - e.ain) + extra;
    let k = clamp(o.r1 / e.r1, 0.6, 1.6);
    if (o.micro > 0) {
        // Scale the recorded residual about the endpoint, never the endpoint itself.
        // Radius in CSS pixels keeps the transition independent of browser zoom.
        const px = o.dpr || 1, weight = smooth01((o.r1 / px - 7) / 12);
        const cap = Math.max(0.6, 0.90 * px);
        k -= clamp(o.micro, 0, 1) * weight * Math.max(0, k - cap);
    }
    return [k * Math.cos(a), k * Math.sin(a)];
}
function goal(e, o, z) {
    if (o.end) return o.end;
    const v = o.form, k = Math.hypot(z[0], z[1]), c = z[0] / k, s = z[1] / k, g = o.wide || 1;
    let wx = g * (e.qx * c - e.qy * s) + (v ? v.ox : 0), wy = g * (e.qx * s + e.qy * c) + (v ? v.oy : 0);
    const far = Math.hypot(wx, wy), top = clamp(1 - 1.4 / o.r1, 0.5, 0.9);
    if (far > top) { const q = top * (0.8 + 0.2 * Math.random()) / far; wx *= q; wy *= q; }
    return [o.tx + wx * o.r1, o.ty + wy * o.r1];
}

function rateOut(p, t) {
    const u = clamp((t - p.t0) / RATE_IN, 0, 1), v = u * (1 - u);
    return p.rate0 + (p.m1 - p.rate0) * smooth01(u) + 30 * p.late / RATE_IN * v * v;
}
function rateIn(p, t) {
    if (!(p.b > p.a)) return p.m2;
    const s = p.d > p.c ? smooth01((t - p.c) / (p.d - p.c)) : 0, m = p.m2 + (p.w - p.m2) * smooth01((t - p.a) / (p.b - p.a));
    return m + (p.rc - m) * s;
}
function spanOut(p) {
    let s = 0;
    const n = 40, h = (p.A.pout - p.t0) / n;
    for (let i = 0; i < n; i++) s += rateOut(p, p.t0 + (i + 0.5) * h) * h;
    return s;
}

function timing(p, o) {
    const A = p.A, B = p.B, slow = 100 / Math.max(20, o.speed), D = Math.max(4, Math.hypot(o.tx, o.ty)), least = Math.max(0, o.least || 0);
    const gentle = Math.pow(slow, o.uniform ? 1 : MOVE_SHARE) * clamp(o.soft || 1, 0.6, 1.8);
    const base1 = gentle * clamp(Math.exp(half(RISE, D, o.ang, o.r) - half(RISE, A.Dout, A.aout, A.rout) - CALM * A.slowOut), 0.7, 1.45);
    const base2 = gentle * clamp(Math.exp(half(BRAKE, D, o.ang, o.guess) - half(BRAKE, B.Din, B.ain, B.r1) - CALM * B.slowIn), 0.7, 1.45);
    const want = Math.max(least, Math.max(0.1, law(D, o.r, o.ang) + KEEP * (A.lateOut + B.lateIn)) * slow);
    if (!p.fixed) p.late = clamp(START_LATE * (small(o.r) - small(A.rout)), -0.009, 0.016);
    const g = clamp(Math.sqrt((A.go.speed / base1) / Math.max(0.1, B.come.speed / base2)), 0.8, 1.25);
    const short = -B.land < 0.045, calm = !short && -B.land > 0.055 + CORE;
    p.a = short ? 0 : B.land - 0.01; p.b = short ? 0 : Math.min(B.land + 0.035, -0.008);
    p.c = calm ? Math.max(p.b, -CORE) : 0; p.d = calm ? -0.012 : 0;
    const run = short ? -B.pin : p.a - B.pin + (p.b - p.a) / 2, core = calm ? (p.d - p.c) / 2 - p.d : 0, rest = short ? 0 : -B.pin - run - core;
    let f = 1;
    for (let i = 0; i < 4; i++) {
        if (!p.fixed) p.m1 = base1 * g * f;
        p.m2 = base2 / g * f;
        p.rc = gentle;
        p.tj = spanOut(p);
        const given = p.tj + p.m2 * run + p.rc * core;
        if (short) { p.w = p.rc = p.m2; if (i < 3) f = clamp(f * want / Math.max(0.02, given), 0.78, 1.35); continue; }
        p.w = (want - given) / rest;
        const lo = WAIT_LOW * slow, hi = WAIT_HIGH * slow;
        if (p.w < lo && i < 3) f = Math.max(0.86, f * (want - lo * rest - p.rc * core) / Math.max(0.02, given - p.rc * core));
        else if (p.w > hi && i < 3) f = Math.min(1.14, f * (want - hi * rest - p.rc * core) / Math.max(0.02, given - p.rc * core));
        p.w = clamp(p.w, lo, hi);
    }
    p.T = p.tj + p.m2 * run + p.w * rest + p.rc * core;
    if (!calm && !short) p.rc = p.w;
    if (p.T < least) {
        if (short) { p.m2 *= (least - p.tj) / Math.max(0.02, p.T - p.tj); p.w = p.rc = p.m2; } else { p.w += (least - p.T) / rest; if (!calm) p.rc = p.w; }
        p.T = least;
    }
    return p.T;
}

function build(p, o) {
    const A = p.A, B = p.B, D = Math.max(1, Math.hypot(o.tx, o.ty)), v = o.form;
    const zc = p.corner, E = p.end = goal(B, o, zc), share = clamp(A.go.part / Math.max(0.2, A.go.part + 1 - B.come.part), 0.2, 0.8), aside = (A.go.side + B.come.side) / 2;
    const mid = [E[0] * share - E[1] * aside, E[1] * share + E[0] * aside], zin = ratio([mid[0] - E[0], mid[1] - E[1]], spot(B, B.pin));
    const h0 = B.pin + H0 * (B.land - B.pin), h1 = Math.max(h0 + 0.05, B.land + H1);
    const land = t => { const q = turned(mixed(zin, zc, smooth01((t - h0) / (h1 - h0))), spot(B, t)); return [E[0] + q[0], E[1] + q[1]]; };
    const back = turned(p.z0, spot(A, p.t0)), vs = turned(p.z0, pace(A, p.t0)), dx = (o.vx || 0) - vs[0] / p.rate0, dy = (o.vy || 0) - vs[1] / p.rate0;
    const drift = tau => BLEND * -Math.expm1(-tau / BLEND);
    const gone = drift(p.tj), zout = p.fixed && p.zout ? p.zout : p.zout = ratio([mid[0] - dx * gone + back[0], mid[1] - dy * gone + back[1]], spot(A, A.pout));
    const n0 = Math.max(p.t0, Math.min(A.on, 0.03) - 0.01), n1 = n0 + Math.max(0.03, SETTLE * (A.pout - 0.008 - n0));
    const go = (t, tau) => { const q = turned(mixed(p.z0, zout, smooth01((t - n0) / (n1 - n0))), spot(A, t)), d = drift(tau); return [q[0] - back[0] + dx * d, q[1] - back[1] + dy * d]; };
    const n = Math.max(3, Math.ceil(p.T * GRID) + 2), m = Math.ceil(TAIL * GRID) + 2, xs = new Float64Array(n), ys = new Float64Array(n), step = 1 / GRID;
    const ca = Math.cos(o.ang), sa = Math.sin(o.ang), arrive = p.tj + p.m2 * Math.max(0.02, B.land - B.pin), cross = Math.max(0.004, Math.min(CROSS, p.tj - 0.004, p.T - p.tj - 0.006)), from = p.tj - cross;
    let ta = p.t0, tb = B.pin - cross / p.m2, clock = 0, last1 = null, last2 = null, x = 0, y = 0, joined = -1;
    for (let i = 0; i < n; i++) {
        const tau = Math.min(p.T, i * step), h = tau - clock;
        if (h > 0) {
            if (clock < p.tj + cross) ta += h / rateOut(p, ta + h / 2 / rateOut(p, ta));
            const g = Math.min(h, tau - from);
            if (g > 0) tb += g / rateIn(p, tb + g / 2 / rateIn(p, tb));
            clock = tau;
        }
        const w = smooth01((tau - step / 2 - from) / (2 * cross)), q1 = w < 1 ? go(ta, tau) : null, q2 = w > 0 ? land(Math.min(0, tb)) : null;
        if (w >= 1) { if (joined < 0) joined = i; x = q2[0]; y = q2[1]; }
        else if (w > 0 && last1) {
            const b = last2 || q2;
            x += (1 - w) * (q1[0] - last1[0]) + w * (q2[0] - b[0]); y += (1 - w) * (q1[1] - last1[1]) + w * (q2[1] - b[1]);
            if (!last2) { x += w * (q1[0] - last1[0]); y += w * (q1[1] - last1[1]); }
        } else { x = q1[0]; y = q1[1]; }
        last1 = q1; last2 = q2;
        xs[i] = x; ys[i] = y;
    }
    if (joined > 1) {
        const k = joined - 1, w = smooth01((k * step + step / 2 - from) / (2 * cross));
        const ex = xs[joined] - (xs[k] + (2 * xs[Math.min(n - 1, joined + 1)] - 2 * xs[joined]) / 2), ey = ys[joined] - (ys[k] + (2 * ys[Math.min(n - 1, joined + 1)] - 2 * ys[joined]) / 2);
        const s0 = Math.min(0.02, p.tj / 4), s1 = k * step;
        if (w >= 0) for (let i = 1; i <= k; i++) { const s = smoother01((i * step - s0) / Math.max(0.03, s1 - s0)); xs[i] += ex * s; ys[i] += ey * s; }
    }
    for (let pass = 0; pass < SOFTEN; pass++) for (const q of [xs, ys]) {
        const old = q.slice();
        for (let i = 2; i < n - 2; i++) {
            const k = 1 - smooth01((Math.abs(i * step - p.tj) - 0.02) / 0.035);
            if (k > 0) q[i] += k * ((old[i - 2] + 4 * old[i - 1] + 6 * old[i] + 4 * old[i + 1] + old[i + 2]) / 16 - old[i]);
        }
    }
    if (v) for (let i = 1; i < n; i++) {
        const u = clamp(Math.min(p.T, i * step) / Math.max(0.05, arrive), 0, 1), z = Math.sin(Math.PI * u), side = D * (v.b1 * z * z + v.b2 * z * Math.sin(2 * Math.PI * u));
        xs[i] -= side * sa; ys[i] += side * ca;
    }
    const ve = turned(zc, pace(B, 0)), sx = ve[0] / p.rc, sy = ve[1] / p.rc, stay = [new Float64Array(m), new Float64Array(m)], on = [new Float64Array(m), new Float64Array(m)];
    for (let i = 0; i < m; i++) {
        const t = i * step, d = GLIDE * -Math.expm1(-t / GLIDE), q = turned(zc, spot(B, phaseAfter(p, t)));
        stay[0][i] = E[0] + sx * d; stay[1][i] = E[1] + sy * d;
        on[0][i] = E[0] + q[0]; on[1][i] = E[1] + q[1];
    }
    p.xs = xs; p.ys = ys; p.last = Math.floor(p.T * GRID); p.stay = stay; p.on = on;
    p.click = p.T; p.limit = p.T + TAIL;
    prepare(p, o, GRID, arrive);
    return p;
}
function phaseAfter(p, t) { return LEAVE * -Math.expm1(-t / (LEAVE * p.rc)); }

function player(o, link, variety, recent) {
    const D = Math.max(1, Math.hypot(o.tx, o.ty)), ang = o.ang = Math.atan2(o.ty, o.tx), c = Math.cos(ang), s = Math.sin(ang), p = { fixed: false, linked: !!link };
    if (link) { p.A = link.entry; p.t0 = clamp(link.phase, -0.02, 0.03); p.z0 = link.z; p.rate0 = link.rate; }
    else {
        const vx = o.vx || 0, vy = o.vy || 0, pick = leaving({ D, ang, vu: vx * c + vy * s, vv: -vx * s + vy * c }, variety, recent), e = pick.entry;
        const a = wrap(ang - e.aout), k = clamp(D / e.Dout, 0.7, 1.4);
        p.A = e; p.t0 = o.fromRest ? Math.max(0, e.on - 0.015) : Math.min(o.skip || 0, 0.8 * e.on + 0.004); p.z0 = [k * Math.cos(a), k * Math.sin(a)]; p.rate0 = 100 / Math.max(20, o.speed); p.first = pick.index;
    }
    return arrange(p, o, variety, recent);
}
function arrange(p, o, variety, recent, elapsed = 0) {
    const D = Math.max(1, Math.hypot(o.tx, o.ty)), next = o.next;
    let turn, Dnext;
    if (next) { const nx = next[0] - o.tx, ny = next[1] - o.ty; Dnext = Math.max(8, Math.hypot(nx, ny)); turn = wrap(Math.atan2(ny, nx) - o.ang); }
    // A replan receives live radius estimates. Only the remaining time is ahead.
    const remaining = t => Math.max(0, t - elapsed);
    const radius = t => o.radiusAt ? o.radiusAt(remaining(t)) : o.r;
    const estimate = law(D, o.r, o.ang) * 100 / Math.max(20, o.speed);
    const guess = o.guess = radius(estimate);
    const rnext = next && next[2] > 0 ? Math.max(3, next[2] + (next[3] || 0) * remaining(estimate)) : 0;
    const pick = arriving({ D, r: guess, ang: o.ang, turn, Dnext, rnext }, p.A, variety, recent);
    p.B = pick.entry; p.pick = pick; p.turn = turn; p.ahead = Dnext;
    timing(p, o);
    o.r1 = Math.max(1, radius(p.T)); o.turn = turn;
    p.corner = corner(p.B, o);
    p.o = o;
    build(p, o);
    const need = o.top > 0 ? (o.gone + travelled(p)) / o.top - o.since + 0.002 : 0;
    if (p.T < need) {
        o.least = need;
        timing(p, o);
        if (o.micro !== undefined) {
            o.r1 = Math.max(1, radius(p.T));
            p.corner = corner(p.B, o);
        }
        build(p, o);
    }
    return p;
}
function travelled(p) {
    let s = 0;
    for (let i = 1; i <= p.last; i++) s += Math.hypot(p.xs[i] - p.xs[i - 1], p.ys[i] - p.ys[i - 1]);
    return s;
}
function replan(p, next, variety, recent, tau) {
    const exact = p.o.micro !== undefined, h = 0.00001;
    const was = at(p, tau, false);
    const before = exact ? at(p, tau + h, false) : null;
    p.fixed = true;
    p.o.next = next;
    p.shift = null;
    // Leave enough time to remove the positional offset before the endpoint.
    if (exact) p.o.least = Math.max(p.o.least || 0, tau + 0.04);
    arrange(p, p.o, variety, recent, exact ? tau : 0);
    const now = at(p, tau, false);
    const shift = { x: was[0] - now[0], y: was[1] - now[1], from: tau, to: tau < p.tj - CROSS ? Math.max(tau + 0.02, Math.min(p.T, p.tj + 0.03)) : tau + 0.07 };
    if (exact) {
        const after = at(p, tau + h, false);
        // Match the old tangent too, even on a second replan during the blend.
        shift.vx = ((before[0] - was[0]) - (after[0] - now[0])) / h;
        shift.vy = ((before[1] - was[1]) - (after[1] - now[1])) / h;
        shift.to = Math.min(p.T, shift.to);
    }
    p.shift = shift;
    return p;
}
function canReplan(p, tau) {
    if (tau < p.tj - CROSS - 0.006) return true;
    return !Number.isFinite(p.turn) && tau < p.tj + p.m2 * (p.B.land - p.B.pin) - 0.025;
}

function canSwap(p, tau) { return tau < p.tj + p.m2 * (p.B.land - p.B.pin) - 0.045; }

function sample(xs, ys, n, f) {
    const g = clamp(f, 0, n - 1), i = Math.min(n - 2, Math.floor(g)), t = g - i, t2 = t * t, t3 = t2 * t;
    const on = a => {
        const y1 = a[i], y2 = a[i + 1], m1 = i > 0 ? (y2 - a[i - 1]) / 2 : y2 - y1, m2 = i + 2 < n ? (a[i + 2] - y1) / 2 : y2 - y1;
        return (2 * t3 - 3 * t2 + 1) * y1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * y2 + (t3 - t2) * m2;
    };
    return [on(xs), on(ys)];
}
function at(p, tau, clicked) {
    const q = path(p, tau, clicked), s = p.shift;
    if (!s || tau >= s.to) return q;
    const dt = tau - s.from, u = clamp(dt / (s.to - s.from), 0, 1), k = 1 - smoother01(u);
    if (s.vx !== undefined) {
        // Unit derivative at the splice, zero displacement and slope at the end.
        const blend = Math.max(0, dt) * (1 - u) ** 3 * (1 + 3 * u);
        return [q[0] + s.x * k + s.vx * blend, q[1] + s.y * k + s.vy * blend];
    }
    return [q[0] + s.x * k, q[1] + s.y * k];
}
function path(p, tau, clicked) {
    if (tau >= p.T) { const q = clicked ? p.on : p.stay; return sample(q[0], q[1], q[0].length, (tau - p.T) * GRID); }
    const f = Math.max(0, tau) * GRID;
    if (f <= p.last) return sample(p.xs, p.ys, Math.max(2, p.last + 1), f);
    const w = (f - p.last) / Math.max(1e-6, p.T * GRID - p.last), x = p.xs[p.last], y = p.ys[p.last];
    return [x + (p.end[0] - x) * w, y + (p.end[1] - y) * w];
}
function linkOf(p, tau) {
    const t = tau - p.T;
    return t <= 0 ? { entry: p.B, z: p.corner, rate: p.rc, phase: t / p.rc } : { entry: p.B, z: p.corner, rate: p.rc * Math.exp(Math.min(1.2, t / (LEAVE * p.rc))), phase: phaseAfter(p, t) };
}

module.exports = { LIB, settle, player, replan, canReplan, canSwap, at, linkOf, law, moveTime, vary };