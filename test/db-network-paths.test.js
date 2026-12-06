// 6 Dec security review (pre-existing HIGH): about 30 places open a file path straight from the database. A restored
// backup is how a foreign path gets in, so the restore lockdown clears every stored path that names another computer
// (or is not text: node:sqlite returns a BLOB as a Uint8Array and fs opens it) before the copy is installed. The
// owned-file helpers that copied ownedMediaFile get the same guard, and the editor library no longer existsSync's them.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb } from './helpers.js';
import { lockDownRestored } from '../src/ops/after-restore.js';
import { editorMedia } from '../src/content/editor-library.js';

const UNC = '\\\\attacker.invalid\\share\\a.wav';
const FWD = '//attacker.invalid/share/a.mp4';
const LOCAL = 'C:\\Users\\someone\\data\\media\\a.mp4';
const blob = (text) => new TextEncoder().encode(text);

/** Insert a row filling every NOT NULL column without a default; `values` wins. Foreign keys are off meanwhile. */
function insertRow(raw, table, values) {
  const cols = raw.prepare(`PRAGMA table_info(${table})`).all();
  const row = {};
  for (const c of cols) {
    if (c.notnull && c.dflt_value === null && !c.pk) row[c.name] = /INT|REAL|NUM/i.test(c.type) ? 0 : `x-${table}-${c.name}-${Math.random().toString(36).slice(2)}`;
  }
  if (cols.some((c) => c.name === 'id')) row.id = `t_${Math.random().toString(36).slice(2)}`;
  Object.assign(row, values);
  const names = Object.keys(row);
  raw.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((n) => row[n]));
  return row.id;
}

test('every restore clears stored paths that name another computer or are not text; local paths stay', () => {
  const db = freshDb();
  db.raw.exec('PRAGMA foreign_keys = OFF');
  const unc = insertRow(db.raw, 'assets', { path: UNC });
  const bin = insertRow(db.raw, 'assets', { path: blob(UNC) });
  const local = insertRow(db.raw, 'assets', { path: LOCAL });
  const render = insertRow(db.raw, 'renders', { dir: FWD, video_path: UNC, cover_path: LOCAL });
  const share = `tok_${Date.now()}`;
  insertRow(db.raw, 'media_shares', { token: share, path: FWD });
  db.raw.exec('PRAGMA foreign_keys = ON');

  const changed = lockDownRestored(db.raw, 'local');
  const pathOf = (id) => db.get('SELECT path FROM assets WHERE id = ?', id).path;
  assert.equal(pathOf(unc), '', 'NOT NULL column: emptied (reads as a missing file)');
  assert.equal(pathOf(bin), '');
  assert.equal(pathOf(local), LOCAL, 'a local path is untouched');
  const r = db.get('SELECT dir, video_path, cover_path FROM renders WHERE id = ?', render);
  assert.deepEqual({ ...r }, { dir: null, video_path: null, cover_path: LOCAL });
  assert.equal(db.get('SELECT path FROM media_shares WHERE token = ?', share).path, '');
  assert.ok(changed.includes('5 file paths pointing to another computer cleared'), changed.join(' | '));
  assert.ok(changed.includes('publishing stopped (emergency stop on)'));
  db.close();
});

test('a restore with no foreign paths reports nothing extra', () => {
  const db = freshDb();
  assert.deepEqual(lockDownRestored(db.raw, 'local'), ['publishing stopped (emergency stop on)']);
  db.close();
});

test('the editor library marks a network-path asset missing without opening it', () => {
  const db = freshDb();
  db.raw.exec('PRAGMA foreign_keys = OFF');
  const contentId = insertRow(db.raw, 'content_items', {});
  insertRow(db.raw, 'assets', { content_id: contentId, path: UNC, kind: 'image', original_name: 'a.png', created_at: '2026-12-06T00:00:00Z' });
  db.raw.exec('PRAGMA foreign_keys = ON');
  const saved = fs.existsSync;
  const calls = [];
  fs.existsSync = (...a) => { calls.push(String(a[0])); return saved(...a); };
  let media;
  try {
    media = editorMedia(db, { contentId });
  } finally {
    fs.existsSync = saved;
  }
  assert.equal(media.length, 1);
  assert.equal(media[0].missing, true);
  assert.deepEqual(calls.filter((c) => c.includes('attacker.invalid')), []);
  db.close();
});
