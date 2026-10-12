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
import { runBinary } from '../src/media/ffmpeg.js';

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
  await assert.rejects(stageRestore(path.basename(file)), /missing|unresolved/);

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

test('an unresolved old-installation recording cannot pass verification or be staged', async () => {
  const db = freshDb();
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES ('ast_oldpath', 'presenter_video', ?, 'user_upload', 'owned', ?)", 'C:/Old-AI-PopUp-Installation/data/uploads/ast_missing00001.mp4', nowIso());
  const { file } = await createBackup(db);
  const verdict = await verifyBackup(path.basename(file));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.missingUploads, 1);
  await assert.rejects(stageRestore(path.basename(file)), /missing|unresolved/);
});

test('asset bytes must match the recorded hash', async () => {
  const db = freshDb();
  const upload = path.join(paths.uploads, 'ast_changed.mp4');
  fs.writeFileSync(upload, 'corrupted bytes');
  db.run("INSERT INTO assets (id, kind, path, sha256, origin, usage_rights, created_at) VALUES ('ast_changed', 'presenter_video', ?, ?, 'user_upload', 'owned', ?)", upload, '0'.repeat(64), nowIso());
  const { file } = await createBackup(db);
  const verdict = await verifyBackup(path.basename(file));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.changedUploads, 1);
  await assert.rejects(stageRestore(path.basename(file)), /hash/);
});

test('restore into a different installation remaps paths and replaces collisions while preserving old bytes', async () => {
  const db = freshDb();
  const upload = path.join(paths.uploads, 'ast_portable.mp4');
  fs.writeFileSync(upload, 'original recording bytes');
  db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES ('ast_portable', 'presenter_video', ?, 'user_upload', 'owned', ?)", upload, nowIso());
  const { file } = await createBackup(db);
  const destination = fs.mkdtempSync(path.join(paths.tmp, 'different-install-'));
  const config = new URL('../src/config.js', import.meta.url).href;
  const backup = new URL('../src/ops/backup.js', import.meta.url).href;
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
    import { DatabaseSync } from 'node:sqlite';
    const { paths, ensureDataDirs } = await import(${JSON.stringify(config)});
    const { stageRestore, applyPendingRestore, verifyBackup } = await import(${JSON.stringify(backup)});
    ensureDataDirs();
    const name = path.basename(${JSON.stringify(file)});
    fs.copyFileSync(${JSON.stringify(file)}, path.join(paths.backups,name));
    fs.writeFileSync(path.join(paths.uploads,'ast_portable.mp4'),'previous different bytes');
    fs.writeFileSync(paths.db,'previous database');
    assert.equal((await verifyBackup(name)).ok,true);
    await stageRestore(name);
    const rename = fs.renameSync;
    fs.renameSync = (from,to) => { if (String(from).includes('restore-db-') && to===paths.db) throw new Error('simulated install failure'); return rename(from,to); };
    try { await assert.rejects(applyPendingRestore(), /simulated install failure/); } finally { fs.renameSync=rename; }
    assert.equal(fs.readFileSync(paths.db,'utf8'),'previous database','failed restore rolls back database');
    assert.equal(fs.readFileSync(path.join(paths.uploads,'ast_portable.mp4'),'utf8'),'previous different bytes','failed restore rolls back uploads');
    await applyPendingRestore();
    const restored = new DatabaseSync(paths.db);
    const asset = restored.prepare("SELECT path FROM assets WHERE id='ast_portable'").get();
    assert.equal(asset.path,path.join(paths.uploads,'ast_portable.mp4'));
    assert.equal(fs.readFileSync(asset.path,'utf8'),'original recording bytes');
    assert.equal(fs.existsSync(paths.restoreMarker),false);
    const oldUploads = fs.readdirSync(paths.data).find(x=>x.startsWith('uploads.pre-restore-'));
    assert.equal(fs.readFileSync(path.join(paths.data,oldUploads,'ast_portable.mp4'),'utf8'),'previous different bytes');
    const oldDb = fs.readdirSync(paths.data).find(x=>x.startsWith('app.db.pre-restore-'));
    assert.equal(fs.readFileSync(path.join(paths.data,oldDb),'utf8'),'previous database');
    restored.close(); console.log('RESTORE_OK');
  `;
  // The child gets its own install root. The production app is never opened or restored.
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { windowsHide: true, env: { ...process.env, ASM_DATA_DIR: destination }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', d => output += d); child.stderr.on('data', d => output += d);
  const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
  assert.equal(code, 0, output);
  assert.match(output, /RESTORE_OK/);
});

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\Windows', 'System32', 'tar.exe') : 'tar';
const backupNames = () => fs.readdirSync(paths.backups).filter((f) => f.startsWith('backup-')).sort();

test('a backup that fails half-way (disk full) leaves no file behind and removes no good backup', async () => {
  const db = freshDb();
  const { file: good } = await createBackup(db, { keep: 50 });
  const before = backupNames();
  const failingPack = async (out) => {
    fs.writeFileSync(out, 'half an archive'); // what tar leaves when the disk fills up
    throw new Error('tar.exe exited with code 1: tar.exe: Write error');
  };
  await assert.rejects(createBackup(db, { keep: 1, pack: failingPack }), /Write error/);
  assert.deepEqual(backupNames(), before, 'no partial archive, and keep=1 did not prune the good backup');
  assert.ok(fs.existsSync(good));
});

test('a backup is refused up front, with a clear reason, when the disk cannot hold it', async () => {
  const db = freshDb();
  fs.mkdirSync(paths.backups, { recursive: true });
  const before = backupNames();
  await assert.rejects(createBackup(db, { statfs: () => ({ bavail: 1024, bsize: 1024 }) }), /not enough free disk/i);
  assert.deepEqual(backupNames(), before);
});

test('Meri videos (your own copies, and their frames) and stock clips stay out of backups', async () => {
  const db = freshDb();
  const mine = path.join(paths.uploads, 'my-videos');
  fs.mkdirSync(path.join(mine, '.frames'), { recursive: true });
  fs.writeFileSync(path.join(mine, 'posted.mp4'), 'a big posted video');
  fs.writeFileSync(path.join(mine, '.frames', 'posted.mp4.jpg'), 'frame');
  fs.writeFileSync(path.join(paths.uploads, 'ast_keepme01.mp4'), 'a recording');
  const { file } = await createBackup(db, { keep: 50 });
  const { stdout } = await runBinary(TAR, ['-tzf', file]);
  assert.ok(stdout.includes('ast_keepme01.mp4'), 'your recordings are in it');
  assert.ok(!stdout.includes('my-videos'), stdout);
  fs.rmSync(mine, { recursive: true, force: true });
});
