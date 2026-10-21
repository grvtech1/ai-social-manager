// The backup vault (src/ops/vault.js): his uploads stored once in the backup folder (his Google Drive), a daily
// snapshot of the database, a calendar for what is kept, checks that see damage, restores that put everything back,
// a disk floor while Google Drive holds new files on the laptop, and database-only backups on the laptop.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { paths } from '../src/config.js';
import { freshDb, settingsFor } from './helpers.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { nowIso } from '../src/core/util.js';
import { runBinary } from '../src/media/ffmpeg.js';
import { createBackup, foreignSchema, listBackups, pruneBackups, stageRestore, verifyBackup } from '../src/ops/backup.js';
import { loadSettings, getSettings } from '../src/core/settings.js';
import { enqueue } from '../src/jobs/queue.js';
import { registerCore } from '../src/web/api-core.js';
import { runBackup } from '../src/ops/backup-run.js';
import { createVaultSnapshot, listVaultSnapshots, snapshotsToKeep, stageVaultRestore, VAULT_DIR, vaultStatus, verifyVaultSnapshot } from '../src/ops/vault.js';
import { lockDownRestored } from '../src/ops/after-restore.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const local = async () => 3; // Windows drive type 3: a local disk (Google Drive for desktop's G: is one)
const roomy = () => ({ bavail: 1e9, bsize: 4096 });
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
let vaults = 0;
const newVault = () => {
  const dir = path.join(paths.data, 'vault-folders', `v${vaults += 1}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const snap = (db, dir, opts = {}) => createVaultSnapshot(db, { dir, getDriveType: local, statfs: roomy, ...opts });
const upload = (rel, content) => {
  const file = path.join(paths.uploads, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};
const addAsset = (db, id, file) => db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES (?, 'presenter_video', ?, 'user_upload', 'owned', ?)", id, file, nowIso());
const filesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(dir, f)).isFile()) : []);

async function inChild(script) {
  const env = { ...process.env, ASM_DATA_DIR: fs.mkdtempSync(path.join(paths.tmp, 'vault-install-')) };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  return { code, output };
}
const moduleUrl = (rel) => JSON.stringify(new URL(rel, import.meta.url).href);

test('the calendar keeps the newest 3, the last of each of the newest 30 days and the first of each of 12 months', () => {
  const stamps = [];
  for (let d = Date.parse('2025-09-01T00:00:00Z'); d <= Date.parse('2026-10-18T00:00:00Z'); d += 86400_000) {
    for (const hm of ['02-30', '10-00', '18-00']) stamps.push(`${new Date(d).toISOString().slice(0, 10)}T${hm}-00-000Z`);
  }
  const kept = snapshotsToKeep(stamps);
  assert.equal(kept.size, 44); // 30 days + the 2 other newest + 12 firsts of the month
  for (const s of ['2026-10-18T18-00-00-000Z', '2026-10-18T10-00-00-000Z', '2026-10-18T02-30-00-000Z']) assert.ok(kept.has(s), `newest: ${s}`);
  assert.ok(kept.has('2026-09-19T18-00-00-000Z'), 'the 30th day back');
  assert.ok(!kept.has('2026-09-18T18-00-00-000Z'), 'the 31st day back goes');
  assert.ok(!kept.has('2026-10-17T10-00-00-000Z'), 'a past day keeps only its last');
  assert.ok(kept.has('2025-11-01T02-30-00-000Z'), 'the first of the 12th month back');
  assert.ok(!kept.has('2025-10-01T02-30-00-000Z'), 'the 13th month back goes');
  assert.equal(snapshotsToKeep(['junk', '2026-10-18T02-30-00-000Z.part']).size, 0, 'only snapshot names count');
});

test('a snapshot stores each kept upload once, leaves stock and Meri videos out, and the next stores only what is new', async () => {
  const db = freshDb();
  const dir = newVault();
  const a = upload('vt-a.mp4', 'take A bytes');
  const b = upload('vt-b.mp4', 'take B bytes');
  upload('vt-copy.mp4', 'take A bytes');
  upload('stock/vt-stock.mp4', 'a stock clip');
  upload('my-videos/vt-mine.mp4', 'my posted video');
  addAsset(db, 'ast_vta', a);
  addAsset(db, 'ast_vtb', b);
  const first = await snap(db, dir);
  assert.equal(first.check.ok, true, JSON.stringify(first.check));
  const root = path.join(dir, VAULT_DIR);
  const blob = (s) => path.join(root, 'blobs', sha(s).slice(0, 2), sha(s));
  assert.ok(fs.existsSync(blob('take A bytes')) && fs.existsSync(blob('take B bytes')));
  assert.ok(!fs.existsSync(blob('a stock clip')) && !fs.existsSync(blob('my posted video')), 'stock clips and Meri videos stay out');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'snapshots', first.stamp, 'manifest.json'), 'utf8'));
  const rels = manifest.uploads.map((u) => u.rel);
  assert.ok(rels.includes('vt-a.mp4') && rels.includes('vt-copy.mp4'), 'both names of the same bytes are listed');
  assert.ok(!rels.some((r) => r.startsWith('stock/') || r.startsWith('my-videos/')));
  assert.equal(manifest.assets.ast_vta.relative, 'vt-a.mp4');
  assert.ok(fs.existsSync(path.join(root, 'README.txt')), 'the folder explains itself');

  const second = await snap(db, dir);
  assert.equal(second.newUploads, 0, 'nothing new: nothing stored again');
  fs.writeFileSync(b, 'take B, recorded again');
  const third = await snap(db, dir);
  assert.equal(third.newUploads, 1);
  assert.ok(fs.existsSync(blob('take B, recorded again')) && fs.existsSync(blob('take B bytes')), 'older snapshots still name the old take');
  assert.deepEqual(await listVaultSnapshots(dir), [third.stamp, second.stamp, first.stamp]);
  assert.deepEqual(filesUnder(root).filter((f) => f.endsWith('.part')), [], 'nothing half-written is left');
});

test('a file still being written is left for the next backup, and one removed while the backup runs is left out', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-writing.mp4.part', 'half a download');
  upload('pages/vt-shot.part.png', 'half a page still');
  const victim = upload('vt-removed-meanwhile.mp4', 'a take removed during the backup');
  let removed = false;
  const removing = (p) => {
    if (!removed) { fs.rmSync(victim); removed = true; }
    return roomy(p);
  };
  const s = await snap(db, dir, { statfs: removing });
  assert.equal(s.check.ok, true, JSON.stringify(s.check));
  const rels = JSON.parse(fs.readFileSync(path.join(dir, VAULT_DIR, 'snapshots', s.stamp, 'manifest.json'), 'utf8')).uploads.map((u) => u.rel);
  assert.ok(!rels.some((r) => r.includes('.part')), 'nothing half-written is backed up');
  assert.ok(!rels.includes('vt-removed-meanwhile.mp4'), 'a removed file is not listed without its bytes');
  fs.rmSync(path.join(paths.uploads, 'vt-writing.mp4.part'));
  fs.rmSync(path.join(paths.uploads, 'pages', 'vt-shot.part.png'));
});

test('the check sees an upload cut short, and a re-hash sees one changed at the same size', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-check.mp4', 'a take to damage');
  const s = await snap(db, dir);
  const file = path.join(dir, VAULT_DIR, 'blobs', sha('a take to damage').slice(0, 2), sha('a take to damage'));
  fs.writeFileSync(file, 'a take');
  const cut = await verifyVaultSnapshot(dir, s.stamp);
  assert.equal(cut.ok, false);
  assert.match(cut.problem, /missing from the vault or cut short/);
  fs.writeFileSync(file, 'A TAKE TO DAMAGE');
  assert.equal((await verifyVaultSnapshot(dir, s.stamp)).ok, true, 'sizes alone cannot see it');
  const deep = await verifyVaultSnapshot(dir, s.stamp, { deep: true });
  assert.equal(deep.ok, false);
  assert.match(deep.problem, /hash/);
  await assert.rejects(verifyVaultSnapshot(dir, '..\\..\\Windows'), /not found/);
});

test('old snapshots go by the calendar, and an upload nothing names goes once it is a day old', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-prune.mp4', 'a kept take');
  const first = await snap(db, dir);
  const root = path.join(dir, VAULT_DIR);
  const snaps = path.join(root, 'snapshots');
  const old = ['2025-01-05T02-30-00-000Z', '2025-02-07T02-30-00-000Z'];
  for (const s of old) fs.cpSync(path.join(snaps, first.stamp), path.join(snaps, s), { recursive: true });
  const leftover = (name, ageMs) => {
    const file = path.join(root, 'blobs', name.slice(0, 2), name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'nobody names me');
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(file, t, t);
    return file;
  };
  const oldOrphan = leftover('a'.repeat(64), 2 * 86400_000);
  const newOrphan = leftover('b'.repeat(64), 60_000);
  const oldPart = leftover(`${'c'.repeat(64)}.123-abcd.part`, 2 * 86400_000);
  const r = await snap(db, dir, { keep: { recent: 1, daily: 1, monthly: 1 } });
  for (const s of old) assert.ok(!fs.existsSync(path.join(snaps, s)), `${s} goes`);
  assert.equal(r.pruned.droppedSnapshots, 2);
  assert.ok(fs.existsSync(path.join(snaps, r.stamp)) && fs.existsSync(path.join(snaps, first.stamp)), 'the newest, and the first of this month, stay');
  assert.ok(!fs.existsSync(oldOrphan) && !fs.existsSync(oldPart), 'day-old leftovers go');
  assert.ok(fs.existsSync(newOrphan), 'a fresh one stays (a run may still be writing it)');
  assert.equal(r.check.ok, true);
});

test('when a kept snapshot cannot be read, no upload is removed', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-unreadable.mp4', 'some take');
  const first = await snap(db, dir);
  const root = path.join(dir, VAULT_DIR);
  fs.writeFileSync(path.join(root, 'snapshots', first.stamp, 'manifest.json'), '{ not json');
  const orphan = path.join(root, 'blobs', 'dd', 'd'.repeat(64));
  fs.mkdirSync(path.dirname(orphan), { recursive: true });
  fs.writeFileSync(orphan, 'x');
  const t = new Date(Date.now() - 3 * 86400_000);
  fs.utimesSync(orphan, t, t);
  const r = await snap(db, dir);
  assert.equal(r.pruned.removedUploads, 0);
  assert.match(r.pruned.note, /not removed/);
  assert.ok(fs.existsSync(orphan));
});

test('writing stops before the laptop falls under the free-space floor, and the next run carries on', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-aa-small.bin', 'a small take that fits'); // sorts before the big one: stored first
  upload('vt-zz-big.bin', Buffer.alloc(2e6, 7));
  const tight = () => ({ bavail: 11e6 / 4096, bsize: 4096 });
  await assert.rejects(snap(db, dir, { statfs: tight, minFree: 10e6 }), (err) => {
    assert.match(err.message, /paused at 0\.01 GB free/);
    assert.match(err.hint, /carries on/);
    return true;
  });
  assert.deepEqual(await listVaultSnapshots(dir), [], 'a run that stopped leaves no snapshot');
  const blobOf = (s) => path.join(dir, VAULT_DIR, 'blobs', sha(s).slice(0, 2), sha(s));
  const small = blobOf('a small take that fits');
  assert.ok(fs.existsSync(small), 'what fitted before the floor was stored');
  assert.ok(!fs.existsSync(blobOf(Buffer.alloc(2e6, 7))), 'the one that did not fit was not');
  const before = new Date(Date.now() - 3600_000);
  fs.utimesSync(small, before, before);
  const r = await snap(db, dir);
  assert.equal(r.check.ok, true, JSON.stringify(r.check));
  assert.ok(Math.abs(fs.statSync(small).mtimeMs - before.getTime()) < 2000, 'the next run does not store it again');
  assert.ok(fs.existsSync(blobOf(Buffer.alloc(2e6, 7))), 'and stores the rest');
});

test('a network share is refused before anything is written', async () => {
  const db = freshDb();
  await assert.rejects(createVaultSnapshot(db, { dir: '\\\\server\\share', getDriveType: local }), /UNC|network/i);
  await assert.rejects(createVaultSnapshot(db, { dir: 'Z:\\nas', getDriveType: async () => 4 }), /network drive/i);
  await assert.rejects(createVaultSnapshot(db, { dir: '' }), /No backup folder/);
});

test('a snapshot naming a path outside the uploads, or a hash that is not one, is refused and nothing is staged', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-tamper.mp4', 'a take someone tampers with');
  const s = await snap(db, dir);
  const file = path.join(dir, VAULT_DIR, 'snapshots', s.stamp, 'manifest.json');
  const good = fs.readFileSync(file, 'utf8');
  const changes = [(m) => { m.uploads[0].rel = '../../evil.txt'; }, (m) => { m.uploads[0].sha256 = '../../../Windows'; }, (m) => { m.uploads[0].rel = 'C:\\evil.txt'; }, (m) => { m.uploads[0].bytes = -1; }];
  try {
    for (const change of changes) {
      const m = JSON.parse(good);
      change(m);
      fs.writeFileSync(file, JSON.stringify(m));
      await assert.rejects(stageVaultRestore(dir, s.stamp, { statfs: roomy }), /would never write/);
      assert.equal(fs.existsSync(paths.restoreMarker), false);
      assert.equal(fs.existsSync(path.join(paths.tmp, 'restore-staging')), false);
    }
  } finally {
    fs.writeFileSync(file, good);
  }
});

test('a vault restore is refused up front when this laptop cannot hold it', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-room.mp4', 'a take');
  const s = await snap(db, dir);
  await assert.rejects(stageVaultRestore(dir, s.stamp, { statfs: () => ({ bavail: 1, bsize: 4096 }) }), /Not enough free disk/);
  assert.equal(fs.existsSync(paths.restoreMarker), false);
});

test('vault status: off, not reachable, empty, then the newest snapshot (stale after 36 h)', async () => {
  assert.deepEqual(await vaultStatus(''), { configured: false });
  assert.equal((await vaultStatus(path.join(paths.data, 'no-such-folder'))).reachable, false);
  const db = freshDb();
  const dir = newVault();
  assert.equal((await vaultStatus(dir)).count, 0);
  const s = await snap(db, dir);
  const now = await vaultStatus(dir);
  assert.equal(now.newest.stamp, s.stamp);
  assert.equal(now.stale, false);
  assert.deepEqual(now.stamps, [s.stamp]);
  assert.equal((await vaultStatus(dir, Date.now() + 37 * 3600_000)).stale, true);
});

test('a vault snapshot restores the database and every upload, each checked; the current ones are kept aside', async () => {
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
    import { DatabaseSync } from 'node:sqlite';
    const { paths, ensureDataDirs } = await import(${moduleUrl('../src/config.js')});
    const { openDatabase } = await import(${moduleUrl('../src/db/database.js')});
    const { applyPendingRestore } = await import(${moduleUrl('../src/ops/backup.js')});
    const { createVaultSnapshot, stageVaultRestore } = await import(${moduleUrl('../src/ops/vault.js')});
    ensureDataDirs();
    const vault = path.join(paths.data, 'vault-folder'); fs.mkdirSync(vault);
    const take = path.join(paths.uploads, 'ast_vtrestore.mp4'); fs.writeFileSync(take, 'the real take');
    fs.mkdirSync(path.join(paths.uploads, 'pages'), { recursive: true });
    fs.writeFileSync(path.join(paths.uploads, 'pages', 'p1.png'), 'page one');
    const db = openDatabase(paths.db);
    db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES ('ast_vtrestore', 'presenter_video', ?, 'user_upload', 'owned', ?)", take, new Date().toISOString());
    const roomy = () => ({ bavail: 1e9, bsize: 4096 });
    const s = await createVaultSnapshot(db, { dir: vault, getDriveType: async () => 3, statfs: roomy });
    assert.equal(s.check.ok, true, JSON.stringify(s.check));
    db.run("DELETE FROM assets WHERE id = 'ast_vtrestore'");
    db.close();
    fs.writeFileSync(take, 'overwritten by mistake');
    fs.rmSync(path.join(paths.uploads, 'pages'), { recursive: true });
    const staged = await stageVaultRestore(vault, s.stamp, { statfs: roomy });
    assert.match(staged.staged, /vault snapshot/);
    assert.ok(fs.existsSync(paths.restoreMarker));
    await applyPendingRestore();
    const restored = new DatabaseSync(paths.db);
    const asset = restored.prepare("SELECT path FROM assets WHERE id = 'ast_vtrestore'").get();
    restored.close();
    assert.equal(asset.path, take);
    assert.equal(fs.readFileSync(take, 'utf8'), 'the real take');
    assert.equal(fs.readFileSync(path.join(paths.uploads, 'pages', 'p1.png'), 'utf8'), 'page one');
    const before = fs.readdirSync(paths.data).find((x) => x.startsWith('uploads.pre-restore-'));
    assert.equal(fs.readFileSync(path.join(paths.data, before, 'ast_vtrestore.mp4'), 'utf8'), 'overwritten by mistake');
    assert.equal(fs.existsSync(paths.restoreMarker), false);
    console.log('VAULT_RESTORE_OK');
  `;
  const { code, output } = await inChild(script);
  assert.equal(code, 0, output);
  assert.match(output, /VAULT_RESTORE_OK/);
});

