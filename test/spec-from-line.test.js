// P1D D7: one script line -> a one-shot 3D spec for the reel engine (src/reels/spec-from-line.js). Pure: no disk, no engine.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_SPEC_LIMITS, specPathProblem, validateEngineSpec } from '../src/reels/engine-spec.js';
import { SHOT_SECONDS, specFromLine } from '../src/reels/spec-from-line.js';

const NARRATION = 'The biggest saving is hidden in plain sight.';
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
  const evil = '</script><script>alert(1)</script> `${process.exit()}` "quote"   line';
  const { spec, files } = specFromLine(input({ line: { lineId: 's3', narration: evil } }));
  assert.match(spec.beats[0].params.hero, /^[A-Z]{1,8}$/);
  assert.ok(!JSON.stringify(files).includes('script'));
  assert.ok(!JSON.stringify(spec).includes('alert'));
  assert.ok(!JSON.stringify(spec).includes('process'));
});

test('the hero word: the longest Latin word of 8 letters or fewer, in capitals, never cut; AI when the line has none', () => {
  const hero = (narration) => specFromLine(input({ line: { lineId: 's3', narration } })).spec.beats[0].params.hero;
  assert.equal(hero(NARRATION), 'BIGGEST');
  assert.equal(hero('Extraordinary results'), 'RESULTS', 'a long word is skipped, not cut to EXTRAORD');
  assert.equal(hero('Deploy Kubernetes today'), 'DEPLOY');
  assert.equal(hero('Kubernetes deployment explained'), 'AI', 'every word is longer than 8 letters');
  assert.equal(hero('Our training works'), 'TRAINING', 'eight letters is allowed');
  assert.equal(hero('नमस्ते 123 !!'), 'AI');
  assert.ok(hero('Hello unbelievable').length <= 8);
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
