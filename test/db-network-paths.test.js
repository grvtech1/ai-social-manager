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
import { pruneRenders } from '../src/ops/prune.js';
import { absInMedia } from '../src/imageposts/store.js';
import { paths } from '../src/config.js';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
  const render = insertRow(db.raw, 'renders', { dir: FWD, video_path: UNC, cover_path: LOCAL, created_at: '2020-01-01T00:00:00Z', status: 'succeeded' });
  const share = `tok_${Date.now()}`;
  insertRow(db.raw, 'media_shares', { token: share, path: FWD });
  const exp = insertRow(db.raw, 'exports', { dir_path: '\\\\?\\UNC\\attacker.invalid\\share\\x' });
  const link = insertRow(db.raw, 'tracked_links', { video_file: UNC });
  const post = insertRow(db.raw, 'image_posts', { render_dir: blob(FWD) });
  db.raw.exec('PRAGMA foreign_keys = ON');

  const changed = lockDownRestored(db.raw, 'local');
  const pathOf = (id) => db.get('SELECT path FROM assets WHERE id = ?', id).path;
  assert.equal(pathOf(unc), '', 'emptied: reads as a missing file');
  assert.equal(pathOf(bin), '');
  assert.equal(pathOf(local), LOCAL, 'a local path is untouched');
  const r = db.get('SELECT dir, video_path, cover_path FROM renders WHERE id = ?', render);
  // '' and never NULL: code that path.resolve()s or path.join()s these columns throws on NULL (review HIGH-1)
  assert.deepEqual({ ...r }, { dir: '', video_path: '', cover_path: LOCAL });
  assert.equal(db.get('SELECT path FROM media_shares WHERE token = ?', share).path, '');
  assert.equal(db.get('SELECT dir_path FROM exports WHERE id = ?', exp).dir_path, '');
  assert.equal(db.get('SELECT video_file FROM tracked_links WHERE id = ?', link).video_file, '');
  assert.equal(db.get('SELECT render_dir FROM image_posts WHERE id = ?', post).render_dir, '');
  assert.ok(changed.includes('8 file paths pointing to another computer cleared'), changed.join(' | '));
  assert.ok(changed.includes('publishing stopped (emergency stop on)'));
  // the nightly prune still runs over a cleared render (it path.resolve()s every in-use dir)
  assert.doesNotThrow(() => pruneRenders(db, { olderThanDays: 1, dryRun: true }));
  db.close();
});

test('a crafted backup that declares its own "rowid" column cannot dodge the clear', () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT);
    CREATE TABLE jobs (id TEXT, type TEXT, status TEXT, last_error TEXT, lease_owner TEXT, lease_expires_at TEXT, finished_at TEXT, updated_at TEXT);
    CREATE TABLE tracked_links (rowid TEXT, id TEXT, video_file TEXT);`);
  raw.prepare('INSERT INTO tracked_links (rowid, id, video_file) VALUES (NULL, ?, ?)').run('l1', UNC);
  const changed = lockDownRestored(raw, 'local');
  assert.equal(raw.prepare('SELECT video_file FROM tracked_links').get().video_file, '');
  assert.ok(changed.includes('1 file path pointing to another computer cleared'), changed.join(' | '));
  raw.close();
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

// Review MEDIUM (older): a slide path from a restored image post is joined onto data/media without a check, so
// "../../x" climbed out and was served on a public share. Only files inside data/media are allowed.
test('absInMedia keeps a stored slide path inside data/media', () => {
  assert.equal(absInMedia('imageposts/p1/1.jpg'), path.join(paths.media, 'imageposts', 'p1', '1.jpg'));
  for (const rel of ['../../secrets/x.jpg', 'imageposts/../../x.jpg', '..', '']) {
    assert.throws(() => absInMedia(rel), /inside data\/media/, rel);
  }
});
