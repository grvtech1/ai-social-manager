// R5 P5b: the Settings switch "Suggest edits (beta)": its state from the settings and the one-field save it sends. Pure.
// node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/setup-suggest-model.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SUGGEST_SWITCH as W } from '../public/js/strings.js';
import { suggestPayload, suggestSwitchState } from '../public/js/setup-suggest-model.js';
import { loadSettings, updateSettings } from '../src/core/settings.js';
import { freshDb } from './helpers.js';

const read = (file) => fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');

test("the help text is the owner's sentence, word for word", () => {
  assert.equal(W.label, 'Suggest edits (beta)');
  assert.equal(W.help, 'Lets AI Edit suggest changes you tick and apply, and puts your simple chat requests straight into your draft (you can undo them). Nothing is rendered or published until you apply. Needs AI Edit set to Free.');
});

test('default OFF: a missing field, missing settings or anything but true is off and can be turned on', () => {
  for (const settings of [undefined, null, {}, { aiEdit: {} }, { aiEdit: { ai: 'free' } }, { aiEdit: { ai: 'free', proposals: 'yes' } }, { aiEdit: { ai: 'free', proposals: false } }]) {
    assert.deepEqual(suggestSwitchState(settings), { checked: false, disabled: false, reason: '' }, JSON.stringify(settings));
  }
});

test('on when proposals is true; free and local AI both allow it', () => {
  assert.deepEqual(suggestSwitchState({ aiEdit: { ai: 'free', proposals: true } }), { checked: true, disabled: false, reason: '' });
  assert.equal(suggestSwitchState({ aiEdit: { ai: 'local', proposals: false } }).disabled, false);
});

test('AI Edit on the Main AI: the switch is off, disabled, and says why', () => {
  assert.deepEqual(suggestSwitchState({ aiEdit: { ai: 'main', proposals: false } }), { checked: false, disabled: true, reason: W.needsFree });
});

test('AI Edit on the Main AI while it is already on: it can still be turned off, and the reason is shown', () => {
  assert.deepEqual(suggestSwitchState({ aiEdit: { ai: 'main', proposals: true } }), { checked: true, disabled: false, reason: W.needsFree });
});

test('the save sends only that one field', () => {
  assert.deepEqual(suggestPayload(true), { aiEdit: { proposals: true } });
  assert.deepEqual(suggestPayload(false), { aiEdit: { proposals: false } });
  assert.deepEqual(suggestPayload('yes'), { aiEdit: { proposals: true } }, 'always a real boolean');
  assert.deepEqual(suggestPayload(undefined), { aiEdit: { proposals: false } });
});

test('the one-field save goes through the real settings store: only proposals changes, a non-boolean is refused, the default is off', () => {
  const db = freshDb('setup-suggest');
  const before = loadSettings(db).settings;
  assert.equal(before.aiEdit.proposals, false, 'default OFF on the server too');
  const saved = updateSettings(db, suggestPayload(true));
  assert.equal(saved.aiEdit.proposals, true);
  assert.deepEqual({ ...saved.aiEdit, proposals: false }, { ...before.aiEdit, proposals: false }, 'no other AI Edit field moved');
  assert.deepEqual({ ...saved, aiEdit: null }, { ...before, aiEdit: null }, 'no other setting moved');
  assert.equal(loadSettings(db).settings.aiEdit.proposals, true, 'it was stored');
  assert.equal(updateSettings(db, suggestPayload(false)).aiEdit.proposals, false);
  assert.throws(() => updateSettings(db, { aiEdit: { proposals: 'yes' } }), 'the usual validation refuses a text');
  assert.equal(loadSettings(db).settings.aiEdit.proposals, false, 'a refused save changed nothing');
});

test('the switch is wired into Settings > AI and saves through the usual PUT /api/settings (read from the source)', () => {
  const src = read('public/js/views/setup.js');
  assert.match(src, /from '\.\/setup-suggest\.js'/);
  assert.match(src, /suggestSwitchCard\(fresh\)/);
  assert.match(src, /wireSuggestSwitch\(target\)/);
  const view = read('public/js/views/setup-suggest.js');
  assert.match(view, /api\('PUT', '\/api\/settings', suggestPayload\(/);
  assert.doesNotMatch(view, /name="/, 'no name attribute: the big settings form can never pick it up');
});
