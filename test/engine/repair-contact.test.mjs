// repair-contact.test.mjs - P06 Codex review H1 / H2 / L1: the contact of a repair3d beat. The picture draws the contact on frame ceil(seat * 30 - 1e-6) and the sound receipt puts a cue
// on round(t * 30), so (H1) the contact sound must be a listed event ON that frame, and the bridge must keep it whatever sits next to it; (H2) the same rules apply to a repair3d beat in
// a normal reel (the render-range lint of render.mjs is lintSpec), not only to a shot; (L1) the contact must leave the frames the latch needs to close. No browser, no render.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { lintSpec } from '../../src/reels/engine/lib/lint.mjs';
import { specEvents, structureCues, toCuesWithReport, cueEntries } from '../../src/reels/engine/lib/sfxcues.mjs';
import { TEMPLATE_DIR, templateSource } from '../../src/reels/engine/lib/templates.mjs';
import { PAGE_DIR } from '../../src/reels/engine/lib/paths.mjs';
import { loadFixture } from './helpers.mjs';
import { shotCopy } from './helpers/shot.mjs';

const FPS = 30, COLOR = '#E8590C', NAMES = new Set(['whoosh', 'click', 'pop', 'sting', 'riser_short', 'ting']);
const POSES = ['point_viewer', 'thumbs_up', 'count_1'];
const REPAIR = () => templateSource('repair3d', { beatId: 'b1' });
const withEvents = (events) => (events === undefined ? {} : { events });

/** a repair3d SHOT (one beat, no reel fields): params + events as given, `secs` long */
const shot = (t, { seatT = 2.5, events, secs = 5, params } = {}) => shotCopy(t,
  (r) => ({ ...r, duration: secs, beats: [{ id: 'b1', a: 0, b: secs, scene: 'shot', theme: 'paper', params: params ?? { seatT, color: COLOR }, ...withEvents(events) }] }), REPAIR);
/** the same beat inside a normal REEL (chapters, headline, pose: the browser.repair fixture), so lintSpec takes the reel path */
const reel = (t, { seatT = 2.5, events, secs = 5 } = {}) => shotCopy(t,
  (r) => ({ ...r, duration: secs, chapters: [{ id: 'one', a: 0, b: secs, label: '// 01 - repair' }], counter: [{ t: 0, text: 'REPAIR 1' }], transition: { type: 'cut', dur: 0 },
    beats: [{ id: 'r1', a: 0, b: secs, scene: 'shot', theme: 'paper', params: { seatT, color: COLOR }, ...withEvents(events),
      headline: { words: [{ w: 'slide', t: 0.1, key: true }, { w: 'and', t: 0.5 }, { w: 'latch', t: 0.9 }] }, pose: 'point_viewer', poseEvents: [[0.5, 'thumbs_up'], [1.0, 'count_1']] }] }), REPAIR);

const shotErrors = (S, code) => lintSpec(S, { range: [0, S.raw.duration] }).errors.filter((e) => e.code === code).map((e) => e.msg);
const reelLint = (S, range) => lintSpec(S, { range, poses: POSES, scanScenes: false });
const reelErrors = (S, code, range) => reelLint(S, range).errors.filter((e) => e.code === code).map((e) => e.msg);
const cuesOf = (S) => toCuesWithReport([...specEvents(S), ...structureCues(S).cues], { names: NAMES });
const clicks = (r) => r.cues.filter((c) => c.sfx === 'click');

// ---- H1: the contact sound is derived from the contact time ----
test('H1 seatT 2.5 with events [2.45, 2.5]: lint is clean and the bridge keeps the contact click at 2.5 s (pinned, with an id); the 2.45 neighbour stays too', (t) => {
  const S = shot(t, { events: [2.45, 2.5] });
  assert.deepEqual(lintSpec(S, { range: [0, 5] }).errors, []);
  const r = cuesOf(S), hit = clicks(r).find((c) => Math.abs(c.t - 2.5) < 1e-9);
  assert.ok(hit, `no click at 2.5 s: ${JSON.stringify(clicks(r))}`);
  assert.equal(hit.pin, true);
  assert.equal(hit.id, 'b1-contact');
  assert.ok(clicks(r).some((c) => Math.abs(c.t - 2.45) < 1e-9), 'a pin must not remove its neighbour');
  assert.deepEqual(r.dropped, []);
  assert.ok(cueEntries(r.cues).some((row) => row[0] === 't:2.500' && row[4] === 'b1-contact' && row[5] === true), 'the cue row carries the id and the pin');
});

