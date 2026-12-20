// P10 E2 (pacing hints): the rules (src/scripting/pacing.js, pure, no AI) and the dismissals (src/scripting/pacing-dismissals.js:
// audit_log rows, never edit_decisions). The numbers in PACING are provisional: one table, one edit.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/pacing.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { seedItem } from './p1b-fixtures.js';
import { PACING, capHints, findStills, spansOf } from '../src/scripting/pacing.js';
import { dismissHint, dismissedKeys } from '../src/scripting/pacing-dismissals.js';
import { syncLedger } from '../src/learning/ledger.js';
import { looksView } from '../src/looks/service.js';
import { fromLooks } from '../public/v5/features/script/script.data.js';

const HOUR = 3600 * 1000;
const START = Date.parse('2026-12-01T10:00:00.000Z');
const span = (over = {}) => ({ sceneId: 's1', line: 1, from: 0, to: 6, type: 'face', layout: null, words: 0, silent: false, ...over });

// ---- the table ----

test('the PACING table holds the provisional numbers, frozen, in one place', () => {
  assert.deepEqual({ ...PACING }, { stallSeconds: 5, readWordsPerSecond: 3, readLeadSeconds: 1, readGraceSeconds: 2, maxShown: 3, notNowHours: 72, auditWindowRows: 50000 });
  assert.ok(Object.isFrozen(PACING));
});

// ---- the rules ----

test('a 12 s page with 30 words on it holds 1 + 10 + 2 = 13 s: not flagged', () => {
  assert.deepEqual(findStills([span({ type: 'quote', from: 0, to: 12, words: 30 })]), []);
  assert.equal(findStills([span({ type: 'quote', from: 0, to: 14, words: 30 })]).length, 1, 'over 13 s it is flagged');
});

test('a 6 s decorative beat with no words is flagged (limit 5 s); exactly 5.0 s is not', () => {
  const hints = findStills([span({ from: 14, to: 20, words: 0 })]);
  assert.equal(hints.length, 1);
  assert.deepEqual([hints[0].from, hints[0].to, hints[0].seconds], [14, 20, 6]);
  assert.deepEqual(findStills([span({ from: 0, to: 5, words: 0 })]), []);
  assert.equal(findStills([span({ from: 0, to: 5.1, words: 0 })]).length, 1);
});

test('page, quote and recording scenes whose words on screen are unknown are exempt whole', () => {
  assert.equal(findStills([span({ type: 'face', from: 0, to: 30, words: 0 })]).length, 1, 'control: the same 30 s on a face is flagged');
  for (const type of ['page', 'quote', 'recording']) assert.deepEqual(findStills([span({ type, from: 0, to: 30, words: null })]), [], type);
});

test('an intentional silence is never flagged', () => {
  assert.equal(findStills([span({ from: 0, to: 30, silent: false })]).length, 1, 'control: the same span, not silent, is flagged');
  assert.deepEqual(findStills([span({ from: 0, to: 30, silent: true })]), []);
});

test('each hint names a kind and a why; the key is stable and changes with the scene, the kind, the part or the held share of the scene', () => {
  const [a] = findStills([span({ sceneId: 's2', from: 3, to: 11, share: 0.5 })]);
  assert.ok(['cut', 'new picture', 'crop', 'reveal'].includes(a.kind), a.kind);
  assert.equal(typeof a.why, 'string');
  assert.equal(findStills([span({ sceneId: 's2', from: 3, to: 11, share: 0.5 })])[0].key, a.key, 'the same span gives the same key');
  for (const other of [span({ sceneId: 's3', from: 3, to: 11, share: 0.5 }), span({ sceneId: 's2', from: 3, to: 11, share: 0.8 }), span({ sceneId: 's2', from: 3, to: 11, share: 0.5, type: 'picture' }), span({ sceneId: 's2', from: 3, to: 11, share: 0.5, part: 1 })]) {
    assert.notEqual(findStills([other])[0].key, a.key);
  }
  assert.equal(findStills([span({ sceneId: 's2', from: 3.02, to: 11.04, share: 0.52 })])[0].key, a.key, 'the share is rounded to 0.1, so a tiny shift keeps the key');
});

test('the key is not made from the times: a re-render of the same edit with every time shifted 0.6 s keeps every key', () => {
  const pkg = { scenes: [scene('s1'), scene('s2'), scene('s3')] };
  const shifted = (by) => ({ scenes: timings().scenes.map((t) => ({ ...t, start: t.start + by, end: t.end + by })), cutTimes: [4 + by] });
  const keys = (t) => findStills(spansOf(pkg, t)).map((h) => [h.sceneId, h.key]).sort();
  assert.equal(keys({ ...timings(), cutTimes: [4] }).length, 1);
  assert.deepEqual(keys(shifted(0.6)), keys(shifted(0)));
});

