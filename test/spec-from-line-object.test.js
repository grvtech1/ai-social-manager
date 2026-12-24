// P10 E1 (A2): specFromLine with action 'gauge' or 'compare': a proven object (src/reels/object-input.js) becomes the beat's params as the 3D kit's templates read them.
import './helpers.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEngineSpec } from '../src/reels/engine-spec.js';
import { proveObject } from '../src/reels/object-input.js';
import { OBJECT_HOLD_S, OBJECT_MIN_SECONDS, OBJECT_MOVE_S, specFromLine } from '../src/reels/spec-from-line.js';

const pageOf = (...blocks) => ({ sourceId: 'src_1', assetId: 'ast_1', page: 1, words: blocks.flatMap((text, block) => text.split(' ').map((w) => [w, 0, 0, 10, 10, block])) });
const BASE = { purpose: 'Show how cold the store is', unit: '°C', source: 'Example Labs, page 4', sourceId: 'src_1', assetId: 'ast_1', page: 1, stopT: 2.5 };
const gauge = proveObject({ ...BASE, type: 'gauge', label: 'Cold store', value: -18, text: '-18 °C', wordOffset: 5, range: [-30, 30], start: { value: 4, text: '4 °C', wordOffset: 13 } }, pageOf('The store is kept at -18 °C all year.', 'It was at first 4 °C again'));
const compare = proveObject({ ...BASE, type: 'compare', a: { label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 }, b: { label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 9 } }, pageOf('The fridge is at 4 °C and the freezer -18 °C today'));
const CROP = { key: '1a2b3c4d', marks: { a: [0.1, 0.2, 0.2, 0.1], b: [0.5, 0.2, 0.3, 0.1] } };
const line = { lineId: 's3', narration: 'The freezer is much colder than the fridge.' };
const make = (action, over = {}) => specFromLine({ line, timing: { seconds: 6 }, action, object: (action === 'gauge' ? gauge : compare).object, ...(action === 'compare' ? { crop: CROP } : {}), ...over });
const deepFrozen = (v) => v === null || typeof v !== 'object' || (Object.isFrozen(v) && Object.values(v).every(deepFrozen));

test('the fixtures are proven objects', () => {
  assert.equal(gauge.ok, true);
  assert.equal(compare.ok, true);
});

test('a gauge: its own scene file, the data the kit reads, one sound event on the stop frame', () => {
  const made = make('gauge');
  const { spec, files } = made;
  assert.deepEqual(files, [{ to: 'scenes/gauge.js', template: 'gauge3d.js' }]);
  assert.equal(spec.scenes.shot, 'scenes/gauge.js');
  const [beat] = spec.beats;
  assert.deepEqual(beat.params, { label: 'Cold store', value: -18, text: '-18 °C', unit: '°C', source: 'Example Labs, page 4', sourceId: 'src_1', range: [-30, 30], start: { value: 4, text: '4 °C' }, stopT: 2.5, color: '#FF6B35' });
  assert.deepEqual(beat.events, [2.5]);
  assert.equal(spec.assets, undefined);
  assert.ok(deepFrozen(made));
});

test('a gauge with no start leaves start out (it starts at zero)', () => {
  const { start: _s, ...rest } = gauge.object;
  const { spec } = make('gauge', { object: proveObject({ ...rest }, pageOf('The store is kept at -18 °C all year.')).object });
  assert.equal('start' in spec.beats[0].params, false);
});

test('a comparison: the crop is an asset, the marks come with it, nothing of the proof leaks into the spec', () => {
  const { spec, files } = make('compare');
  assert.deepEqual(files, [{ to: 'scenes/compare.js', template: 'compare3d.js' }, { to: 'crops/1a2b3c4d.png', crop: true }]);
  assert.deepEqual(spec.assets, { page: 'crops/1a2b3c4d.png' });
  const [beat] = spec.beats;
  assert.deepEqual(beat.params, {
    unit: '°C', source: 'Example Labs, page 4', sourceId: 'src_1', stopT: 2.5, shot: 'page', marks: CROP.marks, color: '#FF6B35',
    a: { label: 'Fridge', value: 4, text: '4 °C' }, b: { label: 'Freezer', value: -18, text: '-18 °C' },
  });
  assert.deepEqual(beat.events, [2.5]);
  for (const key of ['wordOffset', 'assetId', 'page', 'purpose', 'type']) assert.ok(!JSON.stringify(beat.params).includes(`"${key}":`), key);
});

