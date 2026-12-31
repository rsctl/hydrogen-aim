'use strict';

const DEFAULTS = {
    sfLead: 34, sfLag: 18, sfHandJitter: 200, sfVBias: -7, sfSpeedGain: 105, sfSpeedNoise: 9.8, sfCorrInterval: 110, sfCorrJitter: 24,
    sfCorrTime: 126, sfCorrDelay: 0, sfCorrGain: 116, sfCorrScatter: 14, sfCorrSide: 20, sfWallRead: 99,
    sfWallLead: 117, sfWallTurn: 225, sfGuess: 10, sfGuessDelay: 41, sfReaction: 85, sfReactionJitter: 1.3,
    sfBrakeTime: 50, sfReturnTime: 143, sfReturnJitter: 30, sfReturnOver: 42, sfReturnScatter: 38
};

function num(cfg, k) {
    const v = Number(cfg[k]);
    return Number.isFinite(v) ? v : DEFAULTS[k];
}

function gauss() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.max(-2.5, Math.min(2.5, Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)));
}

function minJerk(s) {
    s = Math.min(1, Math.max(0, s));
    return s * s * s * (10 - 15 * s + 6 * s * s);
}

function quintic(c0, u0, cE, uE, T) {
    const D = cE - c0 - u0 * T, dv = uE - u0;
    return [c0, u0, (10 * D - 4 * dv * T) / (T * T * T), (-15 * D + 7 * dv * T) / (T * T * T * T), (6 * D - 3 * dv * T) / (T * T * T * T * T)];
}

function qpos(q, tau) {
    return q[0] + q[1] * tau + q[2] * tau * tau * tau + q[3] * tau * tau * tau * tau + q[4] * tau * tau * tau * tau * tau;
}

function reset(ms) {
    if (ms) ms.strafe = null;
}

function begin(ms, snap, t, P, tv) {
    return ms.strafe = {
        id: snap.id, time: t, ux: tv[0], uy: tv[1], vbx: tv[0], vby: tv[1], sub: null, turn: null, pending: null,
        next: t, tg: { x: P[0], y: P[1], at: snap.at, vx: tv[0], vy: tv[1] }, walls: { l: null, r: null, t: null, b: null },
        wallSkip: -Infinity, hist: [], ext: { minX: P[0], maxX: P[0], minY: P[1], maxY: P[1] }, marks: { l: [], r: [] }, reason: 'pursuit'
    };
}

function bounds(s, snap, R) {
    const k = snap.dpr || 1, f = snap.field, w = s.walls;
    const pick = (learned, field) => learned !== null ? learned : field;
    return {
        l: pick(w.l, f ? f.left * k + R : null), r: pick(w.r, f ? f.right * k - R : null),
        t: pick(w.t, f ? f.top * k + R : null), b: pick(w.b, f ? f.bottom * k - R : null)
    };
}

function learnWall(s, B, P, R, oldVx) {
    const near = 0.75 * R;
    const side = oldVx > 0 ? 'r' : 'l', list = s.marks[side];
    const edge = side === 'r' ? s.ext.maxX : s.ext.minX;
    if (Math.abs(P[0] - edge) < 0.3 * R) {
        if (list.some(x => Math.abs(x - P[0]) < 0.3 * R)) s.walls[side] = side === 'r' ? Math.max(P[0], ...list.filter(x => Math.abs(x - P[0]) < 0.3 * R)) : Math.min(P[0], ...list.filter(x => Math.abs(x - P[0]) < 0.3 * R));
        list.push(P[0]);
        if (list.length > 6) list.shift();
    }
    if (B.l !== null && Math.abs(P[0] - B.l) < near && Math.abs(s.ext.minX - B.l) < near) s.walls.l = s.ext.minX;
    else if (B.r !== null && Math.abs(P[0] - B.r) < near && Math.abs(s.ext.maxX - B.r) < near) s.walls.r = s.ext.maxX;
}

function goalOffset(cfg, R, vx, vy) {
    const sp = Math.hypot(vx, vy), lead = num(cfg, 'sfLead') / 100 * R, lag = num(cfg, 'sfLag') / 1000;
    const hx = sp > 0.5 * R ? vx / sp : 0, hy = sp > 0.5 * R ? vy / sp : 0;
    return [hx * lead - vx * lag, hy * lead - vy * lag + num(cfg, 'sfVBias') / 100 * R];
}

