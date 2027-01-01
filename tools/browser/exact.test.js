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
