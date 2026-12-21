// shot-profile.test.mjs - P06 "shot profile" (the app's one-beat hero3d / repair3d b-roll): R1 the real app spec lints clean, R2 one failing case per SHOT rule (and a
// reel rule never fires on a shot), R3 the lint output names the profile, R4 pageSpec gives a shot what the page needs (new objects, input untouched).
// The new module is imported inside the tests that need it (dynamic), so each test fails on its own while it is missing. No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { loadSpec, pageSpec } from '../../src/reels/engine/lib/spec.mjs';
import { templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { run, result, tool, DEMO } from './helpers/v13.mjs';
import { APP_SPEC, appRaw, appScene, shotCopy, withBeat } from './helpers/shot.mjs';

const shot = () => import('../../src/reels/engine/lib/shot-profile.mjs');
const REEL_ONLY = ['CHAPTER', 'POSE', 'HEADLINE', 'CHANGES', 'GAPSPAN', 'LIGHT', 'NUMBER', 'TRACKER'];
const lint = (S) => lintSpec(S, { range: [0, 8] });
const codes = (S) => lint(S).errors.map((e) => e.code);
const edit = (fn) => (r) => { fn(r); return r; };                                  // fn mutates the fresh copy of the app spec
const repair = (params, extra = {}) => [edit((r) => { r.beats[0] = { ...r.beats[0], params, ...extra }; delete r.beats[0].hero; }), () => templateSource('repair3d', { beatId: 'b1' })];

test('R1 the real app spec lints clean (0 errors) through lintSpec, with the 8 s window range of render.mjs and without a range', () => {
  const S = loadSpec(APP_SPEC);
  assert.deepEqual(lint(S).errors, []);
  assert.deepEqual(lintSpec(S).errors, []);
});

test('R1 lint-spec.mjs prints LINT OK and exits 0 on the app spec', async () => {
  const r = await run(tool('lint-spec.mjs'), [APP_SPEC]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /^LINT OK\r?$/m);
  assert.equal(result(r).ok, true);
});

const BAD = [
  ['SHOT-SIZE', 'a size other than 1080x1920', edit((r) => { r.size = [720, 1280]; })],
  ['SHOT-FPS', 'fps 60', edit((r) => { r.fps = 60; })],
  ['SHOT-DUR', 'half a second', edit((r) => { r.duration = 0.5; r.beats[0].b = 0.5; })],
  ['SHOT-DUR', '15.5 s', edit((r) => { r.duration = 15.5; r.beats[0].b = 15.5; })],
  ['SHOT-THEME', 'theme dark (no dark frames)', edit((r) => { r.beats[0].theme = 'dark'; })],
  ['SHOT-PARAMS', 'hero "10x" (a digit)', edit((r) => { r.beats[0].params.hero = '10x'; })],
  ['SHOT-PARAMS', 'hero of 9 letters', edit((r) => { r.beats[0].params.hero = 'ABCDEFGHI'; })],
  ['SHOT-PARAMS', 'hero is a number', edit((r) => { r.beats[0].params.hero = 7; })],
  ['SHOT-PARAMS', 'colour "orange"', edit((r) => { r.beats[0].params.color = 'orange'; })],
  ['SHOT-PARAMS', 'colour #FFF (3 digits)', edit((r) => { r.beats[0].params.color = '#FFF'; })],
  ['SHOT-PARAMS', 'params is a list', edit((r) => { r.beats[0].params = ['EVERYONE']; })],
  ['EVENT', 'an event outside the beat', edit((r) => { r.beats[0].events = [9]; })],
  ['PLACEHOLDER', 'the built-in placeholder scene', edit((r) => { r.beats[0].scene = '_placeholder'; })],
  ['SCENE', 'a scene key the spec does not list', edit((r) => { r.beats[0].scene = 'nope'; })],
  ['SPEC', 'an unsafe beat id', edit((r) => { r.beats[0].id = 'b 1'; })],
  ['GAP', 'the beat ends before the duration', edit((r) => { r.beats[0].b = 7; })],
  ['ORDER', 'a >= b', edit((r) => { r.beats[0].a = 8; })],
];
for (const [code, name, make] of BAD) {
  test(`R2 ${code}: ${name}`, (t) => {
    const got = codes(shotCopy(t, make));
    assert.ok(got.includes(code), `expected ${code}, got [${got}]`);
    assert.deepEqual(got.filter((c) => REEL_ONLY.includes(c)), [], 'a reel rule fired on a shot');
  });
}

test('R2 the duration limits are inclusive: exactly 1 s and exactly 15 s lint clean (the app clamps to 1-15 s), and 8.1 s (a one-frame-style tail window) too', (t) => {
  for (const d of [1, 8.1, 15]) assert.deepEqual(codes(shotCopy(t, edit((r) => { r.duration = d; r.beats[0].b = d; }))), [], `${d} s`);
});

test('R2 SHOT-SCENE: one changed byte in the scene, and a scene that is some other file, are refused', (t) => {
  for (const [name, scene] of [['a byte appended', (s) => s + '// x\n'], ['one digit changed', (s) => s.replace('0.6', '0.7')], ['something else', () => 'export default {};\n']]) {
    const got = codes(shotCopy(t, (r) => r, scene));
    assert.ok(got.includes('SHOT-SCENE'), `${name}: expected SHOT-SCENE, got [${got}]`);
  }
});

test('R2 SCENE: a missing scene file is the reel SCENE error, not a SHOT-SCENE one', (t) => {
  const got = codes(shotCopy(t, (r) => r, () => null));
  assert.deepEqual(got.filter((c) => REEL_ONLY.includes(c)), [], 'a reel rule fired on a shot');
  assert.ok(got.includes('SCENE') && !got.includes('SHOT-SCENE'), `got [${got}]`);
});

test('R2 repair3d: a seat time (params.seatT or one event) strictly inside the beat; none, or one at / past an edge, is SHOT-PARAMS', (t) => {
  const [okEdit, okScene] = repair({ seatT: 4, color: '#E8590C' }, { events: [4] });            // P06 Codex review H1: a repair3d shot lists the contact sound (SHOT-CONTACT), so seatT alone is no longer a valid shot
  assert.deepEqual(codes(shotCopy(t, okEdit, okScene)), [], 'a valid repair3d shot');
  const [evEdit, evScene] = repair({ color: '#E8590C' }, { events: [4] });
  assert.deepEqual(codes(shotCopy(t, evEdit, evScene)), [], 'the seat time from the first event');
  for (const [name, params, extra] of [['no seat time', {}, {}], ['seatT = a', { seatT: 0 }, {}], ['seatT = b', { seatT: 8 }, {}], ['seatT past b', { seatT: 12 }, {}], ['seatT a string', { seatT: '4' }, {}]]) {
    const [e, s] = repair(params, extra);
    const got = codes(shotCopy(t, e, s));
    assert.ok(got.includes('SHOT-PARAMS'), `${name}: expected SHOT-PARAMS, got [${got}]`);
  }
});

// P06 kit fixes, item 3: the scene draws the contact on frame ceil(seat * 30 - 1e-6), the sound receipt puts the cue on round(seat * 30): for a seat time that is not
// on the frame grid they are one frame (33 ms) apart, so a repair3d seat time must be a whole frame (SHOT-SEAT). secs = the shot length (spec.duration and beat b).
const seat = (t, params, extra = {}, secs = 8) => { const [e, s] = repair(params, { ...extra, b: secs }); return shotCopy(t, (r) => e({ ...r, duration: secs }), s); };
const seatErrors = (S) => lint(S).errors.filter((e) => e.code === 'SHOT-SEAT').map((e) => e.msg);

test('R2 SHOT-SEAT: a repair3d seat time off the 30 fps frame grid (2.11 s, from params.seatT or the first event) is an error that names the nearest frame', (t) => {
  for (const [how, params, extra] of [['params.seatT', { seatT: 2.11 }, {}], ['the first event', {}, { events: [2.11] }]]) {
    assert.deepEqual(seatErrors(seat(t, params, extra)), ['beat b1: the contact time 2.11 s is not on a frame (30 fps): use 2.1 s (frame 63)'], how);
  }
});

test('R2 SHOT-SEAT: seat times on the grid lint clean (4, 2.5, 2.1, 1 frame, 61 frames), a hero3d event is not judged, and the time in the message is itself accepted', (t) => {
  for (const seatT of [4, 2.5, 2.1, 1 / 30, 61 / 30]) assert.deepEqual(codes(seat(t, { seatT }, { events: [seatT] })), [], `seatT ${seatT}`);      // + the contact event (H1)
  assert.deepEqual(codes(shotCopy(t, (r) => withBeat(r, { events: [2.11] }))), [], 'hero3d: an event time is just an event');
});

test('R2 SHOT-SEAT: the contact frame must be a rendered frame: 8.99 s in a 9 s shot is off the grid AND on frame 270 of 0-269; the last frame (269 / 30 s) is NOT fine: the latch cannot close', (t) => {
  assert.deepEqual(seatErrors(seat(t, { seatT: 8.99 }, {}, 9)), [
    'beat b1: the contact time 8.99 s is not on a frame (30 fps): use 9 s (frame 270)',
    'beat b1: the contact frame 270 is not rendered: the shot has 270 frames (0 to 269)']);
  // this line used to expect a clean lint for a contact on the last frame (269). That was wrong: the picture ends with the part still open (latch 0), so P06 Codex review L1 makes it an
  // error: the latch needs 6 frames after the contact, the latest seat of 9 s is frame 263. (test/repair-contact.test.mjs holds the L1 tests.)
  assert.deepEqual(seatErrors(seat(t, { seatT: 269 / 30 }, { events: [269 / 30] }, 9)), [`beat b1: the latch needs 6 frames after the contact: the latest seat is ${263 / 30} s (frame 263)`], 'frame 269 is the last frame: the latch stays open');
  assert.deepEqual(codes(seat(t, { seatT: 263 / 30 }, { events: [263 / 30] }, 9)), [], 'frame 263 is the latest contact that lets the latch close on the last frame');
});

// P06 kit fixes, item 2: user data that has the wrong type is a lint ERROR, never a TypeError out of the lint
test('R2 SPEC: beat.events that is not a list ("x", {}, 5) is one SPEC error in simple English and the lint goes on; null (no events) is fine', (t) => {
  for (const events of ['x', {}, 5]) {
    const errs = lint(shotCopy(t, (r) => withBeat(r, { events }))).errors;
    assert.deepEqual(errs.filter((e) => e.code === 'SPEC').map((e) => e.msg), ['beat b1: events must be a list of times in seconds'], JSON.stringify(events));
  }
  assert.deepEqual(codes(shotCopy(t, (r) => withBeat(r, { events: null }))), [], 'events: null means no events');
  const [e, s] = repair({}, { events: 'x' });
  assert.ok(codes(shotCopy(t, e, s)).includes('SPEC'), 'a repair3d shot with events "x" and no params is an error, not a TypeError');
});

test('R2 SCENE: a spec.scenes entry that is not a path string (5, {}) is the SCENE error, not a TypeError', (t) => {
  for (const file of [5, {}]) {
    const errs = lint(shotCopy(t, (r) => ({ ...r, scenes: { shot: file } }))).errors;
    assert.ok(errs.some((e) => e.code === 'SCENE' && /must be a file path/.test(e.msg)), `${JSON.stringify(file)}: got [${errs.map((x) => x.code)}]`);
  }
});

test('R2 what stays legal: the scene as the template writes it (id replaced), LF or CRLF line ends, no params at all', (t) => {
  const lf = (s) => s.replace(/\r\n/g, '\n'), crlf = (s) => lf(s).replace(/\n/g, '\r\n');
  for (const [name, scene] of [['LF', lf], ['CRLF', crlf], ['templateSource form', () => templateSource('hero3d', { beatId: 'b1' })]]) assert.deepEqual(codes(shotCopy(t, (r) => r, scene)), [], name);
  assert.deepEqual(codes(shotCopy(t, edit((r) => { delete r.beats[0].params; }))), [], 'no params: the template uses its own word and colour');
});

test('R2 a reel is never judged by the shot rules: a second beat, or lint.profile v1 / v2, gets the reel CHAPTER error unchanged', (t) => {
  const two = (r) => ({ ...r, beats: [{ ...r.beats[0], b: 4 }, { ...r.beats[0], id: 'b2', a: 4, b: 8 }] });
  for (const [name, make] of [['two beats', two], ['lint.profile v2', (r) => ({ ...r, lint: { profile: 'v2' } })], ['lint.profile v1', (r) => ({ ...r, lint: { profile: 'v1' } })]]) {
    const errs = lint(shotCopy(t, make)).errors;
    assert.ok(errs.some((e) => e.code === 'CHAPTER' && /no chapters/.test(e.msg)), `${name}: expected the CHAPTER error, got [${errs.map((e) => e.code)}]`);
    assert.deepEqual(errs.filter((e) => e.code.startsWith('SHOT-')), [], name);
  }
});

test('R3 the lint output names the shot profile: a profile line in the text, stats.profile in --json; a reel prints neither', async () => {
  const text = await run(tool('lint-spec.mjs'), [APP_SPEC]);
  assert.match(text.out, /profile: shot/);
  const json = await run(tool('lint-spec.mjs'), [APP_SPEC, '--json']);
  const res = JSON.parse(json.out.split(/\r?\n/).find((l) => l.startsWith('{')));
  assert.equal(res.stats.profile, 'shot');
  const reel = await run(tool('lint-spec.mjs'), [DEMO]);
  assert.doesNotMatch(reel.out, /profile/);
  assert.equal(lint(loadSpec(DEMO)).stats.profile, undefined);
});

// ---- the module itself ----
test('isShotSpec: the app spec is a shot; empty chapters / counter and a lint block without a profile do not change that', async () => {
  const { isShotSpec } = await shot();
  assert.equal(isShotSpec(appRaw()), true);
  for (const extra of [{ chapters: [] }, { counter: [] }, { lint: { strict: true } }, { mouth: { schedule: 'mouth.json' } }]) assert.equal(isShotSpec({ ...appRaw(), ...extra }), true, JSON.stringify(extra));
  assert.equal(isShotSpec(withBeat(appRaw(), { events: [3] })), true);
  for (const bad of [null, [], 'x', {}, { beats: [] }, { beats: 'x' }, { beats: [null] }]) assert.equal(isShotSpec(bad), false, JSON.stringify(bad));
});

test('matchesShotTemplate: hero3d and repair3d (any line ends, any beat id) are named; anything else is null', async () => {
  const { matchesShotTemplate } = await shot();
  assert.equal(matchesShotTemplate(appScene()), 'hero3d');
  assert.equal(matchesShotTemplate(templateSource('repair3d', { beatId: 'my-shot_2' })), 'repair3d');
  assert.equal(matchesShotTemplate(templateSource('savecard', { beatId: 'b1' })), null, 'another template is not a shot scene');
  assert.equal(matchesShotTemplate(''), null);
});

const deepFreeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };

test('R4 pageSpec of a shot: one chapter with an empty label, an empty headline on the beat, the rest pose; the input is deep-frozen and not mutated', () => {
  const S = loadSpec(APP_SPEC), before = JSON.stringify(S.raw);
  const ps = pageSpec({ ...S, raw: deepFreeze(structuredClone(S.raw)) });
  assert.deepEqual(ps.chapters, [{ id: 'shot', a: 0, b: 8, label: '' }]);
  assert.deepEqual(ps.beats[0].headline, { words: [] });
  assert.deepEqual(ps.poses, [[0, 'rest']]);
  assert.deepEqual([ps.beats[0].scene, ps.beats[0].theme, ps.beats[0].hero, ps.beats[0].params], ['shot', 'paper', true, { hero: 'EVERYONE', color: '#FF6B35' }]);
  assert.equal(JSON.stringify(S.raw), before);
});

test('R4 shotPageFields returns new objects every call', async () => {
  const { shotPageFields } = await shot();
  const a = shotPageFields(8), b = shotPageFields(8);
  assert.deepEqual(a, b);
  assert.notEqual(a.chapters, b.chapters); assert.notEqual(a.headline, b.headline);
});