test('both specs pass the engine validator', () => {
  const dir = fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'spec-obj-'));
  try {
    for (const action of ['gauge', 'compare']) {
      const { spec, files } = make(action);
      const checked = validateEngineSpec(JSON.parse(JSON.stringify(spec)), { projectDir: dir });
      assert.deepEqual(checked.files.map((f) => f.from).sort(), files.map((f) => f.to).sort(), action);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the stop is moved onto the frame grid, after the motion and early enough for the hold', () => {
  const frames = (stopT) => Math.round(make('gauge', { object: { ...gauge.object, stopT } }).spec.beats[0].params.stopT * 30);
  const total = Math.round(make('gauge').spec.duration * 30);
  assert.equal(frames(2.5), 75);
  assert.equal(frames(2.51), 75);
  assert.equal(frames(0.2), Math.ceil(OBJECT_MOVE_S * 30 - 1e-6), 'too early: the needle needs its time');
  assert.equal(frames(99), total - 1 - Math.ceil(OBJECT_HOLD_S * 30 - 1e-6), 'too late: the finished object needs its hold');
  const { beats } = make('gauge', { object: { ...gauge.object, stopT: 99 } }).spec;
  assert.deepEqual(beats[0].events, [beats[0].params.stopT]);
});

test('a line too short for the motion and the hold is refused, not made longer', () => {
  for (const seconds of [1.2, OBJECT_MIN_SECONDS - 0.01, 0, NaN]) assert.throws(() => make('gauge', { timing: { seconds } }), (e) => e.code === 'validation_failed' && /too short/.test(e.message), String(seconds));
  const { spec } = make('gauge', { timing: { seconds: OBJECT_MIN_SECONDS } });
  assert.equal(spec.duration, OBJECT_MIN_SECONDS);
  const stop = spec.beats[0].params.stopT;
  assert.ok(stop >= OBJECT_MOVE_S && stop <= spec.duration - OBJECT_HOLD_S - 1 / 30);
});

test('no object, the wrong object, a bad crop or a bad colour: refused with plain words', () => {
  const refused = (over) => assert.throws(() => make(over.action ?? 'gauge', over), (e) => e.code === 'validation_failed' && e.status === 422, JSON.stringify(Object.keys(over)));
  refused({ object: undefined });
  refused({ object: compare.object });
  refused({ action: 'compare', object: gauge.object });
  refused({ action: 'compare', crop: undefined });
  refused({ action: 'compare', crop: { ...CROP, key: '../x' } });
  refused({ action: 'compare', crop: { ...CROP, marks: { a: [0, 0, 2, 1], b: CROP.marks.b } } });
  refused({ action: 'compare', crop: { ...CROP, marks: { a: CROP.marks.a } } });
  refused({ brand: { color: 'red' } });
});

test('the contact time and the object do not mix: an object shot ignores seatT, and repair ignores an object', () => {
  assert.equal(make('gauge', { seatT: 3 }).spec.beats[0].params.seatT, undefined);
  assert.equal(specFromLine({ line, timing: { seconds: 6 }, action: 'repair', object: gauge.object }).spec.beats[0].params.value, undefined);
});

test('MOVE and HOLD are the ones of the engine copy of the templates (checked once the engine has them)', (t) => {
  const dir = path.join(import.meta.dirname, '..', 'src', 'reels', 'engine', 'templates');
  const names = ['gauge3d.js', 'compare3d.js'].filter((n) => fs.existsSync(path.join(dir, n)));
  if (!names.length) t.skip('the engine copy has no gauge3d / compare3d yet');
  for (const name of names) {
    const code = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.equal(Number(/^export const MOVE_S = ([0-9.]+);/m.exec(code)?.[1]), OBJECT_MOVE_S, name);
    assert.equal(Number(/^export const HOLD_S = ([0-9.]+);/m.exec(code)?.[1]), OBJECT_HOLD_S, name);
  }
});
