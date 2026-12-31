const TrackingCore = require('./tracking-core.js');
const scanMeter = TrackingCore.createScanMeter();
const movementMeter = TrackingCore.createScanMeter();
const VideoTrace = require('./video-trace.js');
const StrafeModel = require('./strafe-model.js');
const FlickModel = require('./flick-model.js');
const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const pathMod = require('path');
const DEFS = require('./defs.js');

const startUrl = process.env.BRAVE_TRACKER_URL || '';
const bravePath = process.env.BRAVE_TRACKER_BRAVE;
const exePath = process.env.BRAVE_TRACKER_EXE || '';
const helperPath = process.env.BRAVE_TRACKER_HELPER || 'hand';
const settingsPath = process.env.BRAVE_TRACKER_SETTINGS;
const stopFlagPath = process.env.BRAVE_TRACKER_STOPFLAG;
const statePath = process.env.BRAVE_TRACKER_STATE;
const releaseFlagPath = process.env.BRAVE_TRACKER_RELEASE;
const overlayPath = process.env.BRAVE_TRACKER_OVERLAY || 'overlay';
const collectDir = process.env.BRAVE_TRACKER_COLLECT;
const spawnWithNode = process.env.BRAVE_TRACKER_SPAWN_NODE === '1';

process.on('unhandledRejection', reason => {
    console.log('\n[Warning] Unhandled error:', reason && reason.message ? reason.message : String(reason));
});

function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

function pickBool(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}

const SCHEMA_KEYS = DEFS.settingDefs().filter(x => x.type !== 'text').map(x => x.key);

function readCfg(data, base) {
    const c = DEFS.normalize(DEFS.migrate(data), base || null);
    if (c.smoothMode === 'videoTrace' && c.traceCategory === 'trackingMedium' && Number(c.aimSkill) > 0) {
        const own = Number(c.traceMissCooldown) || 0;
        Object.assign(c, DEFS.skillValues(c, c.aimSkill));
        c.traceMissCooldown = Math.max(own, c.traceMissCooldown);
    }
    return c;
}

function readSettingsFile() {
    if (!settingsPath) return null;
    try {
        return JSON.parse(fs.readFileSync(settingsPath, 'utf8').replace(/^\ufeff/, ''));
    } catch (error) {
        return null;
    }
}

let cfg = readCfg(readSettingsFile(), null);

const PAGE_KEYS = DEFS.pageKeys();
function dynamicActive() {
    return cfg.dynamicTargetPoint;
}

function pageConfig() {
    const o = {};
    for (const k of PAGE_KEYS) o[k] = cfg[k];
    return o;
}

const MODE_NAMES = { flicking: 'Trained AI Flicking', videoTrace: 'Trained AI Tracking', exponential: 'Exponential', factor: 'Factor', constant: 'Constant', instant: 'Instant' };
function describe2D() {
    const names = { closest: 'closest', smallest: 'smallest', largest: 'largest', center: 'screen center', oldest: 'oldest', ageDistance: 'oldest minus distance' };
    const order = cfg.priorityOrder.map(k => names[k]);
    const prio = order.length > 1 ? `${order.join(' + ')} (${cfg.priorityMode === 'ordered' ? 'in order, tolerance ' + cfg.priorityTolerance + '%' : 'balanced'})` : order[0];
    const area = cfg.hitboxSelection && cfg.hitboxArea;
    const sel = area ? `${cfg.hitboxShape === 'circle' ? 'circular' : 'square'} area ${cfg.hitboxWidth}x${cfg.hitboxShape === 'circle' ? cfg.hitboxWidth : cfg.hitboxHeight}` : `FOV ${cfg.fovRadius}px${cfg.onlyInFov ? '' : ' (or the closest outside)'}`;
    const mode = MODE_NAMES[cfg.smoothMode];
    const flick = cfg.flickEnabled ? `flick ${MODE_NAMES[cfg.flickSmoothMode]}` : 'flick off';
    const point = dynamicActive() ? `dynamic point (limit ${cfg.dynamicAreaPercent}%, hold ${cfg.dynamicHold}%)` : 'center';
    return `${cfg.aimMaster ? '2D assist ON' : '2D assist OFF'}, mode ${cfg.aimMode}, priority ${area ? 'closest (area)' : prio}, ${sel}, ${point}, smoothing ${mode}, ${flick}`;
}

function timescaleFrom(data, base) {
    const d = data || {};
    return {
        enabled: pickBool(d.timeEnabled, base.enabled),
        speed: clampNumber(d.timeSpeed, 0.01, 10, base.speed),
        timers: pickBool(d.tsTimers, base.timers),
        perfNow: pickBool(d.tsPerfNow, base.perfNow),
        dateNow: pickBool(d.tsDateNow, base.dateNow),
        timeOrigin: pickBool(d.tsTimeOrigin, base.timeOrigin),
        rafTs: pickBool(d.tsRafTs, base.rafTs),
        eventTs: pickBool(d.tsEventTs, base.eventTs)
    };
}

let tsCfg = timescaleFrom(readSettingsFile(), {
    enabled: false, speed: 1, timers: true, perfNow: true, dateNow: true, timeOrigin: true, rafTs: true, eventTs: false
});

function describeTimescale() {
    const names = { timers: 'timers', perfNow: 'performance.now', dateNow: 'Date', timeOrigin: 'timeOrigin', rafTs: 'rAF', eventTs: 'event.timeStamp' };
    const on = Object.keys(names).filter(k => tsCfg[k]).map(k => names[k]).join(', ') || 'none';
    return `${tsCfg.enabled ? 'ON' : 'off'}, speed=${tsCfg.speed}x, scaled: ${on}`;
}

let browser;
let context;
let running = true;

const tabStates = new Map();
let nextTabId = 1;

function newMoveState() {
    return {
        current: null, acquiredAt: 0, lastTick: 0,
        carry: [0, 0],
        snap: null, trace: null,
        S: [0, 0], hist: [[0, 0, 0]],
        flick: { id: null, phase: 'idle' },
        adj: { id: null, phase: 'idle', startedAt: 0, count: 0 },
        ac: { on: false, id: null, enterAt: 0, delay: 0, armed: false, clicked: false, lastClick: -1e9, typing: null }
    };
}

function registerTab(page) {
    let st = tabStates.get(page);
    if (st) return st;
    st = { id: nextTabId++, page, sel: null, readers: [], hasSelection: false, enabled: false, held: false, lastCount: -1, lastNudge: 0, errors: 0, describe: '', move: newMoveState(), dpr: 1, ptrKnown: false, last: null, lastAt: 0 };
    tabStates.set(page, st);
    attachReader(st, page, true);
    page.on('framenavigated', frame => { if (frame !== page.mainFrame()) attachFrameReader(st, frame); });
    page.on('frameattached', frame => attachFrameReader(st, frame));
    page.once('close', () => {
        tabStates.delete(page);
        console.log(`\n[Tab ${st.id}] closed.`);
        if (context && context.pages().length === 0) {
            console.log('All tabs were closed. Stopping the tracker...');
            running = false;
        }
        writeState();
    });
    return st;
}

function tabLabel(page, st) {
    let host = '';
    try { host = new URL(page.url()).hostname; } catch (e) {}
    return 'Tab ' + st.id + (host ? ' - ' + host : '');
}

function isDriving(st) {
    return isTabActive(st) && (st === overlayFocus || tabStates.size === 1);
}

function isTabActive(st) {
    if (!cfg.aimMaster || !st.hasSelection) return false;
    if (cfg.aimMode === 'hold') return st.held;
    return st.enabled;
}

function wantsOverlay(st) {
    return !!(cfg.aimMaster && st.hasSelection && st.sel && browserForeground &&
        (cfg.showMarker || (dynamicActive() && (cfg.dynamicAreaVisible || (cfg.adjustFlickEnabled && cfg.adjustAreaVisible)))));
}

const VEL_WINDOW_MS = 64;
function velocityOf(store, key, id, t, x, y) {
    const history = store[key] || (store[key] = new TrackingCore.MotionWindow(id, t, x, y));
    return history.push(id, t, x, y, VEL_WINDOW_MS);
}

function trackVelocity(st, target, t) {
    if (!target.found) { st.vel = { x: 0, y: 0 }; return; }
    const px = Number.isFinite(target.px) ? target.px : target.x;
    const py = Number.isFinite(target.py) ? target.py : target.y;
    st.velStore = st.velStore || {};
    st.vel = velocityOf(st.velStore, 'p', target.id, t, px, py);
}

let lastHint = '';
let originSource = '';
let lastStateJson = '';
let lastStateWrite = 0;
function writeState(force) {
    if (!statePath) return;
    const now = Date.now();
    if (!force && now - lastStateWrite < 50) return;
    const tabs = [];
    for (const [pg, st] of tabStates.entries()) {
        if (pg.isClosed()) continue;
        const trace = st.move && st.move.trace;
        const flickModel = cfg.smoothMode === 'flicking' && st.move && st.move.flickModel && isDriving(st) ? st.move.flickModel : null;
        const strafe = cfg.smoothMode === 'videoTrace' && cfg.traceCategory === 'strafeTracking' && st.move && st.move.strafe && isDriving(st) ? st.move.strafe : null;
        const reason = flickModel ? 'flick: ' + flickModel.reason : strafe ? 'strafe: ' + strafe.reason : !trace || trace.paused || !isDriving(st) ? ''
            : trace.adaptive ? (trace.miss && trace.miss.path ? 'miss' : trace.adaptive.reason) : '';
        tabs.push({ reason, id: st.id, label: tabLabel(pg, st), selection: st.describe || 'Nothing selected', active: isTabActive(st) });
    }
    const engine = { boost: BOOST ? (boostNote || 'on') : 'off', move: movementMeter.current(performance.now()), scan: scanMeter.current(performance.now()), native: !!nativeCursor, timer: !!(nativeCursor && nativeCursor.hiresTimer), error: nativeCursor ? '' : nativeError, origin: originSource };
    let pace = null;
    for (const st of tabStates.values()) {
        const p = st.move && st.move.flickPace;
        if (p && cfg.smoothMode === 'flicking' && Number(cfg.fmScoreTarget) > 0 && isDriving(st)) pace = { goal: Math.round(p.goal), have: Number.isFinite(p.have) ? Math.round(p.have) : null, source: p.source || '', speed: Math.round(100 * p.m), off: !!p.off };
    }
    let trail = null;
    for (const st of tabStates.values()) {
        const w = st.move && st.move.trail;
        if (w && w.seen !== null && isDriving(st)) trail = { seen: Math.round(w.seen), want: Math.round((Number(cfg.traceLag) || 0) + TRAIL_EXTRA), fix: Math.round(w.fix), amplitude: cfg.traceAmplitude, cooldown: cfg.traceMissCooldown };
    }
    const auto = { trail, pace, restart: cfg.autoRestart ? { why: restartWhy, runs: restartRuns, max: Math.max(0, Math.round(Number(cfg.autoRestartRuns) || 0)) } : null, why: cfg.smoothMode === 'flicking' && cfg.fmAutoClick ? flickWhy : '', flick: cfg.smoothMode === 'flicking' && !!cfg.fmAutoClick, enabled: !!cfg.autoClick || (cfg.smoothMode === 'flicking' && !!cfg.fmAutoClick), paused: clicksPaused(), clicks: acClicks, key: cfg.autoClickKey, last: acLast };
    const json = JSON.stringify({ tabs, hint: lastHint, master: cfg.aimMaster, engine, auto, browser: browserPid });
    lastStateWrite = now;
    if (json === lastStateJson) return;
    lastStateJson = json;
    if (typeof process.send === 'function' && process.connected) { try { process.send({ type: 'state', data: JSON.parse(json) }); } catch (e) {} }
    saveState(json);
}
let stateSaving = false;
let stateWaiting = null;
function saveState(json) {
    if (stateSaving) { stateWaiting = json; return; }
    stateSaving = true;
    const part = statePath + '.tmp';
    fs.promises.writeFile(part, json).then(() => fs.promises.rename(part, statePath)).catch(() => {}).then(() => {
        const rest = Math.max(0, (typeof process.send === 'function' && process.connected ? 250 : 40) - (Date.now() - lastStateWrite));
        setTimeout(() => {
            stateSaving = false;
            const next = stateWaiting;
            stateWaiting = null;
            if (next !== null) saveState(next);
        }, rest);
    });
}

function pushTimescale(frame) {
    return frame.evaluate(c => {
        if (window.__braveTimescale) window.__braveTimescale.set(c);
    }, tsCfg).catch(() => {});
}

function pushTimescaleToAll() {
    if (!context) return;
    for (const pg of context.pages()) {
        for (const fr of pg.frames()) pushTimescale(fr);
    }
}

let readerCfgVersion = 1;
function pushPageConfigToAll() {
    readerCfgVersion++;
    for (const st of tabStates.values()) {
        for (const rec of st.readers) for (const ctx of rec.contexts.values()) pushReaderConfig(rec, ctx);
    }
}

function releaseAll() {
    if (!context) return;
    for (const pg of context.pages()) {
        const st = tabStates.get(pg);
        if (st) { st.hasSelection = false; st.enabled = false; st.held = false; st.describe = ''; st.move = newMoveState(); }
        if (st) for (const rec of st.readers) for (const ctx of rec.contexts.values()) readerCall(rec, ctx, 'globalThis.__h2d && globalThis.__h2d.release()').catch(() => {});
    }
    console.log('\n[2D] Selected targets released from the window.');
    writeState(true);
}

let lastControlCheck = 0;
let lastSettingsMtime = '';

function pollControl(force) {
    const now = Date.now();
    if (!force && now - lastControlCheck < (typeof process.send === 'function' && process.connected ? 500 : 100)) return;
    lastControlCheck = now;

    if (stopFlagPath && fs.existsSync(stopFlagPath)) {
        if (running) console.log('\nStop requested from the control window.');
        running = false;
        return;
    }
    if (releaseFlagPath && fs.existsSync(releaseFlagPath)) {
        try { fs.unlinkSync(releaseFlagPath); } catch (e) {}
        releaseAll();
    }

    if (!settingsPath) return;
    try {
        const st = fs.statSync(settingsPath);
        const mtime = st.mtimeMs + ':' + st.size;
        if (mtime === lastSettingsMtime) return;
        const data = JSON.parse(fs.readFileSync(settingsPath, 'utf8').replace(/^\ufeff/, ''));
        applySettingsData(data);
        lastSettingsMtime = mtime;
    } catch (error) {
    }
}

const sameValue = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]));

function applySettingsData(data) {
    const next = readCfg(data, cfg);
    const changed = SCHEMA_KEYS.filter(k => !sameValue(next[k], cfg[k]));
    if (changed.length) {
        const modeChanged = next.aimMode !== cfg.aimMode;
        const masterOff = cfg.aimMaster && !next.aimMaster;
        const switchTrace = (next.smoothMode === 'videoTrace') !== (cfg.smoothMode === 'videoTrace');
        cfg = next;
        const geometryChanged = changed.includes('dynamicTargetPoint') || changed.includes('dynamicAreaPercent');
        const routeChanged = changed.includes('dynamicOutsideEnabled') || changed.includes('dynamicOutsideNone');
        if (switchTrace || geometryChanged || routeChanged || changed.includes('adjustFlickEnabled')) {
            for (const st of tabStates.values()) {
                const ms = st.move;
                ms.adj.phase = 'idle';
                if (switchTrace || geometryChanged || routeChanged) {
                    VideoTrace.reset(ms); FlickModel.reset(ms); StrafeModel.reset(ms);
                    ms.start = null;
                    ms.velStore = {};
                    ms.snap = null;
                    ms.carry[0] = ms.carry[1] = 0;
                    ms.lastTick = 0;
                }
            }
        }
        if (modeChanged || masterOff) {
            for (const st of tabStates.values()) { st.held = false; if (masterOff) st.enabled = false; }
        }
        if (masterOff) releaseAll();
        if (changed.some(k => PAGE_KEYS.includes(k))) pushPageConfigToAll();
        if (changed.includes('selectKey') || changed.includes('toggleKey') || changed.includes('autoClickKey')) syncOverlayKeys();
        if (changed.includes('autoClick') && !next.autoClick) { acPaused = false; for (const st of tabStates.values()) acCancel(st.move); }
        settingsLogDue = true;
        writeState(true);
    }
    const nts = timescaleFrom(data, tsCfg);
    if (JSON.stringify(nts) !== JSON.stringify(tsCfg)) {
        tsCfg = nts;
        console.log(`[Timescale] ${describeTimescale()}`);
        pushTimescaleToAll();
    }
}

let settingsLogDue = false;
setInterval(() => {
    if (!settingsLogDue) return;
    settingsLogDue = false;
    console.log(`[2D settings] ${describe2D()}`);
}, 600).unref();

if (typeof process.send === 'function') {
    process.on('message', msg => {
        if (!msg) return;
        if (msg.type === 'poll') { try { pollControl(true); } catch (e) {} }
        else if (msg.type === 'cfg' && msg.data) { try { applySettingsData(msg.data); } catch (e) {} }
        else if (msg.type === 'key' && typeof msg.key === 'string') { if (!msg.down || browserForeground || msg.force) keyEdge(msg.key, !!msg.down); }
        else if (msg.type === 'foreground') { setForeground(!!msg.value); }
        else if (msg.type === 'stop') { running = false; }
    });
    process.on('disconnect', () => { running = false; });
}

let nativeCursor = null;
let nativeError = '';
function loadNativeCursor() {
    const modulePath = process.env.BRAVE_TRACKER_KOFFI || '';
    if ((process.platform !== 'win32' && !modulePath) || process.env.BRAVE_TRACKER_NATIVE === '0') return null;
    let koffi;
    try { koffi = require(modulePath || 'koffi'); } catch (error) {
        nativeError = 'koffi is not installed (' + String(error && error.message || error).split('\n')[0] + ')';
        return null;
    }
    try {
        const user32 = koffi.load('user32.dll');
        const POINT = koffi.struct('HydrogenPoint', { x: 'int32', y: 'int32' });
        const GetCursorPos = user32.func('__stdcall', 'GetCursorPos', 'int', [koffi.out(koffi.pointer(POINT))]);
        const SetCursorPos = user32.func('__stdcall', 'SetCursorPos', 'int', ['int', 'int']);
        const GetAsyncKeyState = user32.func('__stdcall', 'GetAsyncKeyState', 'int16', ['int']);
        const GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', 'void *', []);
        const GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', ['void *', koffi.out(koffi.pointer('uint32'))]);
        const RECT = koffi.struct('HydrogenRect', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
        const FindWindowExW = user32.func('__stdcall', 'FindWindowExW', 'void *', ['void *', 'void *', 'str16', 'str16']);
        const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'int', ['void *', koffi.out(koffi.pointer(RECT))]);
        const IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'int', ['void *']);
        const IsIconic = user32.func('__stdcall', 'IsIconic', 'int', ['void *']);
        const mouse_event = user32.func('__stdcall', 'mouse_event', 'void', ['uint32', 'int32', 'int32', 'uint32', 'uintptr_t']);
        try { user32.func('__stdcall', 'SetProcessDPIAware', 'int', [])(); } catch (error) {}
        let timeEndPeriod = null;
        try {
            const winmm = koffi.load('winmm.dll');
            const timeBeginPeriod = winmm.func('__stdcall', 'timeBeginPeriod', 'uint32', ['uint32']);
            const end = winmm.func('__stdcall', 'timeEndPeriod', 'uint32', ['uint32']);
            if (timeBeginPeriod(1) === 0) timeEndPeriod = end;
        } catch (error) {}
        let noThrottle = null;
        try {
            const kernel32 = koffi.load('kernel32.dll');
            const OpenProcess = kernel32.func('__stdcall', 'OpenProcess', 'void *', ['uint32', 'int', 'uint32']);
            const CloseHandle = kernel32.func('__stdcall', 'CloseHandle', 'int', ['void *']);
            const SetProcessInformation = kernel32.func('__stdcall', 'SetProcessInformation', 'int', ['void *', 'int', 'void *', 'uint32']);
            const state = Buffer.alloc(12);
            state.writeUInt32LE(1, 0); state.writeUInt32LE(1 | 4, 4); state.writeUInt32LE(0, 8);
            noThrottle = pid => {
                const h = OpenProcess(0x0200, 0, pid);
                if (!h) return false;
                try { return SetProcessInformation(h, 4, state, 12) !== 0; } finally { CloseHandle(h); }
            };
        } catch (error) { noThrottle = null; }
        const pos = { x: 0, y: 0 };
        return {
            noThrottle,
            hiresTimer: !!timeEndPeriod,
            move(dx, dy) { if (GetCursorPos(pos)) SetCursorPos(pos.x + dx, pos.y + dy); },
            cursor() { const p = { x: 0, y: 0 }; return GetCursorPos(p) ? p : null; },
            keyDown(vk) { return (GetAsyncKeyState(vk) & 0x8000) !== 0; },
            button(flags) { mouse_event(flags, 0, 0, 0, 0); },
            foregroundPid() { const h = GetForegroundWindow(); if (!h) return 0; const out = [0]; GetWindowThreadProcessId(h, out); return out[0] >>> 0; },
            contentRects(pid) {
                const top = GetForegroundWindow();
                if (!top || IsIconic(top)) return [];
                const owner = [0];
                GetWindowThreadProcessId(top, owner);
                if (!pid || (owner[0] >>> 0) !== pid) return [];
                const rects = [];
                const collect = parent => {
                    let child = null;
                    for (let i = 0; i < 64; i++) {
                        child = FindWindowExW(parent, child, 'Chrome_RenderWidgetHostHWND', null);
                        if (!child) break;
                        if (!IsWindowVisible(child)) continue;
                        const r = { left: 0, top: 0, right: 0, bottom: 0 };
                        if (GetWindowRect(child, r) && r.right > r.left && r.bottom > r.top) rects.push(r);
                    }
                };
                collect(top);
                if (!rects.length) {
                    let mid = null;
                    for (let i = 0; i < 64 && rects.length === 0; i++) {
                        mid = FindWindowExW(top, mid, null, null);
                        if (!mid) break;
                        if (IsWindowVisible(mid)) collect(mid);
                    }
                }
                return rects;
            },
            close() { if (timeEndPeriod) { try { timeEndPeriod(1); } catch (error) {} timeEndPeriod = null; } }
        };
    } catch (error) {
        nativeError = 'koffi could not load user32.dll (' + error.message + ')';
        return null;
    }
}