function interval(cfg) {
    return Math.max(60, num(cfg, 'sfCorrInterval') * (1 + gauss() * num(cfg, 'sfCorrJitter') / 100));
}

function planTurn(s, t, c, end, v1, T, kind, extra) {
    const Ts = Math.max(0.03, T / 1000);
    s.turn = Object.assign({ t0: t, T: Ts, kind, qx: quintic(c[0], s.ux, end[0], v1[0], Ts), qy: quintic(c[1], s.uy, end[1], v1[1], Ts), v1 }, extra || {});
    s.sub = null;
}

function observe(s, snap, cfg, P, B, R) {
    const g = s.tg;
    if (snap.at === g.at || (P[0] === g.x && P[1] === g.y)) return;
    const gap = snap.at - g.at;
    const jump = Math.hypot(P[0] - g.x, P[1] - g.y);
    if (gap <= 0 || gap > 150 || jump > Math.max(6 * R, 4 * gap)) { g.x = P[0]; g.y = P[1]; g.at = snap.at; return; }
    s.ext.minX = Math.min(s.ext.minX, P[0]); s.ext.maxX = Math.max(s.ext.maxX, P[0]); s.ext.minY = Math.min(s.ext.minY, P[1]); s.ext.maxY = Math.max(s.ext.maxY, P[1]);
    const vx = (P[0] - g.x) / gap * 1000, vy = (P[1] - g.y) / gap * 1000;
    const sp = Math.hypot(vx, vy), ref = Math.hypot(g.vx, g.vy);
    const cos = sp > 0 && ref > 0 ? (vx * g.vx + vy * g.vy) / (sp * ref) : 1;
    if (ref > 1.5 * R && sp > 0.4 * ref && cos < -0.17) {
        const at = (g.at + snap.at) / 2;
        learnWall(s, B, P, R, g.vx);
        const tr = s.turn;
        if (tr && (tr.kind === 'wall' || tr.kind === 'wallq') && Math.abs(at - tr.contact) < 140) {
            tr.seen = true;
        } else {
            const atWall = (B.l !== null && Math.abs(P[0] - B.l) < 0.75 * R) || (B.r !== null && Math.abs(P[0] - B.r) < 0.75 * R);
            const guess = !atWall && Math.random() * 100 < num(cfg, 'sfGuess');
            const delay = guess ? num(cfg, 'sfGuessDelay') : Math.max(30, num(cfg, 'sfReaction') + gauss() * num(cfg, 'sfReactionJitter'));
            s.pending = { at, notice: at + delay, guess };
        }
        g.vx = vx; g.vy = vy;
    } else if (ref < 0.5 * R) {
        g.vx = vx; g.vy = vy;
    } else {
        g.vx += (vx - g.vx) * 0.4; g.vy += (vy - g.vy) * 0.4;
    }
    const tr = s.turn;
    if (tr && tr.kind === 'wall' && !tr.seen && Math.sign(g.vx) === Math.sign(tr.v1[0]) && Math.sign(g.vy) === Math.sign(tr.v1[1])) tr.seen = true;
    g.x = P[0]; g.y = P[1]; g.at = snap.at;
}

function notice(s, t, cfg, R, c, aim) {
    const p = s.pending;
    s.pending = null;
    if (!p.guess) {
        s.turn = { kind: 'brake', t0: t, T: Math.max(0.005, num(cfg, 'sfBrakeTime') / 1000), u0: [s.ux, s.uy], late: Math.round(t - p.at) };
        s.sub = null;
        s.reason = 'unread reversal noticed ' + Math.round(t - p.at) + ' ms late, braking';
        return;
    }
    plan(s, t, cfg, R, c, aim, p);
}

