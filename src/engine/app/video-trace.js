'use strict';

let TRACE = null, MOVES = null, SWEEP = null, BRAKE = null, DRIFT = null, SLIPS = null;
let END = 0;
const RATE = 60;
const JOIN = 10;
const RESUME = 7;
let PERIOD = 0;
function ease(t) {
    t = Math.min(1, Math.max(0, t));
    return t * t * (3 - 2 * t);
}
function sample(frame, k, data = TRACE, end = END, resume = RESUME) {
    if (frame >= end + JOIN) frame = resume + (frame - resume) % (end + JOIN - resume);
    if (frame > end) {
        const w = ease((frame - end) / JOIN);
        return (data[4 * end + k] * (1 - w) + data[4 * resume + k] * w) / 1000;
    }
    return interpolate(data, 4, end, frame, k, resume);
}
function interpolate(samples, stride, end, frame, k, restart) {
    const i = Math.floor(frame), t = frame - i;
    const a = samples[stride * Math.max(0, i - 1) + k], b = samples[stride * i + k];
    const c = samples[stride * Math.min(end, i + 1) + k], d = samples[stride * Math.min(end, i + 2) + k];
    const m = i === restart ? 0 : tangent(b - a, c - b);
    const n = tangent(c - b, d - c);
    return (b + t * (m + t * (3 * (c - b) - 2 * m - n + t * (m + n - 2 * (c - b))))) / 1000;
}


function horizontalTurn(m, snap, radius, cfg) {
    const h = m.history;
    if (m.count < 4) return false;
    const now = m.at;
    for (let n = 1; n < m.count - 1; n++) {
        const j = ((m.head - n) & 31) * 3;
        const since = now - h[j];
        if (since > 60) break;
        if (since < 10) continue;
        const back = h[j + 1] - m.x;
        if (Math.abs(back) < 0.065 * radius || Math.abs(back) * 1000 < 1.2 * since * radius) continue;
        const sign = Math.sign(back);
        const pre = ((m.head - n - 1) & 31) * 3, post = ((m.head - n + 1) & 31) * 3;
        const tip = h[j + 1];
        if ((tip - h[pre + 1]) * sign < 0 || (tip - h[post + 1]) * sign < 0) continue;
        let a = pre;
        for (let q = n + 2; q < m.count; q++) {
            const next = ((m.head - q) & 31) * 3;
            if (h[j] - h[next] > 112) break;
            a = next;
            if (h[j] - h[a] >= 88) break;
        }
        const span = h[j] - h[a];
        if (span < 36 || span > 112 || pre === a) continue;
        const incoming = (tip - h[a + 1]) * sign / radius;
        const speed = incoming * 1000 / span;
        if (speed < cfg.traceTurnSpeed || speed > 50 || incoming < 0.18 ||
            Math.abs(back) * 1000 > 55 * since * radius) continue;
        const gaps = snap.wallGaps;
        const gap = gaps && (sign > 0 ? gaps.right : gaps.left) - Math.abs(back);
        const tolerance = radius * Math.min(0.85, 0.44 + speed * 0.010);
        const wall = !!gaps && Number.isFinite(gap) && Math.abs(gap) <= tolerance;
        const trigger = wall ? (sign > 0 ? 'right' : 'left') : 'turn';
        if (!cfg.traceMissTrigger.includes(trigger)) return false;
        m.turnSign = sign;
        m.wall = wall;
        m.turnSpeed = speed;
        return true;
    }
    return false;
}

const AWAY_GAIN = 0.6;
const AWAY_EDGE = 0.82;
function awayFromCentre(q, gain, percent) {
    const amount = (Number.isFinite(percent) ? Math.max(0, percent) / 100 : 1) * Math.min(1, Math.max(0, (1 - gain) / 0.2));
    if (!(q > 0) || !(amount > 0)) return 1;
    const wide = q * (1 + AWAY_GAIN * amount), held = wide / Math.pow(1 + Math.pow(wide / AWAY_EDGE, 4), 0.25);
    return (q + Math.min(1, amount) * (held - q)) / q;
}
const SLIP_PEAK = [1.05, 1.11, 1.15, 1.19, 1.24, 1.3, 1.36, 1.45, 1.57, 1.76, 1.98];
const SLIP_MID = 1.3;
const SLIP_GAIN = 1;
const WALL_SLIP = 0.96;
const WALL_FLOOR = 28;
const WALL_LIFT = 1.4;
function gaussian() {
    let u = 0;
    while (u === 0) u = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}