let helper = null;
let helperReady = false;

let helperStopping = false;
let helperRestarts = 0;

const BOOST = process.platform === 'win32' && process.env.BRAVE_TRACKER_BOOST !== '0';
const boosted = new Set();
let boostNote = '';
function boostPid(pid) {
    if (!BOOST || !(pid > 0) || boosted.has(pid)) return false;
    try { os.setPriority(pid, os.constants.priority.PRIORITY_HIGH); boosted.add(pid); } catch (error) { return false; }
    if (nativeCursor && nativeCursor.noThrottle) nativeCursor.noThrottle(pid);
    return true;
}
function regAdd(key, name, type, data) {
    try { require('child_process').spawnSync('reg.exe', ['add', key, '/v', name, '/t', type, '/d', data, '/f'], { windowsHide: true, stdio: 'ignore', timeout: 5000 }); return true; } catch (error) { return false; }
}
function regHas(key, name) {
    try { return require('child_process').spawnSync('reg.exe', ['query', key, '/v', name], { windowsHide: true, stdio: 'ignore', timeout: 5000 }).status === 0; } catch (error) { return true; }
}
function windowsBoostSettings(exes) {
    if (!BOOST) return;
    regAdd('HKCU\\Software\\Microsoft\\GameBar', 'AutoGameModeEnabled', 'REG_DWORD', '1');
    regAdd('HKCU\\Software\\Microsoft\\GameBar', 'AllowAutoGameMode', 'REG_DWORD', '1');
    const gpuKey = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences';
    const listFile = statePath ? pathMod.join(pathMod.dirname(statePath), 'gpu-prefs.json') : null;
    let added = [];
    try { if (listFile && fs.existsSync(listFile)) added = JSON.parse(fs.readFileSync(listFile, 'utf8')); } catch (error) { added = []; }
    for (const exe of exes) {
        if (!exe) continue;
        const mine = added.includes(exe);
        if (!mine && regHas(gpuKey, exe)) continue;
        if (regAdd(gpuKey, exe, 'REG_SZ', 'GpuPreference=2;') && !mine) added.push(exe);
    }
    try { if (listFile) fs.writeFileSync(listFile, JSON.stringify(added)); } catch (error) { }
}
async function boostBrowser() {
    if (!BOOST || !browser) return;
    try {
        const session = await browser.newBrowserCDPSession();
        const info = await session.send('SystemInfo.getProcessInfo');
        try { await session.detach(); } catch (error) { }
        let n = 0;
        for (const p of info.processInfo || []) if (boostPid(p.id)) n++;
        if (n) boostNote = 'high priority for ' + boosted.size + ' processes';
    } catch (error) { }
}
if (BOOST) boostPid(process.pid);

function startHelper() {
    const proc = spawnScript(helperPath);
    const startedAt = Date.now();
    helper = proc;
    if (proc && proc.pid) boostPid(proc.pid);
    helperReady = false;

    proc.stdout.on('data', chunk => {
        if (helper === proc && String(chunk).includes('READY')) helperReady = true;
    });
    proc.on('error', error => {
        console.log('\nCould not start the cursor helper:', error.message);
        if (helper === proc) { helper = null; helperReady = false; }
    });
    proc.on('exit', code => {
        if (helper === proc) { helper = null; helperReady = false; }
        if (!running || helperStopping) return;
        if (Date.now() - startedAt > 30000) helperRestarts = 0;
        if (helperRestarts >= 5) {
            console.log(`\nThe cursor helper closed too many times (code ${code}); tracking will not move the cursor.`);
            return;
        }
        helperRestarts++;
        console.log(`\nThe cursor helper closed (code ${code}); restarting (${helperRestarts}/5)...`);
        setTimeout(() => { if (running && !helperStopping && !helper) startHelper(); }, 400);
    });
    proc.stdin.on('error', () => {});
}

function spawnScript(file) {
    if (spawnWithNode) return spawn(process.execPath, [file], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    return spawn(exePath, [file], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
}

function cursorReady() {
    return !!nativeCursor || helperReady;
}

function moveCursorBy(dx, dy) {
    if (dx === 0 && dy === 0) return;
    if (nativeCursor) {
        try { nativeCursor.move(dx, dy); } catch (error) {}
        return;
    }
    if (!helper || !helperReady || !helper.stdin.writable) return;
    helper.stdin.write(dx + ' ' + dy + '\n');
}

const BUTTON_FLAGS = { left: [0x0002, 0x0004], right: [0x0008, 0x0010], middle: [0x0020, 0x0040] };
let buttonUp = null;
let buttonDownAt = 0;
let acPaused = false;
let acClicks = 0;
let acLast = null;

function sendButton(flags) {
    if (nativeCursor) { try { nativeCursor.button(flags); } catch (error) {} return; }
    if (!helper || !helperReady || !helper.stdin.writable) return;
    helper.stdin.write('B ' + flags + '\n');
}

function atTime(due, fn) {
    const spin = nativeCursor && nativeCursor.hiresTimer ? 3 : 17;
    const step = () => {
        const left = due - nowMs();
        if (left <= 0) { fn(); return; }
        if (left > spin) setTimeout(step, Math.max(1, Math.floor(left - spin)));
        else if (left > 1.5) setImmediate(step);
        else { while (nowMs() < due) { } fn(); }
    };
    step();
}

function releaseButton() {
    if (buttonUp === null) return;
    const flags = buttonUp;
    buttonUp = null;
    sendButton(flags);
    const held = nowMs() - buttonDownAt;
    if (acLast) { acLast.hold = Math.round(held * 10) / 10; writeState(true); }
}

function performClick(button, holdMs) {
    if (buttonUp !== null || !cursorReady()) return false;
    const pair = BUTTON_FLAGS[button] || BUTTON_FLAGS.left;
    sendButton(pair[0]);
    buttonDownAt = nowMs();
    buttonUp = pair[1];
    const due = buttonDownAt + Math.max(1, holdMs);
    const spin = nativeCursor && nativeCursor.hiresTimer ? 3 : 17;
    const tick = () => {
        if (buttonUp === null) return;
        const left = due - nowMs();
        if (left <= 0) { releaseButton(); return; }
        if (left > spin) setTimeout(tick, Math.max(1, Math.floor(left - spin)));
        else if (left > 1.5) setImmediate(tick);
        else { while (nowMs() < due) { } releaseButton(); }
    };
    tick();
    acClicks++;
    return true;
}

function acCancel(ms) {
    const ac = ms && ms.ac;
    if (!ac) return;
    ac.on = false;
    ac.enterAt = 0;
    ac.clicked = false;
    ac.due = 0;
    ac.armed = false;
    ac.typing = null;
}

function acMinGap() {
    const cps = Math.max(1, Number(cfg.autoClickMaxCps) || 10);
    return Math.max(Number(cfg.autoClickInterval) || 0, 1000 / cps, (Number(cfg.autoClickHold) || 1) + 1);
}

function acScan(st, ms, target, t) {
    if (!cfg.autoClick || !target.found || !target.hit || !target.hit.box) { st.acInfo = null; acCancel(ms); return; }
    if (!st.acSeen || st.acSeen.id !== target.id) {
        st.acSeen = { id: target.id, at: Number.isFinite(st.acPrevScan) ? (st.acPrevScan + t) / 2 : t };
    }
    const appeared = target.hit.age < 5000 ? t - target.hit.age : -Infinity;
    st.acInfo = { box: target.hit.box, top: target.hit.top, d: target.hit.d, dpr: target.dpr || 1, at: t, id: target.id,
        appearAt: Math.max(appeared, Number.isFinite(appeared) ? -Infinity : st.acSeen.at) };
}

function acOrigin(st, t) {
    return windowOrigin(st, t) || (st.sel && st.sel.origin) || null;
}

function acPagePoint(o, sample) {
    return { x: (sample[1] - o.x) / o.dpr, y: (sample[2] - o.y) / o.dpr };
}

function acInside(info, st, o, sample) {
    const v = st.vel || { x: 0, y: 0 };
    const lead = Math.max(-200, Math.min(60, sample[0] - info.at));
    const b = info.box;
    const inset = b.w > 3 && b.h > 3 ? 1 : 0;
    const tol = Math.max(0, Number(cfg.autoClickTolerance) || 0);
    const p = acPagePoint(o, sample);
    const l = b.l + v.x * lead + inset;
    const tp = b.t + v.y * lead + inset;
    const r = { left: l, top: tp, right: l + b.w - 2 * inset, bottom: tp + b.h - 2 * inset };
    const nx = Math.max(r.left, Math.min(p.x, r.right));
    const ny = Math.max(r.top, Math.min(p.y, r.bottom));
    return Math.hypot(p.x - nx, p.y - ny) <= tol;
}

function acTick(t) {
    if (!cfg.autoClick || (cfg.smoothMode === 'flicking' && cfg.fmAutoClick)) return;
    for (const st of tabStates.values()) {
        const ms = st.move;
        if (!ms || !ms.ac) continue;
        const ac = ms.ac;
        const info = st.acInfo;
        const ok = info && ms.current !== null && !acPaused && browserForeground && isDriving(st) && cursorReady() && t - info.at <= 80;
        if (!ok) { if (ac.on) acCancel(ms); continue; }
        const h = nativeHist;
        const o = acOrigin(st, t);
        let inside;
        if (o && h.length) {
            inside = acInside(info, st, o, h[h.length - 1]);
        } else {
            inside = info.d <= Math.max(0, Number(cfg.autoClickTolerance) || 0);
        }
        if (inside && info.top === false) inside = false;
        if (!inside) { if (ac.on) acCancel(ms); continue; }
        if (!ac.on || ac.id !== info.id) {
            ac.on = true;
            ac.id = info.id;
            ac.clicked = false;
            ac.armed = false;
            let enter = t;
            if (o) {
                let i = h.length - 1;
                while (i > 0 && t - h[i - 1][0] <= 400 && acInside(info, st, o, h[i - 1])) i--;
                enter = h[i][0];
                if (i > 0) {
                    const a = h[i - 1];
                    const b = h[i];
                    let lo = 0;
                    let hi = 1;
                    for (let k = 0; k < 12; k++) {
                        const m = (lo + hi) / 2;
                        const p = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m];
                        if (acInside(info, st, o, p)) hi = m; else lo = m;
                    }
                    enter = a[0] + (b[0] - a[0]) * hi;
                }
            }
            ac.enterAt = Math.max(enter, info.appearAt);
            ac.delay = Math.max(0, Number(cfg.autoClickDelay) || 0) + Math.random() * Math.max(0, Number(cfg.autoClickJitter) || 0);
            ac.typing = null;
            isTyping(st).then(v => { if (ac.on && ac.id === info.id) ac.typing = !!v; }, () => { if (ac.on) ac.typing = true; });
        }
        if (ac.armed || (ac.clicked && !cfg.autoClickRepeat) || buttonUp !== null) continue;
        const due = Math.max(ac.enterAt + ac.delay, ac.lastClick + acMinGap());
        if (due - t > 20) continue;
        ac.armed = true;
        const id = ac.id;
        atTime(due, () => acFire(st, ms, ac, id, due));
    }
}

function acFire(st, ms, ac, id, due) {
    ac.armed = false;
    if (st.move !== ms || ms.ac !== ac || !ac.on || ac.id !== id) return;
    if (!cfg.autoClick || acPaused || !browserForeground || !isDriving(st) || !cursorReady() || buttonUp !== null) return;
    if (ac.typing !== false) {
        if (ac.typing === null && nowMs() - due < 50) { ac.armed = true; setTimeout(() => acFire(st, ms, ac, id, due), 1); }
        return;
    }
    const info = st.acInfo;
    const t = nowMs();
    sampleNative();
    const h = nativeHist;
    const o = acOrigin(st, t);
    if (info && o && h.length && !acInside(info, st, o, h[h.length - 1])) { acCancel(ms); return; }
    if (t - ac.lastClick < acMinGap() - 0.5) return;
    const repeat = ac.clicked;
    const previous = ac.lastClick;
    if (performClick(cfg.autoClickButton, cfg.autoClickHold)) {
        ac.lastClick = nowMs();
        ac.clicked = true;
        const r1 = v => Math.round(v * 10) / 10;
        acLast = repeat
            ? { repeat: true, interval: r1(ac.lastClick - previous), wanted: r1(acMinGap()), hold: null, at: Date.now() }
            : { delay: r1(ac.lastClick - ac.enterAt), wanted: r1(ac.delay), hold: null, at: Date.now() };
        writeState(true);
    }
}

function clicksPaused() { return acPaused && !(cfg.smoothMode === 'flicking' && cfg.fmAutoClick); }
function acTogglePause() {
    if (!cfg.autoClick || (cfg.smoothMode === 'flicking' && cfg.fmAutoClick)) return;
    acPaused = !acPaused;
    if (acPaused) for (const st of tabStates.values()) acCancel(st.move);
    console.log(`\nAuto click ${acPaused ? 'paused' : 'resumed'} (${String(cfg.autoClickKey).toUpperCase()}).`);
    writeState(true);
}

function stopHelper() {
    helperStopping = true;
    releaseButton();
    stopOverlay();
    if (nativeCursor) { nativeCursor.close(); nativeCursor = null; }
    if (!helper) return;
    try { helper.stdin.end(); } catch (e) {}
    try { helper.kill(); } catch (e) {}
    helper = null;
    helperReady = false;
}

const SCAN_INTERVAL_MS = 1;
const FRAME_READS = process.env.BRAVE_TRACKER_FRAME_READS !== '0';
const SCAN_KICKED = { kicked: true };
let scanKick = null;
function kickScan() { const k = scanKick; scanKick = null; if (k) k(SCAN_KICKED); }
const FACTOR_PERIOD_MS = 16;

function K(prefix, name) {
    return prefix ? prefix + name.charAt(0).toUpperCase() + name.slice(1) : name;
}

function rateAlpha(fraction, dt) {
    if (fraction >= 1) return 1;
    return 1 - Math.pow(1 - fraction, dt / (FACTOR_PERIOD_MS / 1000));
}

function profileValue(prefix, name) {
    if (prefix === 'outside') {
        if (name === 'speed') { const v = Number(cfg.outsideSpeedScale) || 1; return v * v / 100; }
        if (name === 'factor') { const v = (Number(cfg.outsideFactorScale) || 1) / 100; return v * v; }
        if (name === 'pixelsPerSecond') { const v = Number(cfg.outsidePpsScale) || 1; return v * v; }
    }
    return cfg[K(prefix, name)];
}

function profileAlpha(prefix, dist, dt) {
    const mode = cfg[K(prefix, 'smoothMode')];
    if (mode === 'instant') return 1;
    if (mode === 'factor') return rateAlpha(profileValue(prefix, 'factor'), dt);
    if (mode === 'constant') return Math.min(1, profileValue(prefix, 'pixelsPerSecond') * dt / Math.max(dist, 0.001));
    return 1 - Math.exp(-profileValue(prefix, 'speed') * dt);
}

function computeStep(dx, dy, dt, prefix) {
    const dist = Math.hypot(dx, dy);
    if (dist < 0.001) return null;
    let alpha = profileAlpha(prefix, dist, dt);
    const profileSmoothness = prefix ? Number(cfg[K(prefix, 'smoothness')]) || 0 : 0;
    alpha = Math.max(0, Math.min(1, alpha * (1 - profileSmoothness) * cfg[K(prefix, 'strength')]));

    let alphaX = alpha;
    let alphaY = alpha;
    if (prefix === '' && cfg.smoothnessEnabled) {
        alphaX = Math.max(0, Math.min(1, alpha * (1 - cfg.smoothnessX)));
        alphaY = Math.max(0, Math.min(1, alpha * (1 - cfg.smoothnessY)));
    }
    return [dx * alphaX, dy * alphaY];
}

function smoothstep(u) {
    const t = Math.max(0, Math.min(1, u));
    return t * t * (3 - 2 * t);
}

const FLICK_HANDOFF_PX = 30;

function flickReset(f) {
    f.id = null;
    f.phase = 'idle';
}

function flickWeight(ms, identity, dist) {
    const f = ms.flick;
    if (f.id !== identity) {
        const fresh = f.id === null;
        f.id = identity;
        if (fresh || cfg.flickOnSwitch) f.phase = 'flick';
    }
    if (f.phase !== 'flick') return 1;
    const reach = FLICK_HANDOFF_PX;
    const finish = reach * 0.1;
    if (dist <= finish) { f.phase = 'done'; return 1; }
    return 1 - smoothstep((dist - finish) / (reach - finish));
}

function mixSteps(flickStep, trackStep, w) {
    const a = flickStep || [0, 0];
    const b = trackStep || [0, 0];
    return [a[0] * (1 - w) + b[0] * w, a[1] * (1 - w) + b[1] * w];
}

function releaseMove(ms) {
    VideoTrace.reset(ms); FlickModel.reset(ms); StrafeModel.reset(ms);
    acCancel(ms);
    ms.current = null;
    ms.opening = null;
    ms.spent = null;
    ms.ahead = null;
    ms.take = null;
    ms.avoid = null;
    ms.base = null;
    ms.baseOdd = null;
    ms.baseDiff = null;
    ms.baseRaw = null;
    ms.jumpHeld = null;
    ms.snap = null;
    ms.lastTick = 0;
    flickReset(ms.flick);
    if (ms.adj) { ms.adj.id = null; ms.adj.phase = 'idle'; }
    ms.start = null;
}

const MOVE_TICK_MS = 2;
const nowMs = () => performance.now();

function sentAt(ms, t) {
    const h = ms.hist;
    let lo = 0;
    let hi = h.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (h[mid][0] <= t) lo = mid; else hi = mid - 1;
    }
    return h[lo];
}

let lastEmitAt = -Infinity;
function emitMove(ms, ix, iy, t) {
    if (ix === 0 && iy === 0) return;
    moveCursorBy(ix, iy);
    lastEmitAt = t;
    ms.S[0] += ix;
    ms.S[1] += iy;
    ms.hist.push([t, ms.S[0], ms.S[1]]);
    if (ms.hist.length > 8000) ms.hist.splice(0, ms.hist.length - 4000);
}

