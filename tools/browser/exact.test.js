'use strict';

// Offline only. No browser, Windows input, account or network required.
const assert = require('node:assert/strict');
const test = require('node:test');
const D = require('../../src/engine/app/defs');
const F = require('../../src/engine/app/flick-model');
const R = require('../../src/engine/app/flick-replay');

function seeded(fn) {
    const original = Math.random;
    let seed = 17;
    Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
    try { return fn(); } finally { Math.random = original; }
}

function make(o) {
    return seeded(() => R.player({ tx: 380, ty: -120, speed: 102, r: 24, micro: 1, ...o }, null, 40, []));
}
function gap(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
function checkEnd(p) {
    assert.ok(gap(R.at(p, p.T, true), p.end) < 1e-7);
    assert.ok(gap(R.at(p, p.T, false), p.end) < 1e-7);
    assert.ok(R.at(p, p.limit, true).every(Number.isFinite));
}

test('old settings migrate once, keeping user choices and auto click off', () => {
    const old = { ...D.defaults(), smoothMode: 'flicking', fmSpread: 13, fmAutoClick: false };
    delete old.fmMicroControl;
    const c = D.migrate(old);
    assert.equal(c.fmMicroControl, 100);
    assert.equal(c.fmSpread, 13);
    assert.equal(c.fmAutoClick, false);
    assert.equal(D.normalize(D.migrate({ ...c, fmMicroControl: 0 })).fmMicroControl, 0);
    assert.equal(D.FLICK_SCENARIOS.exactAiming.values.fmMicroControl, 100);
});

test('only recorded Exact Aiming uses this setting, including after zoom', () => {
    const c = { ...D.defaults(), smoothMode: 'flicking', fmInitial: false, fmAutoClick: false,
        fmMicroControl: 65, fmScoreTarget: 0, fmMisses: 0 };
    function run(patch) {
        const state = {}, cfg = { ...c, ...patch };
        seeded(() => F.step(state, { id: 1, traceRadius: 22, dpr: 1.25, x: 300, y: 200 },
            1000, 0.004, 375, 250, cfg));
        return state.flickModel.player?.o;
    }
    assert.equal(run({}).micro, 0.65);
    assert.equal(run({}).dpr, 1.25);
    assert.equal(run({ fmScenario: 'custom' }).micro, undefined);
    assert.equal(run({ smoothMode: 'videoTrace', fmUniform: 1 }).micro, undefined);
    assert.equal(run({ fmSource: 'model' }), undefined);
});

test('small-target motion is unchanged and larger corrections taper without moving the endpoint', () => {
    const small = make({ r: 7 }), original = make({ r: 7, micro: undefined });
    assert.deepEqual(small.xs, original.xs);
    assert.deepEqual(small.ys, original.ys);
    const a = make({ r: 34, micro: 0 }), b = make({ r: 34, micro: 0.5 }), c = make({ r: 34 });
    assert.deepEqual(a.xs, make({ r: 34, micro: undefined }).xs);
    assert.ok(Math.hypot(...a.corner) > Math.hypot(...b.corner));
    assert.ok(Math.hypot(...b.corner) > Math.hypot(...c.corner));
    assert.equal(a.T, c.T);
    assert.ok(gap(a.end, c.end) < 1e-8);
    for (const p of [small, a, b, c]) checkEnd(p);
});

test('retiming a growing target updates the radius at the actual end', () => {
    const radiusAt = t => 8 + 10 * t;
    const p = make({ r: 8, top: 900, since: 0, gone: 0, radiusAt });
    assert.ok(p.T > 0.4);
    assert.equal(p.o.r1, radiusAt(p.T));
    checkEnd(p);
});

test('two changes of the next target preserve position, tangent and live remaining time', () => seeded(() => {
    const radiusAt = t => 25 - 8 * t;
    const p = make({ radiusAt, pathControl: 1, brakeControl: 1 }), h = 1e-5;
    for (const tau of [p.tj * 0.7, p.tj * 0.92]) {
        const before = R.at(p, tau), next = R.at(p, tau + h);
        R.replan(p, [500 - tau * 9000, 300, 12, 4], 40, [], tau);
        assert.ok(gap(before, R.at(p, tau)) < 1e-8);
        assert.ok(gap(next, R.at(p, tau + h)) / h < 0.1);
        assert.equal(p.o.r1, radiusAt(p.T - tau));
        assert.ok(p.shift.to <= p.T);
        checkEnd(p);
    }
}));

test('all recorded directions and their reflections stay finite through replanning', () => seeded(() => {
    for (const e of R.LIB) {
        const tx = e.Din * Math.cos(e.ain), ty = e.Din * Math.sin(e.ain);
        const p = R.player({ tx, ty, speed: e.mirrored ? 150 : 50, r: e.r1, micro: 1, pathControl: 1, brakeControl: 1 }, null, 40, []);
        const t = p.tj * 0.8;
        R.replan(p, [tx + 50, ty + 200, 9, 0], 40, [], t);
        for (let time = t; time < p.limit; time += 1 / 240) {
            const pos = R.at(p, time, time >= p.T);
            assert.ok(pos.every(Number.isFinite));
            R.settle(p, time, tx - pos[0], ty - pos[1], e.r1, e.r1);
            assert.deepEqual(R.at(p, time, time >= p.T), pos);
        }
        checkEnd(p);
    }
}));

test('3.3 controls migrate independently and preserve opt-outs', () => {
    const old = { ...D.defaults(), smoothMode: 'flicking', fmAutoClick: false, fmMicroControl: 45 };
    delete old.fmPathControl;
    delete old.fmBrakeControl;
    const cfg = D.normalize(D.migrate(old));
    for (const key of ['fmPathControl', 'fmBrakeControl']) {
        assert.equal(cfg[key], 100);
        assert.equal(D.FLICK_SCENARIOS.exactAiming.values[key], 100);
        assert.equal(D.normalize(D.migrate({ ...cfg, [key]: 0 }))[key], 0);
    }
    assert.equal(cfg.fmMicroControl, 45);
    assert.equal(cfg.fmAutoClick, false);
});

test('path control respects the recording at zero and leaves the first tangent and stop alone', () => {
    const a = make({}), b = make({ pathControl: 0, brakeControl: 0 });
    const c = make({ pathControl: 1, brakeControl: 1 });
    assert.deepEqual(a.xs, b.xs);
    assert.deepEqual(a.ys, b.ys);
    assert.equal(b.brake, null);
    assert.ok(c.brake > c.tj);
    assert.notDeepEqual(a.xs, c.xs);
    assert.deepEqual(R.at(a, 0), R.at(c, 0));
    assert.deepEqual(R.at(a, 1 / 240), R.at(c, 1 / 240));
    assert.deepEqual(R.at(a, c.brake), R.at(c, c.brake));
    assert.deepEqual(a.end, c.end);
    for (const opts of [{ tx: 30, ty: 0 }, { tx: 70, ty: 0, dpr: 2 }, { end: [412, -120] }]) {
        const p = make(opts), q = make({ ...opts, pathControl: 1, brakeControl: 1 });
        assert.deepEqual(p.xs, q.xs);
        assert.deepEqual(p.ys, q.ys);
        assert.equal(q.brake, null);
    }
});

function remaining(p, t) {
    let s = 0, a = R.at(p, t);
    for (let i = 1; i <= 64; i++) {
        const b = R.at(p, t + (p.T - t) * i / 64);
        s += gap(a, b);
        a = b;
    }
    return s;
}

test('the same take keeps its return outside, on the rim or shrinking and settles once inside', () => {
    const opts = { brakeControl: 1, pathControl: 1 };
    const original = make(opts), t = original.brake + 0.001;
    const past = R.at(original, t), end = original.end.slice();
    assert.ok(t > 0.02);
    for (const [dx, dy, future] of [[26, 1, 24], [-30, -5, 24], [0, 25, 24], [24, 0, 24], [9, 0, 6]]) {
        const p = make(opts);
        R.settle(p, t, dx, dy, 24, future);
        assert.deepEqual(p.end, end);
        assert.deepEqual(R.at(p, t), past);
        checkEnd(p);
    }
    const a = make(opts), b = make({ ...opts, brakeControl: 0.5 });
    for (const p of [a, b]) {
        R.settle(p, t - 0.01, 2, 3, 24, 24);
        assert.equal(p.brake, original.brake);
        R.settle(p, t, 2, 3, 24, 24);
        assert.equal(p.brake, null);
        assert.deepEqual(R.at(p, t), past);
        assert.deepEqual(R.at(p, t + 1e-6), R.at(original, t + 1e-6));
        assert.equal(p.T, original.T);
        assert.equal(p.click, original.click);
        const saved = p.end.slice();
        R.settle(p, t + 0.01, 0, 0, 24, 24);
        assert.deepEqual(p.end, saved);
        assert.ok(gap(R.at(p, p.T - 1e-7), saved) < 0.001);
        checkEnd(p);
    }
    assert.ok(remaining(a, t) < remaining(b, t));
    assert.ok(remaining(b, t) < remaining(original, t));
});

test('live ticks feed the measured residual only to recorded Exact Aiming', () => seeded(() => {
    const cfg = { ...D.defaults(), smoothMode: 'flicking', fmInitial: false, fmAutoClick: false,
        fmScoreTarget: 0, fmMisses: 0, fmPathControl: 85, fmBrakeControl: 95 };
    for (const patch of [{}, { fmScenario: 'custom' }, { smoothMode: 'videoTrace', fmUniform: 1 }]) {
        const state = {}, snap = { id: 42, traceRadius: 32, dpr: 1.25, x: 300, y: 200 };
        const c = { ...cfg, ...patch };
        F.step(state, snap, 1000, 0.004, 375, 250, c);
        const p = state.flickModel.player;
        if (Object.keys(patch).length) {
            assert.equal(p.o.pathControl, undefined);
            assert.equal(p.o.brakeControl, undefined);
            continue;
        }
        assert.equal(p.o.pathControl, 0.85);
        assert.equal(p.o.brakeControl, 0.95);
        const before = p.end.slice(), brake = p.brake;
        assert.ok(brake > 0);
        for (let i = 1; i <= Math.ceil(brake / 0.004) + 2; i++) {
            const out = F.step(state, snap, 1000 + 4 * i, 0.004, 2, -4, c);
            assert.ok(!out || out.every(Number.isFinite));
        }
        assert.equal(p.brake, null);
        assert.notDeepEqual(p.end, before);
        checkEnd(p);
    }
}));

test('a stale or invalid observation cannot change the terminal position', () => {
    for (const [delay, dx] of [[0.04, 0], [0, NaN]]) {
        const p = make({ brakeControl: 1 });
        const end = p.end.slice(), xs = p.xs.slice(), ys = p.ys.slice();
        R.settle(p, p.brake + delay, dx, 0, 24, 24);
        assert.deepEqual(p.end, end);
        assert.deepEqual(p.xs, xs);
        assert.deepEqual(p.ys, ys);
    }
});

test('a straight take stays straight and signed lobes survive the bend adjustment', () => {
    const response = require('../../src/engine/app/flick-response');
    function shape(dpr, amplitude, cycles) {
        const xs = Float64Array.from({ length: 49 }, (_, i) => dpr * 5 * i);
        const ys = Float64Array.from(xs, (_, i) => dpr * amplitude * Math.sin(cycles * Math.PI * i / 48));
        const p = { xs, ys, last: 48, tj: 0.1, T: 0.2 };
        response.prepare(p, { tx: 240 * dpr, ty: 0, dpr, pathControl: 1 }, 240, 0.2);
        return Array.from(p.ys, y => y / dpr);
    }
    assert.ok(shape(1, 0, 1).every(y => y === 0));
    const two = shape(1, 12, 2);
    assert.ok(two[12] > 0 && two[36] < 0);
    assert.deepEqual(shape(1, 10, 1), shape(2, 10, 1));
    assert.ok(shape(1, 10, 1)[24] > 10);
});

const Context = require('../../src/engine/app/flick-context');
const practice = { ...D.defaults(), ...D.FLICK_SCENARIOS.exactAiming.values, smoothMode: 'flicking',
    fmInitial: false, fmAutoClick: true, fmTremor: 0, fmMaxAccel: 0, fmScoreTarget: 40000,
    fmMisses: 0, fmMissChance: 0, fmChangeMind: 0, fmMissLeave: 0 };

test('3.4 settings migrate once without re-enabling off switches', () => {
    const c = { ...practice, fmAutoClick: false, fmDecisions: 0 };
    delete c.fmCadence;
    const up = D.normalize(D.migrate(c));
    assert.equal(up.fmCadence, 100);
    assert.equal(up.fmDecisions, 0);
    assert.equal(up.fmAutoClick, false);
    assert.equal(D.migrate({ ...up, fmCadence: 0 }).fmCadence, 0);
});

test('score load only damps boosts and preserves easy and manual takes', () => {
    const load = Context.cadence(40000, 12, 1);
    assert.ok(load > 0 && load < 1);
    assert.ok(Context.cadence(41000, 12, 1) < load);
    assert.ok(Context.cadence(40000, 18, 1) < load);
    assert.equal(Context.cadence(42612, 8, 1), 0);
    assert.equal(Context.cadence(0, 12, 1), 0);
    assert.equal(Context.cadence(40000, 12, 0), 0);
    const a = { speed: 118, skip: 0.022 }, b = { speed: 92, skip: 0.022 };
    Context.pace(a, load, { reach: 1, tie: 1 }, true);
    Context.pace(b, load, { reach: 0, tie: 0 }, false);
    assert.ok(a.speed < 118 && a.speed > 103 && b.speed === 92);
    assert.ok(a.skip < b.skip && b.skip < 0.022);
    function options(overrides) {
        const ms = { flickKill: 0.98 };
        seeded(() => F.step(ms, { id: 2, x: 400, y: 150, dpr: 1, traceRadius: 11 }, 1000, 0.004,
            300, 50, { ...practice, ...overrides }));
        return ms.flickModel.player.o;
    }
    assert.ok(options({}).skip < options({ fmCadence: 0 }).skip);
    for (const x of [{ fmByScore: false }, { fmScenario: 'custom' }, { smoothMode: 'videoTrace' }, { fmScoreTarget: 42612 }])
        assert.equal(options(x).load, undefined);
});

test('reach, carry and shrinking radius explain the edge error type', () => {
    const f = { px: 1, r: 24, cvx: 0, cvy: 0 };
    const easy = Context.difficulty(f, 50, 0, 24), reach = Context.difficulty(f, 550, 0, 24);
    assert.equal(easy.risk, 0);
    assert.ok(reach.risk > 0 && reach.kind === 'short');
    assert.equal(Context.difficulty(f, 550, 0, 13).kind, 'early');
    assert.equal(Context.difficulty({ ...f, cvx: 310 }, 550, 0, 24).kind, 'overshoot');
    assert.deepEqual(Context.difficulty({ ...f, px: 2, r: 48 }, 1100, 0, 48), reach);
});

function edge(k = 1, overrides = {}, next = { id: 2, x: 208, y: 120, r: 18 * k }) {
    const cfg = { ...practice, ...overrides };
    const ms = {}, snap = { id: 1, x: 120, y: 120, traceRadius: 12 * k, dpr: k, next };
    F.step(ms, snap, 1000, 0.004, 110 * k, 0, cfg);
    const f = ms.flickModel;
    f.phase = 'settled'; f.player = null; f.cvx = f.cvy = 0;
    F.step(ms, snap, 1080, 0.004, -14 * k, 0, { ...cfg, fmDrift: 0 });
    f.click = { inside: false, due: 1.08, miss: true, done: false };
    const result = F.clicked(ms, 1.08);
    assert.equal(result.miss, true);
    return { cfg, ms, snap, f };
}

test('an edge attempt can turn once, then return to the first target with no second click in flight', () => seeded(() => {
    for (const k of [1, 1.5, 2]) {
        const { cfg, ms, snap, f } = edge(k);
        assert.ok(f.review && f.review.x > 45 * k && f.review.x < 56 * k);
        let x = -14 * k, y = 0, min = x, returned = false;
        for (let t = 1084; t < 1500; t += 4) {
            const a = F.step(ms, snap, t, 0.004, x, y, cfg) || [0, 0];
            assert.ok(a.every(Number.isFinite));
            x -= a[0]; y -= a[1]; min = Math.min(x, min);
            if (f.review || f.phase === 'correct') assert.equal(F.clickDue(ms, t / 1000), false);
            if (f.click.retries && Math.hypot(x, y) < 5 * k) { returned = true; break; }
        }
        assert.ok(min < -58 * k && returned);
        assert.equal(f.click.retries, 1);
        assert.equal(f.id, 1);
        assert.equal(Context.review(f, 1.5, -Infinity, 1), null);
    }
}));

test('loss of alternative or primary, a distant target and manual opt-out cancel the detour', () => seeded(() => {
    for (const alt of [null, { id: 1, x: 180, y: 120, r: 14 }, { id: 2, x: 380, y: 120, r: 14 }])
        assert.ok(!edge(1, {}, alt).f.review);
    for (const o of [{ fmScenario: 'custom' }, { fmDecisions: 0 }]) assert.ok(!edge(1, o).f.review);
    for (const change of [{ next: null }, { id: 5 }, { next: { id: 7, x: 208, y: 120, r: 18 } }]) {
        const { ms, snap, cfg } = edge();
        F.step(ms, { ...snap, ...change }, 1096, 0.004, -14, 0, cfg);
        assert.ok(!ms.flickModel.review);
        assert.equal(F.clickDue(ms, 1.096), false);
    }
    const { f } = edge();
    f.reviewed = false;
    assert.equal(Context.review(f, 1.08, 1.05, 1), null);
    f.residual.x = 14;
    assert.equal(Context.review(f, 1.08, -Infinity, 1), null);
}));

test('the curved reference approach qualifies only after stable evidence on the same side', () => {
    const f = { id: 1, tx: 167.5, ty: 107, px: 1, r: 10, lvx: -90, lvy: -60,
        residual: { x: 12, y: -6, at: 93.28 }, rate: 6 };
    const snap = { next: { id: 2, x: 78, y: 80, r: 32 } };
    f.rival = Context.rival(f, snap, 93.27);
    assert.equal(Context.review(f, 93.28, 0, 1), null);
    f.rival = Context.rival(f, snap, 93.32);
    const a = Context.review(f, 93.32, 0, 1);
    assert.ok(a.x < -35 && a.y < 0 && Math.hypot(77.5 + a.x, 33 + a.y) > 32);
    assert.equal(Context.review(f, 93.52, 0, 1), null);
});

test('an isolated easy target never triggers a contextual mistake or an empty switch', () => seeded(() => {
    const cfg = { ...practice, fmMissChance: 100, fmMisses: 30, fmChangeMind: 100, fmMissLeave: 100 };
    const ms = { flickGame: 1 }, snap = { id: 1, x: 80, y: 80, traceRadius: 24, dpr: 1 };
    F.step(ms, snap, 36000, 0.004, 50, 0, cfg);
    const f = ms.flickModel;
    assert.ok(!f.missKind);
    f.phase = 'settled'; f.player = null;
    F.step(ms, snap, 36100, 0.004, 10, 0, cfg);
    assert.equal(f.hesitate, false);
    f.click = { inside: false, due: 36.1, miss: true, done: false };
    assert.equal(F.clicked(ms, 36.1).leave, false);
    assert.ok(!f.review && f.click.retryAt > 36.1);
}));
