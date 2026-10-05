// A restore drill that never touches the live data: a backup is unpacked aside, its database
// must open and pass SQLite's integrity check, and every upload it names must be inside it.
// A restore refuses a damaged backup.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb, settingsFor } from './helpers.js';
import { createBackup, stageRestore, verifyBackup } from '../src/ops/backup.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { nowIso } from '../src/core/util.js';

test('a good backup passes the drill and says what it holds', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const upload = path.join(paths.uploads, 'ast_drill0001.mp4');
  fs.writeFileSync(upload, 'video bytes');
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, original_name, created_at) VALUES ('ast_drill0001', 'presenter_video', ?, 'user_upload', 'owned', 'take.mp4', ?)", upload, nowIso());
  const { file } = await createBackup(db, { keep: 5 });
  const r = await verifyBackup(path.basename(file));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.integrity, 'ok');
  assert.ok(r.contentItems >= 1);
  assert.equal(r.missingUploads, 0);
  assert.deepEqual(fs.readdirSync(paths.tmp).filter((f) => f.startsWith('verify-')), [], 'the unpacked copy is removed');
});

test('a backup missing an upload or holding a damaged database fails the drill, and is not restored', async () => {
  const db = freshDb();
  fs.mkdirSync(paths.uploads, { recursive: true });
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, original_name, created_at) VALUES ('ast_lost00001', 'presenter_video', ?, 'user_upload', 'owned', 'lost.mp4', ?)", path.join(paths.uploads, 'ast_lost00001.mp4'), nowIso());
  const { file } = await createBackup(db, { keep: 5 });
  const missing = await verifyBackup(path.basename(file));
  assert.equal(missing.ok, false);
  assert.equal(missing.missingUploads, 1);
  assert.match(missing.problem, /1 upload/);

  // A "backup" whose database is junk.
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'junk-'));
  fs.writeFileSync(path.join(dir, 'app.db'), 'this is not a database');
  const junk = path.join(paths.backups, 'backup-2026-01-01T00-00-00-000Z.tar.gz');
  const { runBinary } = await import('../src/media/ffmpeg.js');
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  await runBinary(tar, ['-czf', junk, '-C', dir, '.']);
  fs.rmSync(dir, { recursive: true, force: true });
  const bad = await verifyBackup(path.basename(junk));
  assert.equal(bad.ok, false);
  await assert.rejects(stageRestore(path.basename(junk)), /damaged|not a database/i);
  assert.ok(!fs.existsSync(paths.restoreMarker), 'nothing staged');
});