function buildSnapshot(ms, target, tStart, tEnd, origin) {
    const tMid = (tStart + tEnd) / 2;
    const age = Number.isFinite(target.ptAge) ? Math.max(0, Math.min(2000, target.ptAge)) : 0;
    const past = sentAt(ms, tMid - age);
    ms.velStore = ms.velStore || {};
    let vx = 0;
    let vy = 0;
    if (!dynamicActive()) ({ x: vx, y: vy } = velocityOf(ms.velStore, 'a', target.id, tMid, target.x, target.y));
    let dvx = 0;
    let dvy = 0;
    if (target.dyn) ({ x: dvx, y: dvy } = velocityOf(ms.velStore, 'd', target.id, tMid, target.dyn.x, target.dyn.y));
    const anchor = dynamicActive() && target.dyn;
    const px = target.pointer.x * target.dpr - past[1], py = target.pointer.y * target.dpr - past[2];
    const nb = nativeBase(ms, origin);
    let base = null;
    if (nb) {
        const d = ms.baseDiff || (ms.baseDiff = []);
        d.push(Math.hypot(nb[0] - px, nb[1] - py));
        if (d.length > 15) d.shift();
        const sorted = d.slice().sort((a, b) => a - b);
        if (d.length >= 5 && sorted[sorted.length >> 1] <= 4) { ms.base = nb; ms.baseOdd = null; base = nb; }
    }
    if (!base) base = steadyBase(ms, px, py);
    if (cfg.smoothMode === 'flicking') base = medianBase(ms, base);
    if (cfg.smoothMode === 'flicking' && heldJump(ms, target)) return;
    ms.snap = {
        id: target.id, x: anchor ? anchor.x : target.x, y: anchor ? anchor.y : target.y,
        vx: anchor ? dvx : vx, vy: anchor ? dvy : vy, dpr: target.dpr, dynamicPull: target.dynamicPull,
        dyn: target.dyn || null, dvx, dvy,
        baseX: base[0], baseY: base[1],
        traceRadius: (target.traceRadius || 1) * (target.dpr || 1),
        rRate: Number.isFinite(target.rRate) ? target.rRate * (target.dpr || 1) : null,
        cx: Number.isFinite(target.cx) ? target.cx : null, cy: Number.isFinite(target.cy) ? target.cy : null,
        wallGaps: target.wallGaps || null, field: target.field || null, at: tMid, horizon: 10
    };
    watchTrail(ms, target, vx, vy, tMid);
}
const TRAIL_EXTRA = 15;
function watchTrail(ms, target, vx, vy, t) {
    const own = cfg.smoothMode === 'videoTrace' && cfg.traceCategory === 'trackingMedium' && !dynamicActive();
    let w = ms.trail;
    if (!own) { ms.trail = null; ms.snap.trailFix = 0; return; }
    if (!w || w.lag !== cfg.traceLag) w = ms.trail = { lag: cfg.traceLag, id: target.id, at: t, from: t, seen: null, fix: w ? w.fix : 0, x: NaN, y: NaN };
    if (w.id !== target.id || t - w.at > 400) { w.id = target.id; w.from = t; w.seen = null; }
    const dt = Math.min(100, Math.max(0, t - w.at)) / 1000;
    w.at = t;
    ms.snap.trailFix = w.fix;
    const trace = ms.trace, speed = Math.hypot(vx, vy), r = target.traceRadius || 1;
    if (target.x === w.x && target.y === w.y) return;
    w.x = target.x; w.y = target.y;
    if (t - w.from < 1500 || ms.opening && ms.opening.active || !trace || trace.paused || trace.miss && trace.miss.path || speed * 1000 < 5 * r) return;
    const ex = target.pointer.x - target.x, ey = target.pointer.y - target.y;
    if (Math.hypot(ex, ey) > 1.6 * r) return;
    const behind = Math.max(-60, Math.min(60, -(ex * vx + ey * vy) / (speed * speed)));
    w.seen = w.seen === null ? behind : w.seen + (behind - w.seen) * -Math.expm1(-dt / 2);
    if (t - w.from < 3000) return;
    w.fix = Math.max(-15, Math.min(25, w.fix + 0.35 * dt * (w.seen - (Number(cfg.traceLag) || 0) - TRAIL_EXTRA)));
}

function nativeBase(ms, o) {
    if (!nativeCursor || !o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) return null;
    sampleNative();
    const n = nativeHist[nativeHist.length - 1];
    if (!n || nowMs() - n[0] > 8) return null;
    const sent = sentAt(ms, n[0]);
    return [n[1] - o.x - sent[1], n[2] - o.y - sent[2]];
}

function medianBase(ms, b) {
    const h = ms.baseRaw || (ms.baseRaw = []);
    h.push([b[0], b[1]]);
    if (h.length > 5) h.shift();
    const med = k => { const v = h.map(p => p[k]).sort((x, y) => x - y); return v[v.length >> 1]; };
    return [med(0), med(1)];
}

const BASE_TOLERANCE = 5;
function steadyBase(ms, bx, by) {
    const b = ms.base;
    if (!b || Math.hypot(bx - b[0], by - b[1]) <= BASE_TOLERANCE) { ms.base = [bx, by]; ms.baseOdd = null; return ms.base; }
    if (ms.baseOdd) { ms.base = [bx, by]; ms.baseOdd = null; return ms.base; }
    ms.baseOdd = [bx, by];
    return b;
}

function heldJump(ms, target) {
    const s = ms.snap;
    if (!s || s.id !== target.id || ms.jumpHeld === target.id) { ms.jumpHeld = null; return false; }
    const r = Math.max(1, (target.traceRadius || 1) * (target.dpr || 1));
    const jump = Math.hypot((target.x - s.x) * (target.dpr || 1), (target.y - s.y) * (target.dpr || 1));
    const shrank = s.traceRadius > 0 && r < 0.65 * s.traceRadius;
    if (jump > Math.max(6, 1.5 * r) || shrank) { ms.jumpHeld = target.id; return true; }
    return false;
}

function helperBacklogged() {
    return !nativeCursor && !!helper && !!helper.stdin && helper.stdin.writableLength > 2048;
}

function dynamicGeometry(ms, snap, lead) {
    const dpr = snap.dpr || 1;
    const cur = [snap.baseX + ms.S[0], snap.baseY + ms.S[1]];
    const cx = (snap.dyn.x + snap.dvx * lead) * dpr;
    const cy = (snap.dyn.y + snap.dvy * lead) * dpr;
    const r = Math.max(0.5, snap.dyn.r * dpr);
    const ox = cur[0] - cx;
    const oy = cur[1] - cy;
    return { dpr, cur, cx, cy, r, ox, oy, dc: Math.hypot(ox, oy) };
}

function startPhase(ms, snap, g) {
    if (!ms.start || ms.start.id !== snap.id) ms.start = { id: snap.id, done: false };
    const sp = ms.start;
    if (!sp.done && g.dc <= g.r) {
        const f = ms.flick;
        const pending = cfg.flickEnabled && (f.id !== snap.id ? (f.id === null || !!cfg.flickOnSwitch) : f.phase === 'flick');
        if (!pending) sp.done = true;
    }
    return sp;
}

function adjustFlick(ms, snap, g) {
    const a = ms.adj;
    if (a.id !== snap.id) { a.id = snap.id; a.phase = 'idle'; }
    if (!cfg.adjustFlickEnabled || !dynamicActive()) { a.phase = 'idle'; return null; }
    if (cfg.flickEnabled && ms.flick.phase === 'flick') return null;
    if (g.dc <= g.r * 0.8) { a.phase = 'idle'; return null; }
    const limit = Math.max(0.01, Math.min(2, (Number(cfg.dynamicAreaPercent) || 60) / 100));
    const adjR = Math.max(g.r, g.r / limit * (Number(cfg.adjustFlickRadius) || 150) / 100);
    if (g.dc <= g.r) { if (a.phase !== 'flick') return null; }
    if (a.phase !== 'flick' && g.dc > adjR) { a.phase = 'flick'; a.startedAt = nowMs(); a.count = (a.count || 0) + 1; }
    if (a.phase !== 'flick') return null;
    const depth = g.r * 0.5;
    const k = (g.dc - depth) / g.dc;
    return { dx: -g.ox * k, dy: -g.oy * k };
}

function moveTick(ms, t) {
    const snap = ms.snap;
    if (helperBacklogged()) return;
    const traced = cfg.smoothMode === 'videoTrace';
    if (!snap || t - snap.at > (traced ? 80 : cfg.smoothMode === 'flicking' ? 40 : 150)) {
        VideoTrace.reset(ms); FlickModel.reset(ms); StrafeModel.reset(ms);
        ms.lastTick = 0;
        return;
    }
    const dt = ms.lastTick ? Math.max(0.0005, Math.min(0.05, (t - ms.lastTick) / 1000)) : MOVE_TICK_MS / 1000;
    ms.lastTick = t;
    const lead = Math.min(snap.horizon, t - snap.at);
    let dx;
    let dy;
    let pull = false;
    let free = false;
    let paused = false;
    if (traced && dynamicActive() !== !!snap.dyn) { VideoTrace.reset(ms); FlickModel.reset(ms); StrafeModel.reset(ms); return; }
    const flicking = cfg.smoothMode === 'flicking';
    const g = !flicking && dynamicActive() && snap.dyn ? dynamicGeometry(ms, snap, lead) : null;
    if (g) {
        if (cfg.dynamicOutsideEnabled && cfg.dynamicOutsideNone) {
            const st = startPhase(ms, snap, g);
            if (!st.done || g.dc <= g.r) {
                dx = -g.ox;
                dy = -g.oy;
            } else {
                dx = 0;
                dy = 0;
                paused = true;
            }
        } else if (g.dc > g.r && g.dc > 0) {
            pull = true;
            dx = -g.ox * (1 - g.r / g.dc);
            dy = -g.oy * (1 - g.r / g.dc);
        } else {
            dx = 0;
            dy = 0;
            free = true;
        }
    } else {
        dx = (snap.x + snap.vx * lead) * snap.dpr - (snap.baseX + ms.S[0]);
        dy = (snap.y + snap.vy * lead) * snap.dpr - (snap.baseY + ms.S[1]);
    }
    const opening = traced && !g && !paused && traceOpening(ms, snap, dx, dy, t);
    if (ms.opening) ms.opening.gap = [dx, dy];
    if (useLinger(ms, snap, opening, traced && !g && !paused)) { const o = lingerOffset(ms.opening, t); dx += o[0]; dy += o[1]; }
    const w = opening ? 1 : cfg.flickEnabled && !paused && !flicking ? flickWeight(ms, snap.id, Math.hypot(dx, dy)) : 1;
    if (!cfg.flickEnabled) flickReset(ms.flick);
    const acquiring = ms.start && ms.start.id === snap.id && !ms.start.done;
    const adj = g && !acquiring && w >= 1 ? adjustFlick(ms, snap, g) : null;
    const outside = pull && cfg.dynamicOutsideEnabled;
    const useTrace = traced && w > 0 && !adj && !paused && !free && !outside;
    if (traced && !useTrace) { VideoTrace.pause(ms); StrafeModel.reset(ms); }
    let trackStep = null;
    if (adj) {
        trackStep = computeStep(adj.dx, adj.dy, dt, 'adjust');
    } else if (w > 0 && !paused && !free) {
        trackStep = opening
            ? (ms.opening.started ? openingStep(ms, snap, t, dt, dx, dy) : null)
            : useTrace
            ? (cfg.traceCategory === 'strafeTracking' ? StrafeModel.step(ms, snap, t, dt, dx, dy, cfg, pull) : VideoTrace.step(ms, snap, t, dt, dx, dy, cfg, w, pull))
            : flicking && !outside ? FlickModel.step(ms, snap, t, dt, dx, dy, cfg)
            : computeStep(dx, dy, dt, outside ? 'outside' : '');
        if (pull && cfg.dynamicHold > 0) {
            const hold = rateAlpha(cfg.dynamicHold / 100, dt);
            const base = trackStep || [0, 0];
            trackStep = [base[0] + (dx - base[0]) * hold, base[1] + (dy - base[1]) * hold];
        }
    }
    if ((trackStep || ms.opening && ms.opening.fix) && useTrace && !opening) trackStep = landingStep(ms, snap, trackStep, dt, t);
    const flickStep = w < 1 ? computeStep(dx, dy, dt, 'flick') : null;
    const step = w >= 1 ? trackStep : w <= 0 ? flickStep : mixSteps(flickStep, trackStep, w);
    if (step && (step[0] !== 0 || step[1] !== 0)) {
        const [ix, iy] = toWholePixels(ms, step[0], step[1]);
        emitMove(ms, ix, iy, t);
    }
    if (flicking && cfg.fmAutoClick) { flickClick(ms, t); flickLeave(ms, t); }
}

const OPENING_TOP = 3500;
let openingFor = null, openingDpr = 0, openingOut = null;
function openingSpeed() { return Math.min(150, Math.max(20, Number(cfg.traceFlickSpeed) || 60)); }
function openingCfg(dpr) {
    if (openingFor !== cfg || openingDpr !== dpr) {
        openingFor = cfg;
        openingDpr = dpr;
        const speed = openingSpeed();
        openingOut = Object.assign({}, cfg, DEFS.FLICK_SCENARIOS.exactAiming.values, {
            fmAutoClick: false, fmInitial: false, fmSource: 'recorded', fmMissChance: 0, fmMisses: 0, fmScoreTarget: 0, fmForm: 0, fmSpread: 0, fmSoft: 150, fmUniform: 1,
            fmReplaySpeed: speed, fmMaxSpeed: OPENING_TOP * speed / 100 / (dpr || 1)
        });
    }
    return openingOut;
}

function traceOpening(ms, snap, dx, dy, t) {
    if (!cfg.traceInitialFlick) { ms.opening = null; return false; }
    const r = Math.max(1, snap.traceRadius || 1), d = Math.hypot(dx, dy);
    let s = ms.opening;
    if (!s || s.id !== snap.id) {
        s = ms.opening = { id: snap.id, active: d > 2.5 * r, t0: t, react: Math.max(0, Number(cfg.traceFlickReact) || 0) * (0.78 + 0.44 * Math.random()), started: false };
        s.off = s.active && cfg.traceCategory !== 'strafeTracking' ? openingOffset(dx, dy, r) : [0, 0];
        s.drift = 500 + 500 * Math.random();
        if (s.active) FlickModel.reset(ms);
    }
    if (!s.active) return false;
    if (t - s.t0 < s.react) return true;
    if (!s.started) { s.started = true; FlickModel.reset(ms); }
    const f = ms.flickModel;
    const calm = cfg.traceCategory !== 'strafeTracking' && s.off && (s.off[0] || s.off[1]) ? arrived(s, dx, dy, d, r, t) : false;
    const landed = calm || f && f.phase !== 'react' && f.phase !== 'replay' && d < 2.5 * r;
    if (landed || t - s.t0 > s.react + 1300 * Math.max(1, 100 / openingSpeed())) {
        s.active = false;
        s.landAt = t;
        s.landedAt = t;
        s.rest = restingPoint(s.off, dx, dy, r);
        s.fix = s.rest && shown(snap, dx, dy) > 0.85 * r ? correction(s.rest, dx, dy, d, r, t, calm) : null;
        FlickModel.reset(ms); VideoTrace.reset(ms); StrafeModel.reset(ms);
        return false;
    }
    return true;
}

function openingNoise() {
    return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}
function openingOffset(dx, dy, r) {
    const raw = Number(cfg.traceFlickSpread), spread = Math.min(200, Math.max(0, Number.isFinite(raw) ? raw : 100)) / 100;
    if (!(spread > 0)) return [0, 0];
    let a, b;
    if (Math.random() < 0.15) {
        a = (Math.random() < 0.6 ? -1 : 1) * (1.05 + 0.4 * Math.random());
        b = 0.3 * openingNoise();
    } else {
        do {
            a = -0.2 + 0.5 * openingNoise();
            b = 0.38 * openingNoise();
        } while (Math.hypot(a, b) < 0.28 || Math.hypot(a, b) > 0.95);
    }
    const d = Math.max(0.001, Math.hypot(dx, dy)), ux = dx / d, uy = dy / d;
    const k = r * Math.min(spread, 2 / Math.hypot(a, b));
    return [(a * ux - b * uy) * k, (a * uy + b * ux) * k];
}
function arrived(s, dx, dy, d, r, t) {
    if (d > 2.5 * r) { s.trail = null; s.slow = 0; return false; }
    const q = s.trail || (s.trail = []);
    q.push([t, dx, dy]);
    while (q.length > 2 && t - q[1][0] >= 45) q.shift();
    const span = t - q[0][0];
    if (span < 40) return false;
    if (Math.hypot(dx - q[0][1], dy - q[0][2]) > 0.009 * r * span) { s.slow = 0; return false; }
    if (!s.slow) { s.slow = t; s.need = 40 * Math.random(); }
    return t - s.slow >= s.need;
}
const SHOWN_LAG = 10;
function shown(snap, dx, dy) {
    return Math.hypot(dx + snap.vx * snap.dpr * SHOWN_LAG, dy + snap.vy * snap.dpr * SHOWN_LAG);
}
function correction(rest, dx, dy, d, r, t, waited) {
    const near = (0.3 + 0.35 * Math.random()) * r / Math.max(0.001, Math.hypot(rest[0], rest[1])), turn = 0.35 * openingNoise();
    const c = Math.cos(turn), n = Math.sin(turn), x = rest[0] * near, y = rest[1] * near;
    rest[0] = x * c - y * n; rest[1] = x * n + y * c;
    const start = t + (waited ? 25 * Math.random() : 15 + 35 * Math.random());
    return { start, time: 80 + 50 * Math.random() + 20 * d / r, x: rest[0] + dx, y: rest[1] + dy, done: 0 };
}
function correctionStep(s, snap, dt, t) {
    const q = s.fix, u = Math.min(1, Math.max(0, (t - q.start) / q.time)), e = u * u * u * (10 - 15 * u + 6 * u * u), k = e - q.done;
    q.done = e;
    const step = [snap.vx * 1000 * snap.dpr * dt + q.x * k, snap.vy * 1000 * snap.dpr * dt + q.y * k];
    if (u >= 1) { s.fix = null; s.landAt = t; s.landedAt = t; s.rest = [-s.gap[0], -s.gap[1]]; if (Math.hypot(s.rest[0], s.rest[1]) > 1.2 * snap.traceRadius) s.rest = [s.rest[0] * 0.5, s.rest[1] * 0.5]; }
    return step;
}
function restingPoint(off, dx, dy, r) {
    const plan = Math.hypot(off[0], off[1]), d = Math.hypot(dx, dy);
    if (!(plan > 0)) return null;
    const spread = Math.min(1.3, Math.max(0.1, Number(cfg.traceFlickSpread) / 100 || 1));
    const low = 0.3 * r * spread, high = 0.65 * r * spread;
    if (d < low) { const k = low * (1 + 0.4 * Math.random()) / plan; return [off[0] * k, off[1] * k]; }
    const k = Math.min(1, high / d);
    return [-dx * k, -dy * k];
}
function openingStep(ms, snap, t, dt, dx, dy) {
    const o = ms.opening.off, dpr = snap.dpr || 1;
    const aimed = o[0] || o[1] ? Object.assign({}, snap, { x: snap.x + o[0] / dpr, y: snap.y + o[1] / dpr, cx: snap.cx + o[0] / dpr, cy: snap.cy + o[1] / dpr }) : snap;
    return FlickModel.step(ms, aimed, t, dt, dx + o[0], dy + o[1], openingCfg(snap.dpr));
}
function useLinger(ms, snap, opening, on) {
    const s = ms.opening;
    return !!(on && !opening && s && s.landedAt && s.id === snap.id && s.rest);
}
function lingerOffset(s, t) {
    const u = Math.min(1, (t - s.landedAt) / s.drift), k = 1 - u * u * (3 - 2 * u);
    if (u >= 1) s.landedAt = 0;
    return [s.rest[0] * k, s.rest[1] * k];
}
function landingStep(ms, snap, step, dt, t) {
    const s = ms.opening, T = Number(cfg.traceFlickLand) || 0;
    if (!s || !s.landAt || s.id !== snap.id || !(T > 0) || cfg.traceCategory === 'strafeTracking') return step;
    if (s.fix) return correctionStep(s, snap, dt, t);
    const u = (t - s.landAt) / T;
    if (u >= 1) { s.landAt = 0; return step; }
    const r = Math.max(1, snap.traceRadius), rest = s.rest ? Math.hypot(s.rest[0], s.rest[1]) / r : 0;
    const slack = s.gap ? shown(snap, s.gap[0], s.gap[1]) / r - Math.max(0.5, rest + 0.1) : 0;
    const k = Math.max(0.05 + 0.95 * u * u * (3 - 2 * u), Math.min(0.6, slack * 1.6));
    const bx = snap.vx * 1000 * snap.dpr * dt, by = snap.vy * 1000 * snap.dpr * dt;
    return [bx + (step[0] - bx) * k, by + (step[1] - by) * k];
}

