// Review findings on the restore and clean-up paths:
// - a tampered backup cannot keep a file path outside the app (a later Delete would remove it)
// - a file is only deleted when it is inside the app's own folders
// - a staged restore is never pruned, and a restore that cannot be applied is set aside so the
//   app still starts on the current data instead of failing on every start
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb } from './helpers.js';
import { applyRestoreAtBoot, createBackup, verifyBackup } from '../src/ops/backup.js';
import { insideDir } from '../src/core/safe-paths.js';
import { pruneLogsAndExports } from '../src/ops/prune.js';
import { runBinary } from '../src/media/ffmpeg.js';
import { nowIso } from '../src/core/util.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

test('a backup whose manifest marks an outside file as stock cache does not pass', async () => {
  const db = freshDb();
  const victim = path.join(paths.tmp, 'victim.txt');
  fs.mkdirSync(paths.tmp, { recursive: true });
  fs.writeFileSync(victim, 'not the app\'s file');
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES ('ast_cache', 'stock_video', ?, 'pexels', 'cc', ?)", victim, nowIso());
  const { file } = await createBackup(db);
  // Tamper: claim the outside file is an optional stock cache entry.
  const dir = fs.mkdtempSync(path.join(paths.tmp, 'tamper-'));
  await runBinary(TAR, ['-xzf', file, '-C', dir]);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'));
  manifest.assets = { ...(manifest.assets ?? {}), ast_cache: { relative: null, cache: true } };
  fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify(manifest));
  const tampered = path.join(paths.backups, 'backup-2026-02-02T00-00-00-000Z.tar.gz');
  await runBinary(TAR, ['-czf', tampered, '-C', dir, '.']);
  fs.rmSync(dir, { recursive: true, force: true });
  const verdict = await verifyBackup(path.basename(tampered));
  assert.equal(verdict.ok, false, JSON.stringify(verdict));
  assert.ok(fs.existsSync(victim));
});

test('only files inside the app folders count as deletable', () => {
  assert.equal(insideDir(paths.uploads, path.join(paths.uploads, 'ast_1.mp4')), true);
  assert.equal(insideDir(paths.uploads, path.join(paths.uploads, 'stock', 'p.mp4')), true);
  assert.equal(insideDir(paths.uploads, paths.uploads), false, 'not the folder itself');
  assert.equal(insideDir(paths.uploads, path.join(paths.uploads, '..', 'app.db')), false);
  assert.equal(insideDir(paths.uploads, 'C:\\Windows\\win.ini'), false);
  assert.equal(insideDir(path.join(paths.data, 'cloud'), path.join(paths.data, 'cloud', '..', '..', 'x')), false);
});

test('a staged restore survives the nightly clean-up', () => {
  const staging = path.join(paths.tmp, 'restore-staging');
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(staging, 'app.db'), 'x');
  const old = new Date(Date.now() - 5 * 86_400_000);
  fs.utimesSync(staging, old, old);
  pruneLogsAndExports();
  assert.ok(fs.existsSync(staging));
  fs.rmSync(staging, { recursive: true, force: true });
});

test('a restore that cannot be applied is set aside; the app starts on its current data', async () => {
  fs.mkdirSync(path.join(paths.tmp, 'restore-staging'), { recursive: true }); // staging without a database
  fs.writeFileSync(paths.restoreMarker, JSON.stringify({ backup: 'backup-x.tar.gz', stagedAt: nowIso(), staging: path.join(paths.tmp, 'restore-staging') }));
  const errors = [];
  const r = await applyRestoreAtBoot({ error: (m, d) => errors.push([m, d]), warn() {} });
  assert.equal(r, null);
  assert.equal(fs.existsSync(paths.restoreMarker), false, 'the marker no longer blocks every start');
  assert.ok(fs.readdirSync(paths.data).some((f) => f.startsWith('restore-failed-')), 'kept for a look');
  assert.match(errors[0][0], /restore was not applied/);
});

test('damaged rows: an unreadable script version says so plainly; unreadable QC checks count as no checks, never a clean report', async () => {
  const { settingsFor } = await import('./helpers.js');
  const { addVersion, createContentItem, getVersion, latestQc } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { newId, nowIso } = await import('../src/core/util.js');
  const db = freshDb();
  const settings = settingsFor(db, {});
  const item = createContentItem(db, { title: 'Damaged', series: 'ai-in-30', pillar: 'news' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'test' });
  db.run("INSERT INTO qc_reports (id, content_id, version_id, render_id, result, checks_json, created_at) VALUES (?, ?, ?, ?, 'pass', ?, ?)", newId('qc'), item.id, v.id, 'rnd_x', '[{"id": "a"', nowIso());
  assert.equal(latestQc(db, v.id), null, 'unreadable checks: as if QC never ran');
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', '{"scenes": [', v.id);
  assert.throws(() => getVersion(db, v.id), (err) => err.code === 'conflict' && /cannot be read/.test(err.message));
});