function between(list, u) {
    const x = Math.min(1, Math.max(0, u)) * (list.length - 1), i = Math.min(list.length - 2, Math.floor(x));
    return list[i] + (list[i + 1] - list[i]) * (x - i);
}
function slipCurve(slip, key, u) {
    const a = slip[key], k = slip.peak, last = a.length - 1;
    return between(u <= 1 ? a.slice(0, k + 1) : a.slice(k, last + 1), u <= 1 ? u : u - 1);
}
function buildSlip(m, variety) {
    const recent = m.recentSlips || (m.recentSlips = []);
    let i = 0;
    for (let q = 0; q < 12; q++) { i = Math.floor(Math.random() * SLIPS.length); if (!recent.includes(i)) break; }
    recent.push(i); if (recent.length > 14) recent.shift();
    const a = SLIPS[i], b = SLIPS[Math.floor(Math.random() * SLIPS.length)], w = 0.45 * Math.random() * variety;
    const mirror = Math.random() < 0.5 ? -1 : 1, mirrorB = Math.random() < 0.5 ? -1 : 1;
    const vary = () => Math.exp(0.14 * variety * Math.max(-2, Math.min(2, gaussian())));
    const out = Math.max(3, Math.round((a.peak * (1 - w) + b.peak * w) * vary()));
    const back = Math.max(4, Math.round(((a.s.length - 1 - a.peak) * (1 - w) + (b.s.length - 1 - b.peak) * w) * vary()));
    const points = new Float64Array(2 * (out + back + 1));
    for (let f = 0; f <= out + back; f++) {
        const u = f <= out ? f / out : 1 + (f - out) / back;
        points[2 * f] = slipCurve(a, 's', u) * (1 - w) + slipCurve(b, 's', u) * w;
        points[2 * f + 1] = slipCurve(a, 'l', u) * (1 - w) * mirror + slipCurve(b, 'l', u) * w * mirrorB;
    }
    return { peak: out, points };
}
function startSlip(m, cfg, t, dirX, dirY, turn, wall) {
    const variety = Math.max(0, Math.min(2, cfg.traceMissVariety / 100));
    const slip = buildSlip(m, variety);
    const wrong = Math.random() < 0.05 * variety ? -1 : 1;
    const angle = Math.atan2(dirY, dirX) + variety * 0.3 * Math.max(-2.2, Math.min(2.2, gaussian()));
    const peak = SLIP_GAIN * Math.min(2, SLIP_MID + (between(SLIP_PEAK, Math.random()) - SLIP_MID) * Math.min(1.3, variety)) * cfg.traceMissReach / 100 * (wall ? WALL_SLIP * cfg.traceWallReach / 100 : 1);
    m.path = slip;
    m.slip = { x: Math.cos(angle) * peak * wrong, y: Math.sin(angle) * peak * wrong };
    m.frame = 0;
    m.kind = wall ? 'wall' : turn ? 'turn' : 'brake';
    m.out = cfg.traceMissOut / 100;
    m.back = cfg.traceMissReturn / 100;
    m.hold = cfg.traceMissHold * RATE * cfg.traceTempo / 100000;
    m.ready = t + cfg.traceMissCooldown * (Math.random() < 0.4 * Math.min(1, variety) ? 0.35 : 1 + 0.5 * variety * Math.random());
    m.shakyUntil = t + 1100;
}