const SPENT_MS = 150;
function readerOpts(ms, now) {
    const o = {};
    if (ms.spent && now < ms.spent.until) o.spent = ms.spent.id;
    if (ms.take && now < ms.take.until && ms.take.id === ms.current) o.take = ms.take.id;
    if (cfg.smoothMode === 'flicking' && cfg.fmAutoClick) {
        const plan = FlickModel.outlook(ms, ms.current, now / 1000);
        o.eta = Math.round(plan.eta);
        if (plan.next !== null && plan.next !== undefined) {
            const a = ms.ahead;
            o.next = a && a.from === ms.current && now - a.at <= AHEAD_MS ? a.id : plan.next;
            if (plan.swap) o.swap = 1;
        }
    }
    if (cfg.smoothMode === 'flicking' && Number(cfg.fmScoreTarget) > 0) o.score = ms.flickPace && ms.flickPace.source === 'own count' && ms.flickPace.own > 1500 ? 'search' : 1;
    if (now < ms.nearUntil) o.near = 1;
    if (ms.avoid && ms.avoid.size) {
        const a = [];
        for (const [id, until] of ms.avoid) { if (now < until) a.push(id); else ms.avoid.delete(id); }
        if (a.length) o.avoid = a;
    }
    return Object.keys(o).length ? ', ' + JSON.stringify(o) : '';
}
const AHEAD_MS = 60;
function keepAhead(ms, target, at) {
    const a = cfg.smoothMode === 'flicking' && cfg.fmAutoClick ? target.ahead : null, k = target.dpr || 1;
    ms.ahead = a ? { from: target.id, at, id: a.id, x: a.x, y: a.y, cx: a.cx, cy: a.cy, r: Math.max(0.5, a.r) * k, rate: (Number(a.rate) || 0) * k } : null;
    if (ms.snap && ms.snap.id === target.id) ms.snap.next = a ? { id: a.id, x: Number.isFinite(a.cx) ? a.cx : a.x, y: Number.isFinite(a.cy) ? a.cy : a.y, r: ms.ahead.r, rate: ms.ahead.rate } : null;
}
function skipTarget(ms, t) {
    if (!ms.avoid) ms.avoid = new Map();
    ms.avoid.set(ms.current, t + 40 + 160 * Math.random());
}
function goAhead(ms, t) {
    const a = ms.ahead, s = ms.snap;
    ms.ahead = null;
    if (!a || !s || a.from !== ms.current || a.id === ms.current || t - a.at > AHEAD_MS) return;
    ms.snap = Object.assign({}, s, { id: a.id, x: a.x, y: a.y, cx: a.cx, cy: a.cy, vx: 0, vy: 0, dvx: 0, dvy: 0, traceRadius: a.r, rRate: a.rate, next: null });
    ms.current = a.id;
    ms.jumpHeld = null;
    ms.take = { id: a.id, until: t + SPENT_MS };
}
function flickLeave(ms, t) {
    const lv = FlickModel.leave(ms, t / 1000);
    if (!lv || ms.current === null || ms.current === undefined) return;
    skipTarget(ms, t);
    if (lv.near) ms.nearUntil = t + 60; else goAhead(ms, t);
    flickWhy = lv.why;
    kickScan();
}
let flickLastClick = -Infinity;
let flickGap = 0;
function pressTime() {
    const mid = Number(cfg.fmPress);
    if (!(mid > 0)) return Number(cfg.autoClickHold) || 30;
    const g = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    return Math.min(104, Math.max(0.55 * mid, mid * Math.exp(0.17 * Math.max(-2.4, Math.min(2.4, g)))));
}
let flickWhy = '';
let restartWhy = '';
let restartRuns = 0;
const RESTART_GAP_MS = 8000;
function restartState(st) {
    return st.restart || (st.restart = { since: 0, wait: 0, busy: false, lastAt: -Infinity, checkAt: 0, blindAt: -Infinity });
}
function readCursor() {
    try { return nativeCursor && typeof nativeCursor.cursor === 'function' ? nativeCursor.cursor() : null; } catch (error) { return null; }
}
async function glideBy(dx, dy) {
    const dist = Math.hypot(dx, dy);
    if (!(dist >= 2)) return true;
    const T = Math.min(950, 230 + 95 * Math.log2(1 + dist / 25)) * (0.85 + 0.3 * Math.random());
    const bow = (Math.random() < 0.5 ? -1 : 1) * dist * (0.02 + 0.06 * Math.random());
    const nx = -dy / dist, ny = dx / dist;
    const t0 = nowMs();
    let sx = 0, sy = 0, expect = readCursor();
    for (;;) {
        const u = Math.min(1, (nowMs() - t0) / T);
        const sm = u * u * u * (10 - 15 * u + 6 * u * u);
        const b = Math.sin(Math.PI * u) * bow;
        const wx = Math.round(dx * sm + nx * b), wy = Math.round(dy * sm + ny * b);
        const cur = readCursor();
        if (cur && expect && Math.hypot(cur.x - expect.x, cur.y - expect.y) > 25) return false;
        if (wx !== sx || wy !== sy) moveCursorBy(wx - sx, wy - sy);
        if (cur) expect = { x: cur.x + wx - sx, y: cur.y + wy - sy };
        sx = wx; sy = wy;
        if (u >= 1) return true;
        await sleep(4);
        if (!running || !cfg.autoRestart || clicksPaused() || !browserForeground) return false;
    }
}
async function restartLoop() {
    while (running) {
        if (cfg.autoRestart) {
            for (const [pg, st] of Array.from(tabStates.entries())) {
                if (pg.isClosed() || !st.sel) continue;
                const where = st.sel.rec && st.sel.rec.contexts ? st.sel.rec.contexts.get(st.sel.frameId) : null;
                try { await autoRestartTick(st, where); } catch (error) {}
            }
        } else restartWhy = '';
        await sleep(200);
    }
}
async function autoRestartTick(st, where) {
    if (!cfg.autoRestart) { restartWhy = ''; return; }
    const ar = restartState(st);
    const t = nowMs();
    if (ar.busy || t < ar.checkAt) return;
    ar.checkAt = t + 350;
    if (!where || !st.sel || !st.hasSelection) { restartWhy = 'no game selected (press ' + String(cfg.selectKey).toUpperCase() + ' on a target once)'; return; }
    if (!cfg.aimMaster) { restartWhy = 'the 2D assist is locked'; return; }
    if (tabStates.size > 1 && st !== overlayFocus) return;
    if (clicksPaused()) { restartWhy = 'paused (' + String(cfg.autoClickKey).toUpperCase() + ' resumes it)'; ar.since = 0; return; }
    if (!browserForeground) { restartWhy = 'the browser window is not in front'; ar.since = 0; return; }
    if (!cursorReady()) { restartWhy = 'the cursor engine is not ready'; return; }
    const max = Math.max(0, Math.round(Number(cfg.autoRestartRuns) || 0));
    if (max > 0 && restartRuns >= max) { restartWhy = 'finished: ' + restartRuns + ' runs started'; return; }
    if (t - ar.lastAt < RESTART_GAP_MS) return;
    const ask = () => readerCall(st.sel.rec, where, 'globalThis.__h2d && globalThis.__h2d.endPrompt ? globalThis.__h2d.endPrompt() : null');
    ar.busy = true;
    try {
        const p = await ask();
        if (!p || !p.found) { ar.since = 0; restartWhy = p && p.why ? p.why : 'waiting for the run to end'; return; }
        if (p.blind && t - ar.blindAt < 20000) { restartWhy = 'waiting for the run to end'; return; }
        if (!ar.since) {
            ar.since = t;
            ar.wait = Math.max(0.5, Number(cfg.autoRestartDelay) || 3) * 1000 * (0.7 + 0.6 * Math.random());
        }
        const left = ar.wait - (t - ar.since);
        if (left > 0) { restartWhy = 'run over (' + (p.text ? '"' + p.text + '"' : 'no prompt text') + '), starting again in ' + (left / 1000).toFixed(1) + ' s'; return; }
        if (!st.last || !(st.last.vw > 0)) st.last = { found: false, vw: p.vw, vh: p.vh, dpr: p.dpr };
        const o = windowOrigin(st, nowMs()) || (st.sel && st.sel.origin);
        const c0 = readCursor();
        const dpr = p.dpr || 1;
        let dx, dy;
        if (o && c0) { dx = o.x + p.x * o.dpr - c0.x; dy = o.y + p.y * o.dpr - c0.y; }
        else if (p.pointer) { dx = (p.x - p.pointer.x) * dpr; dy = (p.y - p.pointer.y) * dpr; }
        else { restartWhy = 'the cursor position is not known yet (move the mouse over the page once)'; return; }
        restartWhy = 'moving to the restart prompt';
        const moved = await glideBy(Math.round(dx), Math.round(dy));
        if (!moved) { restartWhy = 'restart cancelled (the mouse was moved or the browser left the front)'; ar.since = 0; ar.lastAt = nowMs() - RESTART_GAP_MS + 3000; return; }
        await sleep(70 + 160 * Math.random());
        if (!running || !cfg.autoRestart || clicksPaused() || !browserForeground) { restartWhy = 'restart cancelled'; ar.since = 0; return; }
        const again = await ask();
        if (!again || !again.found) { restartWhy = 'the restart prompt went away'; ar.since = 0; return; }
        if (!performClick('left', 55 + 70 * Math.random())) { restartWhy = 'the previous click is still held'; return; }
        ar.lastAt = nowMs();
        ar.since = 0;
        if (p.blind) ar.blindAt = ar.lastAt;
        const clicks = Math.max(1, Math.min(3, Math.round(Number(cfg.autoRestartClicks) || 2)));
        for (let n = 2; n <= clicks; n++) {
            restartWhy = 'click ' + (n - 1) + ' of ' + clicks + ' done, waiting for the next prompt';
            writeState(true);
            await sleep(650 + 500 * Math.random());
            const until = nowMs() + 5000;
            let q = null;
            while (running && cfg.autoRestart && !clicksPaused() && browserForeground) {
                q = await ask();
                if (q && (q.found || q.started)) break;
                if (p.blind || nowMs() > until) break;
                await sleep(200);
            }
            if (!running || !cfg.autoRestart || clicksPaused() || !browserForeground) break;
            if (q && q.started) break;
            if (!(q && q.found) && !p.blind) break;
            if (q && q.found && !q.blind && q.pointer) {
                const r = q.rect;
                if (r && !q.inField && (q.pointer.x < r.left || q.pointer.x > r.right || q.pointer.y < r.top || q.pointer.y > r.bottom)) {
                    const k = q.dpr || 1;
                    if (!await glideBy(Math.round((q.x - q.pointer.x) * k), Math.round((q.y - q.pointer.y) * k))) break;
                    await sleep(70 + 120 * Math.random());
                }
            }
            if (!performClick('left', 55 + 70 * Math.random())) break;
            ar.lastAt = nowMs();
        }
        restartRuns++;
        restartWhy = 'clicked to start a new run (' + restartRuns + ' so far)';
        console.log(`\n[Tab ${st.id}] Run over: clicked to start a new run (${restartRuns} so far)${p.blind ? ', no prompt text was found so it clicked the middle of the field' : ''}.`);
    } catch (error) {
        restartWhy = 'could not read the page (' + String(error && error.message || error).split('\n')[0] + ')';
    } finally {
        ar.busy = false;
        writeState(true);
    }
}
function flickClick(ms, t) {
    const f = ms.flickModel;
    if (f && ms.current !== null && ms.current !== undefined && f.id !== ms.current) { flickWhy = 'waiting for a target'; return; }
    if (!FlickModel.clickDue(ms, t / 1000)) { flickWhy = f && f.clickWhy ? f.clickWhy : 'waiting for a target'; return; }
    if (!browserForeground) { flickWhy = 'the browser window is not in front'; return; }
    if (buttonUp !== null) { flickWhy = 'the previous click is still held'; return; }
    const limit = Number(cfg.autoClickMaxCps) || 10;
    if (t - flickLastClick < Math.max(flickGap, limit < 10 ? 1000 / Math.max(1, limit) : 0)) { flickWhy = 'a hand cannot click again this soon'; return; }
    if (!performClick(cfg.autoClickButton, pressTime())) { flickWhy = 'the cursor engine is not ready'; return; }
    flickGap = 107 + Math.min(80, -15 * Math.log(1 - Math.random()));
    flickWhy = 'clicked';
    flickLastClick = t;
    ms.flickFree = (t + flickGap) / 1000;
    const r = FlickModel.clicked(ms, t / 1000);
    if (r && (r.sure || r.leave) && ms.current !== null && ms.current !== undefined) {
        if (r.sure) ms.spent = { id: ms.current, until: t + SPENT_MS }; else skipTarget(ms, t);
        goAhead(ms, t);
        kickScan();
    }
    const r1 = v => Math.round(v * 10) / 10;
    acLast = r && r.miss ? { delay: 0, wanted: 0, hold: null, at: Date.now(), edgeMiss: true }
        : { delay: r1(r ? r.delay : 0), wanted: r1(r ? r.delay : 0), hold: null, at: Date.now(), retry: r ? r.retry : 0 };
    writeState(true);
}

const FINE_TICK_MS = 1;
const FINE_SPEED = 220;
const FINE_CORES = 4;
const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
function untilTime(due) {
    return new Promise(resolve => {
        const step = () => { if (nowMs() >= due) resolve(); else setImmediate(step); };
        setImmediate(step);
    });
}
function inFlight(ms) {
    const f = ms.flickModel;
    return !!f && f.phase === 'replay' && Math.hypot(f.lvx || 0, f.lvy || 0) > FINE_SPEED;
}
async function moveLoop() {
    let previous = null;
    const canSpin = cores >= FINE_CORES;
    while (running) {
        const t = nowMs();
        let active = false;
        let flying = false;
        sampleNative();
        acTick(t);
        if (cursorReady()) {
            for (const [pg, st] of Array.from(tabStates.entries())) {
                if (pg.isClosed()) continue;
                if (!isDriving(st)) { VideoTrace.reset(st.move); FlickModel.reset(st.move); StrafeModel.reset(st.move); st.move.lastTick = 0; st.move.start = null; st.move.opening = null; continue; }
                if (st.move.snap && t - st.move.snap.at <= 80) active = true;
                try { moveTick(st.move, t); } catch (error) {}
                if (inFlight(st.move)) flying = true;
            }
        }
        if (active && previous !== null) movementMeter.record(previous, t);
        previous = active ? t : null;
        if (flying && canSpin && nativeCursor && cfg.fmFine !== false) await untilTime(t + FINE_TICK_MS);
        else await sleep(Math.max(1, MOVE_TICK_MS - (nowMs() - t)));
    }
}

function toWholePixels(ms, sx, sy) {
    const ax = sx + ms.carry[0];
    const ay = sy + ms.carry[1];
    const whole = cfg.smoothMode === 'flicking' ? Math.round : Math.trunc;
    const ix = whole(ax);
    const iy = whole(ay);
    ms.carry[0] = ax - ix;
    ms.carry[1] = ay - iy;
    return [ix, iy];
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}


const WORLD = 'hydrogen-reader';
let readerSourceCache = '';
function readerSource() {
    if (!readerSourceCache) readerSourceCache = `(${readerMain.toString()})(${JSON.stringify(pageConfig())});`;
    return readerSourceCache;
}

const READER_TIMEOUT_MS = 600;
async function readerCall(rec, contextId, expression, awaitPromise) {
    let timer = null;
    const call = rec.session.send('Runtime.evaluate', awaitPromise ? { expression, contextId, returnByValue: true, awaitPromise: true } : { expression, contextId, returnByValue: true });
    const limit = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('the tab did not answer in time')), READER_TIMEOUT_MS); });
    let r;
    try { r = await Promise.race([call, limit]); } finally { clearTimeout(timer); }
    if (r.exceptionDetails) {
        const e = r.exceptionDetails;
        throw new Error((e.exception && e.exception.description) || e.text || 'reader error');
    }
    return r.result ? r.result.value : undefined;
}

function pushReaderConfig(rec, contextId) {
    const expr = `globalThis.__h2d && globalThis.__h2d.setConfig(${JSON.stringify(pageConfig())}, ${readerCfgVersion})`;
    return readerCall(rec, contextId, expr).catch(() => {});
}

async function attachReader(st, target, isMain) {
    let session;
    try { session = await context.newCDPSession(target); } catch (error) { return null; }
    const rec = { session, contexts: new Map(), main: isMain, mainFrameId: '', target, dead: false };
    session.on('Runtime.executionContextCreated', ev => {
        const c = ev && ev.context;
        if (!c || c.name !== WORLD || !c.auxData || !c.auxData.frameId) return;
        rec.contexts.set(c.auxData.frameId, c.id);
        setTimeout(() => pushReaderConfig(rec, c.id), 0);
    });
    session.on('Runtime.executionContextDestroyed', ev => {
        for (const [f, id] of rec.contexts) if (id === ev.executionContextId) rec.contexts.delete(f);
    });
    session.on('Runtime.executionContextsCleared', () => rec.contexts.clear());
    session.on('Page.frameNavigated', ev => { if (isMain && ev && ev.frame && !ev.frame.parentId) rec.mainFrameId = ev.frame.id; });
    try {
        await session.send('Runtime.enable');
        await session.send('Page.enable');
        await session.send('Page.addScriptToEvaluateOnNewDocument', { source: readerSource(), worldName: WORLD });
        const tree = await session.send('Page.getFrameTree');
        rec.mainFrameId = tree.frameTree.frame.id;
        const frames = [];
        (function walk(node) { if (!node) return; frames.push(node.frame.id); (node.childFrames || []).forEach(walk); })(tree.frameTree);
        for (const frameId of frames) {
            if (rec.contexts.has(frameId)) continue;
            try {
                const w = await session.send('Page.createIsolatedWorld', { frameId, worldName: WORLD });
                rec.contexts.set(frameId, w.executionContextId);
                await readerCall(rec, w.executionContextId, readerSource());
                await pushReaderConfig(rec, w.executionContextId);
            } catch (error) { }
        }
    } catch (error) {
        rec.dead = true;
        return null;
    }
    st.readers = st.readers.filter(r => !r.dead && r.target !== target);
    st.readers.push(rec);
    return rec;
}

const frameReaders = new WeakMap();
function attachFrameReader(st, frame) {
    const old = frameReaders.get(frame);
    if (old && !old.dead) return;
    frameReaders.set(frame, { dead: false });
    attachReader(st, frame, false).then(rec => { if (rec) frameReaders.set(frame, rec); else frameReaders.delete(frame); });
}

function eachContext(st) {
    const out = [];
    for (const rec of st.readers) for (const [frameId, ctx] of rec.contexts) out.push({ rec, frameId, ctx });
    return out;
}

async function focusedTab() {
    let best = null;
    for (const [pg, st] of Array.from(tabStates.entries())) {
        if (pg.isClosed()) continue;
        const main = st.readers.find(r => r.main && !r.dead);
        const ctx = main && main.contexts.get(main.mainFrameId);
        if (!ctx) { healReader(st, pg); continue; }
        let f = null;
        try { f = await readerCall(main, ctx, 'globalThis.__h2d ? globalThis.__h2d.focus() : null'); } catch (error) { healReader(st, pg); continue; }
        if (!f) { healReader(st, pg); continue; }
        if (!f.visible) continue;
        let age = Number.isFinite(f.ptAge) ? f.ptAge : 1e9;
        for (const c of eachContext(st)) {
            if (c.rec === main && c.frameId === main.mainFrameId) continue;
            try { const p = await readerCall(c.rec, c.ctx, 'globalThis.__h2d ? globalThis.__h2d.pointer() : null'); if (p && p.known && p.age < age) age = p.age; } catch (error) { }
        }
        const cand = { st, focus: !!f.focus, age };
        if (!best || (cand.focus && !best.focus) || (cand.focus === best.focus && cand.age < best.age)) best = cand;
    }
    return best ? best.st : null;
}

function healReader(st, page) {
    const now = Date.now();
    if (st.healing || now - (st.healedAt || 0) < 700 || page.isClosed()) return;
    st.healing = true;
    st.healedAt = now;
    (async () => {
        const main = st.readers.find(r => r.main && !r.dead);
        if (main) {
            try {
                const tree = await main.session.send('Page.getFrameTree');
                main.mainFrameId = tree.frameTree.frame.id;
                if (!main.contexts.get(main.mainFrameId)) {
                    const w = await main.session.send('Page.createIsolatedWorld', { frameId: main.mainFrameId, worldName: WORLD });
                    main.contexts.set(main.mainFrameId, w.executionContextId);
                    await readerCall(main, w.executionContextId, readerSource());
                    await pushReaderConfig(main, w.executionContextId);
                }
                return;
            } catch (error) {
                main.dead = true;
                try { await main.session.detach(); } catch (e) { }
            }
        }
        await attachReader(st, page, true);
    })().catch(() => {}).finally(() => { st.healing = false; });
}

async function isTyping(st) {
    for (const c of eachContext(st)) {
        try { const f = await readerCall(c.rec, c.ctx, 'globalThis.__h2d ? globalThis.__h2d.focus() : null'); if (f && f.typing) return true; } catch (error) { }
    }
    return false;
}

let browserPid = 0;
let browserForeground = false;
function watchKeys() {
    const keys = [cfg.selectKey, cfg.toggleKey];
    if (cfg.autoClickKey && !keys.includes(cfg.autoClickKey)) keys.push(cfg.autoClickKey);
    return keys;
}
const keyState = {};
function vkOf(key) {
    const k = String(key || '').toUpperCase();
    return /^[A-Z0-9]$/.test(k) ? k.charCodeAt(0) : 0;
}

async function findBrowserPid() {
    try {
        if (typeof browser.newBrowserCDPSession === 'function') {
            const session = await browser.newBrowserCDPSession();
            const info = await session.send('SystemInfo.getProcessInfo');
            try { await session.detach(); } catch (error) { }
            const main = (info.processInfo || []).find(p => p.type === 'browser');
            if (main && main.id > 0) return main.id;
        }
    } catch (error) { }
    try { if (typeof browser.process === 'function' && browser.process()) return browser.process().pid || 0; } catch (error) { }
    return 0;
}

function startKeyWatch() {
    if (!nativeCursor) return;
    setInterval(() => {
        let fg = false;
        try { fg = browserPid > 0 && nativeCursor.foregroundPid() === browserPid; } catch (error) { fg = false; }
        setForeground(fg);
        for (const key of watchKeys()) {
            const vk = vkOf(key);
            if (!vk) continue;
            let down = false;
            try { down = fg && nativeCursor.keyDown(vk); } catch (error) { down = false; }
            keyEdge(key, down);
        }
    }, 8).unref();
}

function setForeground(fg) {
    if (fg === browserForeground) return;
    browserForeground = fg;
    if (!fg) {
        for (const k of Object.keys(keyState)) keyEdge(k, false);
        for (const st of tabStates.values()) if (st.held) { st.held = false; st.move = newMoveState(); }
    }
}

function keyEdge(key, down) {
    if (!!keyState[key] === down) return;
    keyState[key] = down;
    onKey(key, down).catch(() => {});
}

let keyBusy = Promise.resolve();
function onKey(key, down) {
    keyBusy = keyBusy.then(() => handleKey(key, down)).catch(() => {});
    return keyBusy;
}

