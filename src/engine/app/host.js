'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
if (process.platform === 'win32') { try { os.setPriority(process.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch (error) { } }
const DEFS = require('./defs.js');

const IS_WIN = process.platform === 'win32';
const DIR = process.env.HYDROGEN_DIR || path.resolve(__dirname, '..', '..');
const TRACKER_JS = process.env.HYDROGEN_TRACKER || path.join(__dirname, 'tracker.js');
const F = {
    settings: path.join(DIR, 'settings.json'),
    state: path.join(DIR, 'state.json'),
    stop: path.join(DIR, 'stop.flag'),
    release: path.join(DIR, 'release.flag'),
    collected: path.join(DIR, 'collected'),
    configs: path.join(DIR, 'configs'),
    prefs: path.join(DIR, 'configs', '_prefs.json'),
    profile: path.join(DIR, 'browser-profile'),
    log: path.join(DIR, 'engine.log')
};
for (const d of [DIR, F.configs]) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) { } }

let logFd = null;
let logSize = 0;
function log(text) {
    if (!text) return;
    try {
        if (logFd === null || logSize > 2000000) { if (logFd !== null) fs.closeSync(logFd); logFd = fs.openSync(F.log, 'w'); logSize = 0; }
        const line = String(text).replace(/\r\n/g, '\n');
        fs.writeSync(logFd, line);
        logSize += line.length;
    } catch (e) { }
}
process.on('unhandledRejection', reason => log('[Warning] ' + (reason && reason.message ? reason.message : String(reason)) + '\n'));
process.on('uncaughtException', error => { log('[Error] ' + (error && error.stack || error) + '\n'); });

function send(message) { try { process.stdout.write(JSON.stringify(message) + '\n'); } catch (e) { } }
function note(text, bad) { send({ t: 'note', text, bad: !!bad }); }
process.stdout.on('error', () => shutdown(0));

function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { } }
function writeFileAtomic(file, text) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, text, 'utf8');
    for (let i = 0; i < 4; i++) {
        try { fs.renameSync(tmp, file); return; } catch (e) { sleepSync(15); }
    }
    fs.writeFileSync(file, text, 'utf8');
    try { fs.unlinkSync(tmp); } catch (e) { }
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch (e) { return null; } }
function exists(p) { try { return !!p && fs.existsSync(p); } catch (e) { return false; } }

let values = DEFS.defaults();
const machine = { browserPath: '', startUrl: '', keepProfile: false, autoStart: false, boost: true };

function loadSettings() {
    const raw = readJson(F.settings) || {};
    values = DEFS.normalize(DEFS.migrate(raw), DEFS.defaults());
    if (typeof raw.browserPath === 'string') machine.browserPath = raw.browserPath;
    if (typeof raw.startUrl === 'string') machine.startUrl = raw.startUrl;
    for (const k of ['keepProfile', 'autoStart', 'boost']) if (typeof raw[k] === 'boolean') machine[k] = raw[k];
}

const OLD_KEYS = ['appearanceFontSize', 'maxDistance', 'aimOffsetX', 'aimOffsetY', 'cursorOffsetX', 'cursorOffsetY',
    'ignoreFading', 'fadeThreshold', 'ignoreStale', 'staleTime', 'flickMaxStep', 'flickDeadzone', 'flickJitter', 'flickRoundOutput',
    'maxStep', 'deadzone', 'jitter', 'roundOutput', 'outputVisible', 'outputHeight',
    'hitboxAimPoint', 'flickFinishRadius', 'flickMaxTime', 'flickBlendTime', 'flickTransitionDistance',
    'url', 'priority', 'randomTargetPoint', 'flickMinDistance', 'flickHandoffDistance'];
function saveSettingsNow() {
    const doc = readJson(F.settings) || {};
    Object.assign(doc, values, machine);
    doc.uiVersion = DEFS.UI_VERSION;
    for (const old of OLD_KEYS) delete doc[old];
    try { writeFileAtomic(F.settings, JSON.stringify(doc, null, 2)); return true; } catch (e) { log('Could not save the settings: ' + e.message + '\n'); return false; }
}