function startMiss(m, cfg, t, path, ax, ay, turn, wall, dirX, dirY) {
    const shaken = SLIPS && t < (m.shakyUntil || 0) ? 1 + 0.9 * Math.min(1, cfg.traceMissVariety / 100) : 1;
    const chance = wall ? Math.max(cfg.traceMissChance, Math.min(WALL_FLOOR, WALL_LIFT * cfg.traceMissChance)) : cfg.traceMissChance;
    if (cfg.traceMissChance < 100 && Math.random() * 100 >= chance * shaken) {
        m.ready = t + Math.max(220, cfg.traceMissCooldown);
        return;
    }
    m.slip = null;
    if (SLIPS && (cfg.traceMissShape || 'auto') === 'auto') return startSlip(m, cfg, t, dirX, dirY, turn, wall);
    if (cfg.traceMissShape === 'sweep') path = SWEEP;
    else if (cfg.traceMissShape === 'brake') path = BRAKE;
    else if (cfg.traceMissShape === 'drift') path = DRIFT;
    const angle = cfg.traceRotate && !turn ? Math.atan2(ay, ax) - path.angle : 0;
    m.path = path;
    m.frame = 0;
    m.kind = wall ? 'wall' : turn ? 'turn' : 'brake';
    m.flip = cfg.traceRotate && !turn ? 1 : Math.sign(ax) * path.sign;
    m.cos = Math.cos(angle);
    m.sin = Math.sin(angle);
    m.reach = cfg.traceMissReach / 100 * (wall ? cfg.traceWallReach / 100 : 1);
    m.out = cfg.traceMissOut / 100;
    m.back = cfg.traceMissReturn / 100;
    m.hold = cfg.traceMissHold * RATE * cfg.traceTempo / 100000;
    m.ready = t + cfg.traceMissCooldown;
}

function missSample(m, frame) {
    if (m.out === 1 && m.back === 1 && m.hold === 0) return frame;
    const peak = m.path.peak, outward = peak / m.out;
    if (frame < outward) return frame * m.out;
    if (frame < outward + m.hold) return peak;
    return peak + (frame - outward - m.hold) * m.back;
}

function observeMiss(st, snap, cfg, t, distance) {
    const r = st.radius / snap.dpr, now = snap.at;
    const triggers = cfg.traceMissTrigger;
    let m = st.miss;
    const changed = m && m.mode !== triggers &&
        (m.mode.length !== triggers.length || m.mode.some((k, i) => k !== triggers[i]));
    if (!m || changed || now < m.at || now - m.at > 80 ||
        Math.hypot(snap.x - m.x, snap.y - m.y) > 3 * r) {
        m = st.miss = { mode: triggers, at: now, x: snap.x, y: snap.y, history: new Float64Array(32 * 3),
            head: 0, count: 1, ready: t + 250, path: null, frame: 0 };
        m.history[0] = now;
        m.history[1] = snap.x;
        m.history[2] = snap.y;
        return;
    }
    m.mode = triggers;
    if (now - m.at < 4 || (snap.x === m.x && snap.y === m.y)) return;
    m.at = now;
    m.x = snap.x;
    m.y = snap.y;
    const h = m.history;
    m.head = (m.head + 1) & 31;
    const j = m.head * 3;
    h[j] = now;
    h[j + 1] = snap.x;
    h[j + 2] = snap.y;
    if (m.count < 32) ++m.count;
    if (m.path || t < m.ready || t < st.nextMissAt || m.count < 3) return;
    if (triggers.length > 1 || triggers[0] !== 'brake') {
        if (distance <= 2 * st.radius && horizontalTurn(m, snap, r, cfg)) {
            const turnPath = m.wall || m.turnSpeed > 8.5 ? SWEEP : DRIFT;
            startMiss(m, cfg, t, turnPath, m.turnSign, 0, true, m.wall, m.turnSign, 0);
            return;
        }
        if (!triggers.includes('brake')) return;
    }
    if (distance > 1.4 * st.radius) return;
    let n = 1;
    while (n < 13 && m.count > 2 * n + 2) {
        const t0 = h[((m.head - 2 * n) & 31) * 3];
        const t1 = h[((m.head - 2 * n - 2) & 31) * 3];
        if ((t0 + t1) * 0.5 <= now - 100) break;
        ++n;
    }
    const a = ((m.head - 2 * n) & 31) * 3, b = ((m.head - n) & 31) * 3;
    const span = now - h[a];
    if (span < 64 || span > 150 || Math.abs((now - h[b]) / span - 0.5) > 0.12) return;
    const k = 2000 / (span * r);
    const ax = (h[b + 1] - h[a + 1]) * k, ay = (h[b + 2] - h[a + 2]) * k;
    const bx = (snap.x - h[b + 1]) * k, by = (snap.y - h[b + 2]) * k;
    const vertical = Math.abs(ay) > Math.abs(ax);
    if (vertical && !cfg.traceRotate) return;
    const u = vertical ? ay : ax, v = vertical ? by : bx;
    const side = vertical ? ax : ay, nextSide = vertical ? bx : by;
    const speed = Math.abs(u), along = Math.sign(u) * v;
    if (speed < 3.5 || speed > 13.5 || speed - along < Math.max(1.35, (speed > 8.5 ? 0.35 : 0.26) * speed) ||
        along < -0.5 * speed || Math.abs(nextSide) > speed ||
        bx * bx + by * by >= 0.94 * (ax * ax + ay * ay)) return;
    const bend = Math.abs(side) > 0.4 * speed && Math.sign(side) * nextSide < 0.55 * Math.abs(side);
    const path = speed > 8.5 ? BRAKE : bend ? SWEEP : DRIFT;
    if (!vertical && snap.wallGaps && triggers.includes(ax > 0 ? 'right' : 'left') &&
        (ax > 0 ? snap.wallGaps.right : snap.wallGaps.left) < 0.8 * r) return;
    startMiss(m, cfg, t, path, ax, ay, false, false, ax - bx, ay - by);
}

