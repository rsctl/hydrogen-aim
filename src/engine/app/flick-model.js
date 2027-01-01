'use strict';

const DEFAULTS = {
    fmReaction: 33, fmBase: 116, fmPerPx: 4.8, fmPeak: 40, fmGain: 97.7, fmScatterBase: 8.3, fmAlong: 1.8, fmSide: 0.1, fmGap: 46, fmCorrBase: 34, fmCorrScatter: 20, fmCorrDepth: 35, fmAccept: 69,
    fmClickDelay: 66, fmClickFast: 65, fmClickRadius: 96, fmMisses: 0, fmMissChance: 0, fmRetryWait: 350,
    fmCurve: 5, fmCarry: 100, fmDrift: 200, fmVariety: 40, fmMicroControl: 100, fmPathControl: 100, fmBrakeControl: 100, fmCadence: 100, fmDecisions: 100, fmReplaySpeed: 100, fmSoft: 100, fmStartPace: 100,
    fmSizeTrend: 100, fmDriftSize: 8, fmMissShrink: 60,
    fmInitial: true, fmStartIdle: 500, fmStartReaction: 150, fmStartGain: 108,
    fmTremor: 0, fmClickDeep: 80, fmMaxAccel: 250000,
    fmChoiceNoise: 165, fmMissLeave: 75, fmChangeMind: 1.2, fmClickLead: 0, fmDwell: 100, fmSettle: 100, fmCentre: 25, fmMaxSpeed: 2700, fmShape: 100, fmSpread: 20, fmStill: 0, fmLaunch: 24, fmHover: 80, fmScoreTarget: 0, fmScoreSpread: 300, fmScoreForce: 100, fmForm: 100
};

const Context = require('./flick-context.js');
const Replay = require('./flick-replay.js');

function param(cfg, key) {
    const v = Number(cfg[key]);
    return Number.isFinite(v) ? v : DEFAULTS[key];
}