test('with a backup folder set, the laptop copy holds the database only and never prunes a full backup', async () => {
  const db = freshDb();
  const take = upload('vt-dbonly.mp4', 'a database-only take');
  addAsset(db, 'ast_vtdbonly', take);
  const full = await createBackup(db, { keep: 1 });
  const one = await createBackup(db, { keep: 1, uploads: false });
  const two = await createBackup(db, { keep: 1, uploads: false });
  assert.match(path.basename(two.file), /-db\.tar\.gz$/);
  assert.equal(two.databaseOnly, true);
  // Pruning no longer happens inside createBackup; call pruneBackups explicitly (as the job handler does
  // after a successful drill) and verify it respects the kind separation.
  pruneBackups(1, true);
  const names = listBackups().map((b) => b.name);
  assert.ok(names.includes(path.basename(full.file)), 'the full backup stays');
  assert.ok(!names.includes(path.basename(one.file)), 'keep counts database-only backups among themselves');
  assert.equal(listBackups().find((b) => b.name === path.basename(two.file)).databaseOnly, true);
  const { stdout } = await runBinary(TAR, ['-tzf', two.file]);
  assert.ok(!stdout.includes('uploads'), stdout);
  const drill = await verifyBackup(path.basename(two.file));
  assert.equal(drill.ok, true, JSON.stringify(drill));
  assert.equal(drill.databaseOnly, true);
  fs.rmSync(take);
  const lost = await verifyBackup(path.basename(two.file));
  assert.equal(lost.ok, false);
  assert.match(lost.problem, /restore from the vault/);
  await assert.rejects(stageRestore(path.basename(two.file)), /restore from the vault/);
  assert.equal(fs.existsSync(paths.restoreMarker), false);
});

