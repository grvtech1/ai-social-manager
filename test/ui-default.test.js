// 29 Dec: the new screens (ui 3) are the default. The shipped setting, the shortcut script, and migration 41 that moves a stored 1 or 2 to 3.
import { freshDb } from './helpers.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { migrate } from '../src/db/database.js';
import { migrations } from '../src/db/migrations.js';
import { DOWN_41 } from '../src/db/migrations-down.js';
import { defaultSettings, getSettings } from '../src/core/settings.js';

const AT = '2026-12-01T00:00:00.000Z';
const row = (db, key = 'app') => db.get('SELECT value_json, updated_at FROM settings WHERE key = ?', key);

/** A database as it was before v41 with these settings rows, then upgraded. */
function upgraded(rows) {
  const db = freshDb('ui-default');
  db.raw.exec(DOWN_41);
  for (const [key, value] of Object.entries(rows)) db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)', key, value, AT);
  migrate(db.raw);
  return db;
}

test('the shipped default and the desktop shortcut script open the new screens', () => {
  assert.equal(defaultSettings().ui.version, 3);
  const script = fs.readFileSync(new URL('../scripts/start.ps1', import.meta.url), 'utf8');
  assert.match(script, /\[ValidateSet\(1, 2, 3\)\]\[int\]\$Ui = 3\)/);
});

test('v41 turns a stored 1 or 2 into 3 and keeps every other setting', () => {
  const other = { emergencyNote: 'नमस्ते "quoted" \\ slash', nested: { ratio: 0.1, big: 9007199254740991, off: false, none: null, list: [1, 2, { version: 2 }] } };
  for (const version of [1, 2]) {
    const db = upgraded({ app: JSON.stringify({ ...other, ui: { version } }) });
    assert.equal(row(db).value_json, JSON.stringify({ ...other, ui: { version: 3 } }), `stored ${version}`);
    assert.equal(row(db).updated_at, AT);
    assert.equal(getSettings(db).ui.version, 3);
    db.close();
  }
});

test('v41 leaves alone what has no stored 1 or 2: no row, no ui key, already 3, bad JSON, other rows', () => {
  const none = upgraded({});
  assert.equal(row(none), null);
  assert.equal(none.get('SELECT MAX(version) AS v FROM schema_migrations').v, migrations.at(-1).version);
  none.close();
  for (const value of ['{"a":1}', '{"ui":{}}', '{ "ui": { "version": 3 } }', '{"ui":{"version":"2"}}', 'null', '[]', '{"ui":{"version":2}', 'not json', '']) {
    const db = upgraded({ app: value, ops: '{"ui":{"version":2}}' });
    assert.equal(row(db).value_json, value, JSON.stringify(value));
    assert.equal(row(db, 'ops').value_json, '{"ui":{"version":2}}', 'only the app row');
    db.close();
  }
});

test('v41 down step: a stored 3 goes back to 2, anything else stays, and it can run twice', () => {
  const db = upgraded({ app: '{"ui":{"version":2},"x":1}' });
  db.raw.exec(DOWN_41);
  db.raw.exec(DOWN_41);
  assert.equal(row(db).value_json, '{"ui":{"version":2},"x":1}');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM schema_migrations WHERE version = 41').n, 0);
  db.run("UPDATE settings SET value_json = 'not json' WHERE key = 'app'");
  db.raw.exec(DOWN_41);
  assert.equal(row(db).value_json, 'not json');
  db.close();
});
