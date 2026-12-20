// The Reel engine tab of Settings > Voice and video (the 3D reels switch and the "Save finished 3D shots" switch): the pure rules and the words. Dependency-free (node built-ins only).
// public/v2/features/settings/reel.model.js turns what GET /api/engine-reels/status said (or that the call failed, or that this is a phone) into
// ONE state: ready, off, notSetUp, unchecked, laptopOnly; describeReel() gives that state its words from strings/en.settings.js (block `reel`).
// The tab is a field table entry (settings-b.fields.js, voice.reel) so the switches use the same edit store, save bar and Ctrl+S as every field.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/v2-settings-reel-logic.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const M = await import('../public/v2/features/settings/reel.model.js');
const F = await import('../public/v2/features/settings/settings-b.fields.js');
const L = await import('../public/v2/features/settings/settings-b.logic.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const T = STRINGS.settingsB;
const W = T.reel;

const on = (extra = {}) => ({ enabled: true, rootReady: true, missingTools: [], jobs: [], ...extra });

// ---------- the state ----------
test('a phone is read-only whatever the server said, and the page does not need to ask it', () => {
  for (const status of [null, on(), { enabled: false }, on({ missingTools: ['chrome'] })]) {
    assert.deepEqual(M.reelState({ laptop: false, status }), { state: 'laptopOnly', tone: 'off', missing: [], invalid: false });
  }
});

test('a status call that failed (or answered with something that is not a status) is "could not check"', () => {
  for (const status of [null, undefined, 'oops', 42, [], { rootReady: true }]) {
    assert.equal(M.reelState({ laptop: true, status }).state, 'unchecked', JSON.stringify(status));
  }
  assert.equal(M.reelState({ laptop: true, status: null }).tone, 'off');
});

test('the switch is off: "off" and neutral, even when something is also missing', () => {
  assert.deepEqual(M.reelState({ laptop: true, status: { enabled: false, rootReady: true, missingTools: [] } }), { state: 'off', tone: 'off', missing: [], invalid: false });
  assert.equal(M.reelState({ laptop: true, status: { enabled: false, rootReady: false, missingTools: ['chrome'] } }).state, 'off');
});

test('on, with nothing missing: ready (green)', () => {
  assert.deepEqual(M.reelState({ laptop: true, status: on() }), { state: 'ready', tone: 'ok', missing: [], invalid: false });
  assert.equal(M.reelState({ laptop: true, status: on({ missingTools: undefined }) }).state, 'ready', 'a server that says nothing about programs says nothing is missing');
});

test('on, with something missing: not set up (amber), the reels folder first, then the programs in the server order', () => {
  const r = M.reelState({ laptop: true, status: on({ rootReady: false, missingTools: ['chrome', 'rig'] }) });
  assert.deepEqual(r, { state: 'notSetUp', tone: 'warn', missing: ['reels', 'chrome', 'rig'], invalid: false });
  assert.deepEqual(M.reelState({ laptop: true, status: on({ missingTools: ['python'] }) }).missing, ['python']);
});

test('a program name the server could not read (missingTools null) is not set up with the invalid note, not "could not check"', () => {
  assert.deepEqual(M.reelState({ laptop: true, status: on({ missingTools: null }) }), { state: 'notSetUp', tone: 'warn', missing: [], invalid: true });
});

test('only ids the page knows are used (a made-up id from the server is dropped, so no server text reaches the page)', () => {
  const r = M.reelState({ laptop: true, status: on({ missingTools: ['chrome', 'D:\\secret\\thing.exe', '<b>x</b>', 7] }) });
  assert.deepEqual(r.missing, ['chrome']);
  assert.equal(M.reelState({ laptop: true, status: on({ missingTools: ['nonsense'] }) }).state, 'ready');
});

test('the result is a new frozen object every time (nothing is shared or changed)', () => {
  const status = on({ missingTools: ['chrome'] });
  const a = M.reelState({ laptop: true, status });
  const b = M.reelState({ laptop: true, status });
  assert.notEqual(a, b);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.missing));
  assert.deepEqual(status.missingTools, ['chrome']);
});

// ---------- the words ----------
test('describeReel: each state has its word, its tone and a calm note', () => {
  const say = (status, laptop = true) => M.describeReel(M.reelState({ laptop, status }), W);
  assert.deepEqual(say(on()), { word: 'Ready', tone: 'ok', note: '', showWhere: false });
  assert.deepEqual(say({ enabled: false }), { word: 'Switch is off', tone: 'off', note: W.notes.off, showWhere: false });
  assert.deepEqual(say(null), { word: 'Could not check', tone: 'off', note: W.notes.unchecked, showWhere: false });
  assert.deepEqual(say(on(), false), { word: 'Only on the laptop', tone: 'off', note: W.notes.laptopOnly, showWhere: false });
});

test('describeReel: what is missing is said in plain words with "was" or "were" and "and", first letter big, a full stop at the end', () => {
  const note = (missingTools, rootReady = true) => M.describeReel(M.reelState({ laptop: true, status: on({ missingTools, rootReady }) }), W).note;
  assert.equal(note(['chrome']), 'The Chrome program was not found.');
  assert.equal(note(['chrome', 'rhubarb']), 'The Chrome program and the lip-sync tool were not found.');
  assert.equal(note(['python']), 'Python was not found.');
  assert.equal(note(['chrome', 'python'], false), 'The reels folder, the Chrome program and Python were not found.');
  assert.equal(note(null), W.notes.invalid);
});