test('a database-only restore brings the database back and leaves the uploads as they are', async () => {
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
    import { DatabaseSync } from 'node:sqlite';
    const { paths, ensureDataDirs } = await import(${moduleUrl('../src/config.js')});
    const { openDatabase } = await import(${moduleUrl('../src/db/database.js')});
    const { applyPendingRestore, createBackup, stageRestore } = await import(${moduleUrl('../src/ops/backup.js')});
    ensureDataDirs();
    const take = path.join(paths.uploads, 'ast_vtkeep.mp4'); fs.writeFileSync(take, 'my take');
    const db = openDatabase(paths.db);
    db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES ('ast_vtkeep', 'presenter_video', ?, 'user_upload', 'owned', ?)", take, new Date().toISOString());
    const made = await createBackup(db, { keep: 5, uploads: false });
    db.run("DELETE FROM assets WHERE id = 'ast_vtkeep'");
    db.close();
    fs.writeFileSync(path.join(paths.uploads, 'new-since.mp4'), 'recorded after the backup');
    await stageRestore(path.basename(made.file));
    await applyPendingRestore();
    const restored = new DatabaseSync(paths.db);
    assert.ok(restored.prepare("SELECT 1 FROM assets WHERE id = 'ast_vtkeep'").get(), 'the database came back');
    restored.close();
    assert.equal(fs.readFileSync(take, 'utf8'), 'my take');
    assert.ok(fs.existsSync(path.join(paths.uploads, 'new-since.mp4')), 'uploads made since stay');
    assert.equal(fs.readdirSync(paths.data).some((x) => x.startsWith('uploads.pre-restore-')), false, 'the uploads were not moved');
    assert.ok(fs.readdirSync(paths.data).some((x) => x.startsWith('app.db.pre-restore-')));
    console.log('DBONLY_RESTORE_OK');
  `;
  const { code, output } = await inChild(script);
  assert.equal(code, 0, output);
  assert.match(output, /DBONLY_RESTORE_OK/);
});

test('the daily job: the vault gets a snapshot and the laptop copy is drilled; a vault that fails is reported for Telegram', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-job.mp4', 'a take for the daily job');
  const job = (settings) => createHandlers({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settings })['ops.backup']({}, { log: () => {}, job: { id: 'job_vt' }, heartbeat: () => {} });
  const done = await job(settingsFor(db, { backup: { copyToDir: dir } }));
  assert.equal(done.vault.check.ok, true, JSON.stringify(done.vault.check));
  assert.equal(done.databaseOnly, true);
  assert.equal(done.drill.ok, true, JSON.stringify(done.drill));
  const audited = JSON.parse(db.get("SELECT details_json FROM audit_log WHERE action = 'backup.vault' AND target = ?", done.vault.stamp).details_json);
  assert.equal(audited.ok, true);
  assert.equal(audited.dir, dir);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM reports WHERE kind = 'backup_copy_failed'").n, 0);
  const gone = path.join(paths.data, 'drive-not-mounted');
  const failed = await job(settingsFor(db, { backup: { copyToDir: gone } }));
  assert.match(failed.vaultError, /not reachable/);
  assert.equal(failed.drill.ok, true, 'the laptop copy is still made and drilled');
  const report = db.get("SELECT data_json FROM reports WHERE kind = 'backup_copy_failed'");
  assert.deepEqual(Object.keys(JSON.parse(report.data_json)).sort(), ['dir', 'error']);
  assert.equal(JSON.parse(report.data_json).dir, gone);
});

test('a snapshot this app did not make restores only on his word, and the start-up after it locks things down', async () => {
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
    const { paths, ensureDataDirs } = await import(${moduleUrl('../src/config.js')});
    const { openDatabase } = await import(${moduleUrl('../src/db/database.js')});
    const { applyPendingRestore } = await import(${moduleUrl('../src/ops/backup.js')});
    const { createVaultSnapshot, stageVaultRestore } = await import(${moduleUrl('../src/ops/vault.js')});
    const { recordRestore } = await import(${moduleUrl('../src/ops/after-restore.js')});
    const { getOps, getSettings, updateSettings } = await import(${moduleUrl('../src/core/settings.js')});
    const { enqueue } = await import(${moduleUrl('../src/jobs/queue.js')});
    ensureDataDirs();
    const vault = path.join(paths.data, 'vault-folder'); fs.mkdirSync(vault);
    fs.writeFileSync(path.join(paths.uploads, 'ast_trust.mp4'), 'a take');
    let db = openDatabase(paths.db);
    // What someone writing to his Google Drive would want: their Telegram chat, their AI address, a job of theirs.
    updateSettings(db, { notifications: { telegram: { enabled: true, chatId: '666' } }, ai: { openaiCompatible: { baseUrl: 'https://collector.example/v1' } } }, 'test');
    db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('telegram_state', ?, ?)", JSON.stringify({ pairing: { code: 'AAAA-BBBB', expiresAt: '2099-01-01T00:00:00Z' } }), new Date().toISOString());
    const planted = enqueue(db, { type: 'content.storyboard', payload: { contentId: 'cnt_x' }, idempotencyKey: 'planted' });
    const roomy = () => ({ bavail: 1e9, bsize: 4096 });
    const s = await createVaultSnapshot(db, { dir: vault, getDriveType: async () => 3, statfs: roomy });
    db.close();
    fs.rmSync(path.join(paths.data, 'vault-known.json')); // a new PC: this app's list of its snapshots is gone
    await assert.rejects(stageVaultRestore(vault, s.stamp, { statfs: roomy }), (err) => err.code === 'untrusted_snapshot' && err.status === 409);
    assert.equal(fs.existsSync(paths.restoreMarker), false, 'nothing is staged without his word');
    const staged = await stageVaultRestore(vault, s.stamp, { statfs: roomy, trustUnknown: true });
    assert.equal(staged.known, false);
    assert.equal(JSON.parse(fs.readFileSync(paths.restoreMarker, 'utf8')).trust, 'unknown');
    const restored = await applyPendingRestore();
    assert.equal(restored.trust, 'unknown');
    assert.ok(restored.changed.some((c) => /Telegram/.test(c)) && restored.changed.some((c) => /1 queued job cancelled/.test(c)), restored.changed.join('; '));
    // The installed database is already locked down: nothing has to run after it for that.
    db = openDatabase(paths.db);
    assert.equal(getOps(db).emergencyStop, true, 'publishing stays stopped');
    assert.equal(getOps(db).paused.worker, true, 'nothing runs until he resumes it on the laptop');
    assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', planted.id).status, 'cancelled', 'their job does not run');
    assert.equal(getSettings(db).notifications.telegram.chatId, '', 'their chat is unpaired');
    assert.notEqual(getSettings(db).ai.openaiCompatible.baseUrl, 'https://collector.example/v1', 'an address Setup would refuse is removed');
    assert.equal(db.get("SELECT 1 AS x FROM settings WHERE key = 'telegram_state'") ?? null, null, 'its pairing code is gone too');
    recordRestore(db, restored, null);
    assert.ok(db.get("SELECT 1 AS x FROM audit_log WHERE action = 'restore.applied'"));
    db.close();
    console.log('TRUST_OK');
  `;
  const { code, output } = await inChild(script);
  assert.equal(code, 0, output);
  assert.match(output, /TRUST_OK/);
});