test('two stills of one scene (a cut in the middle of a long scene) get two different keys', () => {
  const pkg = { scenes: [scene('s1')] };
  const hints = findStills(spansOf(pkg, { scenes: [{ sceneId: 's1', start: 0, end: 24 }], cutTimes: [12] }));
  assert.equal(hints.length, 2);
  assert.notEqual(hints[0].key, hints[1].key);
});

test('the longest stills come first; no hint carries a field named score or quota', () => {
  const hints = findStills([span({ sceneId: 'a', from: 0, to: 6 }), span({ sceneId: 'b', from: 10, to: 20 }), span({ sceneId: 'c', from: 30, to: 38 })]);
  assert.deepEqual(hints.map((h) => h.sceneId), ['b', 'c', 'a']);
  for (const h of hints) assert.deepEqual(Object.keys(h).filter((k) => /score|quota/i.test(k)), []);
});

test('7 hints with maxShown = 3 show 3 and hide 4; zero hints give an empty list', () => {
  const hints = findStills(Array.from({ length: 7 }, (_, i) => span({ sceneId: `s${i}`, from: i * 10, to: i * 10 + 6 + i })));
  const { shown, hidden } = capHints(hints);
  assert.equal(shown.length, 3);
  assert.equal(hidden, 4);
  assert.deepEqual(shown.map((h) => h.sceneId), ['s6', 's5', 's4'], 'the longest first');
  assert.deepEqual(capHints([]), { shown: [], hidden: 0 });
});

// ---- from a script and the render's timings ----

const scene = (id, extra = {}) => ({ id, narration: 'one two three', visual: { type: 'none' }, ...extra });
const timings = (cutTimes = []) => ({ scenes: [{ sceneId: 's1', start: 0, end: 3 }, { sceneId: 's2', start: 3, end: 11 }, { sceneId: 's3', start: 11, end: 14 }], cutTimes });

test('spansOf: a long face scene with no cut is one still; a cut inside it splits it in two', () => {
  const pkg = { scenes: [scene('s1'), scene('s2'), scene('s3')] };
  assert.deepEqual(findStills(spansOf(pkg, timings())).map((h) => [h.sceneId, h.line, h.from, h.to]), [['s2', 2, 3, 11]]);
  assert.deepEqual(findStills(spansOf(pkg, timings([7]))), [], 'two stretches of 4 s');
  assert.deepEqual(findStills(spansOf(pkg, timings([4]))).map((h) => [h.from, h.to]), [[4, 11]], 'a 1 s and a 7 s stretch: only the long one');
});

test('every hint carries its scene\'s own render start and end (sceneFrom, sceneTo), on the same 0.1 s grid as from, so the first stretch starts exactly where its scene does', () => {
  const pkg = { scenes: [scene('s1')] };
  const hints = findStills(spansOf(pkg, { scenes: [{ sceneId: 's1', start: 2.06, end: 26.04 }], cutTimes: [14.04] })).sort((x, y) => x.from - y.from);
  assert.deepEqual(hints.map((h) => [h.from, h.sceneFrom, h.sceneTo]), [[2.1, 2.1, 26], [14, 2.1, 26]]);
  assert.equal(findStills([span({ from: 3, to: 11 })])[0].sceneFrom, 3, 'a span with no scene times of its own is its own scene');
});

test('guard (green before and after): the key does not depend on sceneFrom or sceneTo (a re-render that moves the scene keeps the key)', () => {
  const [a] = findStills([span({ sceneId: 's2', from: 3, to: 11, sceneFrom: 3, sceneTo: 11 })]);
  const [b] = findStills([span({ sceneId: 's2', from: 8, to: 16, sceneFrom: 8, sceneTo: 16 })]);
  assert.ok(a.key && a.key === b.key);
});

test('spansOf: his own footage, a page with unknown words and a scene with pop-ups are never flagged', () => {
  const pkg = { scenes: [scene('s1', { visual: { type: 'media' } }), scene('s2', { broll: { kind: 'page', assetId: 'a', page: { marks: [], stamps: [] } } }), scene('s3', { beats: [{ word: 'x', text: 'X', kind: 'keyword' }] })] };
  const long = { scenes: [{ sceneId: 's1', start: 0, end: 20 }, { sceneId: 's2', start: 20, end: 40 }, { sceneId: 's3', start: 40, end: 60 }], cutTimes: [] };
  assert.deepEqual(findStills(spansOf(pkg, long)), []);
  const plain = { scenes: [scene('s1'), scene('s2'), scene('s3')] };
  assert.deepEqual(findStills(spansOf(plain, long)).map((h) => h.sceneId).sort(), ['s1', 's2', 's3'], 'control: plain face scenes of the same length are flagged');
});