let liveTimer = null;
let liveAt = 0;
function pushLive() {
    if (liveTimer) return;
    liveTimer = setTimeout(() => { liveTimer = null; liveAt = Date.now(); notifyTracker({ type: 'cfg', data: Object.assign({}, values) }); }, Math.max(0, 8 - (Date.now() - liveAt)));
}
let saveTimer = null;
function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; saveSettingsNow(); notifyTracker({ type: 'poll' }); }, 120);
}

const SHORT = {
    release: 'release targets', collectSelections: 'save selections', hitboxSelection: 'advanced selection', hitboxMulti: 'several families', hitboxArea: 'cursor area',
    hitboxIgnoreBackdrops: 'ignore backdrops', autoClickInterval: 'min. interval', autoClickMaxCps: 'max. clicks / s', autoClickRepeat: 'repeat on target', autoClickJitter: 'random delay', autoRestart: 'auto restart',
    autoRestartDelay: 'wait after the run', autoRestartClicks: 'clicks to start', autoRestartRuns: 'runs (0 no limit)', onlyInFov: 'only inside the fov', fovThickness: 'outline', fovTransparency: 'transparency',
    fovFillTransparency: 'fill transparency', priorityAgeRate: 'age rate', fmNotice: 'new target notice', sticky: 'keep the target', dynamicTargetPoint: 'dynamic point', dynamicAreaPercent: 'limit radius', dynamicHold: 'limit hold',
    dynamicAreaVisible: 'show the limit', dynamicOutsideEnabled: 'other tracking outside', dynamicOutsideNone: 'no tracking outside', adjustFlickEnabled: 'adjustment flick', adjustFlickRadius: 'flick radius',
    adjustAreaVisible: 'show the flick radius', factor: 'factor per 16 ms', adjustFactor: 'factor per 16 ms', flickFactor: 'factor per 16 ms', fmByScore: 'by score', fmAutoClick: 'auto click', fmClickDelay: 'click wait', fmClickFast: 'wait, fast entry',
    fmPress: 'button hold', fmRetryWait: 'retry wait', fmMissLeave: 'leave after a miss', fmMissShrink: 'radius after a miss', fmHover: 'hover', fmClickLead: 'lag correction', fmClickDeep: 'click inside', fmReplaySpeed: 'flick speed', fmPerPx: 'time per distance', fmBase: 'base time',
    fmScatterBase: 'endpoint scatter', fmAlong: 'scatter along', fmSide: 'scatter aside', fmCorrBase: 'correction time', fmDrift: 'hand drift', fmMaxAccel: 'max. acceleration', fmDriftSize: 'full drift radius', fmPeak: 'speed peak',
    fmSizeTrend: 'follow size', fmStartIdle: 'after no targets', fmStartReaction: 'first reaction', fmStartGain: 'initial gain', sfGuess: 'reversals guessed', sfReturnTime: 'return time', sfReturnJitter: 'return variation', sfReturnOver: 'return overshoot',
    sfReturnScatter: 'return scatter', sfGuessDelay: 'guess delay', sfSpeedNoise: 'speed error', sfCorrInterval: 'correction every', sfCorrTime: 'correction time', sfCorrGain: 'correction gain', sfWallRead: 'walls read', sfWallTurn: 'wall turn time', sfReactionJitter: 'reaction change',
    traceFlickSpeed: 'flick speed', traceFlickReact: 'flick reaction', traceFlickSpread: 'flick spread', traceFlickLand: 'flick landing', smoothnessEnabled: 'smoothness per axis', flickEnabled: 'own flick speed', flickOnSwitch: 'flick on switch',
    tsTimers: 'timers', tsPerfNow: 'performance.now', tsDateNow: 'Date.now', tsTimeOrigin: 'timeOrigin', tsRafTs: 'animation frames', tsEventTs: 'event.timeStamp', timeEnabled: 'timescale', priorityTolerance: 'tie tolerance',
    fmScoreTarget: 'score goal', mdScore: 'score goal', sfScore: 'score goal', fmScoreSpread: 'score spread', fmScoreForce: 'goal strength', smoothMode: 'mode', selectAimPoint: 'aim at', autoClick: 'auto click', autoClickKey: 'pause key', autoClickHold: 'button hold',
    showMarker: 'target marker', speed: 'speed', pixelsPerSecond: 'pixels / s', adjustSpeed: 'speed', adjustPixelsPerSecond: 'pixels / s', flickSpeed: 'speed', flickPixelsPerSecond: 'pixels / s', outsideSpeedScale: 'speed', outsideFactorScale: 'factor', outsidePpsScale: 'pixels / s',
    adjustSmoothMode: 'mode', flickSmoothMode: 'mode', outsideSmoothMode: 'mode', tracePreset: 'recording', minSize: 'min. size', maxSize: 'max. size', fmStill: 'pause after a kill'
};
const CHOICE_TEXT = { flicking: 'ai flicking', videoTrace: 'ai tracking', exactAiming: 'exact aiming', closest: 'closest to the cursor', center: 'centre', hit: 'hit point' };
const TOP = new Set(['aimMaster', 'aimMode', 'toggleKey', 'selectKey', 'showFov', 'fovColor', 'selectionInfo', 'release']);
const PLAN = [
    ['aiming', true, [['smoothing', 'Tracking']]],
    ['auto click', false, [['general', 'Auto click'], ['general', 'Auto restart', 'auto restart']]],
    ['targets', false, [['targets', 'Selection priority'], ['targets', 'Stability'], ['targets', 'Target validation'], ['general', 'Target selection']]],
    ['fov', false, [['general', 'FOV']]],
    ['extra movement', false, [['smoothing', 'Flick', 'flick'], ['smoothing', 'Dynamic point', 'dynamic point'], ['smoothing', 'Minimum adjustment flick', 'adjustment flick']]],
    ['timescale', false, [['time', 'Timescale'], ['time', 'What is scaled', 'what is scaled']]]
];
const items = [];
function nodeName(def, forced) {
    if (forced) return forced;
    const raw = def.sub || '';
    if (def.missSetting) return 'misses';
    if (def.group) return 'advanced selection';
    if (!raw || raw === 'Trained AI Flicking' || raw === 'Trained AI Tracking' || def.section === 'FOV' || def.section === 'Auto click' || raw === 'Target marker') return '';
    return raw.replace(/^Trained AI Flicking: /, '').replace(/^Strafe Tracking: /, '').replace('auto click (video timing)', 'click timing').toLowerCase();
}
function plain(text) { return String(text || '').replace(/^Enable /, '').toLowerCase(); }
function describe(def) {
    const o = { i: items.length, y: def.type, n: SHORT[def.key || def.action] || plain(def.label), h: def.desc || '' };
    if (def.key) o.k = def.key;
    if (def.type === 'num') Object.assign(o, { a: def.min, b: def.max, d: def.dec, u: (def.unit || '').trim(), l: def.log ? 1 : 0 });
    if (def.choices) o.c = def.choices.map(c => [c[0], def.type !== 'order' && CHOICE_TEXT[c[0]] || String(c[1]).toLowerCase(), c[2] || '']);
    if (def.exclusive) o.x = def.exclusive;
    items.push(def);
    return o;
}
function layout() {
    const out = [];
    for (const [name, open, parts] of PLAN) {
        const header = { n: name, o: open ? 1 : 0, g: [] };
        const nodes = new Map();
        for (const [page, section, forced] of parts) {
            for (const def of DEFS.DEFS) {
                if (def.page !== page || def.section !== section || def.hidden || def.type === 'fixed' || def.type === 'info' || TOP.has(def.key || def.action || def.id)) continue;
                const node = nodeName(def, forced);
                if (!nodes.has(node)) { const g = { n: node, i: [] }; nodes.set(node, g); header.g.push(g); }
                nodes.get(node).i.push(describe(def));
            }
        }
        header.g.sort((a, b) => (a.n ? 1 : 0) - (b.n ? 1 : 0));
        out.push(header);
    }
    return out;
}
function shown(def) {
    const v = values;
    if (def.page !== 'smoothing') return true;
    const traced = v.smoothMode === 'videoTrace', flicking = v.smoothMode === 'flicking', strafing = traced && v.traceCategory === 'strafeTracking';
    if (def.traceOnly && !traced) return false;
    if (def.strafeOnly && !strafing) return false;
    if (def.traceOnly && strafing && !def.strafeOnly && !def.strafeAlso) return false;
    if (strafing && ['smoothnessEnabled', 'smoothnessX', 'smoothnessY', 'strength'].includes(def.key)) return false;
    if (def.flickOnly && !flicking) return false;
    if ((traced || flicking) && ['speed', 'factor', 'pixelsPerSecond'].includes(def.key)) return false;
    if (def.section === 'Tracking' && !traced && !flicking && ['speed', 'factor', 'pixelsPerSecond'].includes(def.key) && def.enable && !def.enable(v)) return false;
    return true;
}
let lastState = '';
let lastChoices = '';
let sentValues = {};
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
function refresh() {
    const diff = {};
    let any = false;
    for (const k of Object.keys(values)) if (!same(values[k], sentValues[k])) { diff[k] = values[k]; any = true; }
    if (any) { sentValues = JSON.parse(JSON.stringify(values)); send({ t: 'vals', v: diff }); }
    const state = items.map(def => !shown(def) ? '0' : def.enable && !def.enable(values) ? '1' : '2').join('');
    if (state !== lastState) { lastState = state; send({ t: 'st', s: state }); }
    const dynamic = [];
    items.forEach((def, i) => { if (def.choicesFor) dynamic.push([i, def.choicesFor(values).map(c => [c[0], CHOICE_TEXT[c[0]] || String(c[1]).toLowerCase(), ''])]); });
    const json = JSON.stringify(dynamic);
    if (json !== lastChoices) { lastChoices = json; for (const [i, c] of dynamic) send({ t: 'choices', i, c }); }
}