async function handleKey(key, down) {
    if (key === cfg.autoClickKey && key !== cfg.toggleKey && key !== cfg.selectKey) {
        if (down) acTogglePause();
        return;
    }
    if (key === cfg.toggleKey) {
        if (cfg.aimMode === 'hold' && !down) {
            for (const st of tabStates.values()) if (st.held) { st.held = false; st.move = newMoveState(); }
            writeState();
            return;
        }
        if (!down) return;
        const st = await focusedTab();
        if (!st || await isTyping(st)) return;
        toggleAssist(st);
        return;
    }
    if (key === cfg.selectKey && down) {
        const st = await focusedTab();
        if (!st || await isTyping(st)) return;
        await selectUnderCursor(st);
    }
}

function toggleAssist(st) {
    const label = tabLabel(st.page, st);
    if (cfg.aimMode === 'hold') {
        st.held = true;
        writeState();
        return;
    }
    if (!cfg.aimMaster) {
        console.log(`\n[${label}] 2D assist is locked: turn on "Enable 2D assist" in the General tab.`);
        return;
    }
    if (!st.hasSelection) {
        st.enabled = false;
        console.log(`\n[${label}] No targets selected. Put the cursor on one and press ${cfg.selectKey.toUpperCase()}.`);
        return;
    }
    if (!cursorReady()) {
        st.enabled = false;
        console.log('\nThe cursor engine is not ready yet. Wait a second and try again.');
        return;
    }
    st.enabled = !st.enabled;
    st.lastCount = -1;
    st.move = newMoveState();
    console.log(`\n[${label}] 2D assist: ${st.enabled ? 'ON' : 'OFF'}`);
    writeState(true);
}

async function selectUnderCursor(st) {
    let best = null;
    for (const c of eachContext(st)) {
        try {
            const p = await readerCall(c.rec, c.ctx, 'globalThis.__h2d ? globalThis.__h2d.pointer() : null');
            if (p && p.known && p.visible && (!best || p.age < best.age)) best = Object.assign({ age: p.age }, c);
        } catch (error) { }
    }
    if (!best) { selectResult(st, null, { error: cfg.aimMaster ? 'no-pointer' : 'master-off' }); return; }
    let res = await readerCall(best.rec, best.ctx, `globalThis.__h2d.press(${readerCfgVersion})`).catch(error => ({ error: error.message }));
    if (res && res.needCfg) {
        await pushReaderConfig(best.rec, best.ctx);
        res = await readerCall(best.rec, best.ctx, `globalThis.__h2d.press(${readerCfgVersion})`).catch(error => ({ error: error.message }));
    }
    selectResult(st, best, res || { error: 'no-element' });
}

function selectResult(st, where, data) {
    const label = tabLabel(st.page, st);
    if (data && data.error) {
        const msgs = {
            'master-off': 'Select key: turn on "Enable 2D assist" (General tab) to select targets.',
            'no-pointer': `Move the mouse over the page and press ${cfg.selectKey.toUpperCase()} again.`,
            'no-element': data.detail || 'There is no visible target under the cursor.'
        };
        lastHint = msgs[data.error] || data.error;
        console.log(`\n[${label}] ${lastHint}`);
        writeState(true);
        return;
    }
    if (st.sel && where && (st.sel.rec !== where.rec || st.sel.frameId !== where.frameId)) {
        const prev = st.sel.rec.contexts.get(st.sel.frameId);
        if (prev) readerCall(st.sel.rec, prev, 'globalThis.__h2d && globalThis.__h2d.release()').catch(() => {});
    }
    st.sel = data.families ? { rec: where.rec, frameId: where.frameId, origin: null } : null;
    st.describe = data.describe || '';
    st.hasSelection = !!data.families;
    st.lastCount = -1;
    st.move = newMoveState();
    if (cfg.aimMode === 'always' && st.hasSelection) st.enabled = true;
    if (!st.hasSelection) { st.enabled = false; st.held = false; }
    lastHint = data.hint || '';
    if (data.released) {
        console.log(`\n[${label}] Family released: ${data.released}`);
    } else {
        console.log(`\n[${label}] Target selected: ${data.tag}${data.text ? ' "' + data.text + '"' : ''}`);
        console.log('Selector:', data.selector);
    }
    console.log(`Current selection: ${st.describe || 'none'}`);
    if (data.hint) console.log(`NOTE: ${data.hint}`);
    if (st.hasSelection && !data.released) {
        if (cfg.aimMode === 'hold') console.log(`Hold ${cfg.toggleKey.toUpperCase()} to aim.`);
        else if (cfg.aimMode === 'always') console.log('Always mode: the assist is already active in this tab.');
        else console.log(`Press ${cfg.toggleKey.toUpperCase()} to turn the assist on in this tab.`);
    }
    collect(st, data);
    writeState(true);
}

function collect(st, data) {
    if (!collectDir || !cfg.collectSelections) return;
    let host = '';
    try { host = new URL(st.page.url()).hostname; } catch (error) { }
    const row = {
        time: new Date().toISOString(), site: host, tab: st.id, action: data.released ? 'released' : 'selected',
        tag: String(data.tag || '').toLowerCase(), selector: data.released ? '' : String(data.selector || ''),
        count: Number.isFinite(data.count) ? data.count : null, selection: st.describe || ''
    };
    try {
        fs.mkdirSync(collectDir, { recursive: true });
        fs.appendFileSync(require('path').join(collectDir, 'selections.jsonl'), JSON.stringify(row) + '\n');
    } catch (error) { }
}

let overlay = null;
let overlayReady = false;
let overlayStopping = false;
let overlayRestarts = 0;
let overlayLast = '';
const nativeHist = [];

function startOverlay() {
    if (!overlayPath || (!spawnWithNode && !exePath) || (process.platform !== 'win32' && !spawnWithNode)) return;
    let proc;
    try { proc = spawnScript(overlayPath); } catch (error) { console.log('\nCould not start the overlay:', error.message); return; }
    const startedAt = Date.now();
    overlay = proc;
    overlayReady = false;
    overlayLast = '';
    let buf = '';
    proc.stdout.on('data', chunk => {
        buf += String(chunk);
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (line) overlayLine(proc, line);
        }
    });
    proc.on('error', error => { console.log('\nCould not start the overlay:', error.message); if (overlay === proc) { overlay = null; overlayReady = false; } });
    proc.on('exit', code => {
        if (overlay === proc) { overlay = null; overlayReady = false; }
        if (!running || overlayStopping) return;
        if (Date.now() - startedAt > 30000) overlayRestarts = 0;
        if (overlayRestarts >= 5) { console.log(`\nThe overlay closed too many times (code ${code}); FOV and markers will not be drawn.`); return; }
        overlayRestarts++;
        setTimeout(() => { if (running && !overlayStopping && !overlay) startOverlay(); }, 500);
    });
    proc.stdin.on('error', () => {});
}

function overlayLine(proc, line) {
    if (overlay !== proc) return;
    if (line === 'READY') {
        overlayReady = true;
        overlaySend(`P ${browserPid}`);
        overlaySend(`K ${watchKeys().map(vkOf).join(',')}`);
        overlayLast = '';
        return;
    }
    const p = line.split(' ');
    if (p[0] === 'C' && !nativeCursor) { setNative(Number(p[1]), Number(p[2])); return; }
    if (nativeCursor) return;
    if (p[0] === 'G') { setForeground(p[1] === '1'); return; }
    if (p[0] === 'K') {
        const vk = Number(p[1]);
        for (const key of watchKeys()) if (vkOf(key) === vk) keyEdge(key, p[2] === '1' && browserForeground);
    }
}

function overlaySend(line) {
    if (!overlay || !overlayReady || !overlay.stdin.writable) return;
    if (overlay.stdin.writableLength > 8192) return;
    overlay.stdin.write(line + '\n');
}

function stopOverlay() {
    overlayStopping = true;
    if (!overlay) return;
    try { overlay.stdin.end(); } catch (e) { }
    try { overlay.kill(); } catch (e) { }
    overlay = null;
}

function setNative(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const t = nowMs();
    nativeHist.push([t, x, y]);
    while (nativeHist.length > 1500 || (nativeHist.length && t - nativeHist[0][0] > 1500)) nativeHist.shift();
}

function sampleNative() {
    if (!nativeCursor) return;
    try { const p = nativeCursor.cursor(); if (p) setNative(p.x, p.y); } catch (error) { }
}

function nativeAt(t) {
    const h = nativeHist;
    if (h.length < 2 || t > h[h.length - 1][0] + 4 || t < h[0][0]) return null;
    let i = h.length - 1;
    while (i > 0 && h[i - 1][0] > t) i--;
    if (i === 0) return null;
    const a = h[i - 1];
    const b = h[Math.min(i, h.length - 1)];
    if (t >= b[0]) return { x: b[1], y: b[2], speed: 0 };
    const gap = b[0] - a[0];
    const dist = Math.hypot(b[1] - a[1], b[2] - a[2]);
    if (gap > 25) {
        if (dist < 0.5) return { x: a[1], y: a[2], speed: 0 };
        if (t <= b[0] - 20) return { x: a[1], y: a[2], speed: 0 };
        return null;
    }
    const k = gap > 0 ? (t - a[0]) / gap : 0;
    return { x: a[1] + (b[1] - a[1]) * k, y: a[2] + (b[2] - a[2]) * k, speed: gap > 0 ? dist / gap : 0 };
}

function weightedMedian(list, key) {
    const sorted = list.slice().sort((p, q) => p[key] - q[key]);
    const total = sorted.reduce((acc, p) => acc + p.w, 0);
    let run = 0;
    for (const p of sorted) { run += p.w; if (run >= total / 2) return p[key]; }
    return sorted[sorted.length - 1][key];
}

function calibrate(sel, target, tMid) {
    if (!target.pointer || !(target.ptAge >= 0) || target.ptAge > 1500) return;
    const tEv = tMid - target.ptAge;
    const dpr = target.dpr || 1;
    const h = nativeHist;
    let sample = null;
    sampleNative();
    const fresh = nativeCursor ? h.length && nowMs() - h[h.length - 1][0] < 6 : h.length && h[h.length - 1][0] >= tEv - 2;
    if (h.length && fresh && lastEmitAt <= tEv + 0.5 && target.ptAge >= 20 && tMid - h[h.length - 1][0] < 250) {
        const end = h[h.length - 1];
        let constant = true;
        for (let i = h.length - 1; i >= 0 && h[i][0] >= tEv + 10; i--) {
            if (Math.abs(h[i][1] - end[1]) > 0.5 || Math.abs(h[i][2] - end[2]) > 0.5) { constant = false; break; }
        }
        if (constant) sample = { x: end[1] - target.pointer.x * dpr, y: end[2] - target.pointer.y * dpr, w: 1 };
    }
    if (!sample) {
        if (sel.calEv !== undefined && Math.abs(sel.calEv - tEv) < 0.5) return;
        const n = nativeAt(tEv);
        if (!n || n.speed > 2) return;
        sample = { x: n.x - target.pointer.x * dpr, y: n.y - target.pointer.y * dpr, w: Math.min(0.9, 1 / (1 + n.speed * 4)) };
    }
    sel.calEv = tEv;
    if (!sel.cal || sel.calDpr !== dpr) { sel.cal = []; sel.calDpr = dpr; }
    sel.cal.push(sample);
    if (sel.cal.length > 12) sel.cal.shift();
    const still = sel.cal.filter(p => p.w >= 1);
    if (!still.length && sel.cal.reduce((acc, p) => acc + p.w, 0) < 1.5) return;
    const use = still.length ? still : sel.cal;
    sel.origin = { x: weightedMedian(use, 'x'), y: weightedMedian(use, 'y'), dpr };
}

function argb(hex, alpha) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    return (a.toString(16).padStart(2, '0') + (m ? m[1] : 'FFFFFF')).toUpperCase();
}
const NONE = '00000000';
function shape(kind, x, y, w, h, stroke, thick, fill, dash, anchor, vx, vy) {
    const r1 = v => Math.round(v * 10) / 10;
    const r3 = v => Math.round((Number(v) || 0) * 1000) / 1000;
    return [kind, r1(x), r1(y), r1(w), r1(h), stroke, thick, fill, dash ? 1 : 0, anchor || 's', r3(vx), r3(vy)].join(',');
}

let winRects = [];
let winRectsAt = 0;
function windowOrigin(st, t) {
    if (!nativeCursor || typeof nativeCursor.contentRects !== 'function' || !browserForeground || !st || !st.sel) return null;
    const rec = st.sel.rec;
    if (!rec || !rec.main || st.sel.frameId !== rec.mainFrameId) return null;
    const last = st.last;
    if (!last || !(last.vw > 0) || !(last.vh > 0)) return null;
    if (t - winRectsAt > 100) {
        winRectsAt = t;
        try { winRects = nativeCursor.contentRects(browserPid) || []; } catch (error) { winRects = []; }
    }
    const dpr = last.dpr || 1;
    const tol = Math.max(3, dpr * 2);
    const hits = winRects.filter(r => Math.abs(r.right - r.left - last.vw * dpr) <= tol && Math.abs(r.bottom - r.top - last.vh * dpr) <= tol);
    if (hits.length !== 1) return null;
    return { x: hits[0].left, y: hits[0].top, dpr, window: true };
}

function setOriginSource(src) {
    if (src === originSource) return;
    originSource = src;
    writeState(true);
}

let overlayFocus = null;
async function refreshOverlayFocus() {
    const st = await focusedTab().catch(() => null);
    overlayFocus = st;
    if (!st) return;
    let known = false;
    for (const c of eachContext(st)) {
        try { const p = await readerCall(c.rec, c.ctx, 'globalThis.__h2d ? globalThis.__h2d.pointer() : null'); if (p && p.known && p.visible) known = true; } catch (error) { }
    }
    st.ptrKnown = known;
}

function overlayShapes(t) {
    const out = [];
    const st = overlayFocus;
    if (!st || !browserForeground) return out;
    const dpr = st.dpr || 1;
    const areaOn = !!(cfg.aimMaster && cfg.hitboxSelection && cfg.hitboxArea);
    if (st.ptrKnown && cfg.showFov && !areaOn) {
        const r = (Number(cfg.fovRadius) || 0) * dpr;
        out.push(shape('e', 0, 0, r * 2, r * 2, argb(cfg.fovColor, 1 - (Number(cfg.fovTransparency) || 0)), Number(cfg.fovThickness) || 2,
            cfg.fovFilled ? argb(cfg.fovColor, 1 - (Number(cfg.fovFillTransparency) || 0)) : NONE, false, 'c'));
    }
    if (st.ptrKnown && areaOn) {
        const circle = cfg.hitboxShape === 'circle';
        const w = (Number(cfg.hitboxWidth) || 80) * dpr;
        const h = circle ? w : (Number(cfg.hitboxHeight) || 80) * dpr;
        out.push(shape(circle ? 'e' : 'r', 0, 0, w, h, argb(cfg.hitboxAreaColor, 0.95), 2, NONE, false, 'c'));
    }
    const last = st.last;
    const o = windowOrigin(st, t) || (st.sel && st.sel.origin);
    setOriginSource(!st.sel ? '' : o ? (o.window ? 'window' : 'calibrated') : 'waiting');
    if (o && last && last.found && (isTabActive(st) || wantsOverlay(st)) && t - st.lastAt < 250) {
        const v = st.vel || { x: 0, y: 0 };
        const lead = Math.max(0, Math.min(60, t - st.lastAt));
        const P = (x, y) => [o.x + (x + v.x * lead) * o.dpr, o.y + (y + v.y * lead) * o.dpr];
        const svx = v.x * o.dpr;
        const svy = v.y * o.dpr;
        if (cfg.dynamicAreaVisible && dynamicActive() && last.dyn) {
            const [x, y] = P(last.dyn.x, last.dyn.y);
            const r = last.dyn.r * o.dpr;
            out.push(shape('e', x, y, r * 2, r * 2, 'FA28DCFF', 2, '1228DCFF', true, 's', svx, svy));
        }
        if (cfg.adjustAreaVisible && cfg.adjustFlickEnabled && dynamicActive() && last.dyn) {
            const [x, y] = P(last.dyn.x, last.dyn.y);
            const limit = Math.max(0.01, Math.min(2, (Number(cfg.dynamicAreaPercent) || 60) / 100));
            const r = Math.max(last.dyn.r, last.dyn.r / limit * (Number(cfg.adjustFlickRadius) || 150) / 100) * o.dpr;
            out.push(shape('e', x, y, r * 2, r * 2, 'C8FFA028', 2, NONE, true, 's', svx, svy));
        }
        if (cfg.showMarker) {
            const col = argb(cfg.markerColor, 1);
            const soft = argb(cfg.markerColor, 0.35);
            const [ax, ay] = P(Number.isFinite(last.px) ? last.px : last.x, Number.isFinite(last.py) ? last.py : last.y);
            out.push(shape('e', ax, ay, 12, 12, col, 2, soft, false, 's', svx, svy));
        }
    }
    return out;
}

async function overlayLoop() {
    let focusAt = 0;
    while (running) {
        const t = nowMs();
        sampleNative();
        if (t - focusAt > 150) { focusAt = t; await refreshOverlayFocus(); }
        if (overlay && overlayReady) {
            const line = 'D ' + overlayShapes(nowMs()).join(';');
            if (line !== overlayLast) { overlayLast = line; overlaySend(line); }
        }
        await sleep(8);
    }
}

let lastKeysLine = '';
function syncOverlayKeys() {
    const line = `K ${watchKeys().map(vkOf).join(',')}`;
    if (line !== lastKeysLine) { lastKeysLine = line; overlaySend(line); }
}