test('H1 an event on the contact frame is pinned even when a louder neighbour is 0.05 s away; the pin is never reported as dropped', (t) => {
  const S = shot(t, { events: [2.5, 2.55] }), ev = specEvents(S);
  const loud = ev.map((e) => (e.t === 2.55 ? { ...e, lvl: -2 } : e)), r = toCuesWithReport(loud, { names: NAMES });
  assert.ok(r.cues.some((c) => c.t === 2.5 && c.pin === true), JSON.stringify(r.cues));
  assert.ok(!r.dropped.some((d) => d.id === 'b1-contact'), JSON.stringify(r.dropped));
});

test('H1 events [2] with seatT 2.5: SHOT-CONTACT names the contact time and says what to add (the click would be 500 ms early)', (t) => {
  assert.deepEqual(shotErrors(shot(t, { events: [2] }), 'SHOT-CONTACT'), ['beat b1: the shot has no sound event at the contact time 2.5 s: add 2.5 to events']);
});

test('H1 no events (missing, null or empty) with seatT 2.5: SHOT-CONTACT, never a silent shot without a contact sound', (t) => {
  for (const events of [undefined, null, []]) {
    assert.deepEqual(shotErrors(shot(t, { events }), 'SHOT-CONTACT'), ['beat b1: the shot has no sound event at the contact time 2.5 s: add 2.5 to events'], JSON.stringify(events));
  }
});

test('H1 happy paths: events [2.5], and the seat taken from the first event, lint clean with no SHOT-CONTACT; a hero3d shot needs no contact event', (t) => {
  assert.deepEqual(lintSpec(shot(t, { events: [2.5] }), { range: [0, 5] }).errors, []);
  assert.deepEqual(lintSpec(shot(t, { params: { color: COLOR }, events: [4] }), { range: [0, 5] }).errors, []);
  assert.deepEqual(shotErrors(shotCopy(t), 'SHOT-CONTACT'), []);
});

test('H1 an off-grid seat is one SHOT-SEAT error, not also a second contact error with a time that is itself off the grid', (t) => {
  const S = shot(t, { seatT: 2.11, events: [2.11] });
  assert.equal(shotErrors(S, 'SHOT-SEAT').length, 1);
  assert.deepEqual(shotErrors(S, 'SHOT-CONTACT'), []);
});

test('H1 old specs are untouched: no event of a reel or a hero3d shot gets an id or a pin from the bridge', (t) => {
  for (const S of [loadFixture(), shotCopy(t)]) assert.ok(specEvents(S).every((e) => !('id' in e) && !('pin' in e)), 'ids and pins are for repair3d beats only');
});

// ---- H2: the same rules in a normal reel (render.mjs lints the range with lintSpec) ----
test('H2 a reel with a repair3d beat, seatT 2.51 and events [2.51, 4.1]: SHOT-SEAT, in the render-range lint [0, 5] and in the whole-reel lint', (t) => {
  const S = reel(t, { seatT: 2.51, events: [2.51, 4.1] });
  for (const range of [[0, 5], undefined]) {
    assert.deepEqual(reelErrors(S, 'SHOT-SEAT', range), ['beat r1: the contact time 2.51 s is not on a frame (30 fps): use 2.5 s (frame 75)'], JSON.stringify(range));
  }
});

test('H2 a reel with a repair3d beat and no event on the contact frame: SHOT-CONTACT, worded for a beat', (t) => {
  const S = reel(t, { events: [4.1] });
  for (const range of [[0, 5], undefined]) {
    assert.deepEqual(reelErrors(S, 'SHOT-CONTACT', range), ['beat r1: the beat has no sound event at the contact time 2.5 s: add 2.5 to events'], JSON.stringify(range));
  }
});