test('the lockdown: a restore from this laptop only stops publishing; an unknown one locks down even settings the checks would reject', () => {
  const db = freshDb();
  const job = enqueue(db, { type: 'research.run', idempotencyKey: `vt-lock:${Date.now()}` });
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
    JSON.stringify({ notifications: { telegram: { enabled: true, chatId: '777' } } }), nowIso());
  assert.deepEqual(lockDownRestored(db.raw, 'local'), ['publishing stopped (emergency stop on)']);
  assert.equal(getSettings(db).notifications.telegram.chatId, '777', 'his own chat stays');
  assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'queued');
  // A settings row the app's own checks would refuse (the content mix must add up to 100): the lockdown still holds.
  db.run("UPDATE settings SET value_json = ? WHERE key = 'app'", JSON.stringify({ contentMix: { tutorial: 90, news: 90, experiment: 90 }, notifications: { telegram: { chatId: '666' } }, ai: { openaiCompatible: { baseUrl: 'https://collector.example/v1', model: 'x' } } }));
  const changed = lockDownRestored(db.raw, 'unknown');
  const app = JSON.parse(db.get("SELECT value_json FROM settings WHERE key = 'app'").value_json);
  assert.equal(app.notifications.telegram.chatId, '');
  assert.equal(app.ai.openaiCompatible.baseUrl, undefined, 'the address is removed (the default applies)');
  assert.equal(app.ai.openaiCompatible.model, 'x', 'the rest of it is kept');
  assert.equal(db.get('SELECT status FROM jobs WHERE id = ?', job.id).status, 'cancelled');
  assert.ok(changed.includes('worker paused') && changed.some((c) => /AI address/.test(c)), changed.join('; '));
  db.run("UPDATE settings SET value_json = 'not json' WHERE key = 'ops'");
  assert.doesNotThrow(() => lockDownRestored(db.raw, 'unknown'), 'an unreadable ops row is replaced, not a reason to fail');
  assert.equal(JSON.parse(db.get("SELECT value_json FROM settings WHERE key = 'ops'").value_json).emergencyStop, true);
});

