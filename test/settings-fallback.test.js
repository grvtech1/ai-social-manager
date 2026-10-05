// One stored setting that no longer validates must not cost every other setting: only that value
// falls back to its default, the problem is reported, and saving keeps the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { getSettings, loadSettings, updateSettings } from '../src/core/settings.js';

const store = (db, value) => db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, '2026-10-05T00:00:00Z') ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json", JSON.stringify(value));

test('a bad stored value falls back alone; the other stored settings stay', () => {
  const db = freshDb();
  store(db, { brand: { name: 'AI PopUp' }, review: { humanOnly: true }, production: { voice: { provider: 'no-such-voice' } } });
  const { settings, problems } = loadSettings(db);
  assert.equal(settings.brand.name, 'AI PopUp', 'kept');
  assert.equal(settings.review.humanOnly, true, 'kept');
  assert.equal(settings.production.voice.provider, getSettings(freshDb()).production.voice.provider, 'the bad value takes its default');
  assert.deepEqual(problems.map((p) => p.path), ['production.voice.provider']);
  assert.equal(problems[0].stored, 'no-such-voice', 'what was stored is reported');
  assert.deepEqual(getSettings(db), settings);
});

test('saving after a fallback keeps every good value, and the replaced one is kept in the audit log', () => {
  const db = freshDb();
  store(db, { brand: { name: 'AI PopUp' }, production: { voice: { provider: 'no-such-voice' } } });
  updateSettings(db, { review: { humanOnly: true } });
  const after = loadSettings(db);
  assert.equal(after.settings.brand.name, 'AI PopUp');
  assert.equal(after.settings.review.humanOnly, true);
  assert.deepEqual(after.problems, [], 'the saved settings are valid again');
  const audit = db.all("SELECT * FROM audit_log WHERE action = 'settings.update'").map((r) => JSON.stringify(r)).join(' ');
  assert.match(audit, /no-such-voice/, 'the value that was replaced is not lost silently');
});

test('a stored key the app no longer knows is dropped, not fatal', () => {
  const db = freshDb();
  store(db, { brand: { name: 'AI PopUp', retiredOption: 3 }, review: { humanOnly: 'yes' } });
  const { settings, problems } = loadSettings(db);
  assert.equal(settings.brand.name, 'AI PopUp');
  assert.equal(typeof settings.review.humanOnly, 'boolean');
  assert.ok(problems.some((p) => p.path === 'review.humanOnly'));
});

test('a bad extra item in a list is dropped, not left as a hole (which reset everything)', () => {
  const db = freshDb();
  // The defaults have three check-ins; a fourth, invalid one has no default to fall back to.
  store(db, { brand: { name: 'AI PopUp' }, analytics: { snapshotAgesHours: [24, 72, 168, 99999] } });
  const { settings, problems } = loadSettings(db);
  assert.equal(settings.brand.name, 'AI PopUp', 'not a full reset');
  assert.deepEqual(settings.analytics.snapshotAgesHours, [24, 72, 168]);
  assert.deepEqual(problems.map((p) => p.path), ['analytics.snapshotAgesHours.3'], 'reported once');
});
