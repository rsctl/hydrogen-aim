(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.HydrogenDefs = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const UI_VERSION = 5;

    const MODE_CHOICES = [['exponential', 'Exponential'], ['factor', 'Factor'], ['constant', 'Constant'], ['instant', 'Instant']];

    const PAGES = [
        { id: 'general', label: 'General' },
        { id: 'targets', label: 'Targets' },
        { id: 'smoothing', label: 'Smoothing' },
        { id: 'time', label: 'Timescale' }
    ];

    const CATEGORIES = [
        ['general', 'General (incl. FOV)'],
        ['targets', 'Targets'],
        ['smoothing', 'Smoothing (incl. dynamic point)'],
        ['time', 'Timescale'],
        ['appearance', 'Appearance'],
        ['window', 'Window']
    ];
    const LEGACY_CATEGORY = { fov: 'general' };

    const PRIORITY_CHOICES = [['closest', 'Closest to cursor'], ['smallest', 'Smallest'], ['largest', 'Largest'], ['center', 'Closest to screen center'], ['oldest', 'Oldest (time on screen)'], ['ageDistance', 'Oldest minus distance']];
    const PRIORITY_WEIGHTS = [1, 0.8, 0.65, 0.5];

    const DEFS = [];
    const BY_KEY = {};
    function d(page, def) {
        const o = Object.assign({ page, cat: page, desc: '', enable: null }, def);
        if (o.type === 'num' && o.dec === undefined) o.dec = 0;
        if (o.type === 'num' && o.step === undefined) o.step = o.dec > 0 ? Math.pow(10, -o.dec) : 1;
        DEFS.push(o);
        if (o.key) BY_KEY[o.key] = o;
    }

    d('general', { section: 'Activation', key: 'aimMaster', type: 'bool', def: false, label: 'Enable 2D assist',
        desc: 'Master lock. Off: the assist does nothing and the keys are ignored. Turning it off releases the selected targets.' });
    d('general', { section: 'Activation', key: 'aimMode', type: 'choice', def: 'toggle', label: 'Assist mode',
        choices: [['toggle', 'Toggle (key switches on/off)'], ['hold', 'Hold (only while the key is held)'], ['always', 'Always (active once selected)']],
        desc: 'Toggle: the key switches the assist on and off. Hold: active only while the key is held. Always: it turns on by itself when a target is selected (the key can still turn it off).' });
    d('general', { section: 'Activation', key: 'toggleKey', type: 'key', def: 'e', label: 'Assist key', desc: 'A letter or a number. Applied instantly. Read from Windows only while the browser window is in front; the page still receives the key normally.' });

    d('general', { section: 'Target selection', key: 'selectKey', type: 'key', def: 't', label: 'Select target key',
        desc: 'Captures the visible element under the cursor (or near it) and looks for similar ones. Press it again on an already selected target to release its family. Needs "Enable 2D assist". Read from Windows only while the browser window is in front; nothing is listened to inside the page.' });
    d('general', { section: 'Target selection', key: 'selectAimPoint', type: 'choice', def: 'center', label: 'Aim at',
        choices: [['hit', 'Hit point'], ['center', 'Target center']],
        desc: 'What the assist aims at once a target is selected with the key. Hit point: the exact spot that was under the cursor when you pressed the key, kept at the same relative place on every member of the family. Target center: the detected centre of each target. Changing it applies at once to the current selection.' });
    d('general', { section: 'Target selection', type: 'info', id: 'selectionInfo', label: 'Current selection' });
    d('general', { section: 'Target selection', type: 'button', action: 'release', label: 'Release selected targets',
        desc: 'Releases every selected family in every tab (only while the tracker is running).' });
    d('general', { section: 'Target selection', key: 'collectSelections', type: 'bool', def: true, label: 'Save selections locally',
        desc: 'Adds one line per selected or released target family (time, site, tag, selector and how many were found) to collected\\selections.jsonl in the program folder. No page text is stored and nothing is written to the site.' });
    d('general', { section: 'Target selection', sub: 'Target marker', key: 'showMarker', type: 'bool', def: false, label: 'Show target marker',
        desc: 'Draws a marker on the point being aimed at (hit point or target center, see "Aim at") on a transparent layer above the browser (nothing is added to the page). It follows the selected target as soon as it is selected, also with the assist off.' });
    d('general', { section: 'Target selection', sub: 'Target marker', key: 'markerColor', type: 'color', def: '#FF4646', label: 'Marker color', enable: v => v.showMarker });

    const HB = 'Hitbox selection';
    d('general', { section: 'Target selection', group: HB, key: 'hitboxSelection', type: 'bool', def: false, label: 'Enable hitbox selection',
        desc: 'Unlocks the advanced selection options below: multi-select, smart filters, the 2D cursor selection area and family matching. Off: the basic selection is used (cursor on the target or close to it, family matching on Balanced).' });
    d('general', { section: 'Target selection', group: HB, sub: 'Behavior', key: 'hitboxMulti', type: 'bool', def: false, label: 'Multi-select (add families)',
        enable: v => v.hitboxSelection,
        desc: 'Off: selecting another object replaces the current family. On: adds a new family (up to 8), useful with several kinds of targets.' });
    d('general', { section: 'Target selection', group: HB, sub: 'Smart selection', key: 'hitboxIgnoreBackdrops', type: 'bool', def: false, label: 'Ignore backdrops',
        enable: v => v.hitboxSelection, desc: 'Skips objects that cover almost the whole window, such as backgrounds and full-screen containers.' });
    d('general', { section: 'Target selection', group: HB, sub: 'Smart selection', type: 'fixed', label: 'Ignore invisible objects (always on)',
        desc: 'Hidden, fully transparent or empty objects are never valid targets.' });
    d('general', { section: 'Target selection', group: HB, sub: '2D cursor selection area', key: 'hitboxArea', type: 'bool', def: false, label: '2D cursor selection area',
        enable: v => v.hitboxSelection,
        desc: 'Off: the smallest visible object near the cursor is selected and the FOV circle decides which targets are followed. On: a square or circular area is drawn and only targets touching it are followed; it replaces the FOV circle.' });
    d('general', { section: 'Target selection', group: HB, sub: '2D cursor selection area', key: 'hitboxShape', type: 'choice', def: 'square', label: 'Shape',
        choices: [['square', 'Square'], ['circle', 'Circle']], enable: v => v.hitboxSelection && v.hitboxArea });
    d('general', { section: 'Target selection', group: HB, sub: '2D cursor selection area', key: 'hitboxAreaColor', type: 'color', def: '#78C8FF', label: 'Area color',
        enable: v => v.hitboxSelection && v.hitboxArea });
    d('general', { section: 'Target selection', group: HB, sub: '2D cursor selection area', key: 'hitboxWidth', type: 'num', def: 80, min: 10, max: 800, step: 5, unit: 'px', label: 'Width',
        enable: v => v.hitboxSelection && v.hitboxArea, desc: 'Horizontal size of the area (diameter if it is a circle).' });
    d('general', { section: 'Target selection', group: HB, sub: '2D cursor selection area', key: 'hitboxHeight', type: 'num', def: 80, min: 10, max: 800, step: 5, unit: 'px', label: 'Height',
        enable: v => v.hitboxSelection && v.hitboxArea && v.hitboxShape !== 'circle', desc: 'Vertical size of the square area; not used with the circle.' });
    d('general', { section: 'Target selection', group: HB, sub: 'Family matching', key: 'hitboxFamilyMatch', type: 'choice', def: 'balanced', label: 'Family matching',
        choices: [['strict', 'Strict'], ['balanced', 'Balanced'], ['relaxed', 'Relaxed']], enable: v => v.hitboxSelection,
        desc: 'Strict: same name (classes), same size and same ancestors. Balanced: allows numbering and similar sizes with the same shape. Relaxed: compares the tag and the name pattern.' });
    d('general', { section: 'Target selection', group: HB, sub: 'Family matching', key: 'hitboxAncestorDepth', type: 'num', def: 1, min: 0, max: 6, step: 1, label: 'Ancestor depth',
        enable: v => v.hitboxSelection, desc: 'How many levels of containers must match. 0 ignores the hierarchy.' });

    d('general', { section: 'Auto click', key: 'autoClick', type: 'bool', def: false, label: 'Enable auto click',
        desc: 'Clicks by itself (a real Windows mouse click, nothing is injected in the page) when the aimed target is under the cursor. It only works while the assist is on, the browser is in front and you are not typing. Off by default.' });
    d('general', { section: 'Auto click', key: 'autoClickKey', type: 'key', def: 'r', label: 'Pause / resume key', enable: v => v.autoClick,
        desc: 'Pauses and resumes the auto click without changing the setting. A letter or a number, different from the other two keys. Read from Windows only while the browser is in front.' });
    d('general', { section: 'Auto click', sub: 'Click', key: 'autoClickButton', type: 'choice', def: 'left', label: 'Button',
        choices: [['left', 'Left'], ['right', 'Right'], ['middle', 'Middle']], enable: v => v.autoClick });
    d('general', { section: 'Auto click', sub: 'Click', key: 'autoClickHold', type: 'num', def: 30, min: 1, max: 1000, step: 1, unit: 'ms', label: 'Hold time', enable: v => v.autoClick,
        desc: 'How long the button stays pressed.' });
    d('general', { section: 'Auto click', sub: 'Timing', key: 'autoClickDelay', type: 'num', def: 40, min: 0, max: 2000, step: 5, unit: 'ms', label: 'Delay', enable: v => v.autoClick,
        desc: 'The target must stay under the cursor this long before the click. It starts again every time the cursor leaves the target.' });
    d('general', { section: 'Auto click', sub: 'Timing', key: 'autoClickJitter', type: 'num', def: 0, min: 0, max: 500, step: 5, unit: 'ms', label: 'Random extra delay', enable: v => v.autoClick,
        desc: 'A random time between 0 and this value is added to the delay each time the cursor enters a target.' });
    d('general', { section: 'Auto click', sub: 'Timing', key: 'autoClickInterval', type: 'num', def: 100, min: 0, max: 5000, step: 10, unit: 'ms', label: 'Minimum time between clicks', enable: v => v.autoClick });
    d('general', { section: 'Auto click', sub: 'Timing', key: 'autoClickMaxCps', type: 'num', def: 10, min: 1, max: 50, step: 1, label: 'Clicks per second limit', enable: v => v.autoClick,
        desc: 'Safety limit: never more clicks per second than this, whatever the other values are.' });
    d('general', { section: 'Auto click', sub: 'Condition', key: 'autoClickRepeat', type: 'bool', def: false, label: 'Repeat while on the target', enable: v => v.autoClick,
        desc: 'Off: one click each time the cursor enters the target. On: keeps clicking at the interval while it stays on it.' });
    d('general', { section: 'Auto click', sub: 'Condition', key: 'autoClickTolerance', type: 'num', def: 0, min: 0, max: 100, step: 1, unit: 'px', label: 'Tolerance', enable: v => v.autoClick,
        desc: '0: the cursor must be inside the target. More: it also counts as on the target this many pixels away from its edge. A target covered by another element is never clicked.' });

    d('general', { section: 'Auto restart', key: 'autoRestart', type: 'bool', def: false, label: 'Start the next run by itself',
        desc: 'When a run ends and the game shows its "Play again? Click!" or "Click to start!" text, waits a moment, moves the mouse there with a normal hand movement and makes the real Windows clicks the game needs (two by default), so runs keep going (and keep being recorded) while you are away. It works with the assist on or off (a game has to be selected) while the browser is in front, it waits until no target has been on screen for 1.5 s, and it cancels itself if you move the mouse. If the game shows no such text, it clicks the middle of the playing field once no target has appeared for 6 s. The pause key of Auto click also pauses it.' });
    d('general', { section: 'Auto restart', key: 'autoRestartDelay', type: 'num', def: 3, min: 0.5, max: 60, step: 0.5, dec: 1, unit: ' s', label: 'Wait after the run', enable: v => v.autoRestart,
        desc: 'Pause between the end of a run and the click, varied by up to 30% each time so it is not always the same.' });
    d('general', { section: 'Auto restart', key: 'autoRestartClicks', type: 'num', def: 2, min: 1, max: 3, step: 1, dec: 0, label: 'Clicks to start', enable: v => v.autoRestart,
        desc: 'How many clicks the game needs to start again: one on "Play again? Click!" and one more on "Click to start!". It waits for the next prompt before each extra click, and skips it if the countdown or the targets are already on screen.' });
    d('general', { section: 'Auto restart', key: 'autoRestartRuns', type: 'num', def: 0, min: 0, max: 1000, step: 1, dec: 0, label: 'Runs (0 = no limit)', enable: v => v.autoRestart,
        desc: 'Stops starting new runs after this many. Counted since Hydrogen was started.' });

    d('general', { section: 'FOV', sub: 'Behavior', key: 'showFov', type: 'bool', def: false, label: 'Show FOV',
        desc: 'Draws the FOV circle around the cursor on a transparent layer above the browser (nothing is added to the page). Only while the browser window is in front.' });
    d('general', { section: 'FOV', sub: 'Behavior', key: 'onlyInFov', type: 'bool', def: true, label: 'Only targets inside the FOV',
        desc: 'On (default): only targets inside the FOV are chosen. Off: if none is inside, the closest one in the whole window can be chosen.' });
    d('general', { section: 'FOV', sub: 'Behavior', key: 'fovRadius', type: 'num', def: 150, min: 10, max: 800, step: 5, unit: 'px', label: 'Radius',
        desc: 'A target counts as inside the FOV as soon as any part of it touches the circle.' });
    d('general', { section: 'FOV', sub: 'Appearance', key: 'fovThickness', type: 'num', def: 2, min: 1, max: 10, step: 1, unit: 'px', label: 'Outline thickness' });
    d('general', { section: 'FOV', sub: 'Appearance', key: 'fovTransparency', type: 'num', def: 0, min: 0, max: 1, step: 0.05, dec: 2, label: 'Outline transparency' });
    d('general', { section: 'FOV', sub: 'Appearance', key: 'fovFilled', type: 'bool', def: false, label: 'Filled' });
    d('general', { section: 'FOV', sub: 'Appearance', key: 'fovFillTransparency', type: 'num', def: 0.85, min: 0, max: 1, step: 0.05, dec: 2, label: 'Fill transparency', enable: v => v.fovFilled });
    d('general', { section: 'FOV', sub: 'Appearance', key: 'fovColor', type: 'color', def: '#00FF8C', label: 'FOV color' });

    d('targets', { section: 'Selection priority', key: 'priorityOrder', type: 'order', def: ['closest'], label: 'Criteria',
        choices: PRIORITY_CHOICES, exclusive: [['smallest', 'largest']],
        desc: 'Tick one or more criteria to decide which valid target wins, for example Closest to cursor and Smallest. The number is the order of importance; use the arrows to change it. Smallest and Largest cannot be combined. Ignored while the 2D cursor selection area is active (the closest one always wins there).' });
    d('targets', { section: 'Selection priority', key: 'priorityMode', type: 'choice', def: 'balanced', label: 'Combine',
        choices: [['balanced', 'Balanced (every criterion counts)'], ['ordered', 'In order (next ones break ties)']], enable: v => v.priorityOrder.length > 1,
        desc: 'Balanced: each criterion scores every target from best to worst and the scores are added up, the first criterion weighing a little more (1, 0.8, 0.65). In order: the first criterion decides; only targets almost as good as the best one (within the tolerance) go on to the next criterion.' });
    d('targets', { section: 'Selection priority', key: 'priorityTolerance', type: 'num', def: 20, min: 0, max: 100, step: 1, unit: '%', label: 'Tie tolerance',
        enable: v => v.priorityOrder.length > 1 && v.priorityMode === 'ordered',
        desc: 'In order mode: how close to the best a target must be, as a percentage of the spread between the best and the worst, to count as a tie and be decided by the next criterion. 0% = only exact ties.' });
    d('targets', { section: 'Selection priority', key: 'priorityAgeRate', type: 'num', def: 365, min: 50, max: 2000, step: 1, dec: 0, unit: ' px/s', label: 'Distance worth 1 s of age',
        enable: v => v.priorityOrder.includes('ageDistance'),
        desc: 'For "Oldest minus distance": how many pixels of extra distance one second of time on screen is worth, for a target about 300 px away. In Trained AI Flicking the cost of distance grows with its square root and turning back is slightly preferred to going on in the same direction, the way the TOP 1 chose in his 42612 record: he weighs a near target against a very near one much more than a far one against a very far one. At 365 the choices of Hydrogen measure the same as his.' });
    d('targets', { section: 'Selection priority', key: 'fmNotice', type: 'num', def: 250, min: 0, max: 800, step: 1, dec: 0, unit: ' ms', label: 'New target notice time',
        enable: v => v.smoothMode === 'flicking',
        desc: 'Trained AI Flicking only: a target that appeared less than this long ago is skipped while an older one is on screen, because nobody reacts to a target the instant it appears. The player of the Exact Aiming recording never hit a target younger than 0.22 s (99% were older than 0.59 s); without this rule Hydrogen hit targets 0.10-0.28 s old that appeared right next to the cursor. 0 turns it off.' });
    d('targets', { section: 'Selection priority', key: 'fmChoiceNoise', type: 'num', def: 170, min: 0, max: 600, step: 5, dec: 0, unit: ' ms', label: 'Choice noise',
        enable: v => v.smoothMode === 'flicking',
        desc: 'Trained AI Flicking only: how unsure the choice of the next target is, as a random error added to its cost (in seconds). Each target gets its own error when it appears, so a choice does not flicker. At 170 it passes over a clearly better target about once in twenty, as often as the TOP 1. While it is still on its way it can also change its mind and take a much better target that has just appeared. 0 always takes the best one.' });
    d('targets', { section: 'Stability', key: 'sticky', type: 'bool', def: false, label: 'Keep the current target (sticky)',
        desc: 'While the target stays inside the FOV it is locked: a closer one will not replace it. Released when it leaves the FOV, disappears or the assist is turned off.' });
    d('targets', { section: 'Stability', key: 'switchThreshold', type: 'num', def: 0, min: 0, max: 200, step: 1, unit: 'px', label: 'Switch threshold',
        desc: 'Another target must be at least this many pixels closer before the assist switches to it.' });
    d('targets', { section: 'Target validation', key: 'minSize', type: 'num', def: 4, min: 0, max: 500, step: 1, unit: 'px', label: 'Minimum size',
        desc: 'Targets whose longest side is this size or smaller are ignored (when selecting and when tracking).' });
    d('targets', { section: 'Target validation', key: 'maxSize', type: 'num', def: 0, min: 0, max: 2000, step: 10, unit: 'px', label: 'Maximum size', desc: 'Larger targets are ignored. 0 = no limit.' });

    const aim = { scope: 'page', legacyCat: 'general' };
    d('smoothing', Object.assign({ section: 'Dynamic point', key: 'dynamicTargetPoint', type: 'bool', def: false, label: 'Dynamic point (freedom inside the target)',
        desc: 'Leave the cursor free inside the limit. Tracking, including Trained AI Tracking, pulls it back at the edge. Enable No tracking outside to reverse this behavior after entry.' }, aim));
    d('smoothing', Object.assign({ section: 'Dynamic point', key: 'dynamicAreaPercent', type: 'num', def: 60, min: 1, max: 200, step: 1, unit: '%', label: 'Dynamic limit radius',
        enable: v => v.dynamicTargetPoint,
        desc: 'Size of the freedom circle as a percentage of the target\'s inner radius (100% = the largest circle that fits; up to 200% it reaches beyond the target). Inside the limit the cursor is free; when it tries to leave, the assist brings it back to the edge.' }, aim));
    d('smoothing', Object.assign({ section: 'Dynamic point', key: 'dynamicHold', type: 'num', def: 80, min: 0, max: 100, step: 0.01, dec: 2, unit: '%', label: 'Limit hold',
        enable: v => v.dynamicTargetPoint,
        desc: 'How hard it is to leave the limit radius. 0% = it is brought back with the normal tracking smoothing; 100% = a rigid wall that returns it to the edge on every cycle.' }, aim));
    d('smoothing', Object.assign({ section: 'Dynamic point', key: 'dynamicAreaVisible', type: 'bool', def: false, label: 'Show the dynamic limit radius',
        enable: v => v.dynamicTargetPoint, desc: 'Draws the limit circle over the target being followed, on the transparent layer above the browser.' }, aim));

    const dynOn = v => v.dynamicTargetPoint;
    const outOn = v => v.dynamicTargetPoint && v.dynamicOutsideEnabled && !v.dynamicOutsideNone;
    d('smoothing', { section: 'Dynamic point', key: 'dynamicOutsideEnabled', type: 'bool', def: false, label: 'Different tracking outside the limit radius', enable: dynOn,
        desc: 'Off (default): when the cursor is outside the limit radius it is brought back with the normal tracking smoothing. On: it is brought back with the smoothing below instead. Inside the limit radius nothing changes.' });
    d('smoothing', { section: 'Dynamic point', key: 'dynamicOutsideNone', type: 'bool', def: false, label: 'No tracking outside the limit radius', enable: v => dynOn(v) && v.dynamicOutsideEnabled,
        desc: 'Needs "Different tracking outside the limit radius". On: while the cursor is inside the limit radius the target is followed with the Tracking smoothing (Smoothing > Tracking), towards the aim point. Every start (activation, a new selection or a new target) ignores this option: the normal approach (Flick, or Tracking without it) runs until the cursor first gets into the limit radius and the flick has finished. After that, when the cursor is outside the limit radius the tracking pauses (no pull back, no hold) until the cursor is inside again. The activation stays on the whole time. Only the minimum adjustment flick, if enabled, still acts outside. Off (default): outside the limit the cursor is brought back with the outside smoothing below.' });
    d('smoothing', { section: 'Dynamic point', sub: 'Outside the limit radius', key: 'outsideSmoothMode', type: 'choice', def: 'exponential', label: 'Mode', choices: MODE_CHOICES, enable: outOn });
    const scaleDesc = ' 1 = slowest, 100 = fastest, with decimals. The low end is much slower than the tracking speeds.';
    d('smoothing', { section: 'Dynamic point', sub: 'Outside the limit radius', key: 'outsideSpeedScale', type: 'num', def: 38.73, min: 1, max: 100, step: 0.01, dec: 2, label: 'Speed (Exponential)',
        enable: v => outOn(v) && v.outsideSmoothMode === 'exponential',
        desc: 'Exponential speed on a 1-100 scale. Real speed = scale x scale / 100: 1 -> 0.01 (about 1% of the way per second), 10 -> 1, 50 -> 25, 100 -> 100.' + scaleDesc });
    d('smoothing', { section: 'Dynamic point', sub: 'Outside the limit radius', key: 'outsideFactorScale', type: 'num', def: 44.72, min: 1, max: 100, step: 0.01, dec: 2, label: 'Factor (Factor)',
        enable: v => outOn(v) && v.outsideSmoothMode === 'factor',
        desc: 'Fraction of the remaining distance every 16 ms, on a 1-100 scale. Real factor = (scale / 100)^2: 1 -> 0.0001, 10 -> 0.01, 50 -> 0.25, 100 -> 1.' + scaleDesc });
    d('smoothing', { section: 'Dynamic point', sub: 'Outside the limit radius', key: 'outsidePpsScale', type: 'num', def: 38.73, min: 1, max: 100, step: 0.01, dec: 2, label: 'Pixels/s (Constant)',
        enable: v => outOn(v) && v.outsideSmoothMode === 'constant',
        desc: 'Fixed speed on a 1-100 scale. Real speed = scale x scale px/s: 1 -> 1 px/s, 10 -> 100 px/s, 50 -> 2500 px/s, 100 -> 10000 px/s.' + scaleDesc });
    d('smoothing', { section: 'Dynamic point', sub: 'Outside the limit radius', key: 'outsideSmoothness', type: 'num', def: 0, min: 0, max: 0.999, step: 0.001, dec: 3, label: 'Smoothness', enable: outOn,
        desc: 'Extra slowdown outside the limit radius, on top of the mode: 0 = none, 0.5 = half as fast, 0.9 = ten times slower, 0.99 = a hundred times slower.' });
    d('smoothing', { section: 'Dynamic point', sub: 'Outside the limit radius', key: 'outsideStrength', type: 'num', def: 1, min: 0, max: 1, step: 0.001, dec: 3, label: 'Strength', enable: outOn,
        desc: 'Final multiplier outside the limit radius.' });

    const adjOn = v => v.dynamicTargetPoint && v.adjustFlickEnabled;
    d('smoothing', { section: 'Minimum adjustment flick', key: 'adjustFlickEnabled', type: 'bool', def: false, label: 'Enable minimum adjustment flick', enable: dynOn,
        desc: 'Needs the dynamic point. When the cursor is outside the limit radius AND outside the minimum adjustment flick radius, an automatic flick brings it back inside the limit radius with its own smoothing (below). The adjustment uses its own smoothing, even when Trained AI Tracking is paused. Tracking resumes once the correction is complete.' });
    d('smoothing', { section: 'Minimum adjustment flick', key: 'adjustFlickRadius', type: 'num', def: 150, min: 1, max: 500, step: 5, unit: '%', label: 'Minimum adjustment flick radius', enable: adjOn,
        desc: 'Measured like the dynamic limit radius: a percentage of the target\'s inner radius (100% = the largest circle that fits in the target). It is normally larger than the limit radius; if it is set smaller, the limit radius is used. The flick starts when the cursor goes beyond it and goes on until the cursor is back inside the limit radius.' });
    d('smoothing', { section: 'Minimum adjustment flick', sub: 'Adjustment flick smoothing', key: 'adjustSmoothMode', type: 'choice', def: 'exponential', label: 'Flick mode', choices: MODE_CHOICES, enable: adjOn });
    d('smoothing', { section: 'Minimum adjustment flick', sub: 'Adjustment flick smoothing', key: 'adjustSpeed', type: 'num', def: 35, min: 1, max: 120, step: 1, label: 'Speed (Exponential)',
        enable: v => adjOn(v) && v.adjustSmoothMode === 'exponential' });
    d('smoothing', { section: 'Minimum adjustment flick', sub: 'Adjustment flick smoothing', key: 'adjustFactor', type: 'num', def: 0.4, min: 0.01, max: 1, step: 0.01, dec: 2, label: 'Factor per 16 ms (Factor)',
        enable: v => adjOn(v) && v.adjustSmoothMode === 'factor' });
    d('smoothing', { section: 'Minimum adjustment flick', sub: 'Adjustment flick smoothing', key: 'adjustPixelsPerSecond', type: 'num', def: 3000, min: 100, max: 10000, step: 100, unit: 'px/s', label: 'Pixels/s (Constant)',
        enable: v => adjOn(v) && v.adjustSmoothMode === 'constant' });
    d('smoothing', { section: 'Minimum adjustment flick', sub: 'Adjustment flick smoothing', key: 'adjustSmoothness', type: 'num', def: 0, min: 0, max: 1, step: 0.01, dec: 2, label: 'Smoothness', enable: adjOn,
        desc: 'Extra smoothing of the adjustment flick. 0 = none.' });
    d('smoothing', { section: 'Minimum adjustment flick', sub: 'Adjustment flick smoothing', key: 'adjustStrength', type: 'num', def: 1, min: 0, max: 1, step: 0.01, dec: 2, label: 'Strength', enable: adjOn,
        desc: 'Final multiplier of the adjustment flick.' });
    d('smoothing', { section: 'Minimum adjustment flick', key: 'adjustAreaVisible', type: 'bool', def: false, label: 'Show the minimum adjustment flick radius', enable: adjOn,
        desc: 'Draws the adjustment radius (dashed) around the target on the transparent layer above the browser.' });

    const flickOn = v => v.flickEnabled;
    d('smoothing', { section: 'Tracking', key: 'smoothMode', scope: 'page', type: 'choice', def: 'exponential', label: 'Smoothing mode', choices: MODE_CHOICES.concat([['flicking', 'Trained AI Flicking'], ['videoTrace', 'Trained AI Tracking']]),
        desc: 'Exponential: smooth and stable at any rate. Factor: a fixed fraction of the remaining distance every 16 ms. Constant: a fixed speed in pixels per second. Instant: goes straight to the target. Trained AI Tracking: follow the recorded 2D cursor path relative to the aim point. Dynamic point controls when tracking runs. The outside profile and minimum adjustment flick take priority when triggered.' });
    d('smoothing', { section: 'Tracking', hidden: true, key: 'aimSkill', type: 'num', def: 0, min: 0, max: 100, step: 0.1, dec: 1, unit: '%', label: 'Level', desc: 'Set by the Score of each mode.' });
    d('smoothing', { section: 'Tracking', traceOnly: true, key: 'mdScore', type: 'num', def: 6130, min: 5810, max: 6200, step: 5, dec: 0, unit: ' pts', label: 'Score',
        desc: 'The average score you want in Tracking Medium. This is the level of the aim: it sets Amplitude, Reaction lag, Miss chance and Miss cooldown every time the settings are read, also after loading a config. Single games usually end up to 40 points above or below it, because the game counts how long the cursor stays on the ball and the pace cannot be corrected on the way. The higher it is, the closer the cursor stays to the centre: above 6150 that starts to look unnatural.' });
    d('smoothing', { section: 'Tracking', traceOnly: true, strafeOnly: true, key: 'sfScore', type: 'num', def: 5300, min: 5205, max: 5400, step: 5, dec: 0, unit: ' pts', label: 'Score',
        desc: 'The average score you want in Strafe Tracking. This is the level of the aim: a higher score notices the reversals sooner, returns faster and has a steadier hand, but still overshoots. The recorded player made 5183. Single games usually end up to 50 points above or below it.' });
    d('smoothing', { section: 'Tracking', key: 'speed', type: 'num', def: 30, min: 1, max: 120, step: 1, label: 'Speed (Exponential)', enable: v => v.smoothMode === 'exponential' });
    d('smoothing', { section: 'Tracking', key: 'factor', type: 'num', def: 0.3, min: 0.01, max: 1, step: 0.01, dec: 2, label: 'Factor per 16 ms (Factor)', enable: v => v.smoothMode === 'factor' });
    d('smoothing', { section: 'Tracking', key: 'pixelsPerSecond', type: 'num', def: 2000, min: 100, max: 10000, step: 100, unit: 'px/s', label: 'Pixels/s (Constant)', enable: v => v.smoothMode === 'constant' });
    const FLICK_SCENARIOS = {
        exactAiming: { label: 'Exact Aiming (TOP 1, 42612)', values: {"fmReaction": 23, "fmBase": 105, "fmPerPx": 4.3, "fmPeak": 40, "fmGain": 99, "fmScatterBase": 6.2, "fmAlong": 1.4, "fmSide": 0.1, "fmGap": 36, "fmCorrBase": 31, "fmCorrScatter": 16, "fmCorrDepth": 40, "fmAccept": 69, "priorityOrder": ["ageDistance"], "priorityMode": "balanced", "fmClickDelay": 50, "fmClickFast": 49, "fmClickRadius": 96, "fmAutoClick": true, "fmRetryWait": 301, "onlyInFov": false, "fmCurve": 5, "fmDrift": 200, "fmCarry": 100, "priorityAgeRate": 335, "fmSource": "recorded", "fmVariety": 40, "fmMicroControl": 100, "fmPathControl": 100, "fmBrakeControl": 100, "fmCadence": 100, "fmDecisions": 100, "fmReplaySpeed": 102, "fmStartPace": 95, "fmSizeTrend": 100, "fmDriftSize": 8, "fmMissShrink": 60, "fmInitial": true, "fmStartIdle": 500, "fmStartReaction": 134, "fmStartGain": 104.7, "fmTremor": 0, "fmMaxAccel": 250000, "fmClickDeep": 83, "fmNotice": 250, "fmChoiceNoise": 170, "fmMissLeave": 75, "fmClickLead": 0, "fmDwell": 100, "fmSettle": 20, "fmCentre": 25, "fmMaxSpeed": 2800, "fmChangeMind": 0.3, "fmStill": 0, "fmLaunch": 24, "fmHover": 80, "fmScoreTarget": 40500, "fmScoreSpread": 200, "fmScoreForce": 100, "fmForm": 100, "fmShape": 100, "fmSpread": 17, "fmPress": 70, "fmSoft": 100, "fmByScore": true, "fmMisses": 12} },
        custom: { label: 'Custom', values: {} }
    };
    const flk = { section: 'Tracking', sub: 'Trained AI Flicking', flickOnly: true };
    d('smoothing', { ...flk, key: 'fmScoreTarget', type: 'num', def: 40500, min: 30000, max: 42600, step: 100, dec: 0, unit: ' pts', label: 'Score',
        desc: 'The score you want in a 100 s game of Exact Aiming. Everything else follows it, the way the TOP 1 plays when he makes that score: the pace, how long the flicks take, the misses and the precision, taken from his statistics on the site. During the game it reads the score shown on the page and plays a little slower or faster to end near it; the status shows the goal, the score so far and the pace. 40500 gives 40000 to 41000, with about 320 targets and 12 misses. The record of the TOP 1 is 42612.' });
    d('smoothing', { ...flk, key: 'fmByScore', type: 'bool', def: true, label: 'Score sets speed and precision',
        desc: 'Every time the Score or Flick softness changes, Recorded flick speed, Click spread and Misses per game are set again for them. Turn it off to keep your own values.' });
    d('smoothing', { ...flk, key: 'fmScenario', type: 'choice', def: 'exactAiming', label: 'Scenario', choices: Object.keys(FLICK_SCENARIOS).map(k => [k, FLICK_SCENARIOS[k].label]),
        desc: 'Loads the values measured from that recording, including the selection priority the player followed (Oldest minus distance, 420 px per second, which explains 81% of his choices and keeps him inside clusters) and turns off "Only targets inside the FOV", because the next target is usually 300-700 px away. Custom keeps your values. Each acquisition is planned live: reaction, one primary flick, then corrections until the cursor is inside the accepted area.' });
    d('smoothing', { ...flk, key: 'fmScoreSpread', type: 'num', def: 200, min: 0, max: 2000, step: 50, dec: 0, unit: ' pts', label: 'Target variation',
        desc: 'Every game picks its own goal, up to this far above or below the Score, so the results are not always the same. The game itself adds about 150 points more either way.' });
    d('smoothing', { ...flk, key: 'fmScoreForce', type: 'num', def: 100, min: 0, max: 100, step: 5, dec: 0, unit: '%', label: 'Target strength',
        desc: 'How much the Score may change the pace. The correction is slow and small, usually under 5%, so it cannot be seen, and it gets weaker in the last seconds. Lower values let the score vary more.' });
    d('smoothing', { ...flk, key: 'fmStartPace', type: 'num', def: 95, min: 80, max: 115, step: 1, dec: 0, unit: '%', label: 'Start pace',
        desc: 'How fast a game begins compared with its average. Below 100% it starts calmer and speeds up little by little, and the end makes up for it, so the score stays the same. 95% follows the TOP 1: at 40500 points, 77 targets after 30 seconds and 170 after 60.' });
    d('smoothing', { ...flk, key: 'fmForm', type: 'num', def: 100, min: 0, max: 200, step: 5, dec: 0, unit: '%', label: 'Form of the day',
        desc: 'Every game is played in a slightly different form: some more precise, others with more misses, and with a pace that drifts a little. 100% varies about as much as the TOP 1 between his games of the same score (7 to 18 misses, 53 to 58% precision at 39000-40000 points). 0 plays every game the same way.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', key: 'fmAutoClick', scope: 'page', type: 'bool', def: false, label: 'Auto click (video timing)',
        desc: 'Clicks automatically when Trained AI Flicking brings the cursor into the target, with the click timing measured in the scenario recording (Exact Aiming: median 58 ms after entering, longer after a fast entry, about 2% edge misses). Choosing Trained AI Flicking or the Exact Aiming scenario turns it on. Uses the button, hold time, clicks-per-second limit and pause key of Auto click (General). The normal Auto click is not used while this is on, so there is never a double click. Off by default.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmClickDelay', type: 'num', def: 66, min: 0, max: 300, step: 1, dec: 0, unit: ' ms', label: 'Click wait (median)',
        desc: 'Median wait asked between entering the target and clicking. Each click draws its wait from the measured distribution (about 0.4x to 3x this value). With Hand drift on, the cursor sometimes leaves and re-enters, so 66 ms here gives the measured 58 ms.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmClickFast', type: 'num', def: 65, min: 0, max: 200, step: 1, dec: 0, unit: ' ms', label: 'Extra wait, fast entry',
        desc: 'Added when the cursor enters faster than 1300 px/s, the time to brake before clicking.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmPress', type: 'num', def: 70, min: 0, max: 150, step: 1, dec: 0, unit: ' ms', label: 'Button hold (median)',
        desc: 'How long the button stays pressed on each click. It changes from click to click (about 50 to 95 ms at 70), like a finger: before, every click lasted exactly 30.0 ms. The hit counts when the button goes down, so this does not change the score. 0 uses the fixed Hold time of Auto click (General).' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmClickRadius', type: 'num', def: 96, min: 30, max: 100, step: 1, dec: 0, unit: '%', label: 'Click area',
        desc: 'Part of the radius in which the click is allowed. 100% clicks as soon as the cursor is inside.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmMisses', type: 'num', def: 12, min: 0, max: 40, step: 0.5, dec: 1, unit: '', label: 'Misses per game',
        desc: 'How many targets it misses in a 100 s game, on average. Every game has its own number, from about half to 1.4 times this. They are more frequent on small targets and later in the game, when there are more targets on screen, with never more than three in six seconds. The click lands just outside the edge, 1 to 6 pixels, whatever the size of the target, like the misses of the TOP 1; most times the hand then goes for another target at once and comes back after one or two. He misses about 12 when he makes 40500 points and missed 8 in his record. 0 never misses on purpose.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmMissChance', type: 'num', def: 0, min: 0, max: 50, step: 0.5, dec: 1, unit: '%', label: 'Failed clicks',
        desc: 'How often the click fails, for the same reasons the recorded player failed. Each target gets a chance of this size, larger for small targets (a 6 px target about 2.5 times, a 20 px one about half) and for long flicks (up to twice). A failed click is either an overshoot (about 60%: the flick lands just past the far edge and the click comes as it lands, while the hand is still sliding away) or a click a moment too early (the cursor is still arriving, just outside the edge). Afterwards it either goes for another target (Leave after a miss) or corrects and clicks again. The recorded player missed 8 of 324 targets, mostly small ones, just outside (1.0-1.3 radii), 5 of them while sliding past after a fast flick: 2-3% here plays like that. Adds to Misses per game; 0 adds none.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmRetryWait', type: 'num', def: 350, min: 50, max: 1000, step: 1, dec: 0, unit: ' ms', label: 'Retry after a failed click',
        desc: 'If the target is still there this long after a click, the hit failed: the cursor makes a careful correction towards the centre and clicks again with the measured wait. In the recording a missed click was followed by the kill about 0.5 s later. Also restarts when the same element reappears somewhere else.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmMissLeave', type: 'num', def: 75, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: 'Leave after a miss',
        desc: 'After a failed click, chance of going for another target at once (within about 40 ms) instead of staying, correcting and clicking the same one again. The missed target is skipped for 0.12-0.4 s and taken again later, usually right after one other target. The TOP 1 did this after 6 of his 8 failed clicks and came back 0.3-1 s later (simulated: 0.7 s); in your three runs Hydrogen retried the same target after all 33 failed clicks. With no other target on screen it corrects and retries as before.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmChangeMind', type: 'num', def: 0.3, min: 0, max: 20, step: 0.1, dec: 1, unit: '%', label: 'Change of mind',
        desc: 'Chance per target of landing on it, staying a moment without clicking (Hover before leaving) and going for the nearest other target, then coming back to it later. More than one per game makes pauses longer than any of the TOP 1. 0 never does it.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmHover', type: 'num', def: 80, min: 30, max: 300, step: 1, dec: 0, unit: ' ms', label: 'Hover before leaving',
        desc: 'Longest time the cursor stays on a target that it leaves without destroying, after a change of mind. The TOP 1 stayed about 83 ms on them and the 39189 run 150 ms.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmStill', type: 'num', def: 0, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: 'Pause after a kill',
        desc: 'How often the hand stays completely still for 1 to 3 frames after a click before going for the next target. The recorded flicks now start at the exact moment of the click, with the real pauses of the TOP 1, so this is not needed. 0 turns it off.' });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: auto click (video timing)", enable: v => v.fmAutoClick, key: 'fmMissShrink', type: 'num', def: 60, min: 30, max: 100, step: 1, dec: 0, unit: '%', label: "Radius after a miss",
        desc: "When a click does not hit, the visible target is smaller than its box: the next attempt aims at the centre and assumes this share of the radius (again after each failure)." });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick && v.fmSource !== 'model', key: 'fmDwell', type: 'num', def: 100, min: 20, max: 200, step: 1, dec: 0, unit: '%', label: 'Wait on target',
        desc: 'How long the cursor stays on the target before clicking, compared with the recorded flick being played. 100% waits like the TOP 1 (median 50 ms on the target). Values under 100% gain points but make the time per target less regular than his.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick && v.fmSource !== 'model', key: 'fmClickLead', type: 'num', def: 0, min: 0, max: 50, step: 1, dec: 0, unit: ' ms', label: 'Click lag correction',
        desc: 'Clicks this much before the click of the recorded flick. The recorded clicks are now timed at the exact moment of the shot, so 0 is right.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick, key: 'fmSettle', type: 'num', def: 20, min: 0, max: 200, step: 1, dec: 0, unit: '%', label: 'Edge wait',
        desc: 'Extra wait in corrections and second attempts when the cursor is near the edge of the target or has just changed direction: 100% is up to 120 ms at the edge and 30-75 ms after a change of direction.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: auto click (video timing)', enable: v => v.fmAutoClick && v.fmSource !== 'model', key: 'fmCentre', type: 'num', def: 25, min: 10, max: 100, step: 1, dec: 0, unit: '%', label: 'Click near centre',
        desc: 'When the wait on the target is shortened and the cursor is still moving inwards, it keeps going until it is this close to the centre before clicking (never later than the recorded click). The game gives 50 extra points for a click on the exact centre and none at the edge, in proportion to the distance, so the same score needs fewer targets and a slower average reaction time. 100% turns it off.' });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: auto click (video timing)", enable: v => v.fmAutoClick, key: 'fmClickDeep', type: 'num', def: 80, min: 50, max: 100, step: 1, dec: 0, unit: '%', label: "Prefer clicking inside",
        desc: 'In corrections and second attempts, when the click comes with the cursor still near the edge (beyond this share of the radius), it waits a moment for the hand to move further in (see Edge wait). With recorded flicks the first click comes exactly when the TOP 1 made it.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmSource', type: 'choice', def: 'recorded', label: 'Movement source',
        choices: [['recorded', 'Recorded flicks (motion matching)'], ['model', 'Model (parameters below)']],
        desc: 'Recorded flicks: 296 pieces of the scenario recording are stored as smooth cursor paths. Each piece goes from the middle of one flick to the middle of the next one: the landing, the small adjustment, the click and the way out to the next target, exactly as the TOP 1 made them. For each live target one of the closest pieces is chosen by distance, target size, direction and where the target after it is, and two pieces are joined at the top speed of the flick, so the hand never stops to change from one to the other. The click times are replayed too. Model: the flick is generated from the parameters below. After a recorded flick, corrections and retries use the model parameters.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmVariety', type: 'num', def: 40, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: 'Match variety',
        desc: 'How many close matches can be chosen. 0% always takes the best match; higher values pick among several similar recordings and avoid repeating recent ones.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmShape', type: 'num', def: 100, min: 0, max: 200, step: 5, dec: 0, unit: '%', label: 'Shape variation',
        desc: 'Bends the path of every flick a little, differently each time, so the same recording never gives the same movement twice. 0 plays the recordings as they are.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource === 'recorded' && v.fmScenario === 'exactAiming', key: 'fmMicroControl', type: 'num', def: 100, min: 0, max: 100, step: 5, dec: 0, unit: '%', label: 'Micro-adjustment control',
        desc: 'Exact Aiming only. Limits how much a larger target can stretch the recorded correction after braking. 0% keeps the previous scaling. 100% uses the full limit. Small targets keep their fine motion.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource === 'recorded' && v.fmScenario === 'exactAiming', key: 'fmPathControl', type: 'num', def: 100, min: 0, max: 100, step: 5, dec: 0, unit: '%', label: 'Path control',
        desc: 'Exact Aiming only. Adjusts the recorded bend for travel distance and incoming sideways motion. Softens isolated kinks on straight runs. 0% keeps the 3.2 path.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource === 'recorded' && v.fmScenario === 'exactAiming', key: 'fmCadence', type: 'num', def: 100, min: 0, max: 100, step: 5, dec: 0, unit: '%', label: 'Score cadence',
        desc: 'By score only. Preserve more of the recorded start and damp excess catch-up speed on difficult reaches below 42612. 0% keeps 3.3 timing.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource === 'recorded' && v.fmScenario === 'exactAiming', key: 'fmDecisions', type: 'num', def: 100, min: 0, max: 100, step: 5, dec: 0, unit: '%', label: 'Target decisions',
        desc: 'Weight practice errors by reach, size and motion. Only reconsider after a failed edge click with a stable nearby alternative. 0% keeps 3.3 decisions.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource === 'recorded' && v.fmScenario === 'exactAiming', key: 'fmBrakeControl', type: 'num', def: 100, min: 0, max: 100, step: 5, dec: 0, unit: '%', label: 'Adaptive braking',
        desc: 'Exact Aiming only. Reads the margin at the first stop. Reduces extra movement inside a target and keeps the return when outside or shrinking. 0% keeps the 3.2 correction.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmSpread', type: 'num', def: 17, min: 0, max: 40, step: 1, dec: 0, unit: '%', label: 'Click spread',
        desc: 'Random error added to the point of each click, in percent of the radius of the target, on top of the error of the recorded click. 17 gives about 57% precision, like the TOP 1 in his games of 40500 points; 10 gives about 60%, like his record.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmLaunch', type: 'num', def: 24, min: 0, max: 40, step: 1, dec: 0, unit: ' ms', label: 'Launch correction',
        desc: 'The next target is chosen before the click, so the hand leaves as it clicks, like the TOP 1. When the next one was not known yet, the flick starts this much further in to make up for the time lost.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmFine', type: 'bool', def: true, label: 'Smooth timing',
        desc: 'Moves the cursor every exact millisecond while a flick is in the air, like a 1000 Hz mouse. Without it Windows lets 2 to 4 ms pass between steps and the movement looks uneven, above all in recordings. It keeps one processor core busy while the hand moves fast: turn it off if the game or the recording slows down. It needs 4 cores or more.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmMaxSpeed', type: 'num', def: 2800, min: 0, max: 5000, step: 50, dec: 0, unit: ' px/s', label: 'Top cursor speed',
        desc: 'Limits the maximum of the "Cursor speed" panel of the game: the path travelled between two hits divided by the time between them. Every flick gets its own limit, from about 80% to 100% of this value, and the flick itself is played slower to respect it, so there is no flat ceiling. It counts the whole path, detours included. The TOP 1 reached 2819 px/s in his record. 0 turns it off.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmReplaySpeed', type: 'num', def: 102, min: 50, max: 150, step: 1, dec: 0, unit: '%', label: 'Recorded flick speed',
        desc: 'Playback speed of the recorded flicks. The time per target follows the law measured in the TOP 1 (distance and target size) and this changes all of it: about a third in the movement and the rest in the wait before the click, as he does when he hurries.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', enable: v => v.fmSource !== 'model', key: 'fmSoft', type: 'num', def: 100, min: 80, max: 150, step: 1, dec: 0, unit: '%', label: 'Flick softness',
        desc: 'How long the hand takes to travel, with the same total time per target. 100% is how the TOP 1 moves at the Score you chose: at 40500 points about 155 ms from start to stop, a little slower than the 150 ms of his record, and then about 130 ms on the target before the click. Higher values start and brake more gently and wait less before the click: 110 is about 170 and 115 ms, 150 about 195 and 80 ms.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmReaction', type: 'num', def: 33, min: 0, max: 300, step: 1, dec: 0, unit: ' ms', label: 'Reaction',
        desc: 'Time between a new target being selected and the start of the flick. In Exact Aiming the next target is planned while the previous one is being clicked, so it is short.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmBase', type: 'num', def: 116, min: 40, max: 300, step: 1, dec: 0, unit: ' ms', label: 'Flick base time',
        desc: 'Fixed part of the duration of the primary flick (Fitts law: duration = base + per-distance part).' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmPerPx', type: 'num', def: 4.8, min: 0, max: 40, step: 0.1, dec: 1, unit: ' ms/100px', label: 'Flick time per distance',
        desc: 'Extra flick duration for every 100 px of distance. Longer flicks take longer, but peak speed grows almost in proportion to distance.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmPeak', type: 'num', def: 40, min: 20, max: 80, step: 1, dec: 0, unit: '%', label: 'Speed peak position',
        desc: 'Where the speed peaks within the flick. Below 50% the hand accelerates quickly and spends longer braking, as measured.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmGain', type: 'num', def: 97.7, min: 80, max: 115, step: 0.1, dec: 1, unit: '%', label: 'Flick gain',
        desc: 'How far the flick goes compared with the real distance. Below 100% it usually falls short, above it overshoots.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmScatterBase', type: 'num', def: 8.3, min: 0, max: 40, step: 0.1, dec: 1, unit: ' px', label: 'Endpoint scatter (base)',
        desc: 'Random endpoint error present in every flick, whatever its length.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmAlong', type: 'num', def: 1.8, min: 0, max: 20, step: 0.1, dec: 1, unit: '%', label: 'Scatter along the flick',
        desc: 'Additional endpoint error along the direction of the flick, as a percentage of its distance (long flicks are less precise).' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmSide', type: 'num', def: 0.1, min: 0, max: 20, step: 0.1, dec: 1, unit: '%', label: 'Scatter to the side',
        desc: 'Additional endpoint error across the direction of the flick, as a percentage of its distance.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmGap', type: 'num', def: 46, min: 0, max: 150, step: 1, dec: 0, unit: ' ms', label: 'Correction delay',
        desc: 'Pause after a submovement before the next correction starts (the time to see where the flick landed).' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmCorrBase', type: 'num', def: 34, min: 10, max: 200, step: 1, dec: 0, unit: ' ms', label: 'Correction base time',
        desc: 'Fixed part of the duration of each corrective movement. With recorded flicks the rest grows with its size as measured in the TOP 1 (about 55 ms for 8 px, 75 ms for 20 px).' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmCorrScatter', type: 'num', def: 20, min: 0, max: 200, step: 1, dec: 0, unit: '%', label: 'Correction scatter',
        desc: 'Endpoint scatter of a correction compared with a flick of the same size.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmCorrDepth', type: 'num', def: 35, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: 'Correction depth',
        desc: 'How far inside the target a correction aims. 0% stops at the edge, 100% goes to the centre. Measured players only correct just enough to get inside.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmAccept', type: 'num', def: 69, min: 20, max: 100, step: 1, dec: 0, unit: '%', label: 'Accepted area',
        desc: 'Part of the radius in which the cursor is considered on target and stops correcting. If the target then moves away it corrects again.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmCurve', type: 'num', def: 5, min: 0, max: 20, step: 0.1, dec: 1, unit: '%', label: 'Path curvature',
        desc: 'Random sideways bow of each flick, as a percentage of its distance (the hand moves in slight arcs). Measured: half of the flicks bend more than 5%.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmCarry', type: 'num', def: 100, min: 0, max: 150, step: 1, dec: 0, unit: '%', label: 'Momentum carry-over',
        desc: 'The flick does not end at rest: it glides on and fades out (40 ms), and the next target is approached while the hand still moves. 0% stops dead at the end of every movement.' });
    d('smoothing', { ...flk, sub: 'Trained AI Flicking: movement', key: 'fmDrift', type: 'num', def: 200, min: 0, max: 600, step: 1, dec: 0, unit: ' px/s', label: 'Hand drift when on target',
        desc: 'The hand never stays completely still on the target: a small wandering motion pulled back to the landing point. Measured: the cursor still moved at about 150 px/s when clicking. 0 holds perfectly still.' });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: movement", key: 'fmTremor', type: 'num', def: 0, min: 0, max: 200, step: 1, dec: 0, unit: ' px/s', label: "Hand tremor",
        desc: 'Extra trembling added to every movement, about 1 px around where the hand is at 40. The recorded flicks already carry the real trembling of the player, and with more on top the cursor never came to rest: the TOP 1 is still about a fifth of the time before he clicks. 0 turns it off.' });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: movement", key: 'fmMaxAccel', type: 'num', def: 250000, min: 0, max: 600000, step: 1000, dec: 0, unit: ' px/s/s', label: "Max. hand acceleration",
        desc: "Upper limit for how fast the cursor can change speed, so a late timer tick or a short recorded flick played fast never makes an unnatural jerk. 0 turns it off." });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: movement", key: 'fmSizeTrend', type: 'num', def: 100, min: 0, max: 200, step: 1, dec: 0, unit: '%', label: "Follow size changes",
        desc: "The target size is followed while it grows or shrinks: landings, corrections and the accepted area use the size the target will have when the cursor gets there, and a shrinking target is clicked before the cursor would end up outside it. In the recording the targets double their size every 0.7 s. 0 uses the size of the moment only." });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: movement", key: 'fmDriftSize', type: 'num', def: 8, min: 1, max: 40, step: 1, dec: 0, unit: ' px', label: "Full drift from radius",
        desc: "Hand drift is reduced on smaller targets so it never pushes the cursor out of a tiny or shrinking target: full drift from this radius, proportionally less below it." });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: initial flick", key: 'fmInitial', type: 'bool', def: true, label: 'Initial flick',
        desc: "The first target of a game gets its own flick, measured at the start of the recording: the player waits for the targets, reacts 150 ms after they appear, flicks to the closest one (247 px) with an 8% overshoot, corrects back slowly and clicks 483 ms after the start. With Movement source Recorded, it starts from rest with the recorded movements. A game start is a target appearing after a time with no targets (there was never a moment without targets during the recorded game)." });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: initial flick", enable: v => v.fmInitial, key: 'fmStartIdle', type: 'num', def: 500, min: 100, max: 5000, step: 1, dec: 0, unit: ' ms', label: "Start after no targets",
        desc: "How long the game has to be without targets for the next target to count as the start of a game. Also applies when you turn the assist on." });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: initial flick", enable: v => v.fmInitial, key: 'fmStartReaction', type: 'num', def: 150, min: 0, max: 600, step: 1, dec: 0, unit: ' ms', label: "First target reaction",
        desc: "Time from the first target appearing to the start of the initial flick. Measured: 150 ms." });
    d('smoothing', { ...flk, sub: "Trained AI Flicking: initial flick", enable: v => v.fmInitial && v.fmSource === 'model', key: 'fmStartGain', type: 'num', def: 108, min: 80, max: 130, step: 0.1, dec: 1, unit: '%', label: "Initial gain (model)",
        desc: "Length of the initial flick relative to the distance when Movement source is Model (the recorded flick has its own). Measured: 108%, it overshot by 21 px and came back." });
    const trace = { section: 'Tracking', sub: 'Trained AI Tracking', traceOnly: true };
    const TRACE_CATEGORIES = { trackingMedium: 'Tracking Medium', strafeTracking: 'Strafe Tracking' };
    const TRACE_PRESETS = {
        celestialRun: { category: 'trackingMedium', label: "Aim Theory Celestial run (0:00-1:41)", values: {"traceResponse": 12, "traceAmplitude": 97, "traceEntropy": 75, "traceLimit": 230, "traceMiss": 100, "traceMissTrigger": ["brake", "turn", "left", "right"], "traceMissChance": 30, "traceMissShape": "auto", "traceMissReach": 100, "traceMissHold": 0, "traceMissOut": 100, "traceMissReturn": 100, "traceMissVariety": 100, "traceMissCooldown": 480, "traceTurnSpeed": 4, "traceLag": 15} },
        strafe5183: { category: 'strafeTracking', label: "Strafe Tracking 5183", values: {"sfLead": 34, "sfLag": 18, "sfHandJitter": 200, "sfVBias": -7, "sfSpeedGain": 105, "sfSpeedNoise": 9.8, "sfCorrInterval": 110, "sfCorrJitter": 24, "sfCorrTime": 126, "sfCorrDelay": 0, "sfCorrGain": 116, "sfCorrScatter": 14, "sfCorrSide": 20, "sfWallRead": 99, "sfWallLead": 117, "sfWallTurn": 225, "sfGuess": 10, "sfGuessDelay": 41, "sfReaction": 85, "sfReactionJitter": 1.3, "sfBrakeTime": 50, "sfReturnTime": 143, "sfReturnJitter": 30, "sfReturnOver": 42, "sfReturnScatter": 38} },
    };
    d('smoothing', { ...trace, strafeAlso: true, key: 'traceCategory', scope: 'page', type: 'choice', def: 'trackingMedium', label: 'Category',
        choices: Object.keys(TRACE_CATEGORIES).map(k => [k, TRACE_CATEGORIES[k]]),
        desc: 'Kind of tracking scenario. Tracking Medium holds the recordings of medium tracking (a target that wanders and turns smoothly). Strafe Tracking is a separate engine for strafing targets (they move sideways at a steady speed and reverse direction suddenly): it has only its own cursor movement parameters and uses none of the Tracking Medium settings (no recorded corrections or miss behavior). Choosing a category loads its first preset.' });
    d('smoothing', { ...trace, strafeAlso: true, key: 'tracePreset', type: 'choice', def: 'celestialRun', label: 'Recording preset',
        choices: Object.keys(TRACE_PRESETS).map(k => [k, TRACE_PRESETS[k].label]),
        choicesFor: v => Object.keys(TRACE_PRESETS).filter(k => TRACE_PRESETS[k].category === v.traceCategory).map(k => [k, TRACE_PRESETS[k].label]),
        desc: 'Selects the recording that Trained AI Tracking plays. Everything comes from that recording alone: the corrections chosen live from its own cursor movements (motion matching on the current offset, target speed and direction changes) and its three measured miss shapes. Choosing a recording also loads the values measured for it (Amplitude, Smoothing time, Offset limit, miss chance, triggers and cooldown). You can change any of them afterwards.' });
    const strafe0 = { section: 'Tracking', sub: "Strafe Tracking: pursuit", traceOnly: true, strafeOnly: true };
    d('smoothing', { ...strafe0, key: 'sfLead', type: 'num', def: 34, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: "Lead ahead",
        desc: "How far ahead of the target center the cursor is kept while the target moves in a straight line, as a percentage of its radius. Measured: 30%." });
    d('smoothing', { ...strafe0, key: 'sfLag', type: 'num', def: 18, min: 0, max: 60, step: 1, dec: 0, unit: ' ms', label: "Lead correction",
        desc: "Removes this many ms of target motion from the lead. The page reports the target a little before it is shown on screen, so without this the cursor ran 0.69 radii ahead of the target in a real run instead of the recorded 0.30 and kept slipping off its front edge; at 22 ms it trailed (0.08 ahead) and slipped off the back edge, and in the 200-skill run at 14 ms it was 0.49 ahead in the steady parts. 18 ms sits between them." });
    d('smoothing', { ...strafe0, key: 'sfHandJitter', type: 'num', def: 200, min: 0, max: 600, step: 5, dec: 0, unit: '', label: 'Hand jitter',
        desc: 'A slow, continuous wobble of the hand speed while following the target (about 2.5 times a second), in hundredths of a radius per second. Without it the cursor kept exactly the speed of the target between corrections: in a real run the gap between cursor and target did not change at all in 15% of the frames, against 2% for the recorded player, which looks locked on. 200 matches the recording.' });
    d('smoothing', { ...strafe0, key: 'sfVBias', type: 'num', def: -7, min: -50, max: 50, step: 1, dec: 0, unit: '%', label: "Vertical offset",
        desc: "Constant vertical offset of the cursor from the target center (negative is above), as a percentage of the radius. Measured: -7%." });
    d('smoothing', { ...strafe0, key: 'sfSpeedGain', type: 'num', def: 105, min: 80, max: 120, step: 1, dec: 0, unit: '%', label: "Hand speed",
        desc: "Speed of the hand between corrections, compared with the target. Above 100% the cursor drifts ahead and each correction pulls it back, which gives the pulsing speed seen in the recording (the average stays at 100%)." });
    d('smoothing', { ...strafe0, key: 'sfSpeedNoise', type: 'num', def: 9.8, min: 0, max: 40, step: 0.1, dec: 1, unit: '%', label: "Speed misjudgement",
        desc: "Random error of that speed, chosen again at every correction (standard deviation)." });
    d('smoothing', { ...strafe0, key: 'sfCorrInterval', type: 'num', def: 110, min: 60, max: 600, step: 1, dec: 0, unit: ' ms', label: "Correction interval",
        desc: "Time between two small corrections during a straight run. The corrections overlap, so the error rises and falls about every 330 ms, as in the recording." });
    d('smoothing', { ...strafe0, key: 'sfCorrJitter', type: 'num', def: 24, min: 0, max: 80, step: 1, dec: 0, unit: '%', label: "Interval variation",
        desc: "Random variation of the correction interval (standard deviation)." });
    d('smoothing', { ...strafe0, key: 'sfCorrTime', type: 'num', def: 126, min: 40, max: 400, step: 1, dec: 0, unit: ' ms', label: "Correction duration",
        desc: "Duration of one correction (minimum-jerk submovement). Large errors take longer, like a flick." });
    d('smoothing', { ...strafe0, key: 'sfCorrDelay', type: 'num', def: 0, min: 0, max: 250, step: 1, dec: 0, unit: ' ms', label: "Correction delay",
        desc: "Age of the error a correction is based on (visual delay). 0 corrects the current error." });
    d('smoothing', { ...strafe0, key: 'sfCorrGain', type: 'num', def: 116, min: 30, max: 260, step: 1, dec: 0, unit: '%', label: "Correction strength",
        desc: "How much of the error each correction removes. Above 100% each correction slightly overshoots, which keeps the cursor oscillating around the target. Errors above 1.5 radii are corrected without overshoot." });
    d('smoothing', { ...strafe0, key: 'sfCorrScatter', type: 'num', def: 14, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: "Along scatter",
        desc: "Random error of each correction along the motion, as a percentage of the radius." });
    d('smoothing', { ...strafe0, key: 'sfCorrSide', type: 'num', def: 20, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: "Side scatter",
        desc: "Random error of each correction across the motion, as a percentage of the radius. Measured vertical spread: 21%." });
    const strafe12 = { section: 'Tracking', sub: "Strafe Tracking: wall bounces", traceOnly: true, strafeOnly: true };
    d('smoothing', { ...strafe12, key: 'sfWallRead', type: 'num', def: 99, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: "Wall bounces read",
        desc: "Share of wall bounces the player sees coming. Measured: 96% of the bounces were turned in time (the rest were missed because of a random reversal just before). The walls come from the game field and are also learned from repeated reversals at the same place." });
    d('smoothing', { ...strafe12, key: 'sfWallLead', type: 'num', def: 117, min: 0, max: 250, step: 1, dec: 0, unit: ' ms', label: "Wall turn lead",
        desc: "How long before the target touches the wall the hand starts to turn. Measured: the cursor slows down from about 100 ms before and changes direction about 14 ms after the bounce." });
    d('smoothing', { ...strafe12, key: 'sfWallTurn', type: 'num', def: 225, min: 60, max: 500, step: 1, dec: 0, unit: ' ms', label: "Wall turn duration",
        desc: "Duration of the change of direction at a wall (and of a guessed random reversal)." });
    const strafe16 = { section: 'Tracking', sub: "Strafe Tracking: random reversals", traceOnly: true, strafeOnly: true };
    d('smoothing', { ...strafe16, key: 'sfGuess', type: 'num', def: 10, min: 0, max: 100, step: 1, dec: 0, unit: '%', label: "Random reversals guessed",
        desc: "Share of random (mid-field) reversals the player turns with in time. Measured: 12%. The rest are unread: the cursor keeps going the old way, brakes and returns with a flick." });
    d('smoothing', { ...strafe16, key: 'sfGuessDelay', type: 'num', def: 41, min: 0, max: 150, step: 1, dec: 0, unit: ' ms', label: "Guessed turn delay",
        desc: "Delay of the turn when a random reversal is guessed." });
    d('smoothing', { ...strafe16, key: 'sfReaction', type: 'num', def: 85, min: 30, max: 300, step: 1, dec: 0, unit: ' ms', label: "Unread reaction",
        desc: "How long the cursor keeps going the old way at full speed before braking. Measured: full speed for about 90 ms, change of direction at 142 ms." });
    d('smoothing', { ...strafe16, key: 'sfReactionJitter', type: 'num', def: 1.3, min: 0, max: 100, step: 0.1, dec: 1, unit: ' ms', label: "Reaction variation",
        desc: "Random variation of that reaction (standard deviation). The reaction also varies with the game frame in which the reversal is seen." });
    d('smoothing', { ...strafe16, key: 'sfBrakeTime', type: 'num', def: 50, min: 5, max: 200, step: 1, dec: 0, unit: ' ms', label: "Braking time",
        desc: "Time to stop the hand after noticing the reversal. Measured: about 50 ms." });
    d('smoothing', { ...strafe16, key: 'sfReturnTime', type: 'num', def: 143, min: 60, max: 400, step: 1, dec: 0, unit: ' ms', label: "Return flick duration",
        desc: "Duration of the flick back to the target after braking. Measured: the cursor is furthest away (5.4 radii) 166 ms after the reversal, peaks at about 80 radii per second and is back on the target at 274 ms." });
    d('smoothing', { ...strafe16, key: 'sfReturnJitter', type: 'num', def: 30, min: 0, max: 60, step: 1, dec: 0, unit: '%', label: "Return time variation",
        desc: "Random variation of the return flick duration (standard deviation)." });
    d('smoothing', { ...strafe16, key: 'sfReturnOver', type: 'num', def: 42, min: -50, max: 150, step: 1, dec: 0, unit: '%', label: "Return flick overshoot",
        desc: "How far the return flick lands past the target in its new direction, as a percentage of the radius. Measured: about 60% at most, then the pursuit takes it back." });
    d('smoothing', { ...strafe16, key: 'sfReturnScatter', type: 'num', def: 38, min: 0, max: 150, step: 1, dec: 0, unit: '%', label: "Return flick scatter",
        desc: "Random error of the return flick endpoint, as a percentage of the radius." });
    const adaptive = { ...trace,  };
    d('smoothing', { ...adaptive, key: 'traceAmplitude', type: 'num', def: 115, min: 25, max: 180, step: 1, unit: '%', label: 'Amplitude',
        desc: 'Scales the recorded corrections around the aim point. Each preset loads the value that reproduces its recording; 100% is the raw recorded scale. Offset limit still applies. High values may take the cursor outside the circle.' });
    d('smoothing', { ...trace, enable: v => v.traceCategory !== 'strafeTracking', key: 'traceAway', type: 'num', def: 100, min: 0, max: 200, step: 5, dec: 0, unit: '%', label: 'Off-centre',
        desc: 'Tracking Medium: how far from the middle of the ball the cursor wanders. It widens the small movements near the middle and holds the big ones before the edge, so the cursor spends less time on the exact centre without leaving the ball more often. The recorded players were within a quarter of the radius 15 to 23% of the time; without this Hydrogen was there about 31%. 0 turns it off; above 100% it goes further from the middle and loses points.' });
    d('smoothing', { ...adaptive, key: 'traceEntropy', type: 'num', def: 75, min: 0, max: 100, step: 1, unit: '%', label: 'Entropy',
        desc: 'At 0% each correction takes the closest match. Higher values allow more compatible alternatives while avoiding recent sections. The choice stays fixed throughout each gesture.' });
    d('smoothing', { ...trace, key: 'traceMiss', scope: 'page', type: 'num', def: 0, min: 0, max: 100, step: 1, unit: '%', label: 'Miss intensity',
        desc: 'Strength of the recorded misses of the preset (its long sweep, short flick and drift). 0% disables them. Open Miss behavior for triggers, chance and timing. Dynamic point and adjustment flicks take priority.' });
    d('smoothing', { ...trace, key: 'traceResponse', type: 'num', def: 16, min: 6, max: 80, unit: 'ms', label: 'Smoothing time',
        desc: 'Lower values react sooner. Higher values round off turns and take longer to settle. The response uses elapsed time, independently of the display refresh rate.' });
    d('smoothing', { ...trace, strafeAlso: true, key: 'traceInitialFlick', type: 'bool', def: true, label: 'Initial flick',
        desc: 'When tracking starts (the game begins, the target appears or you turn the assist on) and the cursor is far from the target, it first flicks onto it like a person does: a short reaction, then the recorded opening flick of the Exact Aiming player (Trained AI Flicking), following the target while it moves. Tracking takes over once the cursor is on the target. Off: the tracking pulls the cursor to the target directly.' });
    d('smoothing', { ...trace, strafeAlso: true, enable: v => v.traceInitialFlick, key: 'traceFlickSpeed', type: 'num', def: 60, min: 20, max: 150, step: 1, dec: 0, unit: '%', label: 'Initial flick speed',
        desc: 'Speed of the initial flick. 100% is what earlier versions did on an enlarged page. For a flick of 820 px: 100% takes about 0.18 s, 60% about 0.27 s, 40% about 0.4 s and 20% about 0.7 s. The page zoom no longer changes it.' });
    d('smoothing', { ...trace, strafeAlso: true, enable: v => v.traceInitialFlick, key: 'traceFlickReact', type: 'num', def: 205, min: 60, max: 800, step: 5, dec: 0, unit: ' ms', label: 'Initial flick reaction',
        desc: 'Average time between the target appearing and the start of the initial flick. Every run varies it by up to 22%.' });
    d('smoothing', { ...trace, enable: v => v.traceInitialFlick, key: 'traceFlickSpread', type: 'num', def: 100, min: 0, max: 200, step: 5, dec: 0, unit: '%', label: 'Initial flick spread',
        desc: 'How far from the center the initial flick lands. Every flick picks a different point: usually inside the target, more often short than long, and sometimes just outside it. The cursor then drifts in over 0.5 to 1 s. 0 always aims at the exact center.' });
    d('smoothing', { ...trace, enable: v => v.traceInitialFlick, key: 'traceFlickLand', type: 'num', def: 220, min: 0, max: 600, step: 10, dec: 0, unit: ' ms', label: 'Initial flick landing',
        desc: 'Time to settle onto the target after the initial flick. The cursor follows the target at once and closes the remaining distance gradually. 0 closes it immediately, as earlier versions did, which looks like a jump.' });
    d('smoothing', { ...trace, key: 'traceLag', type: 'num', def: 12, min: 0, max: 60, step: 1, dec: 0, unit: ' ms', label: 'Reaction lag',
        desc: 'How far the cursor trails the moving target, in ms of its motion. The game checks each hit with the position the cursor had about 6 ms before, so at 15 ms (the recorded value) Hydrogen was a third of a radius behind when it counted: 7 of every 10 missed moments were on the back side of the ball, against 4 or 5 for the players of the recordings. At 4 ms (Score 6140) it still trails the ball a little, like a person, and keeps those points. 0 follows without delay. While playing Tracking Medium, Hydrogen measures the real delay on the page and corrects it by itself.' });
    d('smoothing', { ...trace, key: 'traceLimit', type: 'num', def: 110, min: 10, max: 350, unit: '%', label: 'Offset limit',
        desc: 'Maximum requested offset from the aim point as a percentage of the target radius. 100% reaches the edge. 200% allows the longest recorded miss. Use up to 350% for boosted turns or wall rebounds. Actual movement can lag behind.' });
    const misses = { ...trace, sub: 'Trained AI Tracking', group: 'Miss behavior', missSetting: true,
        enable: v => v.traceMiss > 0 && v.traceMissTrigger.length > 0 };
    d('smoothing', { ...misses, key: 'traceMissTrigger', type: 'multi', scope: 'page', def: ['brake'], label: 'Miss triggers',
        enable: () => true,
        choices: [
            ['brake', 'Recorded braking', 'Use the three measured deceleration patterns. When a selected wall is near, wait for the rebound.'],
            ['turn', 'Open turns', 'Use a horizontal reversal away from a detected side wall. Without field bounds, horizontal reversals count as open turns.'],
            ['left', 'Left wall', 'Use a confirmed reversal at the left edge of the playfield. Requires a detectable field.'],
            ['right', 'Right wall', 'Use a confirmed reversal at the right edge of the playfield. Requires a detectable field.']
        ],
        desc: 'Select any combination. A single movement can trigger only one excursion. Clear all to keep the base trace. Miss intensity must be above zero for extra misses.' });
    d('smoothing', { ...misses, key: 'traceMissChance', type: 'num', def: 100, min: 0, max: 100, unit: '%', label: 'Miss chance',
        desc: 'One draw per eligible event. 100% plays each eligible miss and 0% skips them all. Intensity controls the strength of a miss after it is chosen.' });
    d('smoothing', { ...misses, key: 'traceMissShape', type: 'choice', def: 'auto', label: 'Miss shape',
        choices: [['auto','Automatic (varied)'], ['sweep','Long sweep'], ['brake','Short flick'], ['drift','Drift and return']],
        desc: 'Automatic builds every miss from two of the 44 misses measured in the human recordings, with its own distance, speed and shape, and sends the cursor where a late hand goes: on along the old path while the target brakes or turns. The other options always replay the same recorded motion.' });
    d('smoothing', { ...misses, key: 'traceMissReach', type: 'num', def: 100, min: 25, max: 175, unit: '%', label: 'Miss distance',
        desc: 'Scales only the recorded miss. 100% keeps its original distance. Raise Offset limit as well to allow longer excursions. The normal path between misses stays unchanged.' });
    d('smoothing', { ...misses, key: 'traceMissVariety', type: 'num', def: 100, min: 0, max: 200, unit: '%', label: 'Miss variety',
        desc: 'How much every miss differs from the others in distance, speed, direction and shape. 100% spreads them like the human recordings (peak at 1.1 to 2 radii). Used by the Automatic shape. 0% repeats very similar misses.' });
    d('smoothing', { ...misses, key: 'traceTurnSpeed', type: 'num', def: 4, min: 1, max: 25, unit: ' r/s', label: 'Min. turn speed',
        enable: v => misses.enable(v) && v.traceMissTrigger.some(k => k !== 'brake'),
        desc: 'Minimum incoming horizontal speed in target radii per second. Increase this to ignore slow turns. Recorded braking uses its own thresholds.' });
    d('smoothing', { ...misses, key: 'traceMissOut', type: 'num', def: 100, min: 40, max: 200, unit: '%', label: 'Outbound speed',
        desc: 'Speed from the start of a miss to its farthest point. Lower values stretch the outward movement without slowing normal tracking.' });
    d('smoothing', { ...misses, key: 'traceMissHold', type: 'num', def: 0, min: 0, max: 150, unit: ' ms', label: 'Peak hold',
        desc: 'Extra time at peak offset before the corrective flick. The target can still move. Zero keeps the timing of the recording.' });
    d('smoothing', { ...misses, key: 'traceMissReturn', type: 'num', def: 100, min: 40, max: 240, unit: '%', label: 'Return speed',
        desc: 'Speed of the corrective flick after the peak. Above 100% returns sooner. Smoothing time still softens the movement.' });
    d('smoothing', { ...misses, key: 'traceMissCooldown', type: 'num', def: 400, min: 100, max: 1500, unit: ' ms', label: 'Miss cooldown',
        desc: 'Minimum time between starts on the same target. An active miss must finish and settle before another can start. The Score sets it, but your own value is kept when it is longer (fewer misses).' });
    d('smoothing', { section: 'Tracking', key: 'smoothnessEnabled', type: 'bool', def: false, label: 'Enable per-axis smoothness',
        desc: 'Enables independent horizontal and vertical smoothness. Off: Smoothness X/Y are not used.' });
    d('smoothing', { section: 'Tracking', key: 'smoothnessX', type: 'num', def: 0, min: 0, max: 1, step: 0.001, dec: 3, label: 'Smoothness X', enable: v => v.smoothnessEnabled,
        desc: '0 = no extra smoothing; 1 = does not move horizontally.' });
    d('smoothing', { section: 'Tracking', key: 'smoothnessY', type: 'num', def: 0, min: 0, max: 1, step: 0.001, dec: 3, label: 'Smoothness Y', enable: v => v.smoothnessEnabled,
        desc: '0 = no extra smoothing; 1 = does not move vertically.' });
    d('smoothing', { section: 'Tracking', key: 'strength', type: 'num', def: 1, min: 0, max: 1, step: 0.01, dec: 2, label: 'Strength', desc: 'Final multiplier of the movement.' });
    d('smoothing', { section: 'Flick', key: 'flickEnabled', type: 'bool', def: false, label: 'Independent flick speed',
        desc: 'On: the first move toward a newly found target uses its own speed (the flick smoothing below), independent of the tracking smoothing, all the way until the cursor is close to the target; in the last few pixels it fades smoothly into tracking. With "Only targets inside the FOV" on, the flick starts the moment a target is found inside the FOV; with it off, it starts when the assist picks a target, wherever it is. Off: everything uses the tracking smoothing.' });
    d('smoothing', { section: 'Flick', key: 'flickOnSwitch', type: 'bool', def: true, label: 'Flick when switching target', enable: flickOn,
        desc: 'On: also flicks when the assist switches to another target while already aiming. Off: only when a target is found from scratch.' });
    d('smoothing', { section: 'Flick', sub: 'Flick smoothing', key: 'flickSmoothMode', type: 'choice', def: 'exponential', label: 'Flick mode', choices: MODE_CHOICES, enable: flickOn });
    d('smoothing', { section: 'Flick', sub: 'Flick smoothing', key: 'flickSpeed', type: 'num', def: 30, min: 1, max: 120, step: 1, label: 'Speed (Exponential)',
        enable: v => v.flickEnabled && v.flickSmoothMode === 'exponential' });
    d('smoothing', { section: 'Flick', sub: 'Flick smoothing', key: 'flickFactor', type: 'num', def: 0.3, min: 0.01, max: 1, step: 0.01, dec: 2, label: 'Factor per 16 ms (Factor)',
        enable: v => v.flickEnabled && v.flickSmoothMode === 'factor' });
    d('smoothing', { section: 'Flick', sub: 'Flick smoothing', key: 'flickPixelsPerSecond', type: 'num', def: 2000, min: 100, max: 10000, step: 100, unit: 'px/s', label: 'Pixels/s (Constant)',
        enable: v => v.flickEnabled && v.flickSmoothMode === 'constant' });
    d('smoothing', { section: 'Flick', sub: 'Flick smoothing', key: 'flickSmoothness', type: 'num', def: 0, min: 0, max: 1, step: 0.01, dec: 2, label: 'Smoothness', enable: flickOn,
        desc: 'Extra smoothing of the flick. 0 = none.' });
    d('smoothing', { section: 'Flick', sub: 'Flick smoothing', key: 'flickStrength', type: 'num', def: 1, min: 0, max: 1, step: 0.01, dec: 2, label: 'Strength', enable: flickOn,
        desc: 'Final multiplier of the flick.' });

    const tsOn = v => v.timeEnabled;
    d('time', { section: 'Timescale', key: 'timeEnabled', type: 'bool', def: false, label: 'Enable Timescale',
        desc: 'Changes the speed of time inside the pages (animations, timers, clocks). Off by default.' });
    d('time', { section: 'Timescale', key: 'timeSpeed', type: 'num', def: 0.8, min: 0.01, max: 10, step: 0.01, dec: 2, unit: 'x', label: 'Speed', enable: tsOn,
        desc: 'Below 1 = slow motion; above 1 = faster. Timers the page had already created keep their delay.' });
    d('time', { section: 'What is scaled', key: 'tsTimers', type: 'bool', def: true, label: 'setTimeout / setInterval', enable: tsOn });
    d('time', { section: 'What is scaled', key: 'tsPerfNow', type: 'bool', def: true, label: 'performance.now', enable: tsOn });
    d('time', { section: 'What is scaled', key: 'tsDateNow', type: 'bool', def: true, label: 'Date.now / new Date', enable: tsOn });
    d('time', { section: 'What is scaled', key: 'tsTimeOrigin', type: 'bool', def: true, label: 'performance.timeOrigin', enable: tsOn });
    d('time', { section: 'What is scaled', key: 'tsRafTs', type: 'bool', def: true, label: 'requestAnimationFrame timestamp', enable: tsOn });
    d('time', { section: 'What is scaled', key: 'tsEventTs', type: 'bool', def: false, label: 'event.timeStamp', enable: tsOn });

    const APPEARANCE_DEFAULTS = {
        fontName: '', fontSize: 13, fontStyle: 'Regular', textColor: '#E6EAF0', backColor: '#14181F', accentColor: '#2B97EB',
        panelOpacity: 0.78, backgroundPath: '', iconPath: '', topMost: false
    };
    const FONT_STYLES = ['Regular', 'Bold', 'Italic', 'Bold italic'];
    const LEGACY_FONT_STYLES = { Negrita: 'Bold', Cursiva: 'Italic', 'Negrita cursiva': 'Bold italic' };
    function fontStyleOf(v) {
        const s = typeof v === 'string' ? (LEGACY_FONT_STYLES[v] || v) : '';
        return FONT_STYLES.includes(s) ? s : undefined;
    }

    function clampNumber(value, min, max, fallback) {
        const n = Number(value);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, n));
    }

    function coerce(def, value) {
        if (value === undefined || value === null || !def) return undefined;
        switch (def.type) {
            case 'bool': return typeof value === 'boolean' ? value : undefined;
            case 'num': {
                const n = Number(value);
                if (!Number.isFinite(n)) return undefined;
                const c = Math.max(def.min, Math.min(def.max, n));
                return def.dec > 0 ? Number(c.toFixed(def.dec)) : Math.round(c);
            }
            case 'choice': return def.choices.some(c => c[0] === value) ? value : undefined;
            case 'multi': {
                if (typeof value === 'string') {
                    switch (value) {
                        case 'recorded': return ['brake'];
                        case 'turns': return ['turn', 'left', 'right'];
                        case 'walls': return ['left', 'right'];
                        case 'auto': return ['brake', 'turn', 'left', 'right'];
                        default: return undefined;
                    }
                }
                if (!Array.isArray(value)) return undefined;
                const selected = def.choices.map(item => item[0]).filter(key => value.includes(key));
                return selected.length || !value.length ? selected : undefined;
            }
            case 'order': {
                const list = Array.isArray(value) ? value : (typeof value === 'string' ? [value] : null);
                if (!list) return undefined;
                const out = [];
                for (const it of list) {
                    if (!def.choices.some(c => c[0] === it) || out.includes(it)) continue;
                    if ((def.exclusive || []).some(g => g.includes(it) && g.some(o => o !== it && out.includes(o)))) continue;
                    out.push(it);
                }
                return out.length ? out : undefined;
            }
            case 'color': return (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) ? value.toUpperCase() : undefined;
            case 'key': {
                const v = (typeof value === 'string') ? value.trim().toLowerCase() : '';
                return /^[a-z0-9]$/.test(v) ? v : undefined;
            }
            case 'text': {
                const v = (typeof value === 'string') ? value.trim() : '';
                return v ? v : undefined;
            }
            default: return undefined;
        }
    }

    function settingDefs() { return DEFS.filter(x => x.key); }
    function defaults() {
        const o = {};
        for (const x of settingDefs()) o[x.key] = Array.isArray(x.def) ? x.def.slice() : x.def;
        return o;
    }

    function normalize(data, base) {
        const src = data || {};
        const fallback = base || defaults();
        const out = {};
        for (const x of settingDefs()) {
            const v = coerce(x, src[x.key]);
            const f = v === undefined ? fallback[x.key] : v;
            out[x.key] = Array.isArray(f) ? f.slice() : f;
        }
        const preset = TRACE_PRESETS[out.tracePreset];
        if (preset && preset.category !== out.traceCategory) out.traceCategory = preset.category;
        const level = levelOf(out);
        if (level !== null) out.aimSkill = level;
        if (out.selectKey === out.toggleKey) out.toggleKey = out.selectKey === 'e' ? 't' : 'e';
        if (out.autoClickKey === out.selectKey || out.autoClickKey === out.toggleKey) {
            out.autoClickKey = ['r', 'f', 'g', 'q', 'x', 'z'].find(k => k !== out.selectKey && k !== out.toggleKey) || 'r';
        }
        return out;
    }

    function migrate(data) {
        const d2 = Object.assign({}, data || {});
        if (d2.traceMissTrigger !== undefined) {
            d2.traceMissTrigger = coerce(BY_KEY.traceMissTrigger, d2.traceMissTrigger);
        }
        if (d2.tracePreset === 'original' || d2.traceLearning1 !== undefined || d2.traceAdaptive !== undefined || d2.traceAmount !== undefined) {
            if (!TRACE_PRESETS[d2.tracePreset] || TRACE_PRESETS[d2.tracePreset].category !== 'trackingMedium') {
                if (d2.traceCategory !== 'strafeTracking') { d2.tracePreset = 'celestialRun'; d2.traceCategory = 'trackingMedium'; }
            }
            const p = TRACE_PRESETS[d2.tracePreset];
            if (p && p.category === 'trackingMedium') Object.assign(d2, JSON.parse(JSON.stringify(p.values)));
            for (const k of ['traceLearning1', 'traceAdaptive', 'traceAmount', 'traceTempo', 'traceRotate', 'traceWallReach']) delete d2[k];
        }
        if (d2.tracePreset === 'medium6007' || d2.tracePreset === 'medium1' || d2.tracePreset === 'medium6042' || d2.tracePreset === 'medium6kCelestial') {
            d2.tracePreset = 'celestialRun'; d2.traceCategory = 'trackingMedium';
            Object.assign(d2, JSON.parse(JSON.stringify(TRACE_PRESETS.celestialRun.values)));
        } else if (d2.sfHandJitter === undefined && TRACE_PRESETS[d2.tracePreset] && TRACE_PRESETS[d2.tracePreset].category === 'strafeTracking') {
            Object.assign(d2, JSON.parse(JSON.stringify(TRACE_PRESETS[d2.tracePreset].values)));
        } else if ((d2.traceLag === undefined || d2.traceInitialFlick === undefined) && TRACE_PRESETS[d2.tracePreset] && TRACE_PRESETS[d2.tracePreset].category === 'trackingMedium') {
            Object.assign(d2, JSON.parse(JSON.stringify(TRACE_PRESETS[d2.tracePreset].values)));
        } else if (d2.tracePreset === 'celestialRun' && d2.traceAmplitude === 105 && d2.traceMissChance === 25 && d2.traceMissReturn === 160) {
            Object.assign(d2, { traceAmplitude: 97, traceMissChance: 38, traceMissReturn: 145 });
        }
        if (d2.fmStill === undefined && Number(d2.fmCentre) === 35) d2.fmCentre = 25;
        if (Number(d2.priorityAgeRate) === 536) d2.priorityAgeRate = 420;
        if (Number(d2.fmChoiceNoise) === 180) d2.fmChoiceNoise = 165;
        if (d2.smoothMode !== undefined && d2.traceMissVariety === undefined) {
            if (Number(d2.fmLaunch) === 14) d2.fmLaunch = 24;
            if (d2.tracePreset === 'celestialRun' && Number(d2.traceMissReach) === 150) {
                d2.traceMissReach = 100;
                if (Number(d2.traceMissReturn) === 145) d2.traceMissReturn = 100;
                if (Number(d2.traceLimit) === 200) d2.traceLimit = 230;
                if (Number(d2.traceMissChance) === 38) d2.traceMissChance = 30;
                if (Array.isArray(d2.traceMissTrigger) && d2.traceMissTrigger.join() === 'brake,turn') d2.traceMissTrigger = ['brake', 'turn', 'left', 'right'];
                const w = Object.assign(defaults(), d2);
                if (Number(d2.aimSkill) > 0 && skillGroup(w) === 'medium') Object.assign(d2, skillValues(w, d2.aimSkill));
            }
        }
        if (d2.tracePreset === 'celestialRun' && Array.isArray(d2.traceMissTrigger) && d2.traceMissTrigger.join() === 'brake,turn' &&
            Number(d2.traceMissChance) === Math.round(46 - 30 * (d2.smoothMode === 'videoTrace' ? oldSkillLevel(d2.aimSkill) : 0))) {
            d2.traceMissTrigger = ['brake', 'turn', 'left', 'right'];
            d2.traceMissChance = 30;
            const w = Object.assign(defaults(), d2);
            if (Number(d2.aimSkill) > 0 && skillGroup(w) === 'medium') Object.assign(d2, skillValues(w, d2.aimSkill));
        }
        if (d2.smoothMode !== undefined && d2.fmDwell === undefined) {
            const w = Object.assign(defaults(), d2);
            if (Number(d2.aimSkill) > 0) {
                const g = skillGroup(w), b = skillBase(w);
                if (g) for (const k of { flicking: [], strafe: ['sfGuess', 'sfGuessDelay', 'sfReturnOver'], medium: ['traceMiss', 'traceLimit'] }[g]) d2[k] = b[k];
                Object.assign(d2, skillValues(w, d2.aimSkill));
            }
        }
        if (d2.fmScoreForce === undefined && Number(d2.aimSkill) > 0) {
            const w = Object.assign(defaults(), d2), g = skillGroup(w);
            d2.aimSkill = Math.min(SKILL_MAX, Math.max(1, Math.round(SKILL_MAX * oldSkillLevel(d2.aimSkill) / (SKILL_TOP[g] || 1))));
            if (g) Object.assign(d2, skillValues(w, d2.aimSkill));
        }
        if (Number(d2.aimSkill) > 0) {
            const w = Object.assign(defaults(), d2), g1 = skillLevel(d2.aimSkill, 'medium');
            if (skillGroup(w) === 'medium' && Number(d2.traceMissChance) === Math.round(30 - 14 * g1) && Number(d2.traceMissCooldown) === Math.round(480 + 220 * g1)) {
                const next = skillValues(w, d2.aimSkill);
                d2.traceMissChance = next.traceMissChance; d2.traceMissCooldown = next.traceMissCooldown;
            }
        }
        if (d2.smoothMode !== undefined && d2.fmPress === undefined) {
            if (d2.fmScenario === undefined || d2.fmScenario === 'exactAiming') {
                const auto = d2.fmAutoClick, fresh = JSON.parse(JSON.stringify(FLICK_SCENARIOS.exactAiming.values));
                if (Number(d2.fmScoreTarget) !== 39500 && Number.isFinite(Number(d2.fmScoreTarget))) delete fresh.fmScoreTarget;
                if (d2.smoothMode !== 'flicking') for (const k of ['priorityOrder', 'priorityMode', 'onlyInFov']) delete fresh[k];
                Object.assign(d2, fresh);
                if (auto !== undefined) d2.fmAutoClick = auto;
            }
            if (d2.tracePreset === undefined || d2.tracePreset === 'celestialRun') {
                const w = Object.assign(defaults(), d2, { smoothMode: 'videoTrace', traceCategory: 'trackingMedium', tracePreset: 'celestialRun' });
                if (Number(d2.aimSkill) > 0) Object.assign(d2, skillValues(w, d2.aimSkill));
            }
            const w = Object.assign(defaults(), d2);
            if (Number(d2.aimSkill) > 0 && skillGroup(w)) Object.assign(d2, skillValues(w, d2.aimSkill));
        }
        if (d2.smoothMode !== undefined && d2.fmSoft === undefined) {
            if (d2.fmScenario === undefined || d2.fmScenario === 'exactAiming') {
                const auto = d2.fmAutoClick, press = d2.fmPress, fresh = JSON.parse(JSON.stringify(FLICK_SCENARIOS.exactAiming.values));
                if (d2.smoothMode !== 'flicking') for (const k of ['priorityOrder', 'priorityMode', 'onlyInFov']) delete fresh[k];
                Object.assign(d2, fresh);
                if (auto !== undefined) d2.fmAutoClick = auto;
                if (press !== undefined) d2.fmPress = press;
            } else d2.fmSoft = 100;
            const w = Object.assign(defaults(), d2);
            if (Number(d2.aimSkill) > 0 && skillGroup(w) === 'flicking') Object.assign(d2, skillValues(w, d2.aimSkill));
        }
        if (d2.smoothMode !== undefined && d2.fmStartPace === undefined) {
            const v = FLICK_SCENARIOS.exactAiming.values;
            if (d2.fmScenario === undefined || d2.fmScenario === 'exactAiming') {
                for (const k of ['fmStartPace', 'fmScoreTarget', 'fmScoreSpread', 'fmReplaySpeed', 'fmSoft']) d2[k] = v[k];
                const w = Object.assign(defaults(), d2, { smoothMode: 'flicking', fmScenario: 'exactAiming' });
                if (Number(d2.aimSkill) > 0) d2.fmReplaySpeed = skillValues(w, d2.aimSkill).fmReplaySpeed;
            } else d2.fmStartPace = 100;
        }
        if (d2.smoothMode !== undefined && d2.fmByScore === undefined) {
            if (d2.fmScenario === undefined || d2.fmScenario === 'exactAiming') {
                const auto = d2.fmAutoClick, fresh = JSON.parse(JSON.stringify(FLICK_SCENARIOS.exactAiming.values));
                if (d2.smoothMode !== 'flicking') for (const k of ['priorityOrder', 'priorityMode', 'onlyInFov']) delete fresh[k];
                Object.assign(d2, fresh);
                if (auto !== undefined) d2.fmAutoClick = auto;
            } else d2.fmByScore = false;
        }
        if (d2.smoothMode !== undefined && d2.fmMisses === undefined) {
            if (d2.fmScenario === undefined || d2.fmScenario === 'exactAiming') {
                const auto = d2.fmAutoClick, fresh = JSON.parse(JSON.stringify(FLICK_SCENARIOS.exactAiming.values));
                if (d2.smoothMode !== 'flicking') for (const k of ['priorityOrder', 'priorityMode', 'onlyInFov']) delete fresh[k];
                Object.assign(d2, fresh);
                if (auto !== undefined) d2.fmAutoClick = auto;
            } else d2.fmMisses = Math.min(40, Math.max(0, Math.round(12.4 * (Number.isFinite(Number(d2.fmEdgeMiss)) ? Number(d2.fmEdgeMiss) : 1.9)) / 2));
            delete d2.fmEdgeMiss;
        }
        if (d2.smoothMode !== undefined && d2.fmMicroControl === undefined) d2.fmMicroControl = BY_KEY.fmMicroControl.def;
        if (d2.smoothMode !== undefined && d2.fmPathControl === undefined) d2.fmPathControl = BY_KEY.fmPathControl.def;
        if (d2.smoothMode !== undefined && d2.fmCadence === undefined) d2.fmCadence = BY_KEY.fmCadence.def;
        if (d2.smoothMode !== undefined && d2.fmDecisions === undefined) d2.fmDecisions = BY_KEY.fmDecisions.def;
        if (d2.smoothMode !== undefined && d2.fmBrakeControl === undefined) d2.fmBrakeControl = BY_KEY.fmBrakeControl.def;
        if (Number(d2.aimSkill) > 0 && Number(d2.traceLag) === 15 && (d2.tracePreset === undefined || d2.tracePreset === 'celestialRun')) {
            const w = Object.assign(defaults(), d2, { smoothMode: 'videoTrace', traceCategory: 'trackingMedium', tracePreset: 'celestialRun' });
            Object.assign(d2, skillValues(w, d2.aimSkill));
        }
        if (d2.smoothMode !== undefined && d2.mdScore === undefined) {
            const g = skillGroup(Object.assign(defaults(), d2));
            d2.mdScore = g === 'medium' ? scoreAtLevel(g, d2.aimSkill) : BY_KEY.mdScore.def;
            d2.sfScore = g === 'strafe' ? scoreAtLevel(g, d2.aimSkill) : BY_KEY.sfScore.def;
        }
        for (const k of Object.keys(d2)) if (k === 'traceModel' || /^model[A-Z]/.test(k)) delete d2[k];
        if (d2.sfRead !== undefined || d2.sfFollow !== undefined || d2.sfWobble !== undefined) for (const k of Object.keys(d2)) if (/^sf[A-Z]/.test(k)) delete d2[k];
        if (d2.priorityOrder === undefined && typeof d2.priority === 'string') d2.priorityOrder = [d2.priority];
        if (d2.hitboxAimPoint === 'dynamic') { if (d2.dynamicTargetPoint === undefined) d2.dynamicTargetPoint = true; }
        if (d2.fovRadius === undefined && Number.isFinite(Number(d2.fovPx))) {
            const px = Number(d2.fovPx);
            if (px > 0) d2.fovRadius = px; else if (d2.onlyInFov === undefined) d2.onlyInFov = false;
        }
        if (d2.showFov === undefined && typeof d2.fovVisible === 'boolean') d2.showFov = d2.fovVisible;
        const num = x => (Number.isFinite(Number(x)) ? Number(x) : NaN);
        if (d2.outsideSpeedScale === undefined && num(d2.outsideSpeed) > 0) d2.outsideSpeedScale = Math.sqrt(num(d2.outsideSpeed) * 100);
        if (d2.outsideFactorScale === undefined && num(d2.outsideFactor) > 0) d2.outsideFactorScale = Math.sqrt(num(d2.outsideFactor)) * 100;
        if (d2.outsidePpsScale === undefined && num(d2.outsidePixelsPerSecond) > 0) d2.outsidePpsScale = Math.sqrt(num(d2.outsidePixelsPerSecond));
        return d2;
    }

    for (const def of DEFS) {
        const v = TRACE_PRESETS.celestialRun.values[def.key];
        if (def.traceOnly && !def.strafeOnly && v !== undefined) def.def = Array.isArray(v) ? v.slice() : v;
    }
    const SKILL_MAX = 100;
    const OLD_SKILL_MAX = 500;
    const SKILL_TOP = { strafe: 1, medium: 1 };
    const SKILL_TAU = 220;
    const SKILL_RULES = {
        strafe: { sfReaction: 66, sfBrakeTime: 44, sfReturnTime: 116, sfWallRead: 100, sfReturnScatter: 26, sfCorrScatter: 9, sfCorrSide: 10, sfSpeedNoise: 6, sfHandJitter: 100 },
        medium: { traceAmplitude: 61, traceLag: 0, traceMissChance: 3, traceMissCooldown: 680 }
    };
    function oldSkillLevel(skill) {
        const v = Math.min(OLD_SKILL_MAX, Math.max(0, Number(skill) || 0));
        return (1 - Math.exp(-v / SKILL_TAU)) / (1 - Math.exp(-OLD_SKILL_MAX / SKILL_TAU));
    }
    const SCORE_AT = [30000, 34000, 37000, 38500, 39500, 40500, 41500, 42600];
    const SCORE_SPREAD = [36, 31, 25, 22, 20, 17, 13, 10];
    const SCORE_MISS = [25, 20, 16.5, 14.5, 13.2, 12, 10, 8];
    const SCORE_SPEED = [76, 86, 93.5, 97.5, 99.5, 101.5, 103.3, 105.2];
    const SCORE_SPEED_SOFT = [87, 98, 106, 110.5, 111.5, 112.3, 113.5, 115];
    function between(x, xs, ys) {
        if (x <= xs[0]) return ys[0];
        for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
        return ys[ys.length - 1];
    }
    const LEVEL_AT = [0, 10, 20, 30, 40, 50, 65, 80, 100];
    const LEVEL_SCORE = {
        medium: [5810, 5930, 6000, 6058, 6110, 6142, 6176, 6189, 6200],
        strafe: [5205, 5225, 5243, 5263, 5283, 5305, 5333, 5361, 5400]
    };
    const LEVEL_KEY = { medium: 'mdScore', strafe: 'sfScore' };
    function levelOf(v) {
        const g = skillGroup(v), s = g ? Number(v[LEVEL_KEY[g]]) : NaN;
        return Number.isFinite(s) ? Math.round(10 * between(s, LEVEL_SCORE[g], LEVEL_AT)) / 10 : null;
    }
    function scoreAtLevel(g, level) { return 5 * Math.round(between(Number(level) || 0, LEVEL_AT, LEVEL_SCORE[g]) / 5); }
    function scoreValues(v) {
        if (v.fmByScore === false || v.fmScenario !== 'exactAiming') return {};
        const s = Number(v.fmScoreTarget) || 40500, q = Math.pow(Math.min(1, Math.max(0, ((Number(v.fmSoft) || 100) - 100) / 50)), 2.5);
        const a = between(s, SCORE_AT, SCORE_SPEED), b = between(s, SCORE_AT, SCORE_SPEED_SOFT);
        return { fmReplaySpeed: Math.round(a + (b - a) * q), fmSpread: Math.round(between(s, SCORE_AT, SCORE_SPREAD)), fmMisses: Math.round(2 * between(s, SCORE_AT, SCORE_MISS)) / 2 };
    }
    function skillLevel(skill, group) {
        const s = Math.min(1, Math.max(0, (Number(skill) || 0) / SKILL_MAX));
        return (group === 'medium' ? s * (2 - s) : s) * (SKILL_TOP[group] || 1);
    }
    function skillGroup(v) {
        if (v.smoothMode === 'videoTrace') return v.traceCategory === 'strafeTracking' ? 'strafe' : 'medium';
        return null;
    }
    function skillBase(v) {
        const g = skillGroup(v);
        if (!g) return null;
        const base = defaults();
        const p = g === 'flicking' ? FLICK_SCENARIOS[v.fmScenario] : TRACE_PRESETS[v.tracePreset];
        if (p && p.values) Object.assign(base, p.values);
        return base;
    }
    function skillValues(v, skill) {
        const g = skillGroup(v), base = skillBase(v), out = {};
        if (!g) return out;
        const g1 = skillLevel(skill, g);
        for (const [k, best] of Object.entries(SKILL_RULES[g])) {
            const def = BY_KEY[k], b = Number(base[k]);
            if (!def || !Number.isFinite(b)) continue;
            let x = b + (best - b) * g1;
            if (Number.isFinite(def.min)) x = Math.max(def.min, x);
            if (Number.isFinite(def.max)) x = Math.min(def.max, x);
            const dec = Number.isFinite(def.dec) ? def.dec : 0;
            out[k] = Math.round(x * Math.pow(10, dec)) / Math.pow(10, dec);
        }
        return out;
    }
    function pageKeys() {
        return settingDefs().filter(x => (x.scope === 'page' || x.page === 'general' || x.page === 'targets')).map(x => x.key);
    }
    function timescaleKeys() { return settingDefs().filter(x => x.page === 'time').map(x => x.key); }
    function categoryOfKey(key) { return BY_KEY[key] ? BY_KEY[key].cat : null; }

    return {
        UI_VERSION, TRACE_CATEGORIES, TRACE_PRESETS, SKILL_RULES, skillValues, scoreValues, FLICK_SCENARIOS, MODE_CHOICES, PRIORITY_CHOICES, PRIORITY_WEIGHTS, PAGES, CATEGORIES, LEGACY_CATEGORY, DEFS, BY_KEY, APPEARANCE_DEFAULTS, FONT_STYLES,
        clampNumber, coerce, settingDefs, defaults, normalize, migrate, fontStyleOf, pageKeys, timescaleKeys, categoryOfKey
    };
});