function setValue(key, value) {
    const def = DEFS.BY_KEY[key];
    if (!def) return;
    const v = DEFS.coerce(def, value);
    if (v === undefined) return;
    values[key] = v;
    values = DEFS.normalize(values, values);
    if (key === 'mdScore' || key === 'sfScore') applySkill();
    if (key === 'fmScoreTarget' || key === 'fmSoft' || key === 'fmByScore') for (const [k, x] of Object.entries(DEFS.scoreValues(values))) if (!same(values[k], x)) setValue(k, x);
}
function applySkill() { for (const [k, x] of Object.entries(DEFS.skillValues(values, values.aimSkill))) setValue(k, x); }
function applyPreset(id, table) {
    const p = (table || DEFS.TRACE_PRESETS || {})[id];
    if (!p) return;
    for (const [k, x] of Object.entries(p.values)) setValue(k, Array.isArray(x) ? x.slice() : x);
    if (p.category) applySkill();
    if (Object.keys(p.values).length) note('loaded the measured values of ' + p.label.toLowerCase());
}
function userSet(key, value) {
    if (key === 'traceCategory') {
        const list = Object.keys(DEFS.TRACE_PRESETS).filter(k => DEFS.TRACE_PRESETS[k].category === value);
        if (list.length && (DEFS.TRACE_PRESETS[values.tracePreset] || {}).category !== value) { setValue('tracePreset', list[0]); setValue('traceCategory', value); applyPreset(list[0]); }
    } else {
        setValue(key, value);
        if (key === 'tracePreset') applyPreset(value);
        else if (key === 'fmScenario') applyPreset(value, DEFS.FLICK_SCENARIOS);
        else if (key === 'smoothMode' && value === 'flicking' && values.fmScenario !== 'custom') applyPreset(values.fmScenario || 'exactAiming', DEFS.FLICK_SCENARIOS);
        else if (key === 'smoothMode' && value === 'videoTrace') applySkill();
    }
    refresh();
    pushLive();
    scheduleSave();
}

