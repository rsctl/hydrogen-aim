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
    const p = make({ radiusAt }), h = 1e-5;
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
        const p = R.player({ tx, ty, speed: e.mirrored ? 150 : 50, r: e.r1, micro: 1 }, null, 40, []);
        const t = p.tj * 0.8;
        R.replan(p, [tx + 50, ty + 200, 9, 0], 40, [], t);
        for (let time = t; time < p.limit; time += 1 / 240) {
            assert.ok(R.at(p, time, time >= p.T).every(Number.isFinite));
        }
        checkEnd(p);
    }
}));