function gauss() {
    let u = 0;
    while (u === 0) u = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

const PROFILE = [0.0, 0.0329, 0.0746, 0.1251, 0.1842, 0.251, 0.3239, 0.401, 0.4799, 0.5583, 0.6339, 0.7043, 0.7678, 0.8233, 0.8702, 0.9086, 0.9389, 0.9621, 0.979, 0.9913, 1.0];
const PROFILE_PEAK = 0.4;
const SHARPEN = 0.46;
function profile(tau, peak) {
    const t = Math.min(1, Math.max(0, tau));
    const a = Math.log(PROFILE_PEAK) / Math.log(Math.min(0.8, Math.max(0.2, peak)));
    const u = Math.pow(t, a) * (PROFILE.length - 1), i = Math.min(PROFILE.length - 2, Math.floor(u)), w = u - i;
    const table = PROFILE[i] + (PROFILE[i + 1] - PROFILE[i]) * w;
    const m = Math.pow(t, Math.log(0.5) / Math.log(Math.min(0.8, Math.max(0.2, peak))));
    const jerk = m * m * m * (10 - 15 * m + 6 * m * m);
    return table * (1 - SHARPEN) + jerk * SHARPEN;
}

const DWELL = [0.143, 0.429, 0.429, 0.429, 0.714, 0.714, 0.714, 0.714, 1.0, 1.0, 1.0, 1.0, 1.286, 1.286, 1.571, 1.857, 2.143, 2.429, 2.714, 3.0, 3.571];
function dwellSample() {
    const u = Math.random() * (DWELL.length - 1), i = Math.floor(u);
    return DWELL[i] + (DWELL[Math.min(DWELL.length - 1, i + 1)] - DWELL[i]) * (u - i);
}

const CATCH_UP = 0.02;
const SURE = 0.93;
const WIDE = 1;
const CARRY_TAU = 0.04;
const STILL_SCALE = 1.2;
const SHORT_SHARE = 0.75;
const END_SLOPE = (PROFILE[PROFILE.length - 1] - PROFILE[PROFILE.length - 2]) * (PROFILE.length - 1);
function reset(ms) { if (ms) { ms.flickModel = null; ms.flickLink = null; ms.flickHand = null; } }

function trackSize(f, snap, cfg, sec) {
    const r = Math.max(0.5, snap.traceRadius || 10);
    const k = param(cfg, 'fmSizeTrend') / 100;
    if (Number.isFinite(snap.rRate)) f.rate = snap.rRate * k;
    else {
        if (f.rRef === undefined) { f.rRef = r; f.rRefAt = sec; f.rate = 0; }
        else if (r !== f.rRef && sec - f.rRefAt >= 0.008) {
            const inst = (r - f.rRef) / (sec - f.rRefAt);
            f.rateRaw = f.rateRaw === undefined ? inst : f.rateRaw + (inst - f.rateRaw) * 0.5;
            f.rRef = r; f.rRefAt = sec;
        }
        f.rate = (f.rateRaw || 0) * k;
    }
    f.r = r;
    if (!f.rScale) f.rScale = 1;
    return r * f.rScale;
}

function rPred(f, h) {
    const r = f.r || 1, rate = f.rate || 0;
    const p = rate < 0 ? Math.max(0.3 * r, r + rate * h) : r + rate * h;
    return Math.max(0.5, p) * (f.rScale || 1);
}

function exitIn(f, cfg, dist, lim) {
    const limRate = (f.rate || 0) * (f.rScale || 1) * param(cfg, 'fmClickRadius') / 100;
    const rel = (f.distRate || 0) - limRate;
    return limRate < 0 && rel > 0 ? Math.max(0, lim - dist) / rel : Infinity;
}

const WARM_FROM = 12, WARM_TO = 27;
function warm(ms, sec) {
    if (!Number.isFinite(ms.flickGame)) return 1;
    return Math.min(1, Math.max(0, (sec - ms.flickGame - WARM_FROM) / (WARM_TO - WARM_FROM)));
}
function pastEdge(radius, k) { return Math.min(0.55 * radius, (k || 1) * (1.2 + 4.6 * Math.pow(Math.random(), 1.5))); }
function clickLim(cfg, radius) {
    return Math.max(0.5 * radius, Math.min(radius * param(cfg, 'fmClickRadius') / 100, radius - 0.9));
}
function rollMiss(cfg, D, r, k) {
    const base = param(cfg, 'fmMissChance') * k;
    if (!(base > 0)) return null;
    const size = Math.min(1.5, Math.max(0.4, Math.pow(11 / Math.max(2, r), 1.5)));
    const reach = Math.min(2, Math.max(0.6, 0.6 + D / 400));
    if (Math.random() * 100 >= base * size * reach) return null;
    return cfg.fmSource !== 'model' && D > 60 && Math.random() < 0.6 ? 'overshoot' : 'early';
}

function plannedMiss(f, cfg, c, sec, dist, radius, lim) {
    if (!f.missKind || c.done || c.due || dist <= lim) return false;
    if (f.missKind === 'early') {
        if (!f.missBy) f.missBy = pastEdge(radius, f.px);
        if (dist > radius + f.missBy) return false;
        f.missKind = null; c.due = sec; c.miss = true; c.enterAt = sec; c.kind = 'early';
        f.clickWhy = 'failed click: clicked a moment too early, still arriving just outside the edge';
        return true;
    }
    if (f.missKind === 'short') {
        if (f.phase === 'replay' && f.player && sec < f.t0 + f.player.click - param(cfg, 'fmClickLead') / 1000) return false;
        f.missKind = null;
        if (dist > radius + 14 * (f.px || 1)) return false;
        c.due = sec; c.miss = true; c.enterAt = sec; c.kind = 'short';
        f.clickWhy = 'failed click: the flick fell short and the click came just outside the edge';
        return true;
    }
    const late = f.phase !== 'replay' || (f.player && sec - f.t0 >= 0.8 * f.player.limit);
    if (!late || dist > radius + 14 * (f.px || 1)) return false;
    f.missKind = null; c.due = sec + 0.012 * Math.random(); c.miss = true; c.enterAt = sec; c.kind = 'overshoot';
    f.clickWhy = 'failed click: the flick overshot past the far edge and the click came as it landed';
    return true;
}

function clickPlan(f, cfg, sec, dist, radius, speed, closing) {
    const c = f.click || (f.click = { inside: false, due: 0, done: false, edge: false, enterAt: 0, miss: false });
    const lim = clickLim(cfg, radius);
    const inside = dist <= lim;
    f.clickWhy = c.done ? 'checking whether the click hit' : inside ? (c.due ? 'inside: waiting the measured ' + Math.round(Math.max(0, c.due - sec) * 1000) + ' ms' : 'inside') : 'cursor outside the target (' + Math.round(dist) + ' px, radius ' + Math.round(radius) + ' px)';
    if (c.retries && (f.phase === 'gap' || f.phase === 'correct')) return;
    if (!c.retries && plannedMiss(f, cfg, c, sec, dist, radius, lim)) return;
    if (inside && !c.inside && !c.due) {
        c.inside = true;
        c.enterAt = sec;
        c.enterSpeed = speed;
        if (!c.miss) c.due = sec + ((c.quick ? 0.6 : 1) * param(cfg, 'fmClickDelay') * dwellSample() + (speed > 1300 ? param(cfg, 'fmClickFast') : 0)) / 1000;
    } else if (inside && c.inside === false && c.due && !c.done) {
        c.inside = true;
        if (c.due < sec) c.due = sec + (0.008 + 0.02 * Math.random());
    } else if (!inside && c.inside) {
        c.inside = false;
    }
    deepen(f, cfg, c, sec, dist, radius, closing);
    if (inside && c.due && !c.done && !c.miss && (f.rate || 0) < 0) {
        const exit = exitIn(f, cfg, dist, lim);
        if (sec + exit - 0.012 < c.due) {
            c.due = Math.max(sec, sec + exit - 0.012);
            f.clickWhy = 'inside: clicking early, the target is shrinking';
        }
    }
}

function deepen(f, cfg, c, sec, dist, radius, closing) {
    if (!c.due || c.done || c.miss || sec < c.due) return;
    const deep = radius * param(cfg, 'fmClickDeep') / 100;
    if (dist <= deep || radius < 4) return;
    if (!c.waitFrom) c.waitFrom = sec;
    if (sec - c.waitFrom > 0.12 * param(cfg, 'fmSettle') / 100) return;
    c.due = sec + 0.008;
    f.clickWhy = 'inside but near the edge: waiting a moment before clicking';
}

function hover(cfg, least) {
    const top = (cfg ? param(cfg, 'fmHover') : DEFAULTS.fmHover) / 1000;
    return Math.min(top, least) + Math.max(0, top - least) * Math.random();
}
function leaveChance(f, cfg) {
    const user = param(cfg, 'fmMissLeave');
    if (!f.decisions || !f.hasNext) return f.decisions ? user * (1 - f.decisions) : user;
    const shrink = Math.max(0, Math.min(1, -0.3 * f.rate / f.r));
    const alternative = f.rival ? f.rival.weight : 0;
    return user * (1 - f.decisions * (1 - Math.min(1, 0.76 + 0.24 * alternative + 0.24 * shrink)));
}
function planLeave(f, cfg, sec, wait, why) {
    if (!(Math.random() * 100 < leaveChance(f, cfg))) return false;
    f.leaveAt = sec + wait;
    f.leaveWhy = why;
    return true;
}

function count(p, points, sec) {
    p.own += points;
    p.log.push([sec, p.own]);
    if (p.log.length > 60) p.log.shift();
}
function failed(ms, c, sec) {
    if (c.counted && ms.flickPace) count(ms.flickPace, -c.counted - 50, sec);
    c.counted = 0;
}
function reconsider(ms, f, sec) {
    if (!f.decisions) return false;
    const review = Context.review(f, sec, ms.lastReview ?? -Infinity, f.decisions);
    if (!review) return false;
    ms.lastReview = sec;
    ms.flickLink = null;
    f.review = review; f.reviewed = true; f.hesitate = false;
    f.phase = 'review'; f.player = null; f.missKind = null;
    f.cvx = f.cvy = 0;
    f.click.due = 0;
    return true;
}

function verify(f, cfg, sec, ms) {
    const c = f.click;
    if (!c || !c.done || f.leaveAt) return;
    if (!c.leaveTried && !c.missLeave && sec - c.clickAt >= Math.min(0.12, param(cfg, 'fmRetryWait') / 1000)) {
        c.leaveTried = true;
        failed(ms, c, sec);
        if (reconsider(ms, f, sec)) return;
        if (planLeave(f, cfg, sec, 0, 'the click did not hit: leaving it for another target, coming back to it later')) return;
    }
    const known = !!c.retryAt;
    if (known ? sec < c.retryAt : sec - c.clickAt < param(cfg, 'fmRetryWait') / 1000) return;
    failed(ms, c, sec);
    c.retryAt = 0; c.quick = known;
    c.done = false; c.inside = false; c.due = 0; c.edge = true; c.miss = false;
    c.retries = (c.retries || 0) + 1;
    if (!known) f.rScale = Math.max(0.3, (f.rScale || 1) * param(cfg, 'fmMissShrink') / 100);
    f.retry = true;
    f.phase = 'gap';
    f.until = sec;
    f.reason = 'the click did not hit: correcting to the centre (retry ' + c.retries + ', assuming ' + Math.round(100 * f.rScale) + '% of the radius)';
}

function changeMind(f, sec) {
    if (f.leaveAt) return;
    f.hover = true;
    f.leaveAt = sec + hover(f.cfg, 0.03);
    f.leaveWhy = 'changed its mind: hovering this target without clicking, then going for another one';
}
function topSpeed(f, cfg, dpr) {
    const top = param(cfg, 'fmMaxSpeed') * (dpr || 1);
    if (!f.topK) f.topK = 1 - Math.min(0.24, 0.07 * Math.abs(gauss()));
    return top * f.topK;
}
function clickDue(ms, sec) {
    const f = ms.flickModel, c = f && f.click;
    const due = !!(c && c.due && !c.done && sec >= c.due && (c.inside || c.miss || f.phase === 'replay'));
    if (due && !c.miss && f.phase !== 'replay' && f.revAt && !((f.rate || 0) < -0.5) && sec - f.revAt < (f.revSettle || (f.revSettle = (0.03 + 0.045 * Math.random()) * (f.cfg ? param(f.cfg, 'fmSettle') / 100 : 1)))) {
        f.clickWhy = 'settling after a change of direction before clicking';
        return false;
    }
    if (due && ms.flickFrom && f.cfg && Number.isFinite(f.tx)) {
        const top = topSpeed(f, f.cfg, f.dpr), went = Math.max(Math.hypot(f.tx - ms.flickFrom.x, f.ty - ms.flickFrom.y), ms.flickPath || 0);
        if (top > 0 && sec - ms.flickFrom.t < went / top) { f.clickWhy = 'waiting: a human could not have arrived this fast'; return false; }
    }
    if (due && f.hesitate && !c.miss) {
        changeMind(f, sec);
        f.clickWhy = 'hesitating over this target (change of mind)';
        return false;
    }
    return due;
}
function handOver(ms, f, sec) {
    const p = f.player, late = p && f.phase === 'replay' ? sec - f.t0 - p.T : NaN;
    ms.flickLink = late > -0.03 && late < 0.045 ? { p, t0: f.t0, at: sec, next: f.nextId } : null;
}
function leave(ms, sec) {
    const f = ms.flickModel;
    if (!f || !f.leaveAt || sec < f.leaveAt) return null;
    if ((!f.hover && !landed(f, sec)) || Math.hypot(f.lvx || 0, f.lvy || 0) > 500) return null;
    const why = f.leaveWhy || 'leaving this target';
    const near = /^changed its mind/.test(why);
    f.leaveAt = 0; f.hesitate = false;
    const c = f.click;
    if (c && c.done && !near) handOver(ms, f, sec); else ms.flickLink = null;
    if (c && !c.done) { c.due = 0; c.inside = false; }
    if (c && c.done) c.missLeave = false;
    return { why, near };
}
function holdStill(ms, sec, sure) {
    const f = ms.flickModel;
    ms.flickStill = 0;
    ms.flickKill = sure ? sec : 0;
    if (!sure || !f.cfg || Math.hypot(f.lvx || 0, f.lvy || 0) > 320) return;
    if (Math.random() * 100 >= param(f.cfg, 'fmStill') * STILL_SCALE) return;
    const u = Math.random();
    ms.flickStill = sec + (u < 0.84 ? 0.024 + 0.012 * Math.random() : u < 0.97 ? 0.04 + 0.014 * Math.random() : 0.056 + 0.016 * Math.random());
}
const MISS_TIMES = [0, 0.15, 0.5, 0.65, 0.8, 0.9, 1, 1.15, 1.35, 1.6, 1.9];
const MISS_SIZES = [1.7, 1.5, 1.28, 1.1, 0.96, 0.86, 0.78, 0.72, 0.67, 0.63, 0.6];
function alongGame(table, t) { const u = Math.min(1, Math.max(0, t / GAME_SECONDS)) * 10, i = Math.min(9, Math.floor(u)); return table[i] + (table[i + 1] - table[i]) * (u - i); }
function missWeight(t) { return alongGame(MISS_TIMES, t); }
let missLeft = null;
function chancesLeft(t) {
    if (!missLeft) {
        missLeft = new Float64Array(GAME_SECONDS + 1);
        for (let s = GAME_SECONDS - 1; s >= 0; s--) missLeft[s] = missLeft[s + 1] + missWeight(s + 0.5) * GAME_FLICKS * (gameShare(s + 1) - gameShare(s));
    }
    const u = Math.min(GAME_SECONDS - 1e-6, Math.max(0, t)), i = Math.floor(u);
    return missLeft[i] + (missLeft[i + 1] - missLeft[i]) * (u - i);
}
function missOfGame(ms, cfg, form, sec, r, f) {
    const mean = param(cfg, 'fmMisses');
    if (!(mean > 0)) return false;
    const inGame = Number.isFinite(ms.flickGame), t = inGame ? sec - ms.flickGame : GAME_SECONDS / 2;
    let q = ms.flickMiss;
    if (!q || q.game !== ms.flickGame) q = ms.flickMiss = { game: ms.flickGame, plan: Math.min(1.42 * mean, Math.max(0.5 * mean, 1.07 * mean * form.miss)), got: 0, at: [] };
    while (q.at.length && sec - q.at[0] > 6) q.at.shift();
    if (q.at.length >= 3 || ms.flickAgain) return false;
    const size = Math.min(2.2, Math.max(0.12, Math.pow(11 / Math.max(5, r), 1.3) / alongGame(MISS_SIZES, t)));
    const pace = ms.flickPace, lead = pace && Number.isFinite(pace.lead) ? Math.min(1.7, Math.max(0.4, 1 + 0.45 * pace.lead)) : 1;
    const recent = q.at.length && sec - q.at[q.at.length - 1] < 1.6 ? 0.5 : 1;
    const odds = inGame && t < GAME_SECONDS ? Math.max(0, q.plan - q.got) * missWeight(t) * 1.45 / Math.max(3, chancesLeft(t)) : mean / GAME_FLICKS;
    let chance = odds * size * lead;
    if (f.decisions) {
        // Do not force a burst of errors to spend a remaining budget at the end.
        const contextual = q.got >= q.plan ? 0 : q.plan / GAME_FLICKS * size * f.context.risk;
        chance += f.decisions * (contextual - chance);
    }
    if (Math.random() >= Math.min(0.2, chance * recent)) return false;
    q.got++; q.at.push(sec);
    return true;
}
const EVEN_FORM = { miss: 1, dwell: 1, centre: 1, spread: 1, arc: 0, tilt: 0, k: 0 };
function gameForm(cfg) {
    const k = Math.min(2, Math.max(0, param(cfg, 'fmForm') / 100)), g = () => k * Math.max(-2, Math.min(2, gauss()));
    const sharp = g();
    return { miss: 1 + 0.2 * g() - 0.08 * sharp, spread: Math.max(0.4, 1 - 0.06 * sharp + 0.04 * g()), dwell: 1, centre: Math.exp(-0.2 * sharp), arc: 0.012 * g(), tilt: 0.02 * g(), k };
}
const GAME_SECONDS = 100;
const GAME_FLICKS = 332;
const GAME_SHARE = [0, 0.081, 0.169, 0.258, 0.353, 0.449, 0.552, 0.659, 0.768, 0.884, 1];
const PACE_AHEAD = 14;
const SOFT_BY_SCORE = 0.02;
const PACE_MEMORY = 4.5;
function tempo(t, start) { return Math.exp(Math.log(start) * Math.cos(Math.PI * Math.min(1, Math.max(0, t / GAME_SECONDS)))); }
const shares = new Map();
function shareTable(start) {
    let s = shares.get(start);
    if (s) return s;
    s = [0];
    for (let i = 1; i < GAME_SHARE.length; i++) s.push(s[i - 1] + (GAME_SHARE[i] - GAME_SHARE[i - 1]) * tempo((i - 0.5) * GAME_SECONDS / (GAME_SHARE.length - 1), start));
    const all = s[s.length - 1];
    s = s.map(v => v / all);
    if (shares.size > 50) shares.clear();
    shares.set(start, s);
    return s;
}
function startPace(cfg) { return Math.min(1.15, Math.max(0.8, param(cfg, 'fmStartPace') / 100)); }
function gameShare(t, start) {
    const s = shareTable(start || 1), u = Math.min(1, Math.max(0, t / GAME_SECONDS)) * (s.length - 1), i = Math.min(s.length - 2, Math.floor(u));
    return s[i] + (s[i + 1] - s[i]) * (u - i);
}
function scoreSoft(cfg) {
    const s = param(cfg, 'fmScoreTarget');
    return s > 0 && cfg.fmByScore !== false ? 1 + SOFT_BY_SCORE * Math.min(5, Math.max(0, (42600 - s) / 1000)) : 1;
}
function natural(t) { return 1.004 + 0.027 * Math.cos(Math.PI * Math.min(1, Math.max(0, (t - 12) / 50))); }
function gameTempo(ms, cfg, sec) { return Number.isFinite(ms.flickGame) ? paceSpeed(tempo(sec - ms.flickGame, startPace(cfg)) * natural(sec - ms.flickGame)) : 1; }
const SWAP_UNTIL = 60;
const DRIFT_TAU = 12;
function rhythm(ms, sec, form) {
    if (!form.k || !Number.isFinite(ms.flickGame)) return 1;
    let d = ms.flickDrift;
    if (!d || d.game !== ms.flickGame) d = ms.flickDrift = { game: ms.flickGame, x: 0.6 * gauss(), at: sec };
    const h = Math.min(1, Math.max(0, sec - d.at) / DRIFT_TAU);
    d.x += -d.x * h + Math.sqrt(2 * h) * gauss() * (1 - 0.5 * h);
    d.x = Math.max(-2, Math.min(2, d.x));
    d.at = sec;
    const u = Math.min(1, Math.max(0, (sec - ms.flickGame) / GAME_SECONDS));
    return Math.exp(-(form.arc * (2 * Math.sin(Math.PI * u) - 1) + form.tilt * (u - 0.5) + 0.01 * form.k * d.x));
}
function shownScores(ms) {
    return Array.isArray(ms.flickScores) ? ms.flickScores.filter(v => Number.isFinite(v) && v >= 0) : Number.isFinite(ms.flickScore) && ms.flickScore >= 0 ? [ms.flickScore] : [];
}
function ownAt(p, sec) {
    let v = 0;
    for (const [at, own] of p.log) { if (at > sec) break; v = own; }
    return v;
}
function readPage(ms, p) {
    const at = Number.isFinite(ms.flickScoreAt) ? ms.flickScoreAt / 1000 : NaN;
    if (!(at > p.readAt)) return;
    p.readAt = at;
    if (p.log.some(q => q[0] > at - 0.07 && q[0] < at + 0.01)) return;
    const own = ownAt(p, at);
    let best = null;
    for (const v of shownScores(ms)) {
        if (!p.seen.has(v)) p.seen.set(v, own);
        if (own - p.seen.get(v) > 500) continue;
        if (best === null || Math.abs(v - own - p.bias) < Math.abs(best - own - p.bias)) best = v;
    }
    if (best === null || Math.abs(best - own) > 700 + 0.15 * own) return;
    p.reads.push([at, best - own]);
}
function scoreNow(p, sec) {
    while (p.reads.length && sec - p.reads[0][0] > PACE_MEMORY) p.reads.shift();
    if (p.reads.length) { p.bias = Math.max(...p.reads.map(q => q[1])); p.source = 'page'; } else p.source = 'own count';
    return p.own + p.bias;
}
function joinedLate(ms, p) {
    const now = shownScores(ms);
    if (p.reads.length || now.length !== p.first.length) return false;
    return now.some((v, i) => { const grown = v - p.first[i]; return p.first[i] > 600 && grown > 200 && Math.abs(grown - p.own) <= 300 + 0.25 * p.own; });
}
function setPace(ms, cfg, sec) {
    const target = param(cfg, 'fmScoreTarget');
    let p = ms.flickPace;
    if (!(target > 0) || !Number.isFinite(ms.flickGame)) { ms.flickPace = null; return; }
    if (!p || p.game !== ms.flickGame) {
        p = ms.flickPace = { game: ms.flickGame, own: 0, log: [[sec, 0]], reads: [], seen: new Map(), readAt: sec, bias: 0, have: 0, source: 'own count', m: 1, lead: 0, trim: 0, at: sec, offset: 2 * Math.random() - 1, off: false, judged: false, first: shownScores(ms) };
    }
    const t = sec - ms.flickGame, start = startPace(cfg), f = gameShare(t, start), dt = Math.min(1, Math.max(0, sec - p.at));
    p.at = sec;
    readPage(ms, p);
    p.have = scoreNow(p, sec);
    p.goal = target + p.offset * param(cfg, 'fmScoreSpread');
    if (!p.judged && t >= 5 && p.own >= 300) { p.judged = true; p.off = joinedLate(ms, p); }
    if (p.off || t > GAME_SECONDS - 0.4) { p.m = 1; p.lead = 0; return; }
    const left = GAME_SECONDS - t, span = Math.min(PACE_AHEAD, left), rate = p.goal * (gameShare(t + span, start) - f) / Math.max(0.3, span);
    const lead = (p.have - 64 - p.goal * f) / Math.max(100, rate);
    p.lead += (lead - p.lead) * 0.3;
    const force = Math.min(1, Math.max(0, param(cfg, 'fmScoreForce') / 100)), reach = Math.min(20, Math.max(4, 0.8 * left));
    p.trim = Math.min(0.06, Math.max(-0.08, p.trim - p.lead * dt / (reach * 30)));
    const calm = Math.min(1, Math.max(0.6, left / 20)), want = 1 + force * Math.min(0.07 * calm, Math.max(-0.1 * calm, p.trim - p.lead / reach));
    p.m += (want - p.m) * 0.25;
}
function paceOf(ms) { return ms.flickPace && Number.isFinite(ms.flickPace.m) ? ms.flickPace.m : 1; }
function paceSpeed(m) { return 1 + 1.9 * (m - 1); }
function landed(f, sec) { return f.phase !== 'replay' || !f.player || sec - f.t0 >= f.player.click; }
function clicked(ms, sec) {
    const f = ms.flickModel, c = f && f.click;
    if (!c) return null;
    const out = { sure: !c.miss && Number.isFinite(f.lastQ) && f.lastQ <= SURE, delay: c.miss ? null : (sec - c.enterAt) * 1000, miss: c.miss, retry: c.retries || 0, recorded: !!f.player, initial: !!f.initial, leave: false };
    c.counted = c.miss || !Number.isFinite(f.lastQ) || f.lastQ > 1 ? 0 : 100 + 50 * (1 - 0.95 * f.lastQ);
    if (ms.flickPace) count(ms.flickPace, c.counted || -50, sec);
    ms.flickPath = 0;
    holdStill(ms, sec, out.sure);
    if (Number.isFinite(f.curX)) ms.flickFrom = { x: f.curX, y: f.curY, t: sec };
    if (c.miss && f.cfg) {
        c.leaveTried = true;
        if (reconsider(ms, f, sec)) {
            f.reason = 'edge miss with a nearby alternative in the direction of motion';
        } else if (Math.random() * 100 < leaveChance(f, f.cfg)) {
            if (landed(f, sec)) out.leave = true;
            else { c.missLeave = true; f.leaveAt = sec; f.leaveWhy = 'the click failed: leaving it for another target, coming back to it later'; }
        } else c.retryAt = sec + 0.12 + 0.1 * Math.random();
    }
    ms.flickAgain = !out.sure;
    if (out.sure || out.leave) handOver(ms, f, sec);
    c.miss = false;
    c.done = true;
    c.clickAt = sec;
    return out;
}

function correctionTime(cfg, d) {
    return Math.max(0.035, (param(cfg, 'fmCorrBase') + 22 * Math.log2(1 + Math.max(0, d) / 6)) / 1000);
}
function minJerk(t) { const u = Math.min(1, Math.max(0, t)); return u * u * u * (10 - 15 * u + 6 * u * u); }
function plan(f, cfg, dx, dy, radius, primary, t, gain) {
    const retry = !primary && !!f.retry;
    f.retry = false;
    const full = Math.hypot(dx, dy);
    const ux = full > 0 ? dx / full : 1, uy = full > 0 ? dy / full : 0;
    const depth = retry ? 1 : param(cfg, 'fmCorrDepth') / 100;
    const base = param(cfg, 'fmScatterBase');
    let rr = radius;
    if (!primary) {
        const d0 = Math.max(0, full - radius * (1 - depth));
        const dur = (param(cfg, 'fmCorrBase') + param(cfg, 'fmPerPx') * d0 / 100 + param(cfg, 'fmGap')) / 1000;
        rr = Math.min(radius, rPred(f, dur));
    }
    const d = primary ? full : Math.max(0, full - rr * (1 - depth));
    const scatter = primary ? 1 : param(cfg, 'fmCorrScatter') / 100 * (retry ? 0.5 : 1);
    const g = Number.isFinite(gain) ? gain : param(cfg, 'fmGain');
    const along = (g / 100 - 1) * d + gauss() * (base + param(cfg, 'fmAlong') / 100 * d) * scatter;
    const side = gauss() * (base + param(cfg, 'fmSide') / 100 * d) * scatter;
    const len = d + along;
    f.vx = ux * len - uy * side;
    f.vy = uy * len + ux * side;
    const bow = gauss() * param(cfg, 'fmCurve') / 100 * d * (primary ? 1 : 0.5);
    f.bx = -uy * bow; f.by = ux * bow;
    f.done = [0, 0];
    f.start = t;
    f.gentle = !primary && cfg.fmSource !== 'model';
    f.dur0 = f.gentle ? correctionTime(cfg, d) : Math.max(0.02, ((primary ? param(cfg, 'fmBase') : param(cfg, 'fmCorrBase')) + param(cfg, 'fmPerPx') * d / 100) / 1000);
    f.dur = retry && f.reviewed ? Math.max(f.dur0, 1.9 * d / (2400 * f.px)) : f.dur0;
    const glide = f.gentle ? 0 : END_SLOPE * CARRY_TAU / f.dur * param(cfg, 'fmCarry') / 100;
    f.vx /= 1 + glide; f.vy /= 1 + glide; f.bx /= 1 + glide; f.by /= 1 + glide;
    f.phase = primary ? 'primary' : 'correct';
    f.retrying = retry;
    f.count = primary ? 0 : f.count + 1;
    f.error = { along: along / Math.max(radius, 1), side: side / Math.max(radius, 1) };
}

function centred(snap) {
    if (!Number.isFinite(snap.cx) || !Number.isFinite(snap.cy)) return [0, 0];
    return [(snap.cx - snap.x) * snap.dpr, (snap.cy - snap.y) * snap.dpr];
}

function oscillate(q, sd, tau, w0, dt) {
    const n = Math.max(1, Math.ceil(dt / 0.002)), h = dt / n, k = sd * Math.sqrt(2 * h / tau);
    let dx = 0, dy = 0;
    for (let i = 0; i < n; i++) {
        q.vx += (-q.vx / tau - w0 * w0 * q.ox) * h + k * gauss();
        q.vy += (-q.vy / tau - w0 * w0 * q.oy) * h + k * gauss();
        q.ox += q.vx * h; q.oy += q.vy * h;
        dx += q.vx * h; dy += q.vy * h;
    }
    return [dx, dy];
}

function tremor(ms, cfg, dt, speed, radius) {
    const sd = param(cfg, 'fmTremor') * Math.min(1, (radius || 10) / 6);
    if (!(sd > 0) || !(dt > 0)) return null;
    const q = ms.flickTremor || (ms.flickTremor = { vx: 0, vy: 0, ox: 0, oy: 0 });
    const d = oscillate(q, sd, 0.035, 2 * Math.PI * 6, dt);
    const g = Math.max(0, 1 - speed / 900);
    return [d[0] * g, d[1] * g];
}

function smoothOut(ms, cfg, out, dt) {
    const amax = param(cfg, 'fmMaxAccel');
    const h = ms.flickHand || (ms.flickHand = { vx: 0, vy: 0, bx: 0, by: 0 });
    if (!(amax > 0) || !(dt > 0)) { h.bx = h.by = 0; return out; }
    const ox = out ? out[0] : 0, oy = out ? out[1] : 0, wx = ox + h.bx, wy = oy + h.by;
    const catchUp = CATCH_UP;
    let vx = catchUp ? ox / dt + h.bx / catchUp : wx / dt, vy = catchUp ? oy / dt + h.by / catchUp : wy / dt;
    const lim = amax * dt * Math.max(1, Math.hypot(h.bx, h.by) / 12);
    const ax = vx - h.vx, ay = vy - h.vy, a = Math.hypot(ax, ay);
    if (a > lim) { vx = h.vx + ax / a * lim; vy = h.vy + ay / a * lim; }
    const mx = vx * dt, my = vy * dt;
    h.bx = wx - mx; h.by = wy - my;
    h.vx = vx; h.vy = vy;
    return mx || my ? [mx, my] : null;
}

function step(ms, snap, t, dt, dx, dy, cfg) {
    if (ms.flickStill) {
        if (t / 1000 < ms.flickStill) {
            ms.flickSeen = t / 1000;
            ms.flickHand = null;
            if (ms.flickModel) { ms.flickModel.lvx = ms.flickModel.lvy = 0; ms.flickModel.cvx = ms.flickModel.cvy = 0; }
            return null;
        }
        ms.flickStill = 0;
    }
    let out = move(ms, snap, t, dt, dx, dy, cfg);
    const planned = out ? Math.hypot(out[0], out[1]) / Math.max(dt, 0.0005) : 0;
    const fm = ms.flickModel;
    const tr = tremor(ms, cfg, dt, planned, fm ? (fm.r || 10) * (fm.rScale || 1) : 10);
    if (tr) out = out ? [out[0] + tr[0], out[1] + tr[1]] : tr;
    out = smoothOut(ms, cfg, out, dt);
    out = keepInField(out, snap, dx, dy);
    if (out) ms.flickPath = (ms.flickPath || 0) + Math.hypot(out[0], out[1]);
    const f = ms.flickModel;
    ms.flickSeen = t / 1000;
    if (f) {
        const k = Math.max(dt, 0.0005);
        f.lvx = out ? out[0] / k : 0; f.lvy = out ? out[1] / k : 0;
        const sec = t / 1000, v0 = f.vRef;
        if (!v0 || sec - v0.t >= 0.016) {
            if (v0) {
                const a = Math.hypot(v0.x, v0.y), b = Math.hypot(f.lvx, f.lvy);
                if (a > 250 && b > 150 && v0.x * f.lvx + v0.y * f.lvy < -0.5 * a * b && Number.isFinite(f.lastDist) && f.lastDist < 2.5 * Math.max(3, (f.r || 10) * (f.rScale || 1))) f.revAt = sec;
            }
            f.vRef = { x: f.lvx, y: f.lvy, t: sec };
        }
    }
    if (f && cfg.fmAutoClick && !f.review) {
        f.cfg = cfg;
        f.dpr = snap.dpr || 1;
        f.curX = snap.x * f.dpr - dx; f.curY = snap.y * f.dpr - dy;
        const radius = Math.max(0.5, (f.r || snap.traceRadius || 10) * (f.rScale || 1));
        const off = centred(snap);
        const ex = dx - (out ? out[0] : 0) + off[0], ey = dy - (out ? out[1] : 0) + off[1];
        const dist = Math.hypot(ex, ey);
        if (f.decisions) {
            f.residual = { x: ex / f.px, y: ey / f.px, at: t / 1000 };
            if (Number.isFinite(f.decisionDraw) && dist <= 1.3 * Math.max(3, radius)) {
                const tie = f.rival && t / 1000 - f.rival.since >= 0.033 ? f.rival.weight : 0;
                const odds = param(cfg, 'fmChangeMind') * f.warm * (1 + f.decisions * (2 * tie - 1));
                f.hesitate = f.decisionDraw < odds;
                f.choiceId = f.rival && f.rival.id;
                f.decisionDraw = null;
            }
            if (f.hesitate && f.choiceId != null && (!f.rival || f.rival.id !== f.choiceId)) f.hesitate = false;
        }
        const speed = out ? Math.hypot(out[0], out[1]) / Math.max(dt, 0.0005) : 0;
        const closing = f.lastDist !== undefined && dist < f.lastDist;
        if (f.lastDist !== undefined) { const inst = (dist - f.lastDist) / Math.max(dt, 0.0005); f.distRate = f.distRate === undefined ? inst : f.distRate + (inst - f.distRate) * 0.3; }
        f.lastDist = dist;
        if (f.hesitate && dist <= 1.3 * Math.max(3, radius) && speed < 500) changeMind(f, t / 1000);
        if (f.phase === 'replay') replayClicks(f, cfg, t / 1000, dist, radius);
        else { clickPlan(f, cfg, t / 1000, dist, radius, speed, closing); verify(f, cfg, t / 1000, ms); }
    }
    return out;
}

function keepInField(out, snap, dx, dy) {
    const b = snap.field;
    if (!out || !b) return out;
    const k = snap.dpr || 1, m = 3;
    const cx = snap.x * k - dx, cy = snap.y * k - dy;
    let nx = cx + out[0], ny = cy + out[1];
    const l = b.left * k + m, tp = b.top * k + m, r = b.right * k - m, bt = b.bottom * k - m;
    if (nx < l && out[0] < 0) nx = Math.min(cx, l);
    if (nx > r && out[0] > 0) nx = Math.max(cx, r);
    if (ny < tp && out[1] < 0) ny = Math.min(cy, tp);
    if (ny > bt && out[1] > 0) ny = Math.max(cy, bt);
    return [nx - cx, ny - cy];
}

function carryOut(f, x, y) { return x || y ? [x, y] : null; }

function missPoint(f, tx, ty, radius) {
    if (f.missKind === 'overshoot') {
        const d0 = Math.hypot(tx, ty) || 1, k = 1 + (radius + pastEdge(radius, f.px)) / d0;
        return [tx * k, ty * k];
    }
    if (f.missKind === 'short') {
        const back = Math.atan2(-ty, -tx) + 0.8 * Math.max(-2, Math.min(2, gauss())), r1 = Math.max(radius, rPred(f, f.missIn || 0.25)), k = r1 + pastEdge(r1, f.px);
        return [tx + Math.cos(back) * k, ty + Math.sin(back) * k];
    }
    return null;
}
function nextFrom(snap, f) {
    const q = snap.next, k = snap.dpr || 1;
    return q && Number.isFinite(q.x) && Number.isFinite(q.y) ? [q.x * k - f.sx, q.y * k - f.sy, q.r || 0, Math.max(0, q.rate || 0)] : null;
}
function linkFor(ms, f, sec, tx, ty, next) {
    const l = ms.flickLink;
    ms.flickLink = null;
    if (!l || sec - l.at > 0.09) return null;
    if (l.next !== f.id) {
        const planned = l.p.turn, now = Math.atan2(ty, tx) - l.p.o.ang;
        if (!Number.isFinite(planned) || Math.cos(now - planned) < 0.6 || Math.abs(Math.log(Math.hypot(tx, ty) / l.p.ahead)) > 0.6) return null;
    }
    return Replay.linkOf(l.p, sec - l.t0);
}
function startReplay(ms, f, old, snap, dx, dy, radius, cfg, sec, first) {
    const off = centred(snap), tx = dx + off[0], ty = dy + off[1], D = Math.hypot(tx, ty);
    if (!(D >= 4)) { ms.flickLink = null; return; }
    const vx = old && Number.isFinite(old.lvx) ? old.lvx : 0, vy = old && Number.isFinite(old.lvy) ? old.lvy : 0;
    if (!first) setPace(ms, cfg, sec);
    const speed = param(cfg, 'fmReplaySpeed') * (first ? 1 : gameTempo(ms, cfg, sec) * paceSpeed(paceOf(ms)) * rhythm(ms, sec, f.form || EVEN_FORM));
    const recent = ms.flickRecent || (ms.flickRecent = []);
    const top = topSpeed(f, cfg, snap.dpr), from = ms.flickFrom && sec - ms.flickFrom.t < 1 ? ms.flickFrom : null;
    const free = Number.isFinite(ms.flickFree) && ms.flickFree - sec < 0.4 ? ms.flickFree - sec + 0.003 : 0;
    const least = Math.max(0, free, top > 0 ? ((from ? ms.flickPath || 0 : 0) + 1.03 * D) / top - (from ? sec - from.t : 0.035) : 0);
    const lost = !first && ms.flickKill && sec - ms.flickKill < 0.12 ? Math.min(sec - ms.flickKill, param(cfg, 'fmLaunch') / 1000) : 0;
    ms.flickKill = 0;
    f.sx = snap.x * (snap.dpr || 1) - dx; f.sy = snap.y * (snap.dpr || 1) - dy;
    const known = param(cfg, 'fmSizeTrend') > 0 && (Number.isFinite(snap.rRate) || f.rateRaw !== undefined), next = nextFrom(snap, f);
    const o = { tx, ty, r: radius, speed, least, top, gone: from ? ms.flickPath || 0 : 0, since: from ? sec - from.t : 0.035, vx, vy, skip: lost, fromRest: !!first, uniform: !!cfg.fmUniform, soft: param(cfg, 'fmSoft') / 100 * scoreSoft(cfg), wide: WIDE, next,
        radiusAt: h => (known ? Math.min(rPred(f, h), Math.max(1.03 * radius, 1.02 * (ms.flickLargest || 1e9))) : radius), end: first ? null : missPoint(f, tx, ty, radius),
        form: Replay.vary(param(cfg, 'fmShape') / 100, param(cfg, 'fmSpread') / 100 * (f.form ? f.form.spread : 1)) };
    // The tracking modes share this replay code for their opening flick.
    if (Context.enabled(cfg)) {
        o.micro = param(cfg, 'fmMicroControl') / 100;
        if (!first && !f.missKind) {
            o.pathControl = param(cfg, 'fmPathControl') / 100;
            if (f.decisions && f.rival) o.competition = f.decisions * f.rival.weight;
            o.brakeControl = param(cfg, 'fmBrakeControl') / 100;
            if (cfg.fmByScore !== false) {
                const load = Context.cadence(param(cfg, 'fmScoreTarget'), param(cfg, 'fmMisses'), param(cfg, 'fmCadence') / 100);
                Context.pace(o, load, f.context, ms.flickAgain);
            }
        }
        o.dpr = snap.dpr || 1;
    }
    f.player = Replay.player(o, linkFor(ms, f, sec, tx, ty, next), param(cfg, 'fmVariety'), recent);
    f.nextId = next ? snap.next.id : null;
    f.leastAt = o.least > 0 ? sec + o.least : 0;
    recordPick(ms, f);
    f.phase = 'replay';
    f.t0 = sec;
    f.rdone = [0, 0];
    f.replayTime = 0;
    f.cvx = f.cvy = 0;
}
function recordPick(ms, f) {
    const p = f.player, e = p.B, recent = ms.flickRecent;
    f.pick = p.pick;
    recent.push(p.pick.index); if (recent.length > 12) recent.shift();
    const D = Math.hypot(p.o.tx, p.o.ty), kind = D < 60 ? 'micro' : D < 150 ? 'short' : D < 350 ? 'medium' : 'long';
    const trend = Math.abs(f.rate || 0) > 0.5 ? ', target ' + (f.rate > 0 ? 'growing' : 'shrinking') + ' to ' + p.o.r1.toFixed(1) + ' px at the click' : '';
    f.replayName = `${f.initial ? 'initial ' : ''}${kind} flick ${p.linked ? 'joined to the last click' : 'from rest'}, landing #${p.pick.index % Replay.LIB.count + 1} (${Math.round(e.Din)} px, radius ${e.r1.toFixed(1)} px; live ${Math.round(D)} px, ${p.o.r.toFixed(1)} px${trend})${Number.isFinite(p.turn) ? ', next target ' + Math.round(p.turn * 57.3) + ' degrees away' : ''}`;
}

function replayClicks(f, cfg, sec, dist, radius) {
    const c = f.click || (f.click = { inside: false, due: 0, done: false, edge: true, enterAt: 0, miss: false });
    const p = f.player;
    if (c.due) return;
    const lim = clickLim(cfg, radius);
    if (!c.retries && plannedMiss(f, cfg, c, sec, dist, radius, lim)) return;
    if (f.missKind === 'overshoot') return;
    if (c.done || dist > lim) return;
    const lead = param(cfg, 'fmClickLead') / 1000, dwell = param(cfg, 'fmDwell') / 100 * f.form.dwell;
    if (!f.inAt) f.inAt = sec;
    const at = Math.min(f.t0 + p.click - lead, f.inAt + Math.max(0, f.t0 + p.click - lead - f.inAt) * dwell);
    if (sec >= at) {
        if (sec < f.t0 + p.click - lead && radius >= 3 && dist > radius * param(cfg, 'fmCentre') / 100 * f.form.centre && (f.distRate || 0) < 0) { f.clickWhy = 'inside: still moving towards the centre, clicking there'; return; }
        if (f.leastAt && sec < f.leastAt) { f.clickWhy = 'inside: a human could not have arrived yet'; return; }
        c.due = sec; c.enterAt = f.t0; return;
    }
    if ((f.rate || 0) < 0) {
        const exit = exitIn(f, cfg, dist, lim);
        if (sec + exit - 0.012 < f.t0 + p.click) { c.due = sec; c.enterAt = f.t0; f.clickWhy = 'inside: clicking early, the target is shrinking'; }
    }
}

function move(ms, snap, t, dt, dx, dy, cfg) {
    const sec = t / 1000;
    let f = ms.flickModel;
    const off = centred(snap);
    const tx = snap.x * snap.dpr + off[0], ty = snap.y * snap.dpr + off[1];
    const r0 = Math.max(0.5, snap.traceRadius || 10);
    const moving = Math.hypot(snap.vx || 0, snap.vy || 0) * snap.dpr * 1000 * 0.05;
    const respawn = f && f.id === snap.id && (Math.hypot(tx - f.tx, ty - f.ty) > Math.max(1.5 * r0, 6, 2 * moving) || (f.r && r0 < 0.65 * f.r));
    if (!f || f.id !== snap.id || respawn) {
        const old = f;
        const idle = sec - (Number.isFinite(ms.flickSeen) ? ms.flickSeen : -Infinity);
        const initial = !!cfg.fmInitial && idle * 1000 >= param(cfg, 'fmStartIdle');
        f = ms.flickModel = { id: snap.id, phase: 'react', until: sec + (initial ? param(cfg, 'fmStartReaction') : param(cfg, 'fmReaction')) / 1000, tx, ty, count: 0, reason: 'reaction', initial };
        const k = param(cfg, 'fmCarry') / 100;
        f.cvx = !initial && old && Number.isFinite(old.lvx) ? old.lvx * k : 0;
        f.cvy = !initial && old && Number.isFinite(old.lvy) ? old.lvy * k : 0;
        trackSize(f, snap, cfg, sec);
        if (initial) { ms.lastReview = -Infinity; ms.flickGame = sec; ms.flickAgain = false; ms.flickPace = null; ms.flickForm = gameForm(cfg); setPace(ms, cfg, sec); }
        f.form = ms.flickForm || EVEN_FORM;
        f.px = snap.dpr || 1;
        f.warm = warm(ms, sec);
        if (!initial && Context.enabled(cfg)) {
            f.decisions = param(cfg, 'fmDecisions') / 100;
            f.rival = Context.rival(f, snap, sec);
            f.context = Context.difficulty(f, dx + off[0], dy + off[1], rPred(f, 0.25));
        }
        f.missKind = initial ? null : rollMiss(cfg, Math.hypot(dx, dy), f.r * f.rScale, warm(ms, sec));
        if (f.missKind && f.decisions && (f.decisions >= 1 || Math.random() < f.decisions))
            f.missKind = f.context.risk ? f.context.kind : null;
        if (!initial && !f.missKind && cfg.fmAutoClick && missOfGame(ms, cfg, f.form, sec, rPred(f, 0.25) / f.px, f))
            f.missKind = f.decisions && (f.decisions >= 1 || Math.random() < f.decisions) ? f.context.kind : cfg.fmSource !== 'model' && Math.hypot(dx, dy) > 40 && Math.random() < SHORT_SHARE ? 'short' : 'early';
        if (!initial && !f.missKind && !ms.flickAgain && cfg.fmAutoClick) {
            const draw = Math.random() * 100;
            if (f.decisions) f.decisionDraw = draw;
            else f.hesitate = draw < param(cfg, 'fmChangeMind') * f.warm;
        }
        if (!initial && cfg.fmSource !== 'model') startReplay(ms, f, old, snap, dx, dy, f.r * f.rScale, cfg, sec);
    }
    const radius = trackSize(f, snap, cfg, sec);
    if (!(ms.flickLargest > f.r)) ms.flickLargest = f.r;
    const decay = Math.exp(-dt / CARRY_TAU);
    const carryX = (f.cvx || 0) * dt, carryY = (f.cvy || 0) * dt;
    if (f.cvx) { f.cvx *= decay; if (Math.abs(f.cvx) < 1) f.cvx = 0; }
    if (f.cvy) { f.cvy *= decay; if (Math.abs(f.cvy) < 1) f.cvy = 0; }
    dx += off[0] - carryX; dy += off[1] - carryY;
    let mx = tx - f.tx, my = ty - f.ty;
    f.tx = tx; f.ty = ty;
    if (f.decisions) {
        f.rival = Context.rival(f, snap, sec);
        f.hasNext = snap.next && snap.next.id != null && snap.next.id !== f.id &&
            Number.isFinite(snap.next.x) && Number.isFinite(snap.next.y);
    }
    if (f.review) {
        const a = f.review, elapsed = sec - a.at;
        // Stop before the other rim, then correct from the actual cursor position.
        // Releasing or changing either target cancels the outward step immediately.
        const live = f.rival && f.rival.id === a.id && f.rival.since <= a.at &&
            cfg.fmAutoClick && Context.enabled(cfg) && param(cfg, 'fmDecisions') > 0;
        if (live && a.u < 1 && elapsed <= a.duration + 0.04) {
            const u = minJerk(elapsed / a.duration), delta = u - a.u;
            a.u = u;
            f.reason = 'checking the nearby target after an edge miss';
            return [mx + delta * a.x, my + delta * a.y];
        }
        f.review = null;
        const c = f.click;
        c.retryAt = 0; c.done = false; c.quick = true; c.due = 0; c.inside = false;
        c.retries = (c.retries || 0) + 1;
        f.retry = true; f.phase = 'gap'; f.until = sec;
    }
    if (f.phase === 'react') { f.lagX = (f.lagX || 0) + mx; f.lagY = (f.lagY || 0) + my; }
    const dist = Math.hypot(dx, dy);
    const accept = rPred(f, 0.1) * param(cfg, 'fmAccept') / 100;
    f.lastQ = dist / Math.max(0.5, radius);
    if (f.phase === 'replay') {
        const tau = sec - f.t0;
        if (snap.next && snap.next.id !== f.nextId && (Replay.canReplan(f.player, tau) || Replay.canSwap(f.player, tau))) {
            const next = nextFrom(snap, f);
            if (next && f.decisions && f.player.o.pathControl)
                f.player.o.competition = f.rival ? f.decisions * f.rival.weight : 0;
            if (next) { f.player = Replay.replan(f.player, next, param(cfg, 'fmVariety'), ms.flickRecent, tau); f.nextId = snap.next.id; ms.flickRecent.pop(); recordPick(ms, f); }
        }
        const clicked = !!(f.click && f.click.done);
        if (!clicked && !f.missKind && f.player.brake != null && f.replayTime >= f.player.brake) {
            // The observation belongs to the last applied step. The current
            // target translation is added to the outgoing step below.
            const predicted = rPred(f, Math.max(0, f.player.T - tau));
            Replay.settle(f.player, f.replayTime, dx - mx, dy - my, radius, predicted);
        }
        f.replayTime = tau;
        const p = Replay.at(f.player, tau, clicked);
        let sx = p[0] - f.rdone[0] + mx, sy = p[1] - f.rdone[1] + my;
        if (f.lagX || f.lagY) {
            const u = Math.min(1, tau / Math.max(0.05, 0.6 * f.player.limit)), du = u - (f.lagU || 0);
            f.lagU = u;
            sx += f.lagX * du; sy += f.lagY * du;
            if (u >= 1) f.lagX = f.lagY = 0;
        }
        f.rdone = p;
        f.reason = f.replayName;
        if (tau >= f.player.limit) {
            f.cvx = f.cvy = 0;
            f.phase = 'gap'; f.until = sec + param(cfg, 'fmGap') / 2000; f.count = 0; f.reason = f.replayName + ', finished';
        }
        return [sx + carryX, sy + carryY];
    }
    if (f.phase === 'react') {
        f.reason = f.initial ? 'initial flick of the game: reaction (' + Math.round(param(cfg, 'fmStartReaction')) + ' ms after the first target appeared)' : 'reaction (' + Math.round(param(cfg, 'fmReaction')) + ' ms)';
        if (sec < f.until) return carryOut(f, carryX, carryY);
        if (f.initial && cfg.fmSource !== 'model') {
            startReplay(ms, f, null, snap, dx - off[0], dy - off[1], radius, cfg, sec, true);
            if (f.phase === 'replay') return carryOut(f, carryX, carryY);
        }
        if (dist <= accept) { f.phase = 'settled'; return carryOut(f, carryX, carryY); }
        plan(f, cfg, dx - (f.cvx || 0) * CARRY_TAU, dy - (f.cvy || 0) * CARRY_TAU, radius, true, sec, f.initial ? param(cfg, 'fmStartGain') : undefined);
    }
    if (f.phase === 'gap') {
        if (sec < f.until) return [mx + carryX, my + carryY];
        if (dist <= accept && !f.retry) { f.phase = 'settled'; } else plan(f, cfg, dx - (f.cvx || 0) * CARRY_TAU, dy - (f.cvy || 0) * CARRY_TAU, radius, false, sec);
    }
    if (f.phase === 'settled') {
        const sd = param(cfg, 'fmDrift') * Math.min(1, radius / Math.max(0.5, param(cfg, 'fmDriftSize')));
        if (sd > 0) {
            const tauD = 0.06, w0 = 2 * Math.PI * 4;
            if (!f.drift) f.drift = { vx: 0, vy: 0, ox: 0, oy: 0 };
            const d = oscillate(f.drift, sd, tauD, w0, dt);
            mx += d[0]; my += d[1];
        }
        f.reason = 'settled at ' + Math.round(100 * dist / radius) + '% of the radius' + (f.count ? ' after ' + f.count + ' correction' + (f.count > 1 ? 's' : '') : ' with the flick') + ((f.rate || 0) < -0.5 ? ', target shrinking' : '');
        if (dist > accept * 1.3) { f.phase = 'gap'; f.until = sec + param(cfg, 'fmGap') / 1000; f.drift = null; }
        return [mx + carryX, my + carryY];
    }
    const tau = (sec - f.start) / f.dur;
    const s = f.gentle ? minJerk(tau) : profile(tau, param(cfg, 'fmPeak') / 100);
    const arc = Math.sin(Math.PI * s);
    const wantX = f.vx * s + f.bx * arc, wantY = f.vy * s + f.by * arc;
    const stepX = wantX - f.done[0] + mx, stepY = wantY - f.done[1] + my;
    f.done[0] = wantX; f.done[1] = wantY;
    const e = f.error;
    const kind = Math.abs(e.along) >= Math.abs(e.side) ? (e.along < 0 ? 'falls short' : 'overshoots') : 'lands to the side';
    f.reason = (f.phase === 'primary' ? (f.initial ? 'initial flick of the game' : 'primary flick') : (f.retrying ? 'retry correction ' : 'correction ') + f.count) + ' (' + kind + ' by ' + Math.hypot(e.along, e.side).toFixed(2) + ' radii)';
    if (tau >= 1) {
        const k = f.gentle ? 0 : END_SLOPE / f.dur * param(cfg, 'fmCarry') / 100;
        f.cvx = (f.cvx || 0) + f.vx * k; f.cvy = (f.cvy || 0) + f.vy * k;
        f.phase = 'gap';
        f.until = sec + param(cfg, 'fmGap') / 1000;
    }
    return [stepX + carryX, stepY + carryY];
}

function open(ms, sec) { const f = ms.flickModel; return !!f && (f.phase !== 'replay' || !f.player || Replay.canReplan(f.player, sec - f.t0)); }
function outlook(ms, id, sec) {
    const f = ms.flickModel;
    if (!f || !f.player || f.id !== id) return { eta: 250, next: null, swap: false };
    const eta = Math.max(0, f.player.click - (sec - f.t0)) * 1000;
    return { eta, next: open(ms, sec) ? null : f.nextId, swap: f.phase === 'replay' && eta > SWAP_UNTIL };
}

module.exports = { open, outlook, DEFAULTS, step, reset, profile, clickDue, clicked, leave, gameShare };