function plan(s, t, cfg, R, c, aim, p) {
    const g = s.tg;
    const gain = num(cfg, 'sfSpeedGain') / 100;
    const v1 = [g.vx * gain, g.vy * gain];
    const go = goalOffset(cfg, R, g.vx, g.vy);
    let T, ex = 0, ey = 0;
    if (p.guess) T = num(cfg, 'sfWallTurn');
    else {
        T = Math.max(60, num(cfg, 'sfReturnTime') * (1 + gauss() * num(cfg, 'sfReturnJitter') / 100));
        const sp = Math.hypot(g.vx, g.vy) || 1, hx = g.vx / sp, hy = g.vy / sp;
        const along = (num(cfg, 'sfReturnOver') + gauss() * num(cfg, 'sfReturnScatter') * 0.7) / 100 * R;
        const side = gauss() * num(cfg, 'sfReturnScatter') * 0.4 / 100 * R;
        ex = hx * along - hy * side; ey = hy * along + hx * side;
    }
    const Ts = T / 1000;
    const end = [aim[0] + g.vx * Ts + go[0] + ex, aim[1] + g.vy * Ts + go[1] + ey];
    const dist = Math.hypot(aim[0] - c[0], aim[1] - c[1]) / R;
    planTurn(s, t, c, end, v1, T, p.guess ? 'guess' : 'return');
    if (p.guess) { s.reason = 'random reversal guessed in time'; return; }
    s.reason = 'return flick after an unread reversal (' + p.late + ' ms late, ' + dist.toFixed(1) + ' radii away)';
}

function anticipateWall(s, t, cfg, R, P, B, aim, c) {
    const g = s.tg;
    if (Math.hypot(g.vx, g.vy) <= 1.5 * R) return;
    let tc = Infinity, axis = -1, wall = 0;
    if (g.vx > 0 && B.r !== null) { const q = (B.r - P[0]) / g.vx; if (q >= 0 && q < tc) { tc = q; axis = 0; wall = B.r; } }
    if (g.vx < 0 && B.l !== null) { const q = (B.l - P[0]) / g.vx; if (q >= 0 && q < tc) { tc = q; axis = 0; wall = B.l; } }
    if (g.vy > 0 && B.b !== null) { const q = (B.b - P[1]) / g.vy; if (q >= 0 && q < tc) { tc = q; axis = 1; wall = B.b; } }
    if (g.vy < 0 && B.t !== null) { const q = (B.t - P[1]) / g.vy; if (q >= 0 && q < tc) { tc = q; axis = 1; wall = B.t; } }
    if (axis < 0 || tc * 1000 > num(cfg, 'sfWallLead')) return;
    const contact = t + tc * 1000;
    if (Math.abs(contact - s.wallSkip) <= 250) return;
    if (Math.random() * 100 >= num(cfg, 'sfWallRead')) { s.wallSkip = contact; return; }
    const gain = num(cfg, 'sfSpeedGain') / 100;
    const nv = [g.vx * gain, g.vy * gain]; nv[axis] = -nv[axis];
    if (Math.hypot(aim[0] - c[0], aim[1] - c[1]) > 1.5 * R) {
        const T = num(cfg, 'sfWallTurn'), Ts = T / 1000;
        const pe = [P[0] + g.vx * Ts, P[1] + g.vy * Ts];
        pe[axis] = 2 * wall - pe[axis];
        const go = goalOffset(cfg, R, nv[0], nv[1]);
        planTurn(s, t, c, [pe[0] + (aim[0] - P[0]) + go[0], pe[1] + (aim[1] - P[1]) + go[1]], nv, T, 'wallq', { contact, axis });
    } else {
        s.turn = { kind: 'wall', t0: t, T: Math.max(0.03, num(cfg, 'sfWallTurn') / 1000), u0: [s.ux, s.uy], v1: nv, contact, axis };
        s.sub = null;
    }
    s.wallSkip = contact;
    s.reason = axis === 0 ? 'wall bounce read, turning ' + Math.round(tc * 1000) + ' ms before it' : 'vertical wall bounce read';
}

function past(s, at) {
    const h = s.hist;
    if (!h.length || h[0][0] > at) return null;
    let i = h.length - 1;
    while (i > 0 && h[i][0] > at) i--;
    return [h[i][1], h[i][2]];
}

