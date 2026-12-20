// R5 review fix: "Suggest edits" (aiEdit.proposals) may only be on while AI Edit uses a free AI. The Settings page already disables
// the switch for the Main AI, but a stale tab could still send it, and then the chat would go to the draft path while suggestions
// are refused. The server now refuses the combination, both ways round, with one plain sentence.
//   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/settings-suggest-needs-free.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, freshDb, settingsFor } from './helpers.js';
import { loadSettings, updateSettings, validateSettings } from '../src/core/settings.js';

const MESSAGE = 'Suggest edits needs AI Edit set to Free';
const refused = (fn) => assert.throws(fn, (err) => {
  assert.equal(err.message, MESSAGE);
  assert.equal(err.code, 'validation_failed');
  assert.equal(err.status, 422);
  assert.ok(err.details.some((d) => d.path === 'aiEdit.proposals' && d.message === MESSAGE), JSON.stringify(err.details));
  return true;
});

test('the default settings stay valid, and each good combination is accepted', () => {
  assert.equal(validateSettings(defaultSettings()).aiEdit.proposals, false);
  for (const [ai, proposals] of [['free', true], ['local', true], ['free', false], ['local', false], ['main', false]]) {
    const candidate = defaultSettings();
    Object.assign(candidate.aiEdit, { ai, proposals });
    const s = validateSettings(candidate);
    assert.deepEqual([s.aiEdit.ai, s.aiEdit.proposals], [ai, proposals]);
  }
});

test('the flag on with the Main AI is refused by the validation, with the plain message', () => {
  const candidate = defaultSettings();
  Object.assign(candidate.aiEdit, { ai: 'main', proposals: true });
  refused(() => validateSettings(candidate));
});

test('switching the flag on while AI Edit uses the Main AI is refused and nothing is saved', () => {
  const db = freshDb();
  settingsFor(db, { aiEdit: { ai: 'main' } });
  refused(() => updateSettings(db, { aiEdit: { proposals: true } }, 'test'));
  assert.equal(loadSettings(db).settings.aiEdit.proposals, false);
  assert.equal(loadSettings(db).settings.aiEdit.ai, 'main');
});

test('changing AI Edit to the Main AI while the flag is on is refused with the same message and nothing is saved', () => {
  const db = freshDb();
  settingsFor(db, { aiEdit: { proposals: true } });
  refused(() => updateSettings(db, { aiEdit: { ai: 'main' } }, 'test'));
  const { settings } = loadSettings(db);
  assert.deepEqual([settings.aiEdit.ai, settings.aiEdit.proposals], ['free', true]);
});

test('one save that moves both is judged as a whole: Main AI with the flag off is fine, the flag on with Free is fine', () => {
  const db = freshDb();
  settingsFor(db, { aiEdit: { proposals: true } });
  assert.deepEqual([updateSettings(db, { aiEdit: { ai: 'main', proposals: false } }, 'test').aiEdit.ai], ['main']);
  assert.equal(updateSettings(db, { aiEdit: { ai: 'free', proposals: true } }, 'test').aiEdit.proposals, true);
});

// ---- P10 E2: aiEdit.pacingHints ("Show pacing hints in the editor"), default off, no link to the AI choice ----
const storeRaw = (db, value) => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify(value), new Date().toISOString());

test('pacingHints is false in the default settings', () => {
  assert.equal(validateSettings(defaultSettings()).aiEdit.pacingHints, false);
});

test('an old settings file without the key loads unchanged, with pacingHints off and no problem', () => {
  const db = freshDb();
  const stored = defaultSettings();
  delete stored.aiEdit.pacingHints;
  Object.assign(stored.aiEdit, { gapSeconds: 0.3 });
  storeRaw(db, stored);
  const { settings, problems } = loadSettings(db);
  assert.equal(settings.aiEdit.pacingHints, false);
  assert.equal(settings.aiEdit.gapSeconds, 0.3);
  assert.deepEqual(problems, []);
});

test('guard (green before and after): a file that carries the key still passes the non-strict aiEdit block, and the rest is kept', () => {
  const db = freshDb();
  const stored = defaultSettings();
  Object.assign(stored.aiEdit, { pacingHints: true, gapSeconds: 0.3 });
  storeRaw(db, stored);
  const { settings, problems } = loadSettings(db);
  assert.deepEqual(problems, []);
  assert.equal(settings.aiEdit.gapSeconds, 0.3);
});

test('switching pacingHints on saves { aiEdit: { pacingHints } } alone, with any AI choice (it never needs the free AI), and off again', () => {
  const db = freshDb();
  settingsFor(db, { aiEdit: { ai: 'main' } });
  assert.equal(updateSettings(db, { aiEdit: { pacingHints: true } }, 'test').aiEdit.pacingHints, true);
  const { settings } = loadSettings(db);
  assert.deepEqual([settings.aiEdit.ai, settings.aiEdit.pacingHints, settings.aiEdit.proposals], ['main', true, false]);
  assert.equal(updateSettings(db, { aiEdit: { pacingHints: false } }, 'test').aiEdit.pacingHints, false);
});

test('an old stored pair (Main AI and flag on) is repaired when it is read: the flag goes back to off, the rest is kept', () => {
  const db = freshDb();
  const stored = defaultSettings();
  Object.assign(stored.aiEdit, { ai: 'main', proposals: true, gapSeconds: 0.3 });
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify(stored), new Date().toISOString());
  const { settings, problems } = loadSettings(db);
  assert.deepEqual([settings.aiEdit.ai, settings.aiEdit.proposals, settings.aiEdit.gapSeconds], ['main', false, 0.3]);
  assert.ok(problems.some((p) => p.path === 'aiEdit.proposals' && p.message === MESSAGE), JSON.stringify(problems));
});
