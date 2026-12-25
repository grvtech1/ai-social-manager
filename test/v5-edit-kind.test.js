// UI3 step 8 S2: which kind of video the Edit screen was opened on, from facts the server already sends, and which page that kind gets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, pageOf } from '../public/v5/features/edit/kind.model.js';
import { deepFreeze } from './v5-edit-fixture.js';

const pkg = (extra = {}) => deepFreeze({ generation: { method: 'ai', provider: 'x' }, disclosures: { syntheticVoice: false }, ...extra });
const RECORDING = deepFreeze({ generation: { method: 'manual', provider: 'recording' }, disclosures: { syntheticVoice: false } });
const LINES = pkg({ takePlan: { engine: 'lines', lines: [] } });
const VOICE = pkg({ disclosures: { syntheticVoice: true } });

test('a video made from his recording is a recording, with or without a take yet', () => {
  assert.equal(kindOf({ pkg: RECORDING, hasTake: false }), 'recording');
  assert.equal(kindOf({ pkg: RECORDING, hasTake: true }), 'recording');
});

test('a script video split into lines is "lines"; the recording rule wins over the lines rule', () => {
  assert.equal(kindOf({ pkg: LINES, hasTake: true }), 'lines');
  assert.equal(kindOf({ pkg: { ...RECORDING, takePlan: { engine: 'lines' } }, hasTake: true }), 'recording');
});

test('a video with a synthetic voice and no take is an AI voice video', () => {
  assert.equal(kindOf({ pkg: VOICE, hasTake: false }), 'aiVoice');
});

test('a take means a recording was made: a synthetic-voice flag alone does not make it an AI voice video', () => {
  assert.equal(kindOf({ pkg: VOICE, hasTake: true }), 'unknown');
});

test('a finished reel is told by the server: the draft notice, or the video answer, whatever else the package says', () => {
  assert.equal(kindOf({ pkg: VOICE, hasTake: false, finished: true }), 'finishedReel');
  assert.equal(kindOf({ pkg: RECORDING, hasTake: true, finished: true }), 'finishedReel');
});

test('what cannot be told apart is "unknown", never a guess', () => {
  assert.equal(kindOf({ pkg: pkg(), hasTake: false }), 'unknown');
  assert.equal(kindOf({ pkg: null, hasTake: false }), 'unknown');
  assert.equal(kindOf({}), 'unknown');
  assert.equal(kindOf({ pkg: { generation: 'recording' }, hasTake: false }), 'unknown');
});

test('only a recording gets the upload page', () => {
  const kinds = ['recording', 'lines', 'aiVoice', 'finishedReel', 'unknown'];
  assert.deepEqual(kinds.filter((k) => pageOf(k, 'noTake') === 'upload'), ['recording']);
  assert.deepEqual(kinds.filter((k) => pageOf(k, 'notLines') === 'upload'), []);
});

test('each kind with no take has its own page', () => {
  assert.deepEqual(['recording', 'lines', 'aiVoice', 'finishedReel', 'unknown'].map((k) => pageOf(k, 'noTake')), ['upload', 'record', 'aiVoice', 'finishedReel', 'unknown']);
});

test('a finished reel has its page when there is no take or no lines; the waiting page and the other kinds keep their own', () => {
  assert.equal(pageOf('finishedReel', 'notLines'), 'finishedReel');
  assert.equal(pageOf('finishedReel', 'waiting'), null);
  assert.equal(pageOf('recording', 'waiting'), null);
  assert.equal(pageOf('lines', 'notLines'), null);
  assert.equal(pageOf('aiVoice', 'ready'), null);
});

test('a lines plan with a synthetic voice and no take is an AI voice video: nothing in src stops that combination, and there is nothing for him to record', () => {
  const both = pkg({ takePlan: { engine: 'lines', lines: [] }, disclosures: { syntheticVoice: true } });
  assert.equal(kindOf({ pkg: both, hasTake: false }), 'aiVoice');
  assert.equal(pageOf(kindOf({ pkg: both, hasTake: false }), 'noTake'), 'aiVoice');
  assert.equal(kindOf({ pkg: both, hasTake: true }), 'lines', 'with a take it is still the lines video');
  assert.equal(pageOf(kindOf({ pkg: LINES, hasTake: false }), 'noTake'), 'record', 'a plain lines video with no take still goes to Record');
});