test('describeReel: the "where is it set" line shows only when a program (not just the reels folder) is missing or a name is not valid', () => {
  const show = (status) => M.describeReel(M.reelState({ laptop: true, status }), W).showWhere;
  assert.equal(show(on({ missingTools: ['chrome'] })), true);
  assert.equal(show(on({ missingTools: null })), true);
  assert.equal(show(on({ rootReady: false })), false, 'the reels folder is not a program');
  assert.equal(show(on()), false);
  assert.equal(show({ enabled: false }), false);
});

test('describeReel gives a notSetUp state with both a missing program and an invalid name both sentences', () => {
  const state = Object.freeze({ state: 'notSetUp', tone: 'warn', missing: Object.freeze(['chrome']), invalid: true });
  assert.equal(M.describeReel(state, W).note, `The Chrome program was not found. ${W.notes.invalid}`);
});

test('the words: plain English, no file name with an extension, no developer word, no path of this PC, and every state has a word', () => {
  const walk = (o) => Object.values(o).flatMap((v) => (v && typeof v === 'object' ? walk(v) : [String(v)]));
  for (const text of walk(W)) {
    assert.ok(text.trim() !== '', 'empty text');
    assert.doesNotMatch(text, /\.json\b|puppeteer|\bAPI\b|[A-Za-z]:\\/i, text);
  }
  for (const s of ['ready', 'off', 'notSetUp', 'unchecked', 'laptopOnly']) assert.ok(W.states[s], s);
  for (const id of ['reels', 'chrome', 'puppeteer', 'python', 'rhubarb', 'rig']) assert.ok(W.names[id], id);
  assert.match(W.where, /local-tools file/);
  assert.match(W.where, /Claude can set them up/);
  assert.match(W.classic, /\{address\}/);
  assert.equal(W.address, '/?ui=1');
  assert.match(W.classic, /Studio/);
  assert.match(W.classic, /Poori AI video/);
});

// ---------- the tab and the switch ----------
test('the Reel engine tab comes after Recordings and holds exactly the two switches, engineReels.enabled and engineReels.shotPromotion', () => {
  assert.deepEqual(F.TAB_ORDER.voice, ['voice', 'captions', 'video', 'sound', 'recordings', 'reel']);
  assert.deepEqual(F.FIELDS.voice.reel.map((d) => [d.path, d.kind]), [['engineReels.enabled', 'switch'], ['engineReels.shotPromotion', 'switch']]);
  assert.equal(M.REEL_PATH, 'engineReels.enabled');
  assert.equal(T.tabs.voice.reel, 'Reel engine');
});

test('the second switch is "Save finished 3D shots": a calm hint, off until turned on, and it never publishes', () => {
  const w = T.f['engineReels.shotPromotion'];
  assert.ok(w, 'the switch has its words');
  assert.equal(w.label, 'Save finished 3D shots');
  assert.ok(w.hint.length > 0 && w.hint.length <= 260, `hint is ${w.hint.length} characters`);
  for (const re of [/full-size/, /3D shot/, /off until you turn it on/, /never publishes/]) assert.match(w.hint, re);
  assert.doesNotMatch(w.hint, /\.json\b|puppeteer|\bAPI\b|shotPromotion|[A-Za-z]:\\/i);
});

test('the second switch is off when the setting is absent, and turning it on writes engineReels.shotPromotion = true (nothing else)', () => {
  const st = L.createEditStore({ settings: { engineReels: { enabled: true } } });
  assert.equal(Boolean(L.valueNow(st, 'engineReels.shotPromotion')), false, 'an old settings file has no key: off');
  assert.equal(L.valueNow(st, 'engineReels.enabled'), true);
  st.apply('engineReels.shotPromotion', true);
  assert.equal(L.valueNow(st, 'engineReels.shotPromotion'), true);
  const patch = L.buildPatch(st);
  assert.equal(patch.settings.engineReels.shotPromotion, true);
  assert.deepEqual(patch.settings, { engineReels: { shotPromotion: true } });
  assert.equal(patch.memory, null);
});

test('the switch has the classic name and a calm 2 to 3 sentence explanation: 3D reels from a reel folder, opens Chrome, memory and disk, off until turned on, publishes nothing', () => {
  const w = T.f['engineReels.enabled'];
  assert.equal(w.label, 'Reel engine (3D reels)');
  assert.ok(w.hint.length <= 260, `hint is ${w.hint.length} characters`);
  assert.equal(w.hint.split(/(?<=\.)\s+/).length, 3, 'three short sentences');
  for (const re of [/3D reels/, /reel folder/, /Chrome/, /memory/, /disk space/, /off until you turn it on/, /never publishes/]) assert.match(w.hint, re);
});

test('the classic Settings page had this switch under the same path with the same name (the coverage the other tests keep)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'js', 'views', 'setup.js'), 'utf8');
  assert.match(src, /\['engineReels\.enabled', 'Reel engine \(3D reels\)', 'checkbox'/);
});

test('files stay small and plain: the model has no import, no DOM and no inline style; the view draws no live region of its own', () => {
  const dir = path.join(ROOT, 'public', 'v2', 'features', 'settings');
  const model = fs.readFileSync(path.join(dir, 'reel.model.js'), 'utf8');
  assert.ok(model.split('\n').length <= 150, 'model is small');
  assert.doesNotMatch(model.replace(/\/\/.*$/gm, ''), /^\s*import\s|document\.|window\.|innerHTML/m);
  const view = path.join(dir, 'reel.view.js');
  if (fs.existsSync(view)) {
    const src = fs.readFileSync(view, 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(src.split('\n').length <= 200, 'view is small');
    assert.doesNotMatch(src, /role\s*[:=]\s*['"\\]*(status|alert|log)|aria-live|innerHTML\s*=|\bstyle\s*=/);
  }
});
