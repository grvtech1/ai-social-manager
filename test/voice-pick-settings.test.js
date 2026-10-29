// Tests for the production.voice.smartPick setting (29 Oct 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, defaultSettings } from './helpers.js';
import { getSettings, updateSettings, loadSettings } from '../src/core/settings.js';

test('production.voice.smartPick defaults to false', () => {
  const db = freshDb();
  const settings = getSettings(db);
  assert.equal(settings.production.voice.smartPick, false);
  db.close();
});

test('production.voice.smartPick can be toggled to true and saved', () => {
  const db = freshDb();
  updateSettings(db, { production: { voice: { smartPick: true } } });
  const settings = getSettings(db);
  assert.equal(settings.production.voice.smartPick, true);
  db.close();
});

test('production.voice.smartPick stored as non-boolean falls back to default false', () => {
  const db = freshDb();
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, '2026-10-29T00:00:00Z')",
    JSON.stringify({ production: { voice: { smartPick: 'yes' } } }));
  const { settings, problems } = loadSettings(db);
  assert.equal(settings.production.voice.smartPick, false, 'invalid value replaced with default');
  assert.ok(problems.some(p => p.path === 'production.voice.smartPick'), 'problem reported');
  db.close();
});

test('production.voice.smartPick OFF keeps all other voice settings intact', () => {
  const db = freshDb();
  updateSettings(db, { production: { voice: { provider: 'indicf5', smartPick: false } } });
  const settings = getSettings(db);
  assert.equal(settings.production.voice.provider, 'indicf5');
  assert.equal(settings.production.voice.smartPick, false);
  db.close();
});