function tangent(a, b) { return a * b <= 0 ? 0 : 2 * a * b / (a + b); }

function alignHeading(heading, rotate, speed, radius, vx, vy, dt, phase, data, end, resume) {
    if (rotate && speed > 0.25 * radius) {
        const hx = sample(phase, 2, data, end, resume), hy = sample(phase, 3, data, end, resume);
        const angle = Math.atan2(hx * vy - hy * vx, hx * vx + hy * vy);
        const diff = angle - heading;
        heading += Math.atan2(Math.sin(diff), Math.cos(diff)) * -Math.expm1(-dt / 0.06);
    } else if (!rotate) {
        heading = Math.atan2(Math.sin(heading), Math.cos(heading)) * Math.exp(-dt / 0.06);
    }
    return heading;
}

const STRIDE = 16;
const sq = v => v * v;
function indexMoves(data) {
    const list = [];
    for (let i = 0; i < data.length; i += STRIDE) {
        const v = data[i+2] / 100, w = data[i+3] / 100;
        const speed = Math.hypot(v, w);
        if (speed > 0) list.push({ i, speed, c: v / speed, s: w / speed });
    }
    return list;
}
let moves = [];
const PRESETS = require('./trace-presets.js');
const DEFAULT_PRESET = 'celestialRun';
let presetId = null;
function usePreset(id) {
    if (!PRESETS[id]) id = DEFAULT_PRESET;
    if (id === presetId) return false;
    const p = PRESETS[id];
    if (!p.index) p.index = indexMoves(p.moves);
    TRACE = p.trace; MOVES = p.moves; moves = p.index;
    SWEEP = p.sweep; BRAKE = p.brake; DRIFT = p.drift; SLIPS = p.slips || null;
    END = TRACE.length / 4 - 1; PERIOD = END + JOIN - RESUME;
    presetId = id;
    return true;
}
usePreset(DEFAULT_PRESET);
const FIXED = { traceAmount: 100, traceTempo: 100, traceRotate: true, traceWallReach: 100 };
let fixedIn = null, fixedOut = null;
function fixed(cfg) {
    if (cfg !== fixedIn) { fixedIn = cfg; fixedOut = Object.assign({}, cfg, FIXED); }
    return fixedOut;
}