test('spansOf: a motion card counts its own words (a long card with few words is flagged, one with many is not)', () => {
  const few = scene('s1', { broll: { kind: 'motion', motion: { type: 'big', value: '18 July' } } });
  const many = scene('s2', { broll: { kind: 'motion', motion: { type: 'quote', sourceId: 's1', text: Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ') } } });
  const t = { scenes: [{ sceneId: 's1', start: 0, end: 8 }, { sceneId: 's2', start: 8, end: 20 }], cutTimes: [] };
  assert.deepEqual(findStills(spansOf({ scenes: [few, many] }, t)).map((h) => h.sceneId), ['s1']);
});

test('spansOf: with no render times for every scene there are no spans at all (null): times are never guessed from the words', () => {
  const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
  const pkg = { scenes: [scene('s1', { narration: words(5) }), scene('s2', { narration: words(26) })] };
  assert.equal(spansOf(pkg, null), null);
  assert.equal(spansOf(pkg, {}), null);
  assert.equal(spansOf(pkg, { scenes: [{ sceneId: 's1', start: 0, end: 3 }], cutTimes: [] }), null, 'one scene has no time');
  assert.notEqual(spansOf(pkg, { scenes: [{ sceneId: 's1', start: 0, end: 3 }, { sceneId: 's2', start: 3, end: 14 }] }), null, 'control: times for both scenes');
});

test('the row number is the one the Script screen draws for the same line', () => {
  const db = freshDb('pacing-line');
  const settings = settingsFor(db);
  const { item, version } = seedItem(db, settings);
  const pkg = version.package;
  const spans = spansOf(pkg, { scenes: pkg.scenes.map((s, i) => ({ sceneId: s.id, start: i, end: i + 1 })) });
  const answer = looksView({ db, settings, dataDir: process.env.ASM_DATA_DIR }, item.id, { canWrite: true });
  const script = fromLooks(answer);
  assert.equal(spans.length, script.lines.length);
  spans.forEach((s, i) => assert.equal(s.line, script.lines[i].n, `scene ${s.sceneId}`));
});

// ---- the dismissals ----

const dismissals = (db, id) => db.all("SELECT * FROM audit_log WHERE action = 'editor.pacing.dismiss' AND target = ? ORDER BY id", id);
const hint = { key: 'k1', sceneId: 's2', from: 3, to: 11 };

test('dismissing the same key twice adds ONE row; a different chip later wins', (t) => {
  const db = freshDb('pacing-dismiss');
  t.mock.timers.enable({ apis: ['Date'], now: START });
  assert.equal(dismissHint(db, 'c1', { ...hint, reason: 'not_now' }).written, true);
  assert.equal(dismissHint(db, 'c1', { ...hint, reason: 'not_now' }).written, false, 'a double click');
  assert.equal(dismissals(db, 'c1').length, 1);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), true);
  assert.equal(dismissHint(db, 'c1', { ...hint, reason: 'meant_still' }).written, true);
  assert.equal(dismissHint(db, 'c1', { ...hint, reason: 'meant_still' }).written, false);
  assert.equal(dismissals(db, 'c1').length, 2);
  t.mock.timers.tick(1000 * HOUR);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), true, 'the permanent choice, made last, wins and never expires');
});

test('"Not now" hides the hint for 72 h of the SERVER clock: hidden at 71 h, shown again at 73 h', (t) => {
  const db = freshDb('pacing-72');
  t.mock.timers.enable({ apis: ['Date'], now: START });
  dismissHint(db, 'c1', { ...hint, reason: 'not_now' });
  t.mock.timers.tick(71 * HOUR);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), true, '71 h');
  t.mock.timers.tick(2 * HOUR);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), false, '73 h');
});

test('"Not now", +73 h, "Not now" again writes a NEW row and hides the hint for another 72 h, never forever', (t) => {
  const db = freshDb('pacing-again');
  t.mock.timers.enable({ apis: ['Date'], now: START });
  dismissHint(db, 'c1', { ...hint, reason: 'not_now' });
  t.mock.timers.tick(73 * HOUR);
  const second = dismissHint(db, 'c1', { ...hint, reason: 'not_now' });
  assert.equal(second.written, true);
  assert.equal(dismissals(db, 'c1').length, 2);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), true);
  t.mock.timers.tick(71 * HOUR);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), true, '71 h after the second');
  t.mock.timers.tick(2 * HOUR);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), false, '73 h after the second');
});