function correct(s, t, cfg, R, c, aim) {
    const g = s.tg;
    const gain = num(cfg, 'sfSpeedGain') / 100;
    const rnd = 1 + gauss() * num(cfg, 'sfSpeedNoise') / 100;
    s.vbx = g.vx * gain * rnd; s.vby = g.vy * gain * rnd;
    const go = goalOffset(cfg, R, g.vx, g.vy);
    let rx = 0, ry = 0;
    if (s.sub) { const f = 1 - minJerk((t - s.sub.t0) / s.sub.D); rx = s.sub.ex * f; ry = s.sub.ey * f; }
    const seen = past(s, t - num(cfg, 'sfCorrDelay'));
    const ex = (seen ? -seen[0] : aim[0] - c[0]) + go[0] - rx, ey = (seen ? -seen[1] : aim[1] - c[1]) + go[1] - ry;
    const sp = Math.hypot(g.vx, g.vy), hx = sp > 0.5 * R ? g.vx / sp : 1, hy = sp > 0.5 * R ? g.vy / sp : 0;
    const along = gauss() * num(cfg, 'sfCorrScatter') / 100 * R, side = gauss() * num(cfg, 'sfCorrSide') / 100 * R;
    const e = Math.hypot(ex, ey), big = e > 1.5 * R;
    const kg0 = num(cfg, 'sfCorrGain') / 100, kg = big ? 1 + (kg0 - 1) * 1.5 * R / e : kg0;
    const D = Math.max(40, num(cfg, 'sfCorrTime')) * (big ? Math.sqrt(e / (1.5 * R)) : 1);
    s.sub = { t0: t, D, ex: ex * kg + hx * along - hy * side + rx, ey: ey * kg + hy * along + hx * side + ry };
    s.next = t + Math.max(interval(cfg), big ? D : 0);
    s.reason = 'pursuit, correction of ' + (Math.hypot(ex, ey) / R).toFixed(2) + ' radii';
}