function selectMove(a, cfg, vx, vy, ex, ey, reason) {
    const speed = Math.hypot(vx, vy);
    const nx = vx / speed, ny = vy / speed;
    const entropy = cfg.traceEntropy / 100;
    const k = 1 + Math.round(33 * entropy * entropy);
    const scores = a.scores, ids = a.ids;
    scores.fill(Infinity, 0, k);
    const vertical = Math.abs(ey) > 0.50;
    const outer = ex*ex + ey*ey > 0.65*0.65;
    const modest = 1 / Math.max(1, Math.hypot(ex, ey));
    const sx = ex * modest, sy = ey * modest;
    for (let j = 0; j < moves.length; j++) {
        const b = moves[j], i = b.i;
        let c = 1, s = 0;
        if (cfg.traceRotate) {
            c = nx*b.c + ny*b.s;
            s = ny*b.c - nx*b.s;
        }
        const atX = (c*MOVES[i+8] - s*MOVES[i+9]) * .001;
        const atY = (s*MOVES[i+8] + c*MOVES[i+9]) * .001;
        const ux = (c*MOVES[i+4] - s*MOVES[i+5]) * .01;
        const uy = (s*MOVES[i+4] + c*MOVES[i+5]) * .01;
        let cost = 3 * (sq(atX - sx) + sq(atY - sy)) +
            .004 * sq(b.speed - speed) + .002 * (sq(ux - a.prevX) + sq(uy - a.prevY));
        if (!cfg.traceRotate) cost += .45 * (1 - nx*b.c - ny*b.s);
        if (cost >= scores[k-1]) continue;
        const mx = (c*MOVES[i+6] - s*MOVES[i+7]) * .001;
        const my = (s*MOVES[i+6] + c*MOVES[i+7]) * .001;
        cost += .95 * (sq(mx - a.driftX) + sq(my - a.driftY));
        const endX = (c*MOVES[i+14] - s*MOVES[i+15]) * .001;
        const endY = (s*MOVES[i+14] + c*MOVES[i+15]) * .001;
        if (vertical) cost += 4 * sq(Math.max(0, Math.abs(endY) - .72*Math.abs(sy)));
        if (outer) cost += 2.5 * sq(Math.max(0, Math.hypot(endX,endY) - .55));
        if (cost >= scores[k-1]) continue;
        for (const h of a.history) {
            if (Math.abs(h - MOVES[i]) < 12) { cost += 2; break; }
        }
        if (cost >= scores[k-1]) continue;
        let p = k-1;
        while (p > 0 && scores[p-1] > cost) {
            ids[p] = ids[p-1]; scores[p] = scores[p-1]; p--;
        }
        scores[p] = cost; ids[p] = j;
    }
    let count = k;
    while (count > 1 && scores[count-1] > scores[0] + .12 + .6 * entropy) count--;
    const b = moves[ids[count > 1 ? Math.floor(Math.random() * count) : 0]];
    const i = a.index = b.i;
    a.history.push(MOVES[i]);
    if (a.history.length > 18) a.history.shift();
    a.reason = reason || (vertical ? (ey > 0 ? 'return up' : 'return down') :
        outer ? 'return from edge' : (ex*nx + ey*ny < -.22 ? 'catch up' :
        ex*nx + ey*ny > .22 ? 'ease back' : 'follow'));
    a.c = cfg.traceRotate ? nx*b.c + ny*b.s : 1;
    a.s = cfg.traceRotate ? ny*b.c - nx*b.s : 0;
    a.startX = a.x; a.startY = a.y;
    a.age = 0; a.vx = vx; a.vy = vy;
}

