// barv2.test.mjs - P1.1: the v1.3 numbers live in bar-v2.mjs; BAR (bar.mjs) and barHash() are untouched, and nothing on the render / window-key path reads bar-v2.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BAR } from '../../src/reels/engine/bar.mjs';
import { barHash } from '../../src/reels/engine/lib/gate.mjs';
import { BAR_V2, LINT_PROFILES, MOUTH_SOURCES, NAME_RE } from '../../src/reels/engine/bar-v2.mjs';
import { RUNNER } from './helpers/v13.mjs';

test('barHash() is still 9fda802da3 (BAR untouched: cached windows stay reusable)', () => {
  assert.equal(barHash(), '9fda802da3');
});

test('BAR has none of the v2 keys', () => {
  for (const k of ['pace', 'hook', 'retention', 'loop', 'igZones', 'boxes', 'mouthGuard', 'mouthVoice']) assert.ok(!(k in BAR), k);
});

test('bar-v2 numbers are the plan numbers', () => {
  assert.deepEqual({ ...BAR_V2.pace }, { maxStageGapS: 0.6, deadMax: 0.10, activeMin: 0.70, faceMin: 0.80 });
  assert.deepEqual([...BAR_V2.boxes.face], [690, 1320, 260, 280]);
  assert.deepEqual([...BAR_V2.boxes.stage], [0, 330, 1080, 870]);
  assert.equal(BAR_V2.hook.hookWords, 5); assert.equal(BAR_V2.hook.promiseS, 1.5); assert.equal(BAR_V2.hook.frames.motionMaxS, 0.3);
  assert.equal(BAR_V2.loop.seamBandMax, 3.0);
  assert.deepEqual({ ...BAR_V2.retention }, { proofS: 5, rehookFromS: 6, rehookToS: 10, payoffShare: 0.5, flipEveryS: 12, ctaShare: 0.85 });
  assert.ok(Array.isArray(BAR_V2.igZones) && BAR_V2.igZones.length === 2);
  assert.deepEqual(LINT_PROFILES, ['v1', 'v2']); assert.deepEqual(MOUTH_SOURCES, ['rhubarb', 'voice']);
  assert.ok(NAME_RE.test('hero-card') && !NAME_RE.test('Hero') && !NAME_RE.test('a'.repeat(25)));
});

test('bar-v2 is frozen all the way down', () => {
  assert.ok(Object.isFrozen(BAR_V2) && Object.isFrozen(BAR_V2.pace) && Object.isFrozen(BAR_V2.igZones) && Object.isFrozen(BAR_V2.igZones[0]) && Object.isFrozen(BAR_V2.boxes.face));
  assert.throws(() => { 'use strict'; BAR_V2.pace.faceMin = 0.5; });
});

// (render.mjs reaches bar-v2 only through the mouth builder - lib/mouthfile.mjs -> mouth-voice / lib/mouth.mjs guard - which runs only for the opt-in voice mouth or --guard)
test('the page, the gate, the window keys and the files render/assemble read directly never import the v1.3 modules (no pixel or key change)', () => {
  const files = ['render.mjs', 'assemble.mjs', 'gate-segment.mjs', 'bar.mjs', 'lib/gate.mjs', 'lib/segkey.mjs', 'lib/windows.mjs', 'lib/session.mjs', 'lib/spec.mjs',
    ...fs.readdirSync(path.join(RUNNER, 'page')).map((f) => `page/${f}`)];
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(RUNNER, f), 'utf8'), /bar-v2|lint-v2|qcv2|sanitize-v13/, f);
});
