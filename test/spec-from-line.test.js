// P1D D7: one script line -> a one-shot 3D spec for the reel engine (src/reels/spec-from-line.js). Pure: no disk, no engine.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_SPEC_LIMITS, specPathProblem, validateEngineSpec } from '../src/reels/engine-spec.js';
import { latchFrames, latestSeat } from '../src/reels/engine/lib/repair-seat.mjs';
import { REPAIR_LATCH_FRAMES, SHOT_SECONDS, specFromLine } from '../src/reels/spec-from-line.js';

const NARRATION = 'The biggest UPI saving is hidden in plain sight.';
const input = (over = {}) => ({ line: { lineId: 's3', narration: NARRATION }, timing: { seconds: 6.04 }, ...over });
const deepFrozen = (v) => v === null || typeof v !== 'object' || (Object.isFrozen(v) && Object.values(v).every(deepFrozen));
const plain = (v) => JSON.parse(JSON.stringify(v));

test('the spec passes the engine validator (validateEngineSpec) and names only files the validator accepts', () => {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'spec-line-'));
  try {
    const { spec, files } = specFromLine(input());
    const checked = validateEngineSpec(plain(spec), { projectDir: dir });
    assert.equal(checked.spec.duration, spec.duration);
    assert.deepEqual(Object.keys(spec).filter((k) => !ENGINE_SPEC_LIMITS.topLevelKeys.includes(k)), []);
    assert.deepEqual(checked.files.map((f) => f.from).sort(), files.map((f) => f.to).sort(), 'every file the spec names is one the writer is told to write');
    for (const f of files) assert.equal(specPathProblem(f.to), null, f.to);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('one beat, one scene: the whole line is one shot, on the frame grid, inside the limits', () => {
  const { spec, files } = specFromLine(input());
  assert.equal(spec.beats.length, 1);
  const [beat] = spec.beats;
  assert.equal(beat.a, 0);
  assert.equal(beat.b, spec.duration);
  assert.equal(beat.scene, 'shot');
  assert.equal(beat.hero, true);
  assert.equal(spec.scenes[beat.scene], files[0].to);
  assert.equal(spec.fps, 30);
  assert.equal(spec.duration, Math.round(6.04 * 30) / 30);
  assert.ok(spec.duration > 0 && spec.duration <= ENGINE_SPEC_LIMITS.maxDurationS);
  assert.deepEqual(files, [{ to: 'scenes/shot.js', template: 'hero3d.js' }]);
});

test('the length of the shot: a very short line is lengthened to the minimum; a line over the maximum is refused with plain words', () => {
  assert.equal(specFromLine(input({ timing: { seconds: 0.2 } })).spec.duration, SHOT_SECONDS.min);
  assert.equal(specFromLine(input({ timing: { seconds: SHOT_SECONDS.max } })).spec.duration, SHOT_SECONDS.max);
  assert.throws(() => specFromLine(input({ timing: { seconds: SHOT_SECONDS.max + 0.5 } })), (e) => e.code === 'validation_failed' && e.status === 422 && /too long/.test(e.message));
  for (const seconds of [0, -1, NaN, Infinity, '5', null, undefined]) {
    assert.throws(() => specFromLine(input({ timing: { seconds } })), (e) => e.code === 'validation_failed', String(seconds));
  }
});

test('the words of the line reach the engine only as data (params.hero), never inside a file or a path', () => {
  const evil = '</script><script>alert(1)</script> `${process.exit()}` "quote" UPI   line';
  const { spec, files } = specFromLine(input({ line: { lineId: 's3', narration: evil } }));
  assert.match(spec.beats[0].params.hero, /^[A-Z]{1,8}$/);
  assert.ok(!JSON.stringify(files).includes('script'));
  assert.ok(!JSON.stringify(spec).includes('alert'));
  assert.ok(!JSON.stringify(spec).includes('process'));
});

test('the hero word is a name the line writes as one, in capitals, never a long or filler word; with none the shot is refused', () => {
  const hero = (narration) => specFromLine(input({ line: { lineId: 's3', narration } })).spec.beats[0].params.hero;
  assert.equal(hero('Apna UPI kholo'), 'UPI');
  assert.equal(hero('Extraordinary results from WhatsApp'), 'WHATSAPP');
  for (const narration of ['The biggest saving is hidden in plain sight.', 'Kubernetes deployment explained', 'Yeh AI hai', 'नमस्ते 123 !!']) {
    assert.throws(() => hero(narration), (e) => e.code === 'validation_failed' && e.message === 'This line has no word for a 3D title.', narration);
  }
});

test('the word of a shot already previewed can be kept, whatever the line would give now', () => {
  const made = (word) => specFromLine(input({ line: { lineId: 's3', narration: 'lagbhag har kaam' }, word })).spec.beats[0].params.hero;
  assert.equal(made('LAGBHAG'), 'LAGBHAG');
  for (const bad of ['', 'two words', 'toolongaword', 'A1', 5]) {
    assert.throws(() => made(bad), (e) => e.code === 'validation_failed', String(bad));
  }
});

test('an object shot is the kit model3d scene on paper, with the model it was asked for and no 3D word', () => {
  const { spec, files } = specFromLine(input({ action: 'object', model: 'alarm_clock_01' }));
  assert.deepEqual(files, [{ to: 'scenes/object.js', template: 'model3d.js' }]);
  assert.equal(spec.scenes.shot, 'scenes/object.js');
  const [beat] = spec.beats;
  assert.deepEqual(plain(beat.params), { object: 'alarm_clock_01', bg: 'paper' });
  assert.equal(beat.theme, 'paper');
  assert.equal(beat.b, spec.duration);
  for (const model of [undefined, '', '../x', 'no_such_model', 5]) {
    assert.throws(() => specFromLine(input({ action: 'object', model })), (e) => e.code === 'validation_failed', String(model));
  }
});

test('the colour is the brand colour when one is given and valid; otherwise the default; a bad colour is refused', () => {
  const colour = (brand) => specFromLine(input({ brand })).spec.beats[0].params.color;
  assert.match(colour(undefined), /^#[0-9A-F]{6}$/);
  assert.equal(colour({ color: '#1a2b3c' }), '#1A2B3C');
  for (const bad of ['red', '#12345', '#12345g', '1a2b3c', '#1a2b3c; x', 5]) {
    assert.throws(() => specFromLine(input({ brand: { color: bad } })), (e) => e.code === 'validation_failed', String(bad));
  }
});

test('a line id that is not a plain name, or words that are empty, are refused', () => {
  for (const lineId of ['', '../x', 'a b', 'a/b', 'x'.repeat(65), null, 5]) {
    assert.throws(() => specFromLine(input({ line: { lineId, narration: NARRATION } })), (e) => e.code === 'validation_failed', String(lineId));
  }
  for (const narration of ['', '   ', null, undefined, 5]) {
    assert.throws(() => specFromLine(input({ line: { lineId: 's3', narration } })), (e) => e.code === 'validation_failed', String(narration));
  }
  assert.throws(() => specFromLine(null), (e) => e.code === 'validation_failed');
});

// ---- P07 C3: a repair is chosen only by an explicit action, never inferred from the words (T1: KAISE must not become a mechanism) ----

const DEFAULT_SPEC = '{"version":1,"title":"Shot s1","fps":30,"duration":6.033333333333333,"size":[1080,1920],"scenes":{"shot":"scenes/shot.js"},"beats":[{"id":"b1","a":0,"b":6.033333333333333,"scene":"shot","theme":"paper","hero":true,"params":{"hero":"UPI","color":"#FF6B35"}}]}';
const repair = (over = {}, seconds = 9) => specFromLine({ ...input({ timing: { seconds } }), action: 'repair', ...over });
const onGrid = (t) => Math.abs(t * 30 - Math.round(t * 30)) <= 1e-6;

test('guard (green before and after): with no action the default spec is byte for byte what it was, and the template is hero3d', () => {
  const made = specFromLine({ line: { lineId: 's1', narration: NARRATION }, timing: { seconds: 6.04 } });
  assert.equal(JSON.stringify(made.spec), DEFAULT_SPEC);
  assert.deepEqual(plain(made.files), [{ to: 'scenes/shot.js', template: 'hero3d.js' }]);
});

test('guard (green before and after): a line full of repair words, or one that asks "kaise", keeps the default hero when no action is given', () => {
  for (const narration of ['Fix the broken latch: how to repair it step by step on UPI.', 'Kaise repair karein? KAISE fix hota hai UPI?', 'Repair repair repair UPI']) {
    const made = specFromLine(input({ line: { lineId: 's3', narration } }));
    assert.deepEqual(plain(made.files), [{ to: 'scenes/shot.js', template: 'hero3d.js' }], narration);
    assert.match(made.spec.beats[0].params.hero, /^[A-Z]{1,8}$/, narration);
    assert.equal(made.spec.beats[0].params.seatT, undefined, narration);
  }
  assert.deepEqual(plain(specFromLine({ ...input(), action: undefined })), plain(specFromLine(input())), 'an action that is not given is the same as none');
});

test('action "repair": the repair3d template, one paper beat with the colour and the contact time (params.seatT and the one event), and no hero word', () => {
  const { spec, files } = repair({ seatT: 2.5 });
  assert.deepEqual(plain(files), [{ to: 'scenes/repair.js', template: 'repair3d.js' }]);
  assert.equal(spec.beats.length, 1);
  const [beat] = spec.beats;
  assert.deepEqual([beat.scene, beat.theme, beat.a, beat.b, beat.hero], ['shot', 'paper', 0, spec.duration, true]);
  assert.equal(beat.params.seatT, 2.5);
  assert.deepEqual(plain(beat.events), [2.5], 'the one event is the contact time, absolute, as the engine reads it');
  assert.match(beat.params.color, /^#[0-9A-F]{6}$/);
  assert.equal(beat.params.hero, undefined, 'a repair draws no word, so no words of the line reach the engine');
  assert.equal(spec.scenes[beat.scene], files[0].to);
  assert.equal(spec.duration, 9);
  assert.deepEqual([spec.fps, plain(spec.size)], [30, [1080, 1920]]);
  assert.equal(repair({ brand: { color: '#1a2b3c' } }).spec.beats[0].params.color, '#1A2B3C');
  assert.ok(Object.isFrozen(spec) && Object.isFrozen(spec.beats[0].events) && Object.isFrozen(files));
});

test('the latch frames the app keeps free after the contact are the engine copy\'s own number (templates/repair3d.js LATCH_S), and its latest seat is the clamp', () => {
  assert.equal(REPAIR_LATCH_FRAMES, latchFrames(30), 'the template changed its latch time: update REPAIR_LATCH_FRAMES in src/reels/spec-from-line.js');
  for (const seconds of [1, 3.5, 6.04, 9, 15]) {
    const { spec } = repair({ seatT: 1000 }, seconds);
    assert.equal(spec.beats[0].params.seatT, latestSeat(spec.duration, 30), `${seconds} s: a very late contact time is the latest seat the engine allows`);
  }
});
test('the contact time is on the 30 fps frame grid, a frame that is rendered, and early enough for the latch to close, whatever time is asked (the engine lint SHOT-SEAT)', () => {
  const frames = 270; // 9 s
  for (const asked of [2.11, 2.5, 8.99, 1 / 3, 0.0001, 0, -4, 9, 9.5, 1000, 4.016666]) {
    const { beats } = repair({ seatT: asked }).spec;
    const seat = beats[0].params.seatT;
    assert.ok(onGrid(seat), `${asked} -> ${seat} is on a frame`);
    assert.ok(seat > 0 && Math.ceil(seat * 30 - 1e-6) + REPAIR_LATCH_FRAMES <= frames - 1, `${asked} -> ${seat} is a rendered frame with the latch's frames after it`);
    assert.deepEqual(plain(beats[0].events), [seat], `${asked}: the event is the same time`);
  }
  assert.equal(repair({ seatT: 2.11 }).spec.beats[0].params.seatT, Math.round(2.11 * 30) / 30);
  assert.equal(repair({ seatT: 8.99 }).spec.beats[0].params.seatT, 263 / 30, 'the latest frame that leaves the latch its 6 frames, not the end of the shot');
  assert.equal(repair({ seatT: 0 }).spec.beats[0].params.seatT, 1 / 30, 'never at the start of the shot');
  assert.equal(repair({ seatT: 2.5 }).spec.beats[0].params.seatT, 2.5, 'a time that is on a frame stays as it is');
});

test('without a contact time the repair lands inside the shot, on a frame, for every length a shot can have', () => {
  for (const seconds of [0.2, 1, 3.5, 6.04, 8.1, 14.99, 15]) {
    const { spec } = repair({}, seconds);
    const seat = spec.beats[0].params.seatT;
    assert.ok(onGrid(seat) && seat > 0 && seat < spec.duration, `${seconds} s -> ${seat}`);
    assert.ok(Math.ceil(seat * 30 - 1e-6) + REPAIR_LATCH_FRAMES <= Math.round(spec.duration * 30) - 1, `${seconds} s: a rendered frame with the latch's frames after it`);
  }
});

test('an action that is not "repair", and a contact time that is not a number, are refused with plain words (the input is never trusted)', () => {
  for (const action of ['hero', 'REPAIR', 'repair3d', '', 5, null, {}]) {
    assert.throws(() => specFromLine({ ...input(), action }), (e) => e.code === 'validation_failed' && e.status === 422, String(action));
  }
  for (const seatT of [NaN, Infinity, -Infinity, '2', {}, [2]]) {
    assert.throws(() => repair({ seatT }), (e) => e.code === 'validation_failed' && e.status === 422 && /contact time/.test(e.message), String(seatT));
  }
  assert.equal(specFromLine({ ...input(), seatT: 3 }).spec.beats[0].params.seatT, undefined, 'a contact time with no action is ignored: the default hero is unchanged');
});

test('the output is deeply frozen and new; the input is left alone; the same input gives the same output', () => {
  const given = Object.freeze({ line: Object.freeze({ lineId: 's3', narration: NARRATION }), timing: Object.freeze({ seconds: 6.04 }), brand: Object.freeze({ color: '#1a2b3c' }) });
  const a = specFromLine(given);
  const b = specFromLine(given);
  assert.ok(deepFrozen(a), 'frozen all the way down');
  assert.notEqual(a, b);
  assert.notEqual(a.spec, b.spec);
  assert.deepEqual(a, b);
  assert.deepEqual(given.line, { lineId: 's3', narration: NARRATION });
});
