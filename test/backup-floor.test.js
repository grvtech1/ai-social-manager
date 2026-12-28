// A backup keeps the floor of the app (3 GB free on the disk). The nightly one copied every take and left less than that. When his videos do
// not fit, the database and the small files are saved without them, the result says so with the sizes, and a backup with everything stays.
// Made-up files only; how full the disk is, is made up too. The tests run with a floor of 0.3 GB (env.mjs); the last one uses the app's own.
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { paths } from '../src/config.js';
import { newId, nowIso } from '../src/core/util.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { createBackup, lastBackupOutcome, listBackups, pruneBackups, stageRestore, verifyBackup } from '../src/ops/backup.js';
import { MIN_FREE_BYTES } from '../src/ops/prune.js';
import { runBinary } from '../src/media/ffmpeg.js';
import { backupSummary } from '../public/v5/features/settings/ops.model.js';
import { readOpsParts } from '../public/v5/features/settings/ops.read.model.js';

const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const MB = 1e6;
const free = (gb) => () => ({ bavail: gb * 1e9, bsize: 1 });
const FLOOR = MIN_FREE_BYTES / 1e9;
const TIGHT = FLOOR + 0.02; // GB: enough for the database and the small files, not for the video (50 MB, on the disk twice)
const SAYS = 'Saved without your videos: 0.3 GB free, 0.5 GB needed.'; // what is free rounded down, what is needed rounded up

