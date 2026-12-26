// A full disk is said in plain words, and before the work: an upload that cannot fit is refused before a byte is written.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { fail, streamToFile } from '../src/web/http.js';
import { streamWithHead } from '../src/web/upload-head.js';
import { enqueue, fail as failJob, getJob } from '../src/jobs/queue.js';
import { createScheduler } from '../src/jobs/scheduler.js';
import { connectionHealth, sendHealthAlerts } from '../src/ops/health.js';
import { pruneRenders, reclaimableRenders } from '../src/ops/prune.js';
import { nowIso } from '../src/core/util.js';

const statfs = (bytes) => () => ({ bavail: bytes, bsize: 1 });
const quiet = { info() {}, warn() {}, error() {} };
const PLAIN = 'This laptop has no room left on the disk.';

function answer(err) {
  const seen = {};
  fail({ writeHead: (status) => { seen.status = status; }, end: (body) => { seen.body = JSON.parse(body); } }, err);
  return seen;
}

test('a full disk or a full database reaches the screen as one plain sentence', () => {
  for (const err of [Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }), Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 })]) {
    const { status, body } = answer(err);
    assert.equal(status, 507);
    assert.deepEqual([body.error.code, body.error.message, body.error.hint], ['disk_full', PLAIN, 'Free some space, then try again.']);
  }
  assert.equal(answer(new Error('something else')).status, 500);
});

test('a job that stopped on a full disk says the same words', () => {
  const db = freshDb();
  const job = enqueue(db, { type: 'test.x' });
  failJob(db, job.id, Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }));
  assert.equal(getJob(db, job.id).last_error, `${PLAIN} — Free some space, then try again.`);
});

const upload = (length) => Object.assign(Readable.from([Buffer.from('abc')]), { headers: { 'content-length': String(length) } });
const target = (name) => path.join(fs.mkdtempSync(path.join(paths.data, 'up-')), name);
const writers = [
  ['streamToFile', (req, file, opts) => streamToFile(req, file, 1e9, opts)],
  ['streamWithHead', (req, file, opts) => streamWithHead(req, { headBytes: 0, file, limit: 1e9, ...opts })],
];

for (const [name, write] of writers) {
  test(`${name}: 200 MB free and a 300 MB file give 507 and no file`, async () => {
    const full = mock.method(fs, 'statfsSync', statfs(200e6));
    const file = target('a.mp4');
    try {
      await assert.rejects(() => write(upload(300e6), file), (err) => err.status === 507 && err.code === 'disk_full' && err.message === PLAIN);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(fs.existsSync(file), false);
    } finally { full.mock.restore(); }
  });
}

test('a screen recording that is converted needs room for two copies', async () => {
  const some = mock.method(fs, 'statfsSync', statfs(1e9));
  try {
    await streamToFile(upload(400e6), target('b.webm'), 1e9);
    await assert.rejects(() => streamToFile(upload(400e6), target('c.webm'), 1e9, { copies: 2 }), { code: 'disk_full' });
  } finally { some.mock.restore(); }
});

const health = (db, free) => connectionHealth(db, { has: () => false }, {}, { statfs: statfs(free), minFree: 3e9, lastBackupFn: () => ({ ok: true, at: nowIso() }) }).find((s) => s.source === 'disk');

test('health: under the render floor the disk is red and says what waits; under 5 GB yellow', () => {
  const db = freshDb();
  assert.deepEqual([health(db, 2.7e9).status, health(db, 2.7e9).detail], ['red', '2.7 GB free. New videos wait until 3 GB are free.']);
  assert.deepEqual([health(db, 4e9).status, health(db, 4e9).detail], ['amber', '4.0 GB free']);
  assert.equal(health(db, 9e9).status, 'green');
});

test('the Fix link uses the phone address; without one there is no link', async () => {
  const sent = [];
  const sources = [{ source: 'disk', label: 'Disk', status: 'red', detail: 'low', link: '#/operations' }];
  await sendHealthAlerts(freshDb(), sources, async (t) => sent.push(t));
  await sendHealthAlerts(freshDb(), sources, async (t) => sent.push(t), { base: 'https://laptop.tail1.ts.net' });
  assert.doesNotMatch(sent[0], /<a |localhost/);
  assert.match(sent[1], /<a href="https:\/\/laptop\.tail1\.ts\.net\/#\/operations">Fix<\/a>/);
});

/** An old render folder with its row. */
function oldRender(db, id) {
  const dir = path.join(paths.media, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'final.mp4'), 'x'.repeat(100));
  db.run("INSERT INTO renders (id, content_id, version_id, status, dir, created_at) VALUES (?, 'cnt_x', 'ver_x', 'succeeded', ?, '2000-01-01T00:00:00.000Z')", id, dir);
  return dir;
}

test('one folder Windows holds does not stop the clean-up, and is tried again tomorrow', () => {
  const db = freshDb();
  const [held, free] = [oldRender(db, 'held'), oldRender(db, 'free')];
  const real = fs.rmSync;
  const lock = mock.method(fs, 'rmSync', (target_, opts) => {
    if (path.resolve(target_) === path.resolve(held)) throw Object.assign(new Error('resource busy'), { code: 'EBUSY' });
    return real(target_, opts);
  });
  let out;
  try { out = pruneRenders(db, { olderThanDays: 1 }); } finally { lock.mock.restore(); }
  assert.deepEqual([out.removedRenders, out.skipped], [1, 1]);
  assert.equal(fs.existsSync(free), false);
  assert.equal(db.get("SELECT status FROM renders WHERE id = 'held'").status, 'succeeded');
  assert.equal(pruneRenders(db, { olderThanDays: 1 }).removedRenders, 1);
});

test('short of room: the clean-up is queued, at most once in six hours', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const lows = () => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'ops.prune' AND idempotency_key LIKE 'prune-low:%'").n;
  const tick = (free) => createScheduler({ db, getSettings: () => settings, log: quiet, statfs: statfs(free), minFree: 3e9 }).tick();
  db.run("DELETE FROM jobs");
  tick(9e9);
  assert.equal(lows(), 0);
  db.run("DELETE FROM jobs");
  tick(1e9);
  const queued = () => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'ops.prune'").n;
  const first = queued();
  assert.ok(first >= 1);
  tick(1e9);
  assert.equal(queued(), first);
  db.run("UPDATE jobs SET created_at = '2000-01-01T00:00:00.000Z', status = 'succeeded' WHERE type = 'ops.prune'");
  tick(1e9);
  assert.equal(queued(), first + 1);
});

test('renders of published videos are counted, never removed', () => {
  const db = freshDb();
  const dir = oldRender(db, 'posted');
  const at = nowIso();
  db.run('PRAGMA foreign_keys = OFF');
  db.run("INSERT INTO approvals (id, content_id, version_id, render_id, content_hash, video_sha256, decision, reviewer, created_at) VALUES ('apr_x', 'cnt_x', 'ver_x', 'posted', 'h', 'a', 'approved', 'owner', ?)", at);
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('pst_x', 'cnt_x', 'youtube', 'ver_x', 'apr_x', 'published', 'api', ?, ?)", at, at);
  assert.equal(reclaimableRenders(db), 1);
  pruneRenders(db, { olderThanDays: 1 });
  assert.equal(fs.existsSync(dir), true);
  db.run("UPDATE posts SET state = 'scheduled' WHERE id = 'pst_x'");
  assert.equal(reclaimableRenders(db), 0, 'a post still to come needs its file');
});