function readerMain(initialCfg) {
    if (globalThis.__h2d) return;
    let C = initialCfg;
    let cfgVersion = -1;
    const PRIO_W = [1, 0.8, 0.65, 0.5];
    const gumbel = () => -Math.log(-Math.log(Math.min(1 - 1e-12, Math.max(1e-12, Math.random()))));
    const realNow = performance.now.bind(performance);
    const FRAME_WAIT_MS = 40;
    let ptr = null;

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const STATE_CLASS = /^(active|hover|focus|focused|selected|disabled|hidden|visible|show|shown|hit|dead|dying|destroyed)$/i;
    const SKIP_TAGS = /^(HTML|BODY|HEAD|SCRIPT|STYLE|META|LINK|TITLE|NOSCRIPT|TEMPLATE|BR|WBR)$/i;
    function parseColor(s) {
        const m = /rgba?\(([^)]+)\)/.exec(String(s || ''));
        if (!m) return [0, 0, 0, 0];
        const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
        return [p[0] || 0, p[1] || 0, p[2] || 0, p.length > 3 ? p[3] : 1];
    }
    function cursor() {
        if (!ptr) return null;
        return { x: ptr.x, y: ptr.y };
    }
    const stampGetter = (() => {
        try { const d = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp'); return d && d.get; } catch (error) { return null; }
    })();
    function stampOf(event) {
        try {
            if (stampGetter) { const v = stampGetter.call(event); if (Number.isFinite(v)) return v; }
        } catch (error) {}
        return Number.isFinite(event.timeStamp) ? event.timeStamp : realNow();
    }
    function pointerAge(now) {
        const p = ptr;
        if (!p) return 0;
        const arrived = Math.max(0, now - p.ta);
        const stamped = now - p.t;
        return stamped >= arrived - 1 && stamped <= arrived + 100 ? Math.max(0, stamped) : arrived;
    }
    function areaActive() { return !!(C.aimMaster && C.hitboxSelection && C.hitboxArea); }
    function hbOn() { return !!C.hitboxSelection; }
    function famMode() { return hbOn() ? C.hitboxFamilyMatch : 'balanced'; }
    function famDepth() { return hbOn() ? (Number(C.hitboxAncestorDepth) || 0) : 1; }
    function rectDist(r, px, py) {
        const nx = Math.max(r.left, Math.min(px, r.right));
        const ny = Math.max(r.top, Math.min(py, r.bottom));
        return Math.hypot(px - nx, py - ny);
    }

    let dynRect = null;
    function setConfig(next, version) {
        if (!next) return;
        const famChanged = next.hitboxSelection !== C.hitboxSelection || next.hitboxFamilyMatch !== C.hitboxFamilyMatch || next.hitboxAncestorDepth !== C.hitboxAncestorDepth;
        C = next;
        if (version !== undefined) cfgVersion = version;
        if (famChanged) { gen++; domDirty = true; }
        lastValidCount = null;
    }

    const updatePointer = event => {
        ptr = { x: event.clientX, y: event.clientY, t: stampOf(event), ta: realNow() };
    };
    ['mousemove', 'mouseover', 'mousedown', 'pointermove', 'pointerover'].forEach(name => {
        document.addEventListener(name, updatePointer, { capture: true, passive: true });
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') ptr = null;
    }, { capture: true, passive: true });

    let shadowRoots = [];
    let shadowAt = -Infinity;
    let domDirty = true;
    const seenAt = new WeakMap();
    const bornAt = new WeakMap();
    const noiseAt = new WeakMap();
    let noiseEpoch = 0;
    function noiseOf(el) {
        let n = noiseAt.get(el);
        if (!n || n.e !== noiseEpoch) { n = { e: noiseEpoch, g: gumbel() }; noiseAt.set(el, n); }
        return n.g;
    }
    const sizeAt = new WeakMap();
    let observer = null;
    const observed = new WeakSet();
    function observe(root) {
        if (!observer || observed.has(root)) return;
        observed.add(root);
        try { observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'src', 'hidden'] }); } catch (error) {}
    }
    if (typeof MutationObserver === 'function') {
        observer = new MutationObserver(list => {
            const t = realNow();
            for (const m of list) {
                if (m.type === 'childList') {
                    domDirty = true;
                    for (const n of m.addedNodes) if (n && n.nodeType === 1) seenAt.set(n, t);
                } else if (m.target && m.target.nodeType === 1) {
                    membership.delete(m.target);
                    domDirty = true;
                    if (m.attributeName === 'class' || m.attributeName === 'hidden') seenAt.set(m.target, t);
                }
            }
        });
        if (document.documentElement) observe(document.documentElement);
        else document.addEventListener('DOMContentLoaded', () => observe(document.documentElement), { once: true });
    }
    function refreshShadowRoots(now) {
        if (now - shadowAt < 500 && !domDirty) return;
        shadowAt = now;
        const out = [];
        const walk = list => {
            for (let i = 0; i < list.length; i++) {
                const sr = list[i].shadowRoot;
                if (sr && out.length < 400) { out.push(sr); observe(sr); walk(sr.querySelectorAll('*')); }
            }
        };
        walk(document.getElementsByTagName('*'));
        shadowRoots = out;
    }
    function elementsOf(tag) {
        const main = document.getElementsByTagName(tag);
        if (!shadowRoots.length) return main;
        const out = Array.from(main);
        for (const sr of shadowRoots) { try { out.push(...sr.querySelectorAll(tag)); } catch (error) {} }
        return out;
    }
    function hovered(el) {
        try { return typeof el.matches === 'function' && el.matches(':hover'); } catch (error) { return false; }
    }
    function deepAt(x, y) {
        let t = document.elementFromPoint(x, y);
        for (let i = 0; i < 8 && t && t.shadowRoot && typeof t.shadowRoot.elementFromPoint === 'function'; i++) {
            const inner = t.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === t) break;
            t = inner;
        }
        return t;
    }
    function covers(el, t) {
        for (let n = t; n; n = n.parentElement || (n.parentNode && n.parentNode.host) || null) if (n === el) return true;
        return false;
    }

    let csCache = new Map();
    let opCache = new Map();
    function styleOf(el) {
        let cs = csCache.get(el);
        if (!cs) { cs = getComputedStyle(el); csCache.set(el, cs); }
        return cs;
    }
    function chainOpacity(el) {
        if (opCache.has(el)) return opCache.get(el);
        const cs = styleOf(el);
        let a;
        if (cs.display === 'none') a = 0;
        else {
            const own = parseFloat(cs.opacity);
            a = Number.isFinite(own) ? own : 1;
            const parent = el.parentElement;
            if (a > 0 && parent && parent.nodeType === 1) a *= chainOpacity(parent);
        }
        opCache.set(el, a);
        return a;
    }
    function paints(el, cs) {
        if (el.namespaceURI === SVG_NS) return true;
        if (/^(IMG|CANVAS|VIDEO|IFRAME|INPUT|BUTTON|SELECT|TEXTAREA|PICTURE|OBJECT|EMBED)$/i.test(el.tagName)) return true;
        if (parseColor(cs.backgroundColor)[3] > 0) return true;
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
        if (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle && cs.borderTopStyle !== 'none' && parseColor(cs.borderTopColor)[3] > 0) return true;
        if (cs.boxShadow && cs.boxShadow !== 'none') return true;
        const nodes = el.childNodes || [];
        for (let i = 0; i < nodes.length; i++) if (nodes[i].nodeType === 3 && String(nodes[i].textContent || '').trim()) return true;
        for (const pseudo of ['::before', '::after']) {
            try {
                const ps = getComputedStyle(el, pseudo);
                if (ps && ps.content && ps.content !== 'none' && ps.content !== 'normal' &&
                    (parseColor(ps.backgroundColor)[3] > 0 || (ps.backgroundImage && ps.backgroundImage !== 'none') || ps.content.length > 2)) return true;
            } catch (e) {}
        }
        return false;
    }
    function isVisible(el) {
        const cs = styleOf(el);
        if (cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
        return chainOpacity(el) > 0.001 && paints(el, cs);
    }

    function areaHit(left, top, w, h, sx, sy, circle, hw, hh) {
        const rx = w * 0.5;
        const ry = h * 0.5;
        const px = sx - (left + rx);
        const py = sy - (top + ry);
        if (circle) {
            const dx = Math.max(0, Math.abs(px) - rx);
            const dy = Math.max(0, Math.abs(py) - ry);
            return dx * dx + dy * dy <= hw * hw;
        }
        return Math.abs(px) <= rx + hw && Math.abs(py) <= ry + hh;
    }
    function clipOk(el, sx, sy, circle, hw, hh) {
        let p = el.parentElement;
        while (p && p.nodeType === 1 && p !== document.body && p !== document.documentElement) {
            const cs = styleOf(p);
            if ((cs.overflowX && cs.overflowX !== 'visible') || (cs.overflowY && cs.overflowY !== 'visible')) {
                const r = p.getBoundingClientRect();
                if (!areaHit(r.left, r.top, r.width, r.height, sx, sy, circle, hw, hh)) return false;
            }
            p = p.parentElement;
        }
        return true;
    }

    function classesOf(el) { return Array.from(el.classList || []).filter(c => c && !STATE_CLASS.test(c)); }
    function nameOf(el) {
        const n = el.getAttribute && el.getAttribute('name');
        if (n) return n;
        const cls = classesOf(el).sort().join('.');
        return cls || String(el.tagName || '').toLowerCase();
    }
    function nameKey(name) {
        const lowered = String(name).toLowerCase();
        if (lowered.length >= 8 && /^[0-9a-f\-_{}]+$/.test(lowered)) return '#id';
        const key = lowered.replace(/[\d\s_\-#.()[\]{}]/g, '');
        return key || '#num';
    }
    function imageOf(el, cs) {
        const src = el.currentSrc || (el.getAttribute && el.getAttribute('src')) || '';
        if (src) return src;
        return cs.backgroundImage && cs.backgroundImage !== 'none' ? cs.backgroundImage : '';
    }
    function radiusRatio(cs, rect) {
        const first = String(cs.borderTopLeftRadius || '0px').split(' ')[0];
        const half = Math.min(rect.width, rect.height) / 2;
        let n = 0;
        if (first.endsWith('%')) n = parseFloat(first) / 50;
        else if (half > 0) n = parseFloat(first) / half;
        return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
    }
    function isInteractable(el, cs) {
        return /^(A|BUTTON|INPUT|SELECT|TEXTAREA|LABEL)$/i.test(el.tagName) || typeof el.onclick === 'function' ||
            (el.getAttribute && (el.getAttribute('role') === 'button' || el.getAttribute('onclick') !== null)) || cs.cursor === 'pointer';
    }
    function attrNamesOf(el) {
        return Array.from(el.attributes || []).map(a => a.name).filter(n => n !== 'class' && n !== 'style' && n !== 'id').slice(0, 16);
    }
    function childKeys(el) {
        const out = [];
        const ch = el.children || [];
        for (let i = 0; i < ch.length && out.length < 48; i++) out.push(String(ch[i].tagName).toLowerCase() + '|' + nameOf(ch[i]));
        return out;
    }

    const membership = new WeakMap();
    let families = [];
    let gen = 1;
    let famSeq = 1;
    const MAX_FAMILIES = 8;
    const MIN_SCORE = { strict: 0.85, balanced: 0.62 };

    function signature(el) {
        const r = el.getBoundingClientRect();
        const cs = styleOf(el);
        const sig = {
            id: famSeq++, el, tag: el.tagName, name: nameOf(el), size: layoutSize(el, r),
            anchor: cs.position, active: cs.cursor, interactable: isInteractable(el, cs),
            color: parseColor(cs.backgroundColor), image: imageOf(el, cs) || null,
            corner: radiusRatio(cs, r) || null, ancestors: [], members: 1
        };
        sig.key = nameKey(sig.name);
        const tags = classesOf(el);
        sig.tags = tags.length ? tags : null;
        const attrs = attrNamesOf(el);
        sig.attrs = attrs.length ? attrs : null;
        const kids = childKeys(el);
        sig.children = kids.length ? kids : null;
        let a = el.parentElement;
        for (let depth = 0; a && a.nodeType === 1 && a !== document.documentElement && depth < 12; depth++) {
            sig.ancestors.push({ tag: a.tagName, name: nameOf(a) });
            a = a.parentElement;
        }
        return sig;
    }

    function layoutSize(el, r) {
        if (el.namespaceURI !== SVG_NS && el.offsetWidth > 0 && el.offsetHeight > 0) return { w: el.offsetWidth, h: el.offsetHeight };
        return { w: r.width, h: r.height };
    }
    function sizeMatches(ref, w, h, mode) {
        if (mode === 'relaxed') return true;
        const refMax = Math.max(ref.w, ref.h);
        const sizeMax = Math.max(w, h);
        if (sizeMax < 1 || refMax < 1) return mode !== 'strict';
        const strict = mode === 'strict';
        const tol = strict ? Math.max(2, refMax * 0.03) : Math.max(3, refMax * 0.15);
        if (Math.abs(w - ref.w) <= tol && Math.abs(h - ref.h) <= tol) return true;
        if (strict) return false;
        const scale = sizeMax / refMax;
        if (scale < 0.05 || scale > 20) return false;
        return Math.abs(w / sizeMax - ref.w / refMax) <= 0.08 && Math.abs(h / sizeMax - ref.h / refMax) <= 0.08;
    }

    function structure(sig, el, r) {
        if (el.tagName !== sig.tag) return false;
        const mode = famMode();
        if (mode === 'strict' && nameOf(el) !== sig.name) return false;
        if (mode === 'relaxed') return nameKey(nameOf(el)) === sig.key;
        const ls = layoutSize(el, r);
        if (!sizeMatches(sig.size, ls.w, ls.h, mode)) return false;
        const levels = Math.min(sig.ancestors.length, famDepth());
        let a = el.parentElement;
        for (let i = 0; i < levels; i++) {
            if (!a || a.nodeType !== 1 || a === document.documentElement) return false;
            const exp = sig.ancestors[i];
            if (a.tagName !== exp.tag) return false;
            if (mode === 'strict' && nameOf(a) !== exp.name) return false;
            a = a.parentElement;
        }
        return true;
    }

    function similarity(sig, el, r) {
        const cs = styleOf(el);
        let got = 0;
        let total = 0;
        total += 1; if (cs.position === sig.anchor) got += 1;
        total += 1; if (cs.cursor === sig.active) got += 1;
        total += 1; if (isInteractable(el, cs) === sig.interactable) got += 1;
        const colors = sig.colors || (sig.color ? [sig.color] : []);
        if (colors.length && !hovered(el)) {
            total += 1;
            const col = parseColor(cs.backgroundColor);
            if (colors.some(c => (Math.abs(col[0] - c[0]) + Math.abs(col[1] - c[1]) + Math.abs(col[2] - c[2])) / 255 <= 0.12 && Math.abs(col[3] - c[3]) <= 0.15)) got += 1;
        }
        if (sig.image !== null) { total += 3; if (imageOf(el, cs) === sig.image) got += 3; }
        if (sig.corner !== null) { total += 2; if (Math.abs(radiusRatio(cs, r) - sig.corner) <= 0.08) got += 2; }
        if (sig.tags) {
            const own = new Set(classesOf(el));
            let hit = 0;
            for (const t of sig.tags) if (own.has(t)) hit++;
            total += 3; got += 3 * hit / sig.tags.length;
        }
        if (sig.attrs) {
            let hit = 0;
            for (const k of sig.attrs) if (el.hasAttribute ? el.hasAttribute(k) : attrNamesOf(el).includes(k)) hit++;
            total += 2; got += 2 * hit / sig.attrs.length;
        }
        if (sig.children) {
            const own = new Set(childKeys(el));
            let hit = 0;
            for (const k of sig.children) if (own.has(k)) hit++;
            total += 4; got += 4 * hit / sig.children.length;
        }
        return total > 0 ? got / total : 0;
    }

    function evaluate(sig, el, r) {
        if (el === sig.el) return true;
        if (!structure(sig, el, r)) return false;
        const mode = famMode();
        if (mode === 'relaxed') return true;
        return similarity(sig, el, r) >= (MIN_SCORE[mode] || MIN_SCORE.balanced);
    }

    function familyOf(el, r, now, force) {
        const m = membership.get(el);
        if (!force && m && m.gen === gen && now - m.at < (m.fam ? 1000 : 250)) return m.fam;
        let fam = null;
        for (const sig of families) {
            if (sig.tag === el.tagName && evaluate(sig, el, r)) { fam = sig; break; }
        }
        membership.set(el, { gen, at: now, fam });
        return fam;
    }

    function describeAll() {
        if (!families.length) return '';
        return families.map(s => `${s.name} (${String(s.tag).toLowerCase()}) x${s.members}`).join('  |  ');
    }

    function pick(sx, sy) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const hb = hbOn();
        const areaMode = !!(hb && C.hitboxArea);
        const circle = areaMode && C.hitboxShape === 'circle';
        const ignoreBackdrops = hb && !!C.hitboxIgnoreBackdrops;
        const minSize = Number(C.minSize) || 0;
        const maxSize = Number(C.maxSize) || 0;
        const bigArea = vw * vh * 0.5;
        const tiers = [];
        let reach;
        if (areaMode) {
            const hw = (Number(C.hitboxWidth) || 80) * 0.5;
            reach = { hw, hh: circle ? hw : (Number(C.hitboxHeight) || 80) * 0.5, circle };
            for (const passive of [false, true]) tiers.push({ hw: reach.hw, hh: reach.hh, circle, large: true, passive, nearest: false });
        } else {
            const rad = Math.max(6, Number(C.fovRadius) || 0);
            reach = { hw: rad, hh: rad, circle: true };
            for (const [large, passive] of [[false, false], [false, true], [true, true]]) {
                tiers.push({ hw: 1, hh: 1, circle: false, large, passive, nearest: false });
                tiers.push({ hw: 6, hh: 6, circle: false, large, passive, nearest: false });
                if (!large) tiers.push({ hw: rad, hh: rad, circle: true, large, passive, nearest: true });
            }
        }
        const stat = { checked: 0, atCursor: 0, visible: 0, invalid: 0, canvas: false };
        refreshShadowRoots(realNow());
        const all = elementsOf('*');
        const cands = [];
        for (let i = 0; i < all.length; i++) {
            const el = all[i];
            if (SKIP_TAGS.test(el.tagName)) continue;
            stat.checked++;
            const r = el.getBoundingClientRect();
            const w = r.width;
            const h = r.height;
            if (!(w > 0 && h > 0)) continue;
            if (!areaHit(r.left, r.top, w, h, sx, sy, reach.circle, reach.hw, reach.hh)) continue;
            stat.atCursor++;
            if (!isVisible(el)) continue;
            if (ignoreBackdrops && w >= vw * 0.9 && h >= vh * 0.9) continue;
            const longest = Math.max(w, h);
            if (longest <= minSize || (maxSize > 0 && longest > maxSize)) { stat.invalid++; continue; }
            stat.visible++;
            cands.push({ el, r, w, h, area: w * h, longest, dist: rectDist(r, sx, sy), large: w * h >= bigArea, passive: styleOf(el).pointerEvents === 'none' });
        }
        for (const t of tiers) {
            let best = null;
            let k1 = Infinity;
            let k2 = Infinity;
            for (const c of cands) {
                if (!t.large && c.large) continue;
                if (!t.passive && c.passive) continue;
                if (!areaHit(c.r.left, c.r.top, c.w, c.h, sx, sy, t.circle, t.hw, t.hh)) continue;
                if (!clipOk(c.el, sx, sy, t.circle, t.hw, t.hh)) continue;
                const a1 = t.nearest ? c.dist : c.area;
                const a2 = t.nearest ? c.area : c.longest;
                if (a1 < k1 - 1e-6 || (Math.abs(a1 - k1) <= 1e-6 && a2 < k2)) { best = c.el; k1 = a1; k2 = a2; }
            }
            if (best) {
                if (best.tagName === 'CANVAS' && best.getBoundingClientRect().width * best.getBoundingClientRect().height >= vw * vh * 0.2) stat.canvas = true;
                return { el: best, stat };
            }
        }
        return { el: null, stat };
    }

    function buildSelector(el) {
        if (el.id) return '#' + CSS.escape(el.id);
        const parts = [];
        while (el && el.nodeType === 1 && el.tagName.toLowerCase() !== 'html') {
            let part = el.tagName.toLowerCase();
            if (el.id) { parts.unshift('#' + CSS.escape(el.id)); break; }
            const parent = el.parentElement;
            if (parent) {
                const siblings = Array.from(parent.children).filter(s => s.tagName === el.tagName);
                if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(el) + 1) + ')';
            }
            parts.unshift(part);
            el = parent;
        }
        return parts.join(' > ');
    }

    function press() {
        if (!C.aimMaster) return { error: 'master-off' };
        const c = cursor();
        if (!c) return { error: 'no-pointer' };
        csCache = new Map(); opCache = new Map();
        const { el, stat } = pick(c.x, c.y);
        if (!el) {
            const detail = stat.invalid > 0
                ? 'An object was found but rejected by its size (Targets > Target validation).'
                : `There is no visible target under the cursor or inside the FOV radius (checked ${stat.checked}, near the cursor ${stat.atCursor}).`;
            return { error: 'no-element', detail };
        }
        const r = el.getBoundingClientRect();
        const member = families.length ? familyOf(el, r, realNow(), true) : null;
        if (member) {
            families = families.filter(s => s !== member);
            gen++;
            lockEl = null;
            domDirty = true;
            return { released: `${member.name} (${String(member.tag).toLowerCase()})`, tag: member.tag, families: families.length, describe: describeAll() };
        }
        if (!(hbOn() && C.hitboxMulti)) families = [];
        if (families.length >= MAX_FAMILIES) families.shift();
        const sig = signature(el);
        sig.colors = [];
        const ownHover = hovered(el);
        if (!ownHover) sig.colors.push(sig.color);
        const key = classesOf(el).sort().join('.');
        const counts = new Map();
        const peers = elementsOf(String(el.tagName).toLowerCase());
        for (let i = 0; i < peers.length && i < 2000; i++) {
            const p = peers[i];
            if (p === el || hovered(p) || classesOf(p).sort().join('.') !== key) continue;
            const pr = p.getBoundingClientRect();
            const ps = layoutSize(p, pr);
            if (!(pr.width > 0 && pr.height > 0) || !sizeMatches(sig.size, ps.w, ps.h, 'balanced')) continue;
            const pc = parseColor(styleOf(p).backgroundColor);
            const k = pc.join(',');
            counts.set(k, { c: pc, n: ((counts.get(k) || {}).n || 0) + 1 });
        }
        const common = Array.from(counts.values()).sort((a, b) => b.n - a.n)[0];
        if (common && !sig.colors.some(c => c.join(',') === common.c.join(','))) sig.colors.push(common.c);
        sig.hovered = ownHover;
        sig.hit = {
            fx: r.width > 0 ? Math.max(0, Math.min(1, (c.x - r.left) / r.width)) : 0.5,
            fy: r.height > 0 ? Math.max(0, Math.min(1, (c.y - r.top) / r.height)) : 0.5
        };
        families.push(sig);
        gen++;
        lockEl = null;
        lastFullScan = -Infinity;
        let hint = '';
        if (stat.canvas) hint = 'This is a canvas: what is drawn inside it is not part of the page structure and cannot be read as separate targets.';
        else if (!areaActive() && C.onlyInFov && rectDist(r, c.x, c.y) > (Number(C.fovRadius) || 0)) {
            hint = 'The target is outside the FOV: increase the radius or turn off "Only targets inside the FOV".';
        }
        const probe = scan({ probe: true });
        return {
            selector: buildSelector(el), tag: el.tagName,
            text: String(el.innerText || el.textContent || '').trim().slice(0, 80),
            families: families.length, describe: describeAll(), hint, count: probe.count
        };
    }

    function release() {
        families = [];
        gen++;
        lockEl = null;
        dynRect = null;
    }

    const FULL_SCAN_MS = 120;
    let lastFullScan = -Infinity;
    let cachedMembers = [];
    let lastValidCount = null;
    let lockEl = null, lockPos = null, prevPos = null;
    const REACH_REF = 300, TURN_COST = 0.16, SWAP_GAIN = 0.32, SWAP_LAZY = 0.6;
    let lockBorn = NaN;
    const ids = new WeakMap();
    let idSeq = 1;
    function idOf(el) { let v = ids.get(el); if (!v) { v = idSeq++; ids.set(el, v); } return v; }

    function collectMembers(now) {
        const out = [];
        for (const sig of families) sig.members = 0;
        const seen = new Set();
        for (const sig of families) {
            if (seen.has(sig.tag)) continue;
            seen.add(sig.tag);
            const list = elementsOf(String(sig.tag).toLowerCase());
            for (let i = 0; i < list.length; i++) {
                const el = list[i];
                const r = el.getBoundingClientRect();
                if (!(r.width > 0 && r.height > 0) && !(el.offsetWidth > 0 && el.offsetHeight > 0) && el.namespaceURI !== SVG_NS) continue;
                const fam = familyOf(el, r, now);
                if (fam) { fam.members++; out.push(el); }
            }
        }
        return out;
    }

    let fieldCache = null;
    let flickFieldCache = null;
    let runField = null, runFieldParent = null, runFieldAt = -Infinity, lastFoundAt = -Infinity, runSeen = false;
    function noteRun(best, now) {
        lastFoundAt = now;
        runSeen = true;
        const el = best.el, box = best.r;
        if (runField && runField.isConnected && runFieldParent === el.parentElement && now - runFieldAt < 2000) return;
        runFieldAt = now;
        runFieldParent = el.parentElement;
        let node = el.parentElement, found = null;
        for (let n = 0; node && n < 10 && node !== document.body && node !== document.documentElement; n++) {
            const b = node.getBoundingClientRect();
            if (b.width >= 2 * box.width && b.height >= 2 * box.height && b.width >= 120 && b.height >= 80 &&
                best.mx >= b.left && best.mx <= b.right && best.my >= b.top && best.my <= b.bottom) { found = node; break; }
            node = node.parentElement;
        }
        runField = found;
    }
    let scoreEls = [], scoreAt = -Infinity, scoreSearchAt = -Infinity, scoreValues = null;
    const SCORE_EVERY = 100, SCORE_SEARCH = 1500;
    function scoreIn(el) {
        const tx = String(el && el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!tx || tx.length > 60) return null;
        const m = /^score\s*:?\s*(-?\d[\d .,']*)/i.exec(tx);
        if (!m) return null;
        const v = Number(m[1].replace(/[^\d-]/g, ''));
        return Number.isFinite(v) ? v : null;
    }
    function findScores(root, limit, found) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let k = 0; k < limit && found.length < 6 && walker.nextNode(); k++) {
            const tx = String(walker.currentNode.nodeValue || '').trim();
            if (tx.length > 60 || !/^score\b/i.test(tx)) continue;
            let el = walker.currentNode.parentElement;
            for (let n = 0; el && n < 3; n++, el = el.parentElement) {
                if (scoreIn(el) === null) continue;
                if (!found.some(s => s.el === el)) {
                    const up = [];
                    for (let q = el.parentElement; q && q !== document.body && q !== document.documentElement && up.length < 6; q = q.parentElement) up.push(q);
                    found.push({ el, up });
                }
                break;
            }
        }
    }
    function readScores(now, search) {
        if (now - scoreAt < SCORE_EVERY) return scoreValues;
        scoreAt = now;
        const kept = [];
        let lost = false;
        for (const s of scoreEls) {
            if (s.el.isConnected && scoreIn(s.el) !== null) { if (!kept.some(q => q.el === s.el)) kept.push(s); continue; }
            const host = s.up.find(n => n.isConnected), had = kept.length;
            if (host) findScores(host, 300, kept);
            if (kept.length === had) lost = true;
        }
        scoreEls = kept;
        if ((!scoreEls.length || lost || search) && now - scoreSearchAt >= SCORE_SEARCH && document.body) {
            scoreSearchAt = now;
            const all = [];
            findScores(document.body, 8000, all);
            scoreEls = all;
        }
        const values = scoreEls.map(s => scoreIn(s.el)).filter(v => v !== null);
        return scoreValues = values.length ? values : null;
    }
    function endPrompt() {
        const now = realNow();
        if (document.visibilityState !== 'visible') return { found: false, why: 'the tab is hidden' };
        if (families.length) {
            const members = collectMembers(now);
            for (const el of members) {
                const r = el.getBoundingClientRect();
                const op = Number(getComputedStyle(el).opacity);
                if (r.width >= 2 && r.height >= 2 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight && !(op < 0.3)) {
                    noteRun({ el, r, mx: (r.left + r.right) / 2, my: (r.top + r.bottom) / 2 }, now);
                    break;
                }
            }
        }
        if (now - lastFoundAt < 1500) return { found: false, started: now - lastFoundAt < 300, why: 'targets on screen' };
        const vw = window.innerWidth, vh = window.innerHeight;
        const field = runField && runField.isConnected ? runField : null;
        const fr = field ? field.getBoundingClientRect() : null;
        const shown = el => {
            const r = el.getBoundingClientRect();
            if (r.width < 4 || r.height < 4 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) return null;
            for (let n = el, k = 0; n && n !== document.documentElement && k < 30; n = n.parentElement, k++) {
                const st = getComputedStyle(n);
                if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) < 0.05) return null;
            }
            return r;
        };
        const strong = /play\s*again|click\s*to\s*(start|play|begin|restart|continue)|try\s*again|play\s*again\s*\?/i;
        const weak = /restart|retry|click\s*!|again\s*\?|^click$|start\s*again/i;
        let hit = null;
        const near = r => !fr || (r.right >= fr.left - 40 && r.left <= fr.right + 40 && r.bottom >= fr.top - 40 && r.top <= fr.bottom + 40);
        const roots = [];
        if (field) roots.push([field, true]);
        if (document.body) roots.push([document.body, false]);
        for (const sr of shadowRoots || []) roots.push([sr, false]);
        for (const [root, inField] of roots) {
            if (hit) break;
            let walker;
            try { walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); } catch (e) { continue; }
            for (let k = 0; k < 6000 && walker.nextNode(); k++) {
                const tx = String(walker.currentNode.nodeValue || '').replace(/\s+/g, ' ').trim();
                if (!tx || tx.length > 60) continue;
                if (/start\s*in\s*\d/i.test(tx)) {
                    const ce = walker.currentNode.parentElement, cr = ce && shown(ce);
                    if (cr && near(cr)) return { found: false, started: true, why: 'the countdown is running' };
                    continue;
                }
                const isStrong = strong.test(tx);
                if (!isStrong && !(weak.test(tx) && (inField || field))) continue;
                const el = walker.currentNode.parentElement;
                const r = el && shown(el);
                if (!r || (!isStrong && !near(r)) || (!inField && !isStrong && !fr)) continue;
                hit = { r, text: tx.slice(0, 40), blind: false };
                break;
            }
        }
        if (!hit && field && fr && runSeen && now - lastFoundAt > 6000 && fr.width > 0 && fr.height > 0) {
            const cr = shown(field);
            if (cr) hit = { r: { left: cr.left + cr.width * 0.35, right: cr.right - cr.width * 0.35, top: cr.top + cr.height * 0.35, bottom: cr.bottom - cr.height * 0.35 }, text: '', blind: true };
        }
        if (!hit) return { found: false, why: runSeen ? 'no restart prompt on screen' : 'no run seen yet' };
        const r = hit.r, w = r.right - r.left, h = r.bottom - r.top;
        let x = r.left + w * (0.3 + 0.4 * Math.random()), y = r.top + h * (0.3 + 0.4 * Math.random());
        if (fr && !hit.blind) { x = Math.min(fr.right - 4, Math.max(fr.left + 4, x)); y = Math.min(fr.bottom - 4, Math.max(fr.top + 4, y)); }
        return { found: true, x, y, text: hit.text, blind: hit.blind, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, inField: !!(fr && x >= fr.left && x <= fr.right && y >= fr.top && y <= fr.bottom),
            pointer: cursor(), dpr: window.devicePixelRatio || 1, vw, vh };
    }
    function flickField(best, now) {
        const el = best.el, box = best.r;
        let c = flickFieldCache;
        if (!c || c.parent !== el.parentElement || now < c.at || now - c.at > 1000) {
            c = flickFieldCache = { at: now, parent: el.parentElement, bounds: null };
            let node = el.parentElement;
            for (let n = 0; node && n < 10 && node !== document.body && node !== document.documentElement; n++) {
                const b = node.getBoundingClientRect();
                if (b.width >= 2 * box.width && b.height >= 2 * box.height && b.width >= 120 && b.height >= 80 &&
                    best.mx >= b.left && best.mx <= b.right && best.my >= b.top && best.my <= b.bottom) {
                    c.bounds = { left: Math.max(0, b.left), top: Math.max(0, b.top), right: Math.min(window.innerWidth, b.right), bottom: Math.min(window.innerHeight, b.bottom) };
                    break;
                }
                node = node.parentElement;
            }
            if (!c.bounds) c.bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
        }
        return c.bounds;
    }

    function playfieldGaps(best, now) {
        const el = best.el, box = best.r;
        let c = fieldCache;
        if (!c || c.el !== el || c.parent !== el.parentElement || now < c.at ||
            now - c.at > 100 || c.vw !== window.innerWidth || c.vh !== window.innerHeight ||
            c.scrollX !== window.scrollX || c.scrollY !== window.scrollY) {
            c = fieldCache = { el, at: now, parent: el.parentElement, vw: window.innerWidth,
                vh: window.innerHeight, scrollX: window.scrollX, scrollY: window.scrollY, bounds: null };
            let node = el.parentElement;
            for (let n = 0; node && n < 10 && node !== document.body && node !== document.documentElement; n++) {
                const b = node.getBoundingClientRect();
                if (b.width >= 4 * box.width && b.height >= 2 * box.height &&
                    best.mx >= b.left && best.mx <= b.right && best.my >= b.top && best.my <= b.bottom) {
                    const named = /game[-_ ]?field|play[-_ ]?(area|field)|arena|game[-_ ]?(board|area)|target[-_ ]?area/i.test(
                        String(node.id || '') + ' ' + String(node.getAttribute && node.getAttribute('class') || ''));
                    const style = styleOf(node);
                    const clips = /^(hidden|clip)$/.test(style.overflowX || style.overflow);
                    if (named || (clips && !c.bounds)) c.bounds = { left: b.left, right: b.right };
                    if (named) break;
                }
                node = node.parentElement;
            }
        }
        if (!c.bounds) return null;
        return { left: box.left - c.bounds.left, right: c.bounds.right - box.right };
    }

    function scan(opts) {
        if (!families.length) {
            dynRect = null;
            return { noSig: true };
        }
        csCache = new Map();
        opCache = new Map();
        const now = realNow();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const pointer = cursor();
        const cx = pointer ? pointer.x : vw / 2;
        const cy = pointer ? pointer.y : vh / 2;
        if (opts && opts.probe || domDirty || now - lastFullScan >= FULL_SCAN_MS || (lockEl && !lockEl.isConnected)) {
            refreshShadowRoots(now);
            domDirty = false;
            cachedMembers = collectMembers(now);
            lastValidCount = null;
            lastFullScan = now;
        }
        if (opts && opts.probe) return { count: cachedMembers.length, describe: describeAll() };

        const areaOn = areaActive();
        const circle = C.hitboxShape === 'circle';
        const ahw = (Number(C.hitboxWidth) || 80) * 0.5;
        const ahh = circle ? ahw : (Number(C.hitboxHeight) || 80) * 0.5;
        const fovR = Number(C.fovRadius) || 0;
        const minSize = Number(C.minSize) || 0;
        const maxSize = Number(C.maxSize) || 0;
        const dynamicOn = !!C.dynamicTargetPoint;
        const hitMode = C.selectAimPoint === 'hit';
        const limitRatio = Math.max(0.01, Math.min(2, (Number(C.dynamicAreaPercent) || 60) / 100));
        const prioList = Array.isArray(C.priorityOrder) && C.priorityOrder.length ? C.priorityOrder : ['closest'];
        const needCenter = prioList.includes('center');
        const cands = [];
        let current = null;
        const restricted = areaOn || C.onlyInFov;
        const recount = lastValidCount === null;
        const flickingMode = C.smoothMode === 'flicking';
        function ageOf(el, mx, my, size, now) {
            let b = bornAt.get(el);
            if (!b) { const s = seenAt.get(el); b = { t: s === undefined ? now : Math.min(now, s), x: mx, y: my }; bornAt.set(el, b); }
            else if (flickingMode ? (Math.hypot(mx - b.x, my - b.y) > Math.max(0.75 * size, 6) || (b.s && size < 0.65 * b.s)) : Math.hypot(mx - b.x, my - b.y) > Math.max(3 * size, 60)) { b.t = now; }
            b.x = mx; b.y = my; b.s = size;
            return Math.max(0, now - b.t);
        }
        function sizeTrend(el, rad, now) {
            let s = sizeAt.get(el);
            if (!s || now - s.t > 400 || Math.abs(rad - s.r) > Math.max(20, s.r)) { sizeAt.set(el, { r: rad, t: now, rate: 0, n: 0 }); return 0; }
            if (rad !== s.r && now - s.t >= 8) {
                const inst = (rad - s.r) / ((now - s.t) / 1000);
                s.rate = s.n ? s.rate + (inst - s.rate) * 0.4 : inst;
                s.n++; s.r = rad; s.t = now;
            } else if (rad === s.r && now - s.t > 150) { s.rate *= 0.5; s.t = now; }
            return s.rate;
        }
        const spentId = opts && opts.spent !== undefined && opts.spent !== null ? opts.spent : null;
        const avoidIds = flickingMode && opts && Array.isArray(opts.avoid) && opts.avoid.length ? new Set(opts.avoid) : null;
        function candidate(el) {
            if (!el.isConnected) return null;
            if (spentId !== null && ids.get(el) === spentId) return null;
            const r = el.getBoundingClientRect();
            const aw = r.width;
            const ah = r.height;
            if (!(aw > 0 && ah > 0)) return null;
            const mx = r.left + aw / 2;
            const my = r.top + ah / 2;
            if (mx < 0 || my < 0 || mx > vw || my > vh) return null;
            const size = Math.max(aw, ah);
            if (!(size > minSize) || (maxSize > 0 && size > maxSize)) return null;
            const inFOV = areaOn ? areaHit(r.left, r.top, aw, ah, cx, cy, circle, ahw, ahh) : (rectDist(r, cx, cy) <= fovR);
            if (!recount && restricted && !inFOV) return null;
            if (!isVisible(el)) return null;
            if (flickingMode && chainOpacity(el) < 0.5) return null;
            let bx = mx;
            let by = my;
            if (hitMode) {
                const fam = familyOf(el, r, now);
                if (fam && fam.hit) { bx = r.left + fam.hit.fx * aw; by = r.top + fam.hit.fy * ah; }
            }
            let x;
            let y;
            let dCursor;
            let region = null;
            if (dynamicOn) {
                const vl = Math.max(0, r.left);
                const vt = Math.max(0, r.top);
                const vwid = Math.max(1, Math.min(vw, r.right) - vl);
                const vhei = Math.max(1, Math.min(vh, r.bottom) - vt);
                const radius = Math.max(0.5, Math.min(vwid, vhei) / 2 * limitRatio);
                x = hitMode ? Math.max(vl, Math.min(vl + vwid, bx)) : vl + vwid / 2;
                y = hitMode ? Math.max(vt, Math.min(vt + vhei, by)) : vt + vhei / 2;
                dCursor = Math.max(0, Math.hypot(x - cx, y - cy) - radius);
                region = { left: vl, top: vt, width: vwid, height: vhei, radius };
            } else {
                x = bx;
                y = by;
                dCursor = Math.hypot(x - cx, y - cy);
            }
            const age = ageOf(el, mx, my, size, now);
            return { el, x, y, mx, my, r, size, dCursor, region, inFOV, age, rRate: flickingMode ? sizeTrend(el, Math.min(aw, ah) / 2, now) : 0,
                dCenter: needCenter ? Math.hypot(x - vw / 2, y - vh / 2) : 0, g: flickingMode ? noiseOf(el) : 0, avoided: !!(avoidIds && avoidIds.has(ids.get(el))) };
        }
        const plansAhead = flickingMode && !!C.fmAutoClick;
        const direct = !recount && !plansAhead && C.sticky && lockEl && !(avoidIds && avoidIds.has(ids.get(lockEl))) ? candidate(lockEl) : null;
        if (direct) {
            current = direct;
            cands.push(direct);
        } else {
            for (const el of cachedMembers) {
                const c = candidate(el);
                if (!c) continue;
                cands.push(c);
                if (el === lockEl) current = c;
            }
            if (recount || !restricted) lastValidCount = cands.length;
        }
        const validCount = Math.max(lastValidCount || 0, cands.length);
        if (avoidIds) {
            const keep = cands.filter(c => !c.avoided);
            if (keep.length) { cands.length = 0; for (const c of keep) cands.push(c); if (current && current.avoided) current = null; }
        }

        const ageRate = Math.max(1, Number(C.priorityAgeRate) || 420);
        const seat = { x: cx, y: cy, dx: 0, dy: 0 };
        const lastLeg = () => { seat.dx = lockPos && prevPos ? lockPos[0] - prevPos[0] : 0; seat.dy = lockPos && prevPos ? lockPos[1] - prevPos[1] : 0; };
        lastLeg();
        const onward = c => { const ax = c.mx - seat.x, ay = c.my - seat.y, l = Math.hypot(ax, ay) * Math.hypot(seat.dx, seat.dy); return l > 1 ? (ax * seat.dx + ay * seat.dy) / l : 0; };
        const reachCost = c => 2 * Math.sqrt(REACH_REF * Math.max(0, c.dCursor)) / ageRate + TURN_COST * onward(c);
        const metric = { smallest: c => c.size, largest: c => -c.size, center: c => c.dCenter, closest: c => c.dCursor,
            oldest: c => -c.age, ageDistance: flickingMode ? c => reachCost(c) - c.age / 1000 : c => c.dCursor / ageRate - c.age / 1000 };
        function spread(list, fn) {
            let lo = Infinity;
            let hi = -Infinity;
            for (const c of list) { const v = fn(c); if (v < lo) lo = v; if (v > hi) hi = v; }
            return [lo, hi - lo];
        }
        function pick(list) {
            if (!list.length) return null;
            if (list.length === 1) return list[0];
            const fns = prioList.map(k => metric[k] || metric.closest);
            if (fns.length > 1 && C.priorityMode === 'ordered') {
                const tol = Math.max(0, Math.min(100, Number(C.priorityTolerance) || 0)) / 100;
                let pool = list;
                for (let i = 0; i < fns.length && pool.length > 1; i++) {
                    const [lo, range] = spread(pool, fns[i]);
                    const last = i === fns.length - 1;
                    const limit = lo + (last ? 0 : range * tol) + 1e-6;
                    pool = pool.filter(c => fns[i](c) <= limit);
                }
                if (pool.length > 1) pool.sort((a, b) => a.dCursor - b.dCursor);
                return pool[0];
            }
            const ranges = fns.map(fn => spread(list, fn));
            const tau = flickingMode ? Math.max(0, Number(C.fmChoiceNoise) || 0) / 1000 : 0;
            let noise = 0;
            if (tau > 0) {
                let w = 0;
                for (let i = 0; i < fns.length; i++) w += PRIO_W[i] || 0.5;
                noise = w * tau / Math.max(0.05, spread(list, metric.ageDistance)[1]);
            }
            let best = null;
            let bestScore = Infinity;
            for (const c of list) {
                let sc = -noise * (c.g || 0);
                for (let i = 0; i < fns.length; i++) {
                    const [lo, range] = ranges[i];
                    sc += (range > 1e-9 ? (fns[i](c) - lo) / range : 0) * (PRIO_W[i] || 0.5);
                }
                if (sc < bestScore - 1e-9 || (Math.abs(sc - bestScore) <= 1e-9 && best && c.dCursor < best.dCursor)) { best = c; bestScore = sc; }
            }
            return best;
        }
        function noticed(list) {
            const n = flickingMode ? Math.max(0, Number(C.fmNotice) || 0) : 0;
            if (!n || list.length < 2) return list;
            const seen = list.filter(c => c.age >= n || (current && c.el === current.el));
            return seen.length ? seen : list;
        }
        const planCost = (c, from) => reachCost(Object.assign({}, c, { dCursor: Math.hypot(c.x - from.x, c.y - from.y) })) - c.age / 1000;
        function pickAfter(from, list) {
            const n = Math.max(0, Number(C.fmNotice) || 0), eta = Math.min(2000, Math.max(0, Number(opts && opts.eta) || 0));
            const ready = list.filter(c => c.age + eta >= n);
            seat.x = from.mx; seat.y = from.my;
            lastLeg();
            return pick((ready.length ? ready : list).map(c => Object.assign({}, c, { dCursor: Math.hypot(c.x - from.x, c.y - from.y), g: noiseOf(c.el) })));
        }
        const inFov = restricted && !recount ? cands : cands.filter(c => c.inFOV);
        let best;
        if (areaOn) best = inFov.reduce((b, c) => (!b || c.dCursor < b.dCursor ? c : b), null);
        else if (flickingMode && opts && opts.near && !current) best = noticed(cands).reduce((b, c) => (!b || c.dCursor < b.dCursor ? c : b), null);
        else if (flickingMode && !C.onlyInFov) best = pick(noticed(cands));
        else {
            best = pick(noticed(inFov));
            if (!best && !C.onlyInFov) best = pick(noticed(cands));
        }
        if (current) {
            const eligible = areaOn ? current.inFOV : (!C.onlyInFov || current.inFOV);
            const respawned = Number.isFinite(lockBorn) && Math.abs((now - current.age) - lockBorn) > 30;
            if (eligible) {
                if (C.sticky || (flickingMode && !areaOn && !respawned)) best = current;
                else if (C.switchThreshold > 0 && best && best.el !== current.el && best.dCursor + C.switchThreshold > current.dCursor) best = current;
            }
        }
        const taken = flickingMode && opts && opts.take !== undefined && opts.take !== null ? cands.find(c => ids.get(c.el) === opts.take) : null;
        if (taken) best = taken;
        if (!best) {
            lockEl = null;
            dynRect = null;
            return { count: validCount, found: false, describe: describeAll(), pointer, ptAge: pointerAge(now), dpr: window.devicePixelRatio || 1, vw: window.innerWidth, vh: window.innerHeight };
        }
        if (lockEl !== best.el || !Number.isFinite(lockBorn) || Math.abs((now - best.age) - lockBorn) > 30) lockBorn = now - best.age;
        if (lockEl !== best.el) { noiseEpoch++; prevPos = lockPos; lockPos = [best.mx, best.my]; }
        lockEl = best.el;

        let x = best.x;
        let y = best.y;
        let dynamicPull = false;
        if (dynamicOn && best.region) {
            const g = best.region;
            const px = pointer ? pointer.x : best.x;
            const py = pointer ? pointer.y : best.y;
            const dc = Math.hypot(px - best.x, py - best.y);
            if (dc > g.radius && dc > 0) {
                x = best.x + (px - best.x) / dc * g.radius;
                y = best.y + (py - best.y) / dc * g.radius;
                dynamicPull = true;
            } else { x = px; y = py; }
            dynRect = { left: g.left, top: g.top, width: g.width, height: g.height };
        } else dynRect = null;
        const dyn = dynRect ? { x: best.x, y: best.y, r: best.region.radius } : null;
        let hit = null;
        if (C.autoClick) {
            const br = best.r;
            const inset = br.width > 3 && br.height > 3 ? 1 : 0;
            const d = pointer ? rectDist({ left: br.left + inset, top: br.top + inset, right: br.right - inset, bottom: br.bottom - inset }, pointer.x, pointer.y) : 1e9;
            let top = null;
            if (pointer && d === 0) {
                const t = deepAt(pointer.x, pointer.y);
                top = !!t && covers(best.el, t);
            }
            const seen = seenAt.get(best.el);
            hit = { d, top, box: { l: br.left, t: br.top, w: br.width, h: br.height }, age: seen === undefined ? 1e6 : Math.max(0, now - seen) };
        }
        const strafing = C.smoothMode === 'videoTrace' && C.traceCategory === 'strafeTracking';
        const walls = !strafing && C.smoothMode === 'videoTrace' && C.traceMiss > 0 &&
            Array.isArray(C.traceMissTrigger) && C.traceMissTrigger.some(k => k !== 'brake');
        noteRun(best, now);
        let ahead = null;
        if (plansAhead && !areaOn && cands.length > 1) {
            const rest = cands.filter(c => c.el !== best.el && !c.avoided && (!C.onlyInFov || c.inFOV));
            const kept = opts && opts.next !== undefined && opts.next !== null ? rest.find(c => ids.get(c.el) === opts.next) : null;
            let q = kept || pickAfter(best, rest);
            if (kept && opts.swap && rest.length > 1) {
                const better = pickAfter(best, rest);
                if (better && better.el !== kept.el && planCost(kept, best) - planCost(better, best) > SWAP_GAIN + SWAP_LAZY * (idOf(better.el) * 0.6180339887 % 1)) q = better;
            }
            if (q) ahead = { id: idOf(q.el), x: q.x, y: q.y, cx: q.mx, cy: q.my, r: Math.min(q.r.width, q.r.height) * 0.5, rate: q.rRate };
        }
        const field = walls ? { wallGaps: playfieldGaps(best, now) } : C.smoothMode === 'flicking' || strafing ? { field: flickField(best, now) } : null;
        const scores = opts && opts.score ? readScores(now, opts.score === 'search') : null, scoreAge = scores ? Math.max(0, now - scoreAt) : 0;
        return { ...field, ...(scores ? { scores, scoreAge } : null), ...(ahead ? { ahead } : null), count: validCount, found: true, x, y, traceRadius: Math.min(best.r.width, best.r.height) * 0.5, rRate: best.rRate, cx: best.mx, cy: best.my, px: best.x, py: best.y, hit, dyn, dynamicPull, id: idOf(best.el), pointer, ptAge: pointerAge(now), dpr: window.devicePixelRatio || 1, vw: window.innerWidth, vh: window.innerHeight, describe: describeAll() };
    }

    function typing(el) {
        const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
        return ['input', 'textarea', 'select'].includes(tag) || !!(el && el.isContentEditable);
    }

    const api = {
        version: () => cfgVersion,
        setConfig,
        scan: (version, opts) => {
            if (version !== undefined && version !== cfgVersion) return { needCfg: true };
            if (document.visibilityState !== 'visible') return { hidden: true };
            return scan(opts);
        },
        frame: (version, opts) => {
            if (version !== undefined && version !== cfgVersion) return { needCfg: true };
            if (document.visibilityState !== 'visible') return { hidden: true };
            const t0 = realNow();
            return new Promise(resolve => {
                let done = false, timer = 0;
                const run = () => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    let r;
                    try { r = scan(opts); } catch (e) { r = { found: false, error: String(e && e.message || e) }; }
                    if (r && typeof r === 'object') r.wait = realNow() - t0;
                    resolve(r);
                };
                timer = setTimeout(run, FRAME_WAIT_MS);
                requestAnimationFrame(run);
            });
        },
        press: version => (version !== undefined && version !== cfgVersion ? { needCfg: true } : press()),
        endPrompt: () => { try { return endPrompt(); } catch (e) { return { found: false, why: String(e && e.message || e) }; } },
        release,
        pointer: () => {
            const now = realNow();
            return { known: !!ptr, age: ptr ? pointerAge(now) : 1e9, visible: document.visibilityState === 'visible' };
        },
        focus: () => {
            const has = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
            return { focus: has, visible: document.visibilityState === 'visible', typing: has && typing(document.activeElement), ptAge: ptr ? pointerAge(realNow()) : 1e9 };
        }
    };
    globalThis.__h2d = api;
}