const inside = async (file) => (await runBinary(TAR, ['-tzf', file])).stdout.split(/\r?\n/).map((l) => l.replace(/^\.\//, '')).filter((l) => l && !l.endsWith('/')).sort();
const named = (made) => path.basename(made.file);

/** A database that names one video (50 MB) and one picture, both in the uploads folder. */
function withFiles(t) {
  const db = freshDb();
  fs.rmSync(paths.uploads, { recursive: true, force: true });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const video = path.join(paths.uploads, 'ast_floorvideo.MP4');
  const photo = path.join(paths.uploads, 'ast_floorphoto.jpg');
  fs.writeFileSync(video, '');
  fs.truncateSync(video, 50 * MB);
  fs.writeFileSync(photo, 'a made up picture');
  for (const [id, kind, file] of [['ast_floorvideo', 'take_video', video], ['ast_floorphoto', 'image', photo]]) {
    db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES (?, ?, ?, 'user_upload', 'owned', ?)", id, kind, file, nowIso());
  }
  t.after(() => { for (const b of listBackups()) fs.rmSync(path.join(paths.backups, b.name), { force: true }); fs.rmSync(video, { force: true }); fs.rmSync(photo, { force: true }); });
  return { db, video, photo };
}

test('the videos do not fit: the database and the small files are saved, and the result says so with the sizes', async (t) => {
  const { db } = withFiles(t);
  const made = await createBackup(db, { statfs: free(TIGHT) });
  assert.equal(made.note, SAYS);
  assert.equal(made.databaseOnly, true, 'it holds no recording');
  assert.deepEqual(await inside(made.file), ['app.db', 'backup.json', 'uploads/ast_floorphoto.jpg']);
  const drill = await verifyBackup(named(made));
  assert.deepEqual([drill.ok, drill.missingUploads, drill.changedUploads], [true, 0, 0], JSON.stringify(drill));
});

test('a voice recorded in the app is a .webm file, but no video: it is saved with the small files, and the check looks for it there', async (t) => {
  const { db } = withFiles(t);
  const voice = path.join(paths.uploads, 'ast_floorvoice.webm');
  const clip = path.join(paths.uploads, 'ast_floorclip.webm');
  t.after(() => { for (const file of [voice, clip]) fs.rmSync(file, { force: true }); });
  for (const [id, kind, file] of [['ast_floorvoice', 'audio_narration', voice], ['ast_floorclip', 'take_video', clip]]) {
    fs.writeFileSync(file, `made up ${kind}`);
    db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES (?, ?, ?, 'user_upload', 'owned', ?)", id, kind, file, nowIso());
  }
  const made = await createBackup(db, { statfs: free(TIGHT) });
  assert.equal(made.note, SAYS, 'only his videos are left out, as it says');
  assert.deepEqual(await inside(made.file), ['app.db', 'backup.json', 'uploads/ast_floorphoto.jpg', 'uploads/ast_floorvoice.webm']);
  fs.rmSync(voice);
  const drill = await verifyBackup(named(made));
  assert.deepEqual([drill.ok, drill.missingUploads], [true, 0], JSON.stringify(drill));
});

test('there is room for all of it, with the floor still free: everything is in, and nothing is said', async (t) => {
  const { db } = withFiles(t);
  const made = await createBackup(db, { statfs: free(FLOOR + 0.12) });
  assert.deepEqual([made.note, made.databaseOnly], [undefined, false]);
  assert.deepEqual(await inside(made.file), ['app.db', 'backup.json', 'uploads/ast_floorphoto.jpg', 'uploads/ast_floorvideo.MP4']);
});

test('not even the small files fit: refused before anything is written, and the backups that are there stay', async (t) => {
  const { db } = withFiles(t);
  const before = await createBackup(db, { statfs: free(100) });
  await assert.rejects(createBackup(db, { statfs: free(FLOOR - 0.01) }), /Not enough free disk for a backup \(0\.2 GB free, about 0\.4 GB needed\)/);
  await assert.rejects(createBackup(db, { statfs: free(FLOOR - 0.01), uploads: false }), /Not enough free disk/, 'the copy beside the backup folder keeps the floor too');
  assert.deepEqual(listBackups().map((b) => b.name), [named(before)]);
});

test('a backup with everything is never pushed out by ones without the videos', async (t) => {
  const { db } = withFiles(t);
  const whole = await createBackup(db, { statfs: free(100) });
  const small = [];
  for (let i = 0; i < 3; i += 1) small.push(await createBackup(db, { statfs: free(TIGHT) }));
  pruneBackups(1, small[2].databaseOnly, { protect: [named(small[2])] });
  assert.deepEqual(listBackups().map((b) => b.name).sort(), [named(whole), named(small[2])].sort());
});

test('a video that has gone since: the backup without it cannot bring it back, and says that', async (t) => {
  const { db, video } = withFiles(t);
  const made = await createBackup(db, { statfs: free(TIGHT) });
  fs.rmSync(video);
  const drill = await verifyBackup(named(made));
  assert.equal(drill.ok, false);
  assert.match(drill.problem, /1 video/);
  assert.doesNotMatch(drill.problem, /vault/, 'there is no other copy to send him to');
  await assert.rejects(stageRestore(named(made)), /1 video/);
});

test('a small file that should be in it and is not, or is another one: the check says so, though this laptop has it', async (t) => {
  const { db, photo } = withFiles(t);
  db.run("UPDATE assets SET sha256 = ? WHERE id = 'ast_floorphoto'", createHash('sha256').update(fs.readFileSync(photo)).digest('hex'));
  const made = await createBackup(db, { statfs: free(TIGHT) });
  assert.equal((await verifyBackup(named(made))).ok, true);
  const spoiled = async (change) => {
    const dir = fs.mkdtempSync(path.join(paths.tmp, 'spoil-'));
    await runBinary(TAR, ['-xzf', made.file, '-C', dir]);
    change(path.join(dir, 'uploads', path.basename(photo)));
    await runBinary(TAR, ['-czf', made.file, '-C', dir, '.']);
    fs.rmSync(dir, { recursive: true, force: true });
    return verifyBackup(named(made));
  };
  const other = await spoiled((file) => fs.writeFileSync(file, 'another picture'));
  assert.deepEqual([other.ok, other.changedUploads], [false, 1], JSON.stringify(other));
  const lost = await spoiled((file) => fs.rmSync(file));
  assert.deepEqual([lost.ok, lost.missingUploads], [false, 1]);
  assert.match(lost.problem, /^1 upload is missing/);
});

test('the daily run, his press and the page say the same words', async (t) => {
  const { db } = withFiles(t);
  t.mock.method(fs, 'statfsSync', free(TIGHT));
  const logged = [];
  const handlers = createHandlers({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => ({ backup: { keep: 5, copyToDir: '' } }) });
  const result = await handlers['ops.backup']({}, { log: (m) => logged.push(m), job: { id: 'job_t' }, signal: null, heartbeat: () => {} });
  assert.equal(result.note, SAYS);
  assert.ok(logged.some((m) => m.includes(SAYS)), 'the log of the job has it');
  const now = nowIso();
  db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, result_json, created_at, updated_at, finished_at) VALUES (?, 'ops.backup', '{}', 'succeeded', 0, 1, 1, ?, ?, ?, ?, ?)", newId('job'), now, JSON.stringify(result), now, now, now);
  const last = lastBackupOutcome(db);
  assert.deepEqual([last.ok, last.note], [true, SAYS]);
  assert.match(backupSummary(result), /^Backup written \(.+, without recordings\)\. Saved without your videos: 0\.3 GB free, 0\.5 GB needed\./);
  const read = readOpsParts({ backups: listBackups(), lastBackup: last });
  assert.equal(read.backups.last.note, SAYS);
  assert.equal(readOpsParts({ backups: [], lastBackup: { ok: true, at: last.at } }).backups.last.note, '');
});

test('a restore of it brings the small files back and touches no video on this laptop', async () => {
  const url = (rel) => JSON.stringify(new URL(rel, import.meta.url).href);
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
    const { paths, ensureDataDirs } = await import(${url('../src/config.js')});
    const { openDatabase } = await import(${url('../src/db/database.js')});
    const { applyPendingRestore, createBackup, stageRestore } = await import(${url('../src/ops/backup.js')});
    ensureDataDirs();
    const put = (name, text) => { const file = path.join(paths.uploads, name); fs.writeFileSync(file, text); return file; };
    const video = put('ast_v.mp4', 'x'.repeat(1000)); fs.truncateSync(video, 50e6);
    const gone = put('ast_gone.jpg', 'gone'); const kept = put('ast_kept.jpg', 'kept');
    const db = openDatabase(paths.db);
    for (const file of [video, gone, kept]) db.run("INSERT INTO assets (id, kind, path, origin, usage_rights, created_at) VALUES (?, 'image', ?, 'user_upload', 'owned', ?)", path.parse(file).name, file, new Date().toISOString());
    const made = await createBackup(db, { statfs: () => ({ bavail: 3.02e9, bsize: 1 }) });
    assert.equal(made.note, 'Saved without your videos: 3.0 GB free, 3.2 GB needed.', 'the floor of the app is 3 GB');
    db.close();
    fs.rmSync(gone);
    fs.writeFileSync(kept, 'changed since');
    put('new-since.mp4', 'recorded after the backup');
    await stageRestore(path.basename(made.file));
    await applyPendingRestore();
    assert.equal(fs.readFileSync(gone, 'utf8'), 'gone', 'the small file is back');
    assert.equal(fs.readFileSync(kept, 'utf8'), 'changed since', 'what is here is not written over');
    assert.equal(fs.statSync(video).size, 50e6);
    assert.ok(fs.existsSync(path.join(paths.uploads, 'new-since.mp4')));
    assert.equal(fs.readdirSync(paths.data).some((x) => x.startsWith('uploads.pre-restore-')), false, 'his files were not moved');
    console.log('SMALL_RESTORE_OK');
  `;
  const { ASM_MIN_FREE_BYTES: _lower, ...env } = { ...process.env, ASM_DATA_DIR: fs.mkdtempSync(path.join(paths.tmp, 'floor-restore-')) };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], { env, windowsHide: true });
  let output = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { output += d; });
  const code = await new Promise((resolve) => { child.on('close', resolve); });
  assert.equal(code, 0, output);
  assert.match(output, /SMALL_RESTORE_OK/);
  fs.rmSync(env.ASM_DATA_DIR, { recursive: true, force: true });
});