const run = { child: null, mode: 'stopped', stopTimer: null, sel: null };
function notifyTracker(msg) { if (run.child && run.child.connected) { try { run.child.send(msg); } catch (e) { } } }
function setMode(mode) { run.mode = mode; send({ t: 'run', mode }); }
function killTree(pid) {
    if (!pid) return;
    if (IS_WIN) { try { execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch (e) { } }
    else { try { process.kill(pid, 'SIGKILL'); } catch (e) { } }
}
function startTracker() {
    if (run.child) return { ok: false, error: 'it is already running' };
    if (values.selectKey === values.toggleKey) return { ok: false, error: 'the select key and the assist key cannot be the same' };
    if (!exists(machine.browserPath)) { const found = detectBrowsers()[0]; if (found) { machine.browserPath = found.path; sendMachine(); } }
    if (!exists(machine.browserPath)) return { ok: false, error: 'no browser was found: choose one in settings' };
    saveSettingsNow();
    for (const f of [F.stop, F.state, F.release]) { try { fs.unlinkSync(f); } catch (e) { } }
    const env = Object.assign({}, process.env, {
        BRAVE_TRACKER_BRAVE: machine.browserPath, BRAVE_TRACKER_EXE: process.env.HYDROGEN_EXE || '', BRAVE_TRACKER_COLLECT: F.collected, BRAVE_TRACKER_SETTINGS: F.settings,
        BRAVE_TRACKER_STOPFLAG: F.stop, BRAVE_TRACKER_SELECT_KEY: values.selectKey, BRAVE_TRACKER_TOGGLE_KEY: values.toggleKey, BRAVE_TRACKER_STATE: F.state, BRAVE_TRACKER_RELEASE: F.release,
        BRAVE_TRACKER_URL: machine.startUrl || '', BRAVE_TRACKER_PROFILE: machine.keepProfile ? F.profile : '', BRAVE_TRACKER_BOOST: machine.boost ? '1' : '0'
    });
    let child;
    try { child = spawn(process.execPath, [TRACKER_JS], { cwd: DIR, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true }); }
    catch (e) { return { ok: false, error: 'the engine could not start: ' + e.message }; }
    run.child = child;
    run.sel = null;
    let tail = '';
    for (const stream of [child.stdout, child.stderr]) { stream.setEncoding('utf8'); stream.on('data', chunk => { log(chunk); tail = (tail + chunk).slice(-1500); }); }
    child.on('error', e => note('the engine could not start: ' + e.message, true));
    child.on('message', msg => { if (run.child === child && msg && msg.type === 'state' && msg.data) { run.sel = msg.data; sendInfo(); } });
    child.on('exit', code => {
        if (run.child !== child) return;
        run.child = null;
        if (run.stopTimer) { clearTimeout(run.stopTimer); run.stopTimer = null; }
        try { fs.unlinkSync(F.stop); } catch (e) { }
        run.sel = null;
        if (code && run.mode !== 'stopping') {
            const why = tail.split('\n').map(l => l.trim()).filter(Boolean).filter(l => !/^at /.test(l)).pop() || '';
            note('the browser part stopped with an error' + (why ? ': ' + why.slice(0, 180) : ''), true);
        }
        setMode('stopped');
        sendInfo();
    });
    setMode('running');
    sendInfo();
    return { ok: true };
}
function stopTracker() {
    const child = run.child;
    if (!child) return { ok: true };
    try { fs.writeFileSync(F.stop, ''); } catch (e) { }
    notifyTracker({ type: 'stop' });
    setMode('stopping');
    if (run.stopTimer) clearTimeout(run.stopTimer);
    run.stopTimer = setTimeout(() => { if (run.child === child) killTree(child.pid); }, 6000);
    return { ok: true };
}
function stopTrackerAndWait(ms) {
    return new Promise(resolve => {
        if (!run.child) return resolve();
        const child = run.child, t0 = Date.now();
        stopTracker();
        const timer = setInterval(() => {
            if (!run.child || Date.now() - t0 > ms) { clearInterval(timer); if (run.child === child) killTree(child.pid); resolve(); }
        }, 60);
    });
}

function detectBrowsers() {
    const pf = process.env.ProgramFiles || 'C:\\Program Files', pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', local = process.env.LOCALAPPDATA || '';
    const at = (...p) => path.join(...p);
    const list = [
        ['brave', [pf, pf86, local].map(r => at(r, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'))],
        ['chrome', [pf, pf86, local].map(r => at(r, 'Google', 'Chrome', 'Application', 'chrome.exe'))],
        ['edge', [pf86, pf].map(r => at(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))],
        ['vivaldi', [local, pf].map(r => at(r, 'Vivaldi', 'Application', 'vivaldi.exe'))],
        ['opera', [at(local, 'Programs', 'Opera', 'opera.exe'), at(pf, 'Opera', 'opera.exe')]],
        ['chromium', [at(local, 'Chromium', 'Application', 'chrome.exe')]]
    ];
    const out = [];
    for (const [name, paths] of list) { const p = paths.find(exists); if (p) out.push({ name, path: p }); }
    return out;
}
const SUPPORTED = ['chrome.exe', 'msedge.exe', 'brave.exe', 'opera.exe', 'vivaldi.exe', 'chromium.exe'];
function sendMachine() { send({ t: 'machine', m: machine, browsers: detectBrowsers(), saved: exists(F.profile) }); }

function sendInfo() {
    const lines = [], add = (kind, text) => lines.push([kind, text]);
    const sel = run.sel;
    if (run.mode === 'stopped') add('dim', 'stopped: press start to open the browser');
    else if (!sel) add('dim', run.mode === 'stopping' ? 'closing the browser...' : 'opening the browser...');
    else {
        if (!sel.master) add('warn', 'turn on aim assist to select targets');
        if (sel.hint) add('warn', sel.hint);
        const tabs = sel.tabs || [];
        for (const t of tabs) add(t.active ? 'good' : 'dim', (tabs.length > 1 ? t.label.replace(/^Tab \d+ - /, '') + ': ' : '') + String(t.selection).toLowerCase());
        if (!tabs.length) add('dim', 'no tab open yet');
        const auto = sel.auto || {}, eng = sel.engine;
        if (auto.restart) add('good', `auto restart: ${auto.restart.runs || 0}${auto.restart.max ? ' of ' + auto.restart.max : ''} runs`);
        if (auto.pace) add('dim', auto.pace.off ? 'score: waiting for the next game' : `goal ${auto.pace.goal}${auto.pace.have !== null ? ', now ' + auto.pace.have : ''}, pace ${auto.pace.speed}%`);
        if (auto.trail) add('dim', `delay ${auto.trail.seen} ms, wanted ${auto.trail.want} ms`);
        if (auto.enabled) add(auto.paused ? 'warn' : 'good', auto.paused ? `auto click paused (${auto.key})` : `auto click: ${auto.clicks || 0} clicks`);
        if (eng && eng.move) add('dim', `moves every ${eng.move.median.toFixed(1)} ms${eng.scan ? ', targets every ' + eng.scan.median.toFixed(1) + ' ms' : ''}`);
        if (eng && !eng.native) add('warn', 'slow mouse helper in use' + (eng.error ? ': ' + eng.error : ''));
    }
    send({ t: 'info', l: lines, p: sel && sel.browser || 0 });
}

const CATS = DEFS.CATEGORIES.map(c => c[0]).filter(c => ['general', 'targets', 'smoothing', 'time'].includes(c));
let prefs = { startup: '', confirmDelete: true, confirmOverwrite: true, autoBackup: true, cats: DEFS.CATEGORIES.map(c => c[0]) };
function readPrefs() {
    const p = readJson(F.prefs);
    if (p) for (const k of Object.keys(prefs)) if (typeof p[k] === typeof prefs[k]) prefs[k] = p[k];
}
function savePrefs() { try { writeFileAtomic(F.prefs, JSON.stringify(prefs, null, 2)); } catch (e) { } }
function safeConfigName(name) {
    const n = String(name || '').trim();
    if (!n || n.length > 60 || /[\\/:*?"<>|\x00-\x1f]/.test(n) || n.startsWith('_') || n.endsWith('.') || /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\..*)?$/i.test(n)) return null;
    return n;
}
function configFile(name) { return path.join(F.configs, name + '.json'); }
function listConfigs() {
    try { return fs.readdirSync(F.configs).filter(f => f.toLowerCase().endsWith('.json') && !f.startsWith('_')).map(f => f.slice(0, -5)).sort((a, b) => a.localeCompare(b)); } catch (e) { return []; }
}
function findConfigName(name) { const l = String(name || '').toLowerCase(); return listConfigs().find(n => n.toLowerCase() === l) || ''; }
function sendConfigs() { send({ t: 'configs', names: listConfigs(), startup: prefs.startup }); }
function stampNow() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }
function saveConfig(name) {
    const old = readJson(configFile(name)), stamp = stampNow(), data = Object.assign({}, old && old.data);
    for (const cat of CATS) { data[cat] = {}; for (const def of DEFS.settingDefs()) if (def.cat === cat) data[cat][def.key] = values[def.key]; }
    writeFileAtomic(configFile(name), JSON.stringify({ format: 1, uiVersion: DEFS.UI_VERSION, name, notes: old && old.notes || '', created: old && old.created || stamp, modified: stamp, categories: Object.keys(data), data }, null, 2));
}
function loadConfig(name, silent) {
    const doc = readJson(configFile(name)), data = doc && doc.data;
    if (!data) return { ok: false, error: `the config '${name}' could not be read` };
    if (!silent && prefs.autoBackup && name.toLowerCase() !== 'auto-backup') { try { saveConfig('auto-backup'); } catch (e) { } }
    for (const cat of CATS) {
        if (!data[cat] && !(cat === 'general' && data.fov)) continue;
        const merged = Object.assign({}, cat === 'general' ? data.fov || {} : {}, data[cat]), legacy = {};
        for (const def of DEFS.settingDefs()) {
            const lc = def.legacyCat;
            if (lc && data[lc] && !legacy[lc]) legacy[lc] = DEFS.migrate(Object.assign({}, lc === 'general' ? data.fov || {} : {}, data[lc]));
            if (def.cat === cat && merged[def.key] === undefined && lc && legacy[lc] && legacy[lc][def.key] !== undefined) merged[def.key] = legacy[lc][def.key];
        }
        const part = DEFS.migrate(merged);
        for (const def of DEFS.settingDefs()) {
            if (def.cat !== cat || part[def.key] === undefined) continue;
            const v = DEFS.coerce(def, part[def.key]);
            if (v !== undefined) values[def.key] = v;
        }
    }
    values = DEFS.normalize(values, values);
    saveSettingsNow();
    pushLive();
    notifyTracker({ type: 'poll' });
    refresh();
    return { ok: true };
}

function action(name, a) {
    switch (name) {
        case 'start': return startTracker();
        case 'stop': return stopTracker();
        case 'release': {
            if (run.child) { try { fs.writeFileSync(F.release, ''); } catch (e) { return { ok: false, error: e.message }; } notifyTracker({ type: 'poll' }); }
            return { ok: true };
        }
        case 'reset': values = DEFS.defaults(); saveSettingsNow(); pushLive(); notifyTracker({ type: 'poll' }); refresh(); return { ok: true, note: 'settings reset' };
        case 'browser': {
            const p = String(a.path || '').trim().replace(/^"(.*)"$/, '$1');
            if (!exists(p) || !fs.statSync(p).isFile()) return { ok: false, error: 'that file does not exist' };
            if (!SUPPORTED.includes(path.basename(p).toLowerCase())) return { ok: false, error: 'choose the .exe of brave, chrome, edge, opera, vivaldi or chromium' };
            machine.browserPath = p; saveSettingsNow(); sendMachine();
            return { ok: true, note: run.child ? 'the new browser is used the next time you press start' : '' };
        }
        case 'options': {
            if (typeof a.startUrl === 'string') {
                let u = a.startUrl.trim();
                if (u && !/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
                if (u) { try { new URL(u); } catch (e) { return { ok: false, error: 'that is not a valid address' }; } }
                machine.startUrl = u;
            }
            for (const k of ['keepProfile', 'autoStart', 'boost']) if (typeof a[k] === 'boolean') machine[k] = a[k];
            saveSettingsNow(); sendMachine();
            return { ok: true, note: run.child ? 'saved: it applies the next time you press start' : '' };
        }
        case 'forget': {
            if (run.child) return { ok: false, error: 'press stop first: the browser is using them' };
            try { fs.rmSync(F.profile, { recursive: true, force: true }); } catch (e) { return { ok: false, error: 'they could not be deleted: ' + e.message }; }
            sendMachine();
            return { ok: true, note: 'cookies and logins deleted' };
        }
        case 'config.list': sendConfigs(); return { ok: true };
        case 'config.save': {
            const n = safeConfigName(a.name);
            if (!n) return { ok: false, error: 'type a name without \\ / : * ? " < > |' };
            try { saveConfig(findConfigName(n) || n); } catch (e) { return { ok: false, error: e.message }; }
            sendConfigs();
            return { ok: true, note: `config '${n}' saved` };
        }
        case 'config.load': {
            const n = findConfigName(a.name);
            const r = n ? loadConfig(n, false) : { ok: false, error: 'choose a config' };
            sendConfigs();
            return r.ok ? { ok: true, note: `config '${n}' loaded` } : r;
        }
        case 'config.delete': {
            const n = findConfigName(a.name);
            if (!n) return { ok: false, error: 'choose a config' };
            try { fs.unlinkSync(configFile(n)); } catch (e) { return { ok: false, error: e.message }; }
            if (prefs.startup.toLowerCase() === n.toLowerCase()) { prefs.startup = ''; savePrefs(); }
            sendConfigs();
            return { ok: true, note: `config '${n}' deleted` };
        }
        case 'config.startup': {
            const n = findConfigName(a.name);
            prefs.startup = a.on && n ? n : ''; savePrefs(); sendConfigs();
            return { ok: true };
        }
        case 'config.folder': if (IS_WIN) { try { spawn('explorer.exe', [F.configs], { detached: true, stdio: 'ignore' }).unref(); } catch (e) { } } return { ok: true };
        default: return { ok: false, error: 'unknown action: ' + name };
    }
}

let closing = false;
async function shutdown(code) {
    if (closing) return;
    closing = true;
    try { await stopTrackerAndWait(6500); } catch (e) { }
    saveSettingsNow();
    send({ t: 'bye' });
    setTimeout(() => process.exit(code), 30);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => shutdown(0)); } catch (e) { } }

let pending = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
    pending += chunk;
    for (let at = pending.indexOf('\n'); at >= 0; at = pending.indexOf('\n')) {
        const line = pending.slice(0, at).trim();
        pending = pending.slice(at + 1);
        if (!line) continue;
        let m;
        try { m = JSON.parse(line); } catch (e) { continue; }
        try {
            if (m.t === 'set') userSet(String(m.k), m.v);
            else if (m.t === 'act') { const r = action(String(m.a), m); if (!r.ok) note(r.error || 'it did not work', true); else if (r.note) note(r.note); }
            else if (m.t === 'quit') shutdown(0);
        } catch (e) { log('[Error] ' + e.stack + '\n'); note(e.message, true); }
    }
});
process.stdin.on('end', () => shutdown(0));
process.stdin.on('error', () => shutdown(0));

loadSettings();
readPrefs();
if (prefs.startup) { const n = findConfigName(prefs.startup); if (n) loadConfig(n, true); else { prefs.startup = ''; savePrefs(); } }
if (!exists(machine.browserPath)) { const found = detectBrowsers()[0]; machine.browserPath = found ? found.path : ''; }
saveSettingsNow();
send({ t: 'ui', h: layout() });
sentValues = {};
refresh();
sendMachine();
sendConfigs();
setMode('stopped');
sendInfo();
send({ t: 'ready' });
if (machine.autoStart && process.env.HYDROGEN_NO_AUTOSTART !== '1') setTimeout(() => { const r = startTracker(); if (!r.ok) note(r.error, true); }, 400);