function reactive(st, cfg, vx, vy, dx, dy, dt, running) {
    let a = st.adaptive;
    if (!a) {
        const g0 = Math.max(0.3, (cfg.traceAmplitude || 100) / 100), ox0 = -dx / st.radius, oy0 = -dy / st.radius;
        const k0 = Math.min(1, 0.6 / Math.max(0.001, Math.hypot(ox0, oy0))) / g0;
        a = st.adaptive = { x:ox0*k0, y:oy0*k0, prevX:vx, prevY:vy, driftX:0, driftY:0,
            index:-1, history:[], scores:new Float64Array(34), ids:new Int32Array(34),
            reason:'waiting', age:0, ex:0, ey:0 };
    }
    const speed = Math.hypot(vx,vy);
    if (!running || speed < .9) {
        a.index = -1; a.reason = 'rest';
        a.prevX = vx; a.prevY = vy;
        a.x *= Math.exp(-dt/.06); a.y *= Math.exp(-dt/.06);
        a.ex = a.ey = a.driftX = a.driftY = 0;
        return a;
    }
    const gain = -Math.expm1(-dt/.027);
    const ex = -dx / st.radius, ey = -dy / st.radius;
    a.ex += (ex - a.ex) * gain; a.ey += (ey - a.ey) * gain;
    const prev = Math.hypot(a.prevX,a.prevY);
    const turn = prev > 3 && speed > 3 && vx*a.prevX + vy*a.prevY < .45*speed*prev;
    const brake = prev > 5 && speed < prev*.58;
    const accelerate = speed > 5 && speed > prev*1.65;
    const changed = a.index >= 0 && a.age >= 3 &&
        ((turn && vx*a.vx + vy*a.vy < .5 * speed * Math.hypot(a.vx,a.vy)) ||
        (brake && speed < .58 * Math.hypot(a.vx,a.vy)));
    if (a.index < 0 || a.age >= MOVES[a.index+1] || changed) {
        selectMove(a, cfg, vx, vy, .72*a.ex + .28*a.x, .72*a.ey + .28*a.y,
            turn ? 'turn' : brake ? 'brake' : accelerate ? 'accelerate' : '');
    }
    const vgain = -Math.expm1(-dt/.070);
    a.prevX += (vx - a.prevX) * vgain; a.prevY += (vy - a.prevY) * vgain;
    a.age += dt * RATE * cfg.traceTempo / 100;
    const i = a.index;
    const f = Math.min(1, a.age / MOVES[i+1]);
    const segment = Math.min(2, Math.floor(3*f)), w = 3*f - segment;
    const j = i + 8 + 2*segment;
    const join = 1 - ease(f);
    const x = .001*(MOVES[j] + w*(MOVES[j+2]-MOVES[j]) - join*MOVES[i+8]);
    const y = .001*(MOVES[j+1] + w*(MOVES[j+3]-MOVES[j+1]) - join*MOVES[i+9]);
    const nextX = a.startX*join + a.c*x - a.s*y;
    const nextY = a.startY*join + a.s*x + a.c*y;
    const decay = Math.exp(-dt/.050);
    a.driftX = a.driftX*decay + nextX - a.x;
    a.driftY = a.driftY*decay + nextY - a.y;
    a.x = nextX; a.y = nextY;
    return a;
}

function reset(ms) {
    if (!ms.trace) return;
    ms.trace = null;
    if (ms.velStore) delete ms.velStore.a;
    ms.carry[0] = ms.carry[1] = 0;
}
function begin(ms, snap, t, dx, dy, radius) {
    const nearEntry = Math.hypot(dx / radius + sample(0, 0), dy / radius + sample(0, 1)) < 0.55;
    ms.carry[0] = ms.carry[1] = 0;
    return ms.trace = {
        id: snap.id, time: t, frame: nearEntry ? 0 : RESUME, vx: (snap.vx || 0) * (snap.dpr || 1) * 1000, vy: (snap.vy || 0) * (snap.dpr || 1) * 1000,
        lastX: snap.x, lastY: snap.y, changedAt: snap.at, gap: 0, movingAt: -Infinity,
        nextMissAt: -Infinity,
        heading: 0, motion: nearEntry ? 1 : 0, radius, active: false, preset: presetId
    };
}

function pause(ms) {
    const st = ms.trace;
    if (!st || st.paused) return;
    st.paused = true;
    st.adaptive = null;
    st.miss = null;
    st.vx = st.vy = 0;
    ms.carry[0] = ms.carry[1] = 0;
}