test('a permanent chip never returns', (t) => {
  for (const reason of ['meant_still', 'need_time']) {
    const db = freshDb('pacing-perm');
    t.mock.timers.enable({ apis: ['Date'], now: START });
    dismissHint(db, 'c1', { ...hint, reason });
    t.mock.timers.tick(5000 * HOUR);
    assert.equal(dismissedKeys(db, 'c1').has('k1'), true, reason);
    t.mock.timers.reset();
  }
});

test('a skewed client time changes nothing: the row is stamped by the server and the writer takes no time from the caller', (t) => {
  const db = freshDb('pacing-skew');
  t.mock.timers.enable({ apis: ['Date'], now: START });
  dismissHint(db, 'c1', { ...hint, reason: 'not_now', at: '2001-01-01T00:00:00.000Z', now: Date.parse('2001-01-01') });
  const [row] = dismissals(db, 'c1');
  assert.equal(row.at, new Date(START).toISOString());
  assert.equal(JSON.parse(row.details_json).at, undefined);
  assert.equal(dismissedKeys(db, 'c1').has('k1'), true);
});

test('the row says who, what and why: audit_log, key, scene, span and reason', (t) => {
  const db = freshDb('pacing-row');
  t.mock.timers.enable({ apis: ['Date'], now: START });
  dismissHint(db, 'c1', { ...hint, reason: 'need_time' });
  const [row] = dismissals(db, 'c1');
  assert.equal(row.actor, 'owner');
  assert.deepEqual(JSON.parse(row.details_json), { key: 'k1', sceneId: 's2', from: 3, to: 11, reason: 'need_time' });
});

test('the lookup is one statement and reads only the newest 50,000 audit rows: a recent dismissal is found, one past the window is forgotten', () => {
  const db = freshDb('pacing-window');
  dismissHint(db, 'c1', { ...hint, key: 'old', reason: 'meant_still' });
  db.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000)
          INSERT INTO audit_log (at, actor, action, target, details_json) SELECT '2026-12-01T00:00:00.000Z', 'system', 'noise', 'x', NULL FROM n`);
  dismissHint(db, 'c1', { ...hint, key: 'recent', reason: 'meant_still' });
  let statements = 0;
  const counting = new Proxy(db, { get: (target, name) => (['all', 'get', 'run', 'exec'].includes(name) ? (...a) => { statements += 1; return target[name](...a); } : target[name]) });
  const keys = dismissedKeys(counting, 'c1');
  assert.equal(keys.has('recent'), true);
  assert.equal(keys.has('old'), false, 'older than the newest 50,000 audit rows: forgotten, the hint may show again');
  assert.equal(statements, 1);
});

test('a dismissal write that fails returns the error and writes nothing', () => {
  const db = freshDb('pacing-fail');
  const broken = { ...db, tx: (fn) => db.tx((inner) => fn({ ...inner, audit() { throw new Error('disk full'); } })), audit() { throw new Error('disk full'); } };
  assert.throws(() => dismissHint(broken, 'c1', { ...hint, reason: 'not_now' }), /disk full/);
  assert.equal(dismissals(db, 'c1').length, 0);
});

test('an unknown reason is refused before anything is written', () => {
  const db = freshDb('pacing-reason');
  assert.throws(() => dismissHint(db, 'c1', { ...hint, reason: 'whatever' }), /reason/);
  assert.equal(dismissals(db, 'c1').length, 0);
});

// ---- guards (green before and after): what a dismissal must never touch ----

test('guard (green before and after): a dismissal is NOT in the learning ledger (feedback, edit_decisions)', (t) => {
  const db = freshDb('pacing-ledger');
  t.mock.timers.enable({ apis: ['Date'], now: START });
  dismissHint(db, 'c1', { ...hint, reason: 'meant_still' });
  syncLedger(db);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM edit_decisions').n, 0);
  assert.equal(db.all("SELECT * FROM feedback WHERE detail_json LIKE '%pacing%' OR text LIKE '%pacing%'").length, 0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM feedback').n, 0);
});

test('guard (green before and after): versions (their packages, so the owner storyboard picks too), approval rows and the approved version are identical after a dismissal', (t) => {
  const db = freshDb('pacing-versions');
  const settings = settingsFor(db);
  const { item, version } = seedItem(db, settings);
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', version.id, item.id);
  const snap = () => JSON.stringify([db.all('SELECT id, package_json FROM content_versions WHERE content_id = ?', item.id), db.all('SELECT id, decision FROM approvals WHERE content_id = ?', item.id), db.get('SELECT approved_version_id, state FROM content_items WHERE id = ?', item.id)]);
  const before = snap();
  t.mock.timers.enable({ apis: ['Date'], now: START });
  dismissHint(db, item.id, { ...hint, reason: 'not_now' });
  assert.equal(snap(), before);
});