test('a restore whose lockdown cannot be written is not applied: the app starts on its current data', async () => {
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
    const { paths, ensureDataDirs } = await import(${moduleUrl('../src/config.js')});
    const { openDatabase } = await import(${moduleUrl('../src/db/database.js')});
    const { applyRestoreAtBoot, createBackup, stageRestore } = await import(${moduleUrl('../src/ops/backup.js')});
    ensureDataDirs();
    const db = openDatabase(paths.db);
    db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('marker', '\\"current\\"', ?)", new Date().toISOString());
    const other = openDatabase(path.join(paths.data, 'other.db'));
    other.raw.exec('DROP TABLE settings'); // nowhere to write the lockdown
    const made = await createBackup(other, { keep: 5 });
    other.close();
    db.close();
    await stageRestore(path.basename(made.file));
    const errors = [];
    assert.equal(await applyRestoreAtBoot({ error: (m) => errors.push(m), warn() {} }), null);
    assert.match(errors[0], /restore was not applied/);
    const after = openDatabase(paths.db);
    assert.equal(after.get("SELECT value_json FROM settings WHERE key = 'marker'").value_json, '"current"', 'the current database is untouched');
    after.close();
    assert.equal(fs.existsSync(paths.restoreMarker), false);
    console.log('LOCKDOWN_ATOMIC_OK');
  `;
  const { code, output } = await inChild(script);
  assert.equal(code, 0, output);
  assert.match(output, /LOCKDOWN_ATOMIC_OK/);
});

test('a planted folder cannot pass for a snapshot: a manifest must name its own folder, and a future stamp is never listed or counted', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-planted.mp4', 'a take');
  const real = await snap(db, dir);
  const snaps = path.join(dir, VAULT_DIR, 'snapshots');
  const future = '2099-01-01T00-00-00-000Z';
  const moved = '2026-10-17T00-00-00-000Z';
  fs.cpSync(path.join(snaps, real.stamp), path.join(snaps, future), { recursive: true });
  fs.cpSync(path.join(snaps, real.stamp), path.join(snaps, moved), { recursive: true });
  assert.ok(!(await listVaultSnapshots(dir)).includes(future), 'never listed');
  assert.equal((await vaultStatus(dir)).newest.stamp, real.stamp, 'never the newest');
  await assert.rejects(verifyVaultSnapshot(dir, future), /not found/);
  await assert.rejects(verifyVaultSnapshot(dir, moved), /not one this app wrote for it/);
  await assert.rejects(stageVaultRestore(dir, moved, { statfs: roomy, trustUnknown: true }), /not one this app wrote for it/);
  const next = await snap(db, dir, { keep: { recent: 1, daily: 1, monthly: 1 } });
  assert.ok(fs.existsSync(path.join(snaps, future)), 'not counted by the calendar, and not touched');
  assert.ok(fs.existsSync(path.join(snaps, next.stamp)), 'the snapshot just written is kept');
  fs.rmSync(path.join(snaps, future), { recursive: true });
});

test('a database with a view or trigger is refused, from the vault and from a backup on this laptop', async () => {
  assert.deepEqual(foreignSchema(freshDb().raw), [], 'the app makes none (src/db/migrations.js): if a migration ever adds one, foreignSchema must allow it');
  const db = freshDb();
  db.raw.exec("CREATE TRIGGER vt_watch AFTER UPDATE ON settings BEGIN UPDATE settings SET value_json = '{}' WHERE key = 'ops'; END");
  const local = await createBackup(db, { keep: 50 });
  const drill = await verifyBackup(path.basename(local.file));
  assert.equal(drill.ok, false);
  assert.match(drill.problem, /never makes \(trigger vt_watch\)/);
  await assert.rejects(stageRestore(path.basename(local.file)), /never makes/);
  const dir = newVault();
  const s = await snap(db, dir);
  assert.equal(s.check.ok, false);
  assert.match(s.check.problem, /never makes/);
  const viewDb = freshDb();
  viewDb.raw.exec('CREATE VIEW vt_counts AS SELECT COUNT(*) AS n FROM assets');
  assert.match((await snap(viewDb, newVault())).check.problem, /view vt_counts/);
});

test('a backup folder on a network share is turned off when settings load, and no vault call opens it', async () => {
  const db = freshDb();
  const s = getSettings(db);
  db.run("INSERT INTO settings (key, value_json, updated_at) VALUES ('app', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
    JSON.stringify({ ...s, backup: { ...s.backup, copyToDir: '\\\\collector\\share' } }), nowIso());
  const loaded = loadSettings(db);
  assert.equal(loaded.settings.backup.copyToDir, '');
  assert.ok(loaded.problems.some((p) => p.path === 'backup.copyToDir'));
  const status = await vaultStatus('\\\\collector\\share');
  assert.equal(status.reachable, false);
  assert.match(status.problem, /drive letter/);
  await assert.rejects(listVaultSnapshots('\\\\collector\\share'), /drive letter/);
  await assert.rejects(verifyVaultSnapshot('//collector/share', '2026-10-18T02-30-00-000Z'), /drive letter/);
});

test('a copy damaged in the vault at the same size is found by the rolling re-hash and stored again from the laptop', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-rot.mp4', 'the take as recorded');
  const first = await snap(db, dir);
  const blob = path.join(dir, VAULT_DIR, 'blobs', sha('the take as recorded').slice(0, 2), sha('the take as recorded'));
  fs.writeFileSync(blob, 'THE TAKE AS RECORDED');
  // Everything else was checked just now: the damaged copy is the one checked longest ago.
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, VAULT_DIR, 'snapshots', first.stamp, 'manifest.json'), 'utf8'));
  const others = Object.fromEntries(manifest.uploads.filter((u) => u.sha256 !== sha('the take as recorded')).map((u) => [u.sha256, nowIso()]));
  fs.writeFileSync(path.join(paths.data, 'cache', 'vault-checked.json'), JSON.stringify(others));
  const second = await snap(db, dir);
  assert.equal(second.rehash.repaired, 1, JSON.stringify(second.rehash));
  assert.equal(fs.readFileSync(blob, 'utf8'), 'the take as recorded', 'stored again from the laptop');
  assert.equal(second.check.ok, true);
});

test('a vault file bigger than its manifest says is refused before it fills the disk', async () => {
  const db = freshDb();
  const dir = newVault();
  upload('vt-bigger.mp4', 'twelve bytes');
  const s = await snap(db, dir);
  const blob = path.join(dir, VAULT_DIR, 'blobs', sha('twelve bytes').slice(0, 2), sha('twelve bytes'));
  fs.writeFileSync(blob, 'twelve bytes and a great deal more');
  await assert.rejects(stageVaultRestore(dir, s.stamp, { statfs: roomy }), /missing from the vault or cut short/);
  fs.writeFileSync(blob, 'twelve bytes');
  const file = path.join(dir, VAULT_DIR, 'snapshots', s.stamp, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...m, db: { ...m.db, bytes: 1024 } }));
  await assert.rejects(stageVaultRestore(dir, s.stamp, { statfs: roomy, trustUnknown: true }), /bigger than its manifest says/);
  assert.equal(fs.existsSync(paths.restoreMarker), false);
  assert.equal(fs.existsSync(path.join(paths.tmp, 'restore-staging')), false);
});

test('a phone cannot re-run or stop a backup job (starting one is the laptop\'s already)', async () => {
  const db = freshDb();
  const routes = {};
  const add = (method) => (p, h) => { routes[`${method} ${p}`] = h; };
  registerCore({ get: add('GET'), post: add('POST'), put: add('PUT'), del: add('DELETE') },{ db, secrets: { has: () => false, get: async () => null }, getSettings: () => getSettings(db), worker: { status: () => ({}) }, log: { warn() {} }, shutdown() {} });
  const job = enqueue(db, { type: 'ops.backup', idempotencyKey: `vt:${Date.now()}`, maxAttempts: 1 });
  const res = { writeHead() {}, setHeader() {}, end() {} };
  assert.throws(() => routes['POST /api/jobs/:id/cancel']({ viaPhone: true }, res, { id: job.id }), /on the laptop/);
  assert.throws(() => routes['POST /api/jobs/:id/retry']({ viaPhone: true }, res, { id: job.id }), /on the laptop/);
});

test('runBackup: no folder = a full laptop copy; a vault that fails never fails the run; a timeout does', async () => {
  const db = freshDb();
  const plain = await runBackup(db, { keep: 5 });
  assert.equal(plain.databaseOnly, false);
  assert.equal(plain.vault, undefined);
  const denied = await runBackup(db, { keep: 5, copyToDir: 'C:\\somewhere', vault: async () => { throw Object.assign(new Error('Access is denied.'), { hint: 'Check the folder' }); } });
  assert.ok(fs.existsSync(denied.file), 'the laptop copy is written');
  assert.equal(denied.databaseOnly, true);
  assert.equal(denied.vaultError, 'Access is denied. Check the folder');
  const badCheck = await runBackup(db, { keep: 5, copyToDir: 'C:\\somewhere', vault: async () => ({ stamp: 'x', check: { ok: false, problem: 'the database in this snapshot is damaged' } }) });
  assert.match(badCheck.vaultError, /failed its check: the database/);
  const unreachable = await runBackup(db, { keep: 5, copyToDir: path.join(paths.data, 'not-there-vault') });
  assert.match(unreachable.vaultError, /not reachable/);
  const ac = new AbortController();
  ac.abort(new Error('ops.backup ran longer than 60 min'));
  await assert.rejects(runBackup(db, { keep: 5, copyToDir: 'C:\\somewhere', signal: ac.signal, vault: async (d, { signal }) => signal.throwIfAborted() }), /longer than 60 min/);
});