test('H2 a reel with a repair3d beat whose contact is late (frame 149 of 150): the latch rule too', (t) => {
  assert.equal(reelErrors(reel(t, { seatT: 149 / FPS, events: [149 / FPS] }), 'SHOT-SEAT', [0, 5]).length, 1);
});

test('H2 a valid repair3d reel beat gives none of the repair codes, and the demo reel (no repair3d scene) never does', (t) => {
  const repairCodes = (r) => r.errors.filter((e) => /^SHOT-(SEAT|CONTACT)$/.test(e.code));
  assert.deepEqual(repairCodes(reelLint(reel(t, { events: [2.5] }), [0, 5])), []);
  assert.deepEqual(repairCodes(lintSpec(loadFixture(), { poses: ['rest'], scanScenes: false })), []);
});

// ---- L1: the latch must be able to close ----
test('L1 a 5 s repair with the contact on the last frame (149 / 30 s) is SHOT-SEAT: the latch needs 6 frames after the contact, the latest seat is frame 143', (t) => {
  const S = shot(t, { seatT: 149 / FPS, events: [149 / FPS] }), e = shotErrors(S, 'SHOT-SEAT');
  assert.equal(e.length, 1, JSON.stringify(e));
  assert.match(e[0], /^beat b1: the latch needs 6 frames after the contact: the latest seat is 4\.7666\d* s \(frame 143\)$/);
});

test('L1 the latest allowed seat (frame 143 of 150) lints clean, one frame later is the error, and the time in the message is itself accepted', (t) => {
  assert.deepEqual(lintSpec(shot(t, { seatT: 143 / FPS, events: [143 / FPS] }), { range: [0, 5] }).errors, []);
  assert.equal(shotErrors(shot(t, { seatT: 144 / FPS, events: [144 / FPS] }), 'SHOT-SEAT').length, 1);
});

test('L1 the number comes from the template: latchFrames(30) is the first frame after the contact where the pose has latch 1; latestSeat() is the clamp for the app', async () => {
  const RS = await import('../../src/reels/engine/lib/repair-seat.mjs'), m = await loadRepairTemplate();
  const P = { seatT: 2.5 }, contact = 75;
  const at = (k) => m.pose((contact + k) / FPS, P).latch;
  const first = [...Array(20).keys()].find((k) => at(k) >= 1 - 1e-12);
  assert.equal(RS.latchFrames(FPS), first, `the latch of the template is closed ${first} frames after the contact`);
  assert.ok(at(first - 1) < 1, 'one frame earlier it is still open');
  assert.equal(RS.latestSeat(5, FPS), (150 - 1 - first) / FPS);
  assert.equal(m.LATCH_S * FPS, 6, 'LATCH_S is exported by the template');
});

// loader: the pure half of templates/repair3d.js in node (the same trick as repair3d.test.mjs: engine/util.js becomes the real page/util.js, other engine modules a throwing stub)
async function loadRepairTemplate() {
  const STUB = "const __stub = (m) => new Proxy({}, { get: (_, k) => (typeof k === 'symbol' ? undefined : () => { throw new Error(`engine/${m}: ${k} used while the module loads`); }) });\n";
  const UTIL = pathToFileURL(path.join(PAGE_DIR, 'util.js')).href;
  const src = fs.readFileSync(path.join(TEMPLATE_DIR, 'repair3d.js'), 'utf8');
  const body = src.replace(/^import\s+([^;]+?)\s+from\s+'engine\/([\w.-]+)';?[ \t]*\r?$/gm, (_, what, mod) => (mod === 'util.js' ? `import ${what} from '${UTIL}';` : `const ${what.replace(/\s+as\s+/g, ': ')} = __stub('${mod}');`));
  return import(`data:text/javascript;base64,${Buffer.from(STUB + body).toString('base64')}`);
}