async function main() {
    nativeCursor = loadNativeCursor();
    if (nativeCursor && nativeCursor.noThrottle) for (const pid of boosted) nativeCursor.noThrottle(pid);
    if (nativeCursor) {
        console.log(`[Engine] Native engine (koffi) active: cursor, keys and window position from Windows${nativeCursor.hiresTimer ? ', 1 ms timer' : ''}.`);
    } else {
        startHelper();
        if (process.platform === 'win32') console.log(`[Engine] Slow mouse helper in use: ${nativeError || 'koffi is not available'}.`);
    }

    try {
        for (const name of fs.readdirSync(os.tmpdir())) {
            if (!name.startsWith('hydrogen-browser-')) continue;
            const full = pathMod.join(os.tmpdir(), name);
            try { if (Date.now() - fs.statSync(full).mtimeMs > 3600000) fs.rmSync(full, { recursive: true, force: true }); } catch (error) { }
        }
    } catch (error) { }
    const savedProfile = process.env.BRAVE_TRACKER_PROFILE || '';
    if (savedProfile) {
        try { fs.mkdirSync(savedProfile, { recursive: true }); profileDir = savedProfile; keepProfileDir = true; } catch (error) { profileDir = ''; }
        if (profileDir) console.log('Browser profile: saved (cookies and logins are kept).');
    }
    if (!profileDir) { try { profileDir = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'hydrogen-browser-')); } catch (error) { profileDir = ''; } }
    if (profileDir && !fs.existsSync(pathMod.join(profileDir, 'Default', 'Preferences'))) {
        try {
            fs.mkdirSync(pathMod.join(profileDir, 'Default'), { recursive: true });
            fs.writeFileSync(pathMod.join(profileDir, 'Default', 'Preferences'), JSON.stringify({ intl: { accept_languages: 'en-US,en', selected_languages: 'en-US,en' }, translate: { enabled: false } }));
            fs.writeFileSync(pathMod.join(profileDir, 'Local State'), JSON.stringify({ intl: { app_locale: 'en-US' } }));
        } catch (error) { }
    }
    windowsBoostSettings([bravePath, process.execPath]);
    context = await chromium.launchPersistentContext(profileDir, {
        executablePath: bravePath,
        headless: process.env.BRAVE_TRACKER_HEADLESS === '1',
        viewport: null,
        colorScheme: null,
        reducedMotion: null,
        forcedColors: null,
        contrast: null,
        env: Object.assign({}, process.env, { LANG: 'en_US.UTF-8', LANGUAGE: 'en_US', LC_ALL: 'en_US.UTF-8' }),
        args: ['--start-maximized', '--lang=en-US', '--accept-lang=en-US,en'].concat((process.env.BRAVE_TRACKER_ARGS || '').split(' ').filter(Boolean))
    });
    browser = context.browser();
    browserPid = await findBrowserPid();
    boostPid(browserPid);
    boostBrowser();
    if (BOOST) { const tick = setInterval(() => { if (running) boostBrowser(); else clearInterval(tick); }, 15000); if (tick.unref) tick.unref(); }
    if (!browserPid) console.log('[Overlay] The browser process could not be identified: the keys and the overlay need the browser window in front.');
    startOverlay();
    startKeyWatch();
    if (browser) browser.on('disconnected', () => { running = false; });
    context.on('close', () => { running = false; });

    const watchPage = page => {
        if (tabStates.has(page)) return;
        registerTab(page);
        page.on('framenavigated', frame => { pushTimescale(frame); });
    };
    context.on('page', watchPage);

    await context.addInitScript(initial => {
        if (window.__braveTimescale) return;

        const cfg = { enabled: false, speed: 1, timers: false, perfNow: false, dateNow: false, timeOrigin: false, rafTs: false, eventTs: false };
        const RealDate = Date;
        const rDateNow = RealDate.now.bind(RealDate);
        const perf = performance;
        const rPerfNow = perf.now.bind(perf);
        const rST = window.setTimeout.bind(window);
        const rSI = window.setInterval.bind(window);
        const rRAF = window.requestAnimationFrame.bind(window);
        const aP = rPerfNow();
        const aD = rDateNow();
        const realTimeOrigin = perf.timeOrigin;

        function Clock(real) {
            this.real = real;
            this.r0 = real();
            this.v0 = this.r0;
            this.k = 1;
        }
        Clock.prototype.now = function () { return this.v0 + (this.real() - this.r0) * this.k; };
        Clock.prototype.map = function (x) { return this.v0 + (x - this.r0) * this.k; };
        Clock.prototype.rate = function (k) {
            if (k === this.k) return;
            const r = this.real();
            this.v0 += (r - this.r0) * this.k;
            this.r0 = r;
            this.k = k;
        };

        const cPerf = new Clock(rPerfNow);
        const cRaf = new Clock(rPerfNow);
        const cDate = new Clock(rDateNow);
        const cEvent = new Clock(rPerfNow);
        const rateFor = flag => (cfg.enabled && flag ? cfg.speed : 1);
        const timerRate = () => rateFor(cfg.timers);

        const hooks = {
            perfNow() {
                const f = () => cPerf.now();
                try { perf.now = f; } catch (e) { Object.defineProperty(perf, 'now', { get: () => f, configurable: true }); }
            },
            timeOrigin() {
                try {
                    Object.defineProperty(perf, 'timeOrigin', {
                        configurable: true,
                        get: () => (cfg.enabled && cfg.timeOrigin ? aD - aP : realTimeOrigin)
                    });
                } catch (e) {}
            },
            dateNow() {
                const FD = function (...a) {
                    if (!new.target) return new RealDate(cDate.now()).toString();
                    return Reflect.construct(RealDate, a.length ? a : [cDate.now()], new.target);
                };
                FD.now = () => cDate.now();
                FD.parse = RealDate.parse;
                FD.UTC = RealDate.UTC;
                FD.prototype = RealDate.prototype;
                try {
                    Object.defineProperty(FD, 'name', { value: 'Date' });
                    Object.defineProperty(FD, 'length', { value: 7 });
                    Object.defineProperty(RealDate.prototype, 'constructor', { value: FD, writable: true, configurable: true });
                } catch (e) {}
                window.Date = FD;
            },
            timers() {
                window.setTimeout = (fn, t, ...a) => rST(fn, t == null ? t : t / timerRate(), ...a);
                window.setInterval = (fn, t, ...a) => rSI(fn, t == null ? t : t / timerRate(), ...a);
            },
            rafTs() {
                window.requestAnimationFrame = cb => rRAF(() => cb(cRaf.now()));
            },
            eventTs() {
                const d = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp');
                if (d && d.get) Object.defineProperty(Event.prototype, 'timeStamp', {
                    configurable: true,
                    get() { const v = d.get.call(this); return v ? cEvent.map(v) : v; }
                });
            }
        };
        const installed = {};

        function apply() {
            cPerf.rate(rateFor(cfg.perfNow));
            cRaf.rate(rateFor(cfg.rafTs));
            cDate.rate(rateFor(cfg.dateNow));
            cEvent.rate(rateFor(cfg.eventTs));
            if (!cfg.enabled) return;
            Object.keys(hooks).forEach(name => {
                if (cfg[name] && !installed[name]) {
                    installed[name] = true;
                    try { hooks[name](); } catch (e) {}
                }
            });
        }

        const api = {
            set(next) {
                if (!next) return;
                ['enabled', 'timers', 'perfNow', 'dateNow', 'timeOrigin', 'rafTs', 'eventTs'].forEach(k => {
                    if (k in next) cfg[k] = !!next[k];
                });
                if ('speed' in next) {
                    const sp = Number(next.speed);
                    if (isFinite(sp) && sp > 0) cfg.speed = Math.min(100, Math.max(0.01, sp));
                }
                apply();
            },
            get() { return Object.assign({}, cfg); }
        };
        Object.defineProperty(window, '__braveTimescale', { value: api, configurable: true });
        api.set(initial);
    }, tsCfg);

    for (const page of context.pages()) watchPage(page);
    const firstPage = context.pages()[0] || await context.newPage();
    watchPage(firstPage);
    let loadError = null;
    if (startUrl) {
        try { await firstPage.goto(startUrl, { waitUntil: 'domcontentloaded' }); } catch (error) { loadError = error; }
    }

    console.log('\nGUI Tracker ready (2D assist).');
    console.log(startUrl ? 'URL: ' + startUrl : 'Open the page you want in the browser window.');
    if (loadError) console.log(`NOTE: the URL could not be loaded (${loadError.message.split('\n')[0]}). Browse manually in the browser window.`);
    if (!cfg.aimMaster) console.log('2D assist is locked: turn on "Enable 2D assist" in the General tab.');
    console.log(`${cfg.selectKey.toUpperCase()} = select the target under the cursor (press again on it = release its family)`);
    console.log(`${cfg.toggleKey.toUpperCase()} = assist (${cfg.aimMode === 'hold' ? 'hold' : cfg.aimMode === 'always' ? 'always on after selecting' : 'toggle'}); moves the REAL Windows cursor`);
    console.log('Each tab has its own selection.');
    console.log(`2D settings: ${describe2D()}`);
    console.log(`Timescale: ${describeTimescale()}\n`);
    writeState(true);

    process.on('SIGINT', () => {
        running = false;
        console.log('\nStopping the tracker...');
    });

    const mover = moveLoop();
    const restarter = restartLoop();
    const drawer = overlayLoop();
    while (running) {
        const cycleStart = Date.now();
        pollControl();
        if (!running) break;

        for (const [pg, st] of Array.from(tabStates.entries())) {
            if (pg.isClosed()) continue;
            const ms = st.move;
            const active = isDriving(st) && cursorReady();
            if (!active && !wantsOverlay(st)) { st.acInfo = null; releaseMove(ms); continue; }
            try {
                const where = st.sel && st.sel.rec.contexts.get(st.sel.frameId);
                const tSent0 = nowMs();
                const ro = readerOpts(st.move, tSent0);
                const readNow = () => readerCall(st.sel.rec, where, `globalThis.__h2d ? globalThis.__h2d.scan(${readerCfgVersion}${ro}) : { noSig: true }`);
                let tSent = tSent0, target;
                if (!where) target = { noSig: true };
                else if (!FRAME_READS) target = await readNow();
                else {
                    const kicked = new Promise(resolve => { scanKick = resolve; });
                    const framed = readerCall(st.sel.rec, where, `globalThis.__h2d ? (globalThis.__h2d.frame ? globalThis.__h2d.frame(${readerCfgVersion}${ro}) : globalThis.__h2d.scan(${readerCfgVersion}${ro})) : { noSig: true }`, true);
                    framed.catch(() => {});
                    target = await Promise.race([framed, kicked]);
                    scanKick = null;
                    if (target === SCAN_KICKED) {
                        tSent = nowMs();
                        const rk = readerOpts(st.move, tSent);
                        target = await readerCall(st.sel.rec, where, `globalThis.__h2d ? globalThis.__h2d.scan(${readerCfgVersion}${rk}) : { noSig: true }`);
                    }
                }
                const tEnd = nowMs();
                const waited = target && Number.isFinite(target.wait) ? Math.max(0, Math.min(tEnd - tSent, target.wait)) : 0;
                const tStart = tSent + waited;
                const tRead = waited ? Math.min(tEnd, tStart + 0.25) : (tStart + tEnd) / 2;
                if (target && target.needCfg) { pushReaderConfig(st.sel.rec, where); releaseMove(ms); continue; }
                if (target.hidden) { releaseMove(ms); continue; }
                st.errors = 0;
                if (target.dpr) st.dpr = target.dpr;
                if (active && where && !target.noSig) scanMeter.record(tStart, tEnd);
                st.acPrevScan = st.acScanAt;
                st.acScanAt = tRead;
                trackVelocity(st, target, tRead);
                st.last = target; st.lastAt = tRead;
                if (target.pointer && st.sel) calibrate(st.sel, target, tRead);

                if (target.noSig) {
                    st.sel = null;
                    st.hasSelection = false;
                    st.enabled = false;
                    st.describe = '';
                    releaseMove(ms);
                    console.log(`\n[Tab ${st.id}] The selection was lost (the page reloaded). Press ${cfg.selectKey.toUpperCase()} to select again.`);
                    writeState(true);
                    continue;
                }
                if (target.describe !== undefined && target.describe !== st.describe) { st.describe = target.describe; writeState(); }
                if (target.count !== st.lastCount && (cfg.smoothMode !== 'flicking' || nowMs() - (st.countAt || 0) > 5000)) {
                    st.lastCount = target.count;
                    st.countAt = nowMs();
                    console.log(`\n[Tab ${st.id}] Valid targets: ${target.count}`);
                }
                if (!target.found || !active) {
                    st.acInfo = null;
                    releaseMove(ms);
                    continue;
                }
                if (st.restart) st.restart.since = 0;
                if (cfg.smoothMode === 'flicking') { if (Array.isArray(target.scores)) { ms.flickScores = target.scores; ms.flickScoreAt = tRead - (Number(target.scoreAge) || 0); } else ms.flickScores = null; }

                if (!target.pointer) {
                    const now = Date.now();
                    if (now - st.lastNudge > 400) { st.lastNudge = now; moveCursorBy(1, 0); }
                    releaseMove(ms);
                    continue;
                }

                if (ms.spent && target.id === ms.spent.id && target.id !== ms.current && tEnd < ms.spent.until) continue;
                if (target.id !== ms.current) {
                    VideoTrace.reset(ms); StrafeModel.reset(ms);
                    if (cfg.smoothMode !== 'flicking') FlickModel.reset(ms);
                    ms.current = target.id;
                    ms.acquiredAt = tEnd;
                }
                buildSnapshot(ms, target, tRead, tRead, acOrigin(st, tRead));
                keepAhead(ms, target, tRead);
                acScan(st, ms, target, tRead);
            } catch (error) {
                if (running && !pg.isClosed()) {
                    st.errors = (st.errors || 0) + 1;
                    console.log(`\n[Tab ${st.id}] Tracking error (${st.errors}/5):`, error.message.split('\n')[0]);
                    if (st.errors >= 5) {
                        st.enabled = false;
                        st.held = false;
                        console.log(`[Tab ${st.id}] Assist turned off after repeated errors.`);
                    }
                }
            }
        }
        writeState();
        await sleep(Math.max(0, SCAN_INTERVAL_MS - (Date.now() - cycleStart)));
    }

    await mover;
    await restarter;
    await drawer;
    stopHelper();
    await context.close().catch(() => {});
    removeProfile();
}

let profileDir = '';
let keepProfileDir = false;
function removeProfile() {
    if (!profileDir || keepProfileDir) return;
    for (let i = 0; i < 5; i++) {
        try { fs.rmSync(profileDir, { recursive: true, force: true }); profileDir = ''; return; } catch (error) { }
    }
}

main().then(() => process.exit(0)).catch(async error => {
    console.error('Could not start the tracker:', error.message);
    stopHelper();
    if (context) await context.close().catch(() => {});
    removeProfile();
    process.exit(1);
});