function step(ms, snap, t, dt, dx, dy, cfg, edge) {
    const R = Math.max(0.5, snap.traceRadius || 10);
    const k = snap.dpr || 1;
    const P = [snap.x * k, snap.y * k];
    const S = ms.S || [0, 0];
    const c = Number.isFinite(snap.baseX) && Number.isFinite(snap.baseY) ? [snap.baseX + S[0], snap.baseY + S[1]] : [P[0] - dx, P[1] - dy];
    const aim = [c[0] + dx, c[1] + dy];
    let s = ms.strafe;
    if (!s || s.id !== snap.id || t < s.time || t - s.time > 150) {
        s = begin(ms, snap, t, P, [(snap.vx || 0) * k * 1000, (snap.vy || 0) * k * 1000]);
        dt = Math.min(dt, 0.004);
    }
    s.time = t;
    dt = Math.min(Math.max(dt, 0), 0.03);
    const B = bounds(s, snap, R);
    observe(s, snap, cfg, P, B, R);
    s.hist.push([t, c[0] - aim[0], c[1] - aim[1]]);
    while (s.hist.length > 2 && s.hist[1][0] < t - 400) s.hist.shift();
    if (s.turn && s.turn.kind === 'wall' && !s.turn.seen && t > s.turn.contact + 120) {
        s.turn = null;
        s.walls.l = s.walls.r = s.walls.t = s.walls.b = null;
        s.marks.l = []; s.marks.r = [];
        s.pending = { at: t - 120, notice: t + Math.max(30, num(cfg, 'sfReaction') * 0.5), guess: false };
    }
    if (s.pending && t >= s.pending.notice) notice(s, t, cfg, R, c, aim);
    if ((!s.turn || (s.turn.kind !== 'wall' && s.turn.kind !== 'wallq')) && !s.pending) anticipateWall(s, t, cfg, R, P, B, aim, c);
    if (!s.turn && !s.pending && t >= s.next) correct(s, t, cfg, R, c, aim);
    let mx, my;
    if (s.turn && s.turn.kind === 'brake') {
        const tr = s.turn, a = (t - tr.t0) / 1000, b = Math.min(tr.T, a + dt);
        const vel = q => 1 - minJerk(q / tr.T);
        const f = b > a ? (vel(a) + 4 * vel((a + b) / 2) + vel(b)) / 6 * (b - a) : 0;
        mx = tr.u0[0] * f; my = tr.u0[1] * f;
        if (a + dt >= tr.T) {
            s.turn = null; s.ux = 0; s.uy = 0;
            plan(s, t + dt * 1000, cfg, R, [c[0] + mx, c[1] + my], [aim[0] + s.tg.vx * dt, aim[1] + s.tg.vy * dt], { guess: false, late: tr.late });
            return finish(s, mx, my, dx, dy, edge, dt, false);
        }
        return finish(s, mx, my, dx, dy, edge, dt, true);
    }
    if (s.turn && s.turn.kind === 'wall') {
        const tr = s.turn, a = (t - tr.t0) / 1000, b = Math.min(tr.T, a + dt);
        const w = q => minJerk(q / tr.T);
        const f = b > a ? (w(a) + 4 * w((a + b) / 2) + w(b)) / 6 * (b - a) : 0;
        const rest = Math.max(0, a + dt - tr.T);
        mx = tr.u0[0] * (b - a - f) + tr.v1[0] * (f + rest);
        my = tr.u0[1] * (b - a - f) + tr.v1[1] * (f + rest);
        if (a + dt >= tr.T) {
            s.vbx = tr.v1[0]; s.vby = tr.v1[1];
            s.turn = null; s.sub = null; s.next = t + num(cfg, 'sfCorrDelay');
            if (!s.pending) s.reason = 'pursuit';
        }
        return finish(s, mx, my, dx, dy, edge, dt, true);
    }
    if (s.turn) {
        const tr = s.turn, a = (t - tr.t0) / 1000, b = a + dt;
        if (b >= tr.T) {
            const ca = Math.min(a, tr.T);
            mx = qpos(tr.qx, tr.T) - qpos(tr.qx, ca) + tr.v1[0] * (b - tr.T);
            my = qpos(tr.qy, tr.T) - qpos(tr.qy, ca) + tr.v1[1] * (b - tr.T);
            s.vbx = tr.v1[0]; s.vby = tr.v1[1];
            s.turn = null; s.sub = null; s.next = t + interval(cfg) * 0.5;
            if (!s.pending) s.reason = 'pursuit';
        } else {
            mx = qpos(tr.qx, b) - qpos(tr.qx, a);
            my = qpos(tr.qy, b) - qpos(tr.qy, a);
        }
    } else {
        mx = s.vbx * dt; my = s.vby * dt;
        const jit = num(cfg, 'sfHandJitter') / 100 * R;
        if (jit > 0 && dt > 0) {
            const h = s.hand || (s.hand = { vx: 0, vy: 0, ox: 0, oy: 0 });
            const n = Math.max(1, Math.ceil(dt / 0.002)), hh = dt / n, tau = 0.06, w0 = 2 * Math.PI * 2.5, k = jit * Math.sqrt(2 * hh / tau);
            for (let i = 0; i < n; i++) {
                h.vx += (-h.vx / tau - w0 * w0 * h.ox) * hh + k * gauss();
                h.vy += (-h.vy / tau - w0 * w0 * h.oy) * hh + k * gauss() * 0.6;
                h.ox += h.vx * hh; h.oy += h.vy * hh;
                mx += h.vx * hh; my += h.vy * hh;
            }
        }
        if (s.sub) {
            const f0 = minJerk((t - s.sub.t0) / s.sub.D), f1 = minJerk((t + dt * 1000 - s.sub.t0) / s.sub.D);
            mx += s.sub.ex * (f1 - f0); my += s.sub.ey * (f1 - f0);
            if (f1 >= 1) s.sub = null;
        }
        if (s.pending && !s.pending.guess) s.reason = 'unread reversal, still going the old way (' + Math.round(t - s.pending.at) + ' ms)';
    }
    return finish(s, mx, my, dx, dy, edge, dt, true);
}

function finish(s, mx, my, dx, dy, edge, dt, track) {
    if (track && dt > 0) { s.ux = mx / dt; s.uy = my / dt; }
    if (edge) {
        const m2 = mx * mx + my * my, progress = mx * dx + my * dy;
        if (m2 > 0 && progress < m2) {
            const q = Math.max(0, progress / m2);
            mx *= q; my *= q; s.ux *= q; s.uy *= q;
        }
    }
    return [mx, my];
}

module.exports = { DEFAULTS, step, reset };