function step(ms, snap, t, dt, dx, dy, cfg, handoff, edge) {
    cfg = fixed(cfg);
    usePreset(cfg.tracePreset || DEFAULT_PRESET);
    let st = ms.trace;
    if (st && st.preset !== presetId) { reset(ms); st = null; }
    const radius = Math.max(0.5, snap.traceRadius);
    if (st && st.paused && st.id === snap.id) {
        st.paused = false;
        st.time = t;
        st.changedAt = snap.at;
        st.lastX = snap.x;
        st.lastY = snap.y;
        st.gap = 0;
        st.motion = 0;
        st.model = null;
        ms.carry[0] = ms.carry[1] = 0;
    }
    if (!st || st.id !== snap.id || t < st.time || t - st.time > 80) {
        st = begin(ms, snap, t, dx, dy, radius);
        dt = Math.min(dt, 0.004);
    }
    st.time = t;
    st.radius += (radius - st.radius) * -Math.expm1(-dt / 0.04);
    const tau = cfg.traceResponse / 1000;
    const rate = RATE * cfg.traceTempo / 100;
    const age = Math.max(0, t - snap.at);
    const fresh = 1 - ease((age - 24) / 40);
    const scale = snap.dpr * fresh * 1000;
    const vx = snap.vx * scale, vy = snap.vy * scale;
    const speed = Math.hypot(vx, vy);
    if (snap.x !== st.lastX || snap.y !== st.lastY) {
        const gap = snap.at - st.changedAt;
        if (Math.hypot(snap.x-st.lastX, snap.y-st.lastY)*snap.dpr >
            Math.max(4 * st.radius, 3 * Math.max(0,gap))) {
            st.adaptive = st.miss = null;
            st.vx = st.vy = st.motion = 0;
            st.active = false;
            if (ms.velStore) delete ms.velStore.a;
        }
        if (gap > 0 && gap <= 48) st.gap = st.gap ? st.gap + 0.20 * (gap - st.gap) : gap;
        else st.gap = 0;
        st.changedAt = snap.at;
        st.lastX = snap.x;
        st.lastY = snap.y;
    }
    if (speed >= st.radius * 0.9) st.movingAt = t;
    const moving = t - st.movingAt < 50 ? 1 : ease((speed / st.radius - 0.12) / 0.78);
    const distance = Math.hypot(dx, dy);
    if (!st.active && handoff >= 0.999 && distance <= st.radius * 1.6) st.active = true;
    const amount = st.active ? moving : 0;
    st.motion += (amount - st.motion) * -Math.expm1(-dt / (amount > st.motion ? 0.032 : 0.075));
    const phase = st.frame + rate * (tau + dt * 0.5) * moving;
    if (st.active) st.frame += dt * rate * (moving || (st.frame < RESUME && st.motion > 0.1 ? 1 : 0));
    if (st.frame >= END + JOIN) st.frame -= PERIOD;
    let x = sample(phase, 0), y = sample(phase, 1);
    st.heading = alignHeading(st.heading, cfg.traceRotate, speed, st.radius, vx, vy, dt, phase, TRACE, END, RESUME);
    const c = Math.cos(st.heading), s = Math.sin(st.heading);
    {
        const gain = cfg.traceAmplitude / 100;
        const slip = st.miss && st.miss.path && st.miss.slip && st.adaptive;
        const a = reactive(st, cfg, vx/st.radius, vy/st.radius, slip ? -gain * st.adaptive.x * st.radius : dx, slip ? -gain * st.adaptive.y * st.radius : dy, dt,
            st.active && !edge && handoff >= .999 && moving > 0 && fresh > 0 &&
            cfg.traceAmount > 0 && !(st.miss && st.miss.path && !st.miss.slip));
        x = gain * (a.x*c + a.y*s);
        y = gain * (a.y*c - a.x*s);
        if (!slip) {
            const k = awayFromCentre(Math.hypot(x, y), gain, Number(cfg.traceAway));
            x *= k;
            y *= k;
        }
    }
    if (cfg.traceMiss > 0 && cfg.traceMissTrigger.length && cfg.traceMissChance > 0 && cfg.traceAmount > 0 && !edge && handoff >= 0.999 &&
        st.active && moving > 0 && fresh > 0) {
        observeMiss(st, snap, cfg, t, distance);
        const m = st.miss;
        if (m.path && m.frame === 0) st.nextMissAt = m.ready;
        if (m.path) {
            const data = m.path.points, last = data.length / 2 - 1;
            const f = missSample(m, m.frame + rate * (Math.min(tau, 0.016) + dt * 0.5));
            if (f < last && m.slip) {
                const k = cfg.traceMiss / 100 * ease((last - f) / 2), u = k * interpolate(data, 2, last, f, 0, -1), v = k * interpolate(data, 2, last, f, 1, -1);
                const px = m.slip.x * c + m.slip.y * s - x, py = m.slip.y * c - m.slip.x * s - y;
                x += u * px - v * py;
                y += u * py + v * px;
                m.frame += dt * rate;
            } else if (f < last) {
                const px = interpolate(data, 2, last, f, 0, -1) * m.flip;
                const py = interpolate(data, 2, last, f, 1, -1);
                const weight = cfg.traceMiss / 100 * ease(f / m.path.fade) * ease((last - f) / 5);
                const rx = (px * m.cos - py * m.sin) * m.reach;
                const ry = (px * m.sin + py * m.cos) * m.reach;
                x += weight * (rx * c + ry * s - x);
                y += weight * (ry * c - rx * s - y);
                m.frame += dt * rate;
            } else {
                m.path = null;
                m.ready = Math.max(m.ready, t + 65);
            }
        }
    } else if (st.miss) {
        st.miss = null;
    }
    const size = st.radius * st.motion * Math.min(cfg.traceAmount / 100,
        cfg.traceLimit / (100 * Math.max(0.001, Math.hypot(x, y))));
    const amplitude = snap.dyn ? Math.min(size, snap.dyn.r * snap.dpr / Math.max(0.001, Math.hypot(x, y))) : size;
    const ox = (x * c - y * s) * amplitude, oy = (y * c + x * s) * amplitude;
    const sampleLag = Math.max(0, Math.min(0.016, (st.gap * 0.5 - Math.min(age, snap.horizon)) / 1000) - dt);
    const follow = Math.min(tau + sampleLag, 0.080, 2 * st.radius / Math.max(speed, 1));
    const trail = ((Number(cfg.traceLag) || 0) - (snap.trailFix || 0)) / 1000;
    const biasX = ox + vx * (follow - trail), biasY = oy + vy * (follow - trail);
    const blend = edge ? Math.min(1, 0.75 * distance / Math.max(0.001, Math.hypot(biasX, biasY))) : 1;
    const ex = dx - (edge ? 0 : ms.carry[0]) + blend * biasX;
    const ey = dy - (edge ? 0 : ms.carry[1]) + blend * biasY;
    const omega = 2 / tau;
    const z = omega * dt, decay = Math.exp(-z);
    const gain = 1 - (1 + z) * decay;
    const kx = cfg.strength * (cfg.smoothnessEnabled ? 1 - cfg.smoothnessX : 1);
    const ky = cfg.strength * (cfg.smoothnessEnabled ? 1 - cfg.smoothnessY : 1);
    const sx = kx ? gain * ex + dt * decay * st.vx : 0;
    const sy = ky ? gain * ey + dt * decay * st.vy : 0;
    st.vx = kx > 0 ? ((1 - z) * st.vx + z * omega * ex) * decay : 0;
    st.vy = ky > 0 ? ((1 - z) * st.vy + z * omega * ey) * decay : 0;
    if (!kx) ms.carry[0] = 0;
    if (!ky) ms.carry[1] = 0;
    const maxSpeed = Math.max(2200, 2 * speed);
    const factor = Math.min(1, maxSpeed * dt / Math.max(0.0001, Math.hypot(sx, sy)));
    if (factor < 1) {
        const cap = Math.min(1, maxSpeed / Math.max(0.0001, Math.hypot(st.vx, st.vy)));
        st.vx *= cap;
        st.vy *= cap;
    }
    let mx = sx * factor * kx, my = sy * factor * ky;
    if (edge) {
        const m2 = mx * mx + my * my;
        const progress = mx * dx + my * dy;
        if (m2 > 0 && progress < m2) {
            const k = Math.max(0, progress / m2);
            mx *= k;
            my *= k;
            st.vx *= k;
            st.vy *= k;
        }
    }
    return [mx, my];
}
module.exports = { step, reset, pause, usePreset, presets: () => Object.keys(PRESETS) };