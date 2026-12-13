// Disk housekeeping beyond renders: the app's daily logs and old export folders expire, and a
// render refuses to start on a nearly full disk instead of failing half-way.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { freshDb } from './helpers.js';
import { assertDiskSpace, pruneLogsAndExports } from '../src/ops/prune.js';

const DAY = 86_400_000;
const aged = (file, days) => {
  const t = new Date(Date.now() - days * DAY);
  fs.utimesSync(file, t, t);
};

test('old daily logs and export folders go; recent ones and anything else stay', () => {
  fs.mkdirSync(paths.logs, { recursive: true });
  fs.mkdirSync(paths.exports, { recursive: true });
  const oldLog = path.join(paths.logs, 'app-2026-08-01.jsonl');
  const newLog = path.join(paths.logs, 'app-2026-10-04.jsonl');
  const other = path.join(paths.logs, 'stderr-20260801-101010.log');
  const oldExport = path.join(paths.exports, 'cnt_old');
  const newExport = path.join(paths.exports, 'week_2026-10-05');
  for (const f of [oldLog, newLog, other]) fs.writeFileSync(f, 'x');
  for (const d of [oldExport, newExport]) {
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'video.mp4'), 'x'.repeat(1000));
  }
  aged(oldLog, 40);
  aged(other, 40);
  aged(oldExport, 90);
  const dry = pruneLogsAndExports({ dryRun: true });
  assert.deepEqual([dry.logs, dry.exports], [1, 1]);
  assert.ok(fs.existsSync(oldLog), 'a dry run deletes nothing');
  const r = pruneLogsAndExports();
  assert.deepEqual([r.logs, r.exports], [1, 1]);
  assert.deepEqual([fs.existsSync(oldLog), fs.existsSync(newLog), fs.existsSync(other), fs.existsSync(oldExport), fs.existsSync(newExport)], [false, true, true, false, true]);
});

test('a render does not start on a nearly full disk', () => {
  const statfs = (free) => () => ({ bavail: free / 4096, bsize: 4096 });
  assert.doesNotThrow(() => assertDiskSpace(paths.data, { statfs: statfs(10e9) }));
  assert.throws(() => assertDiskSpace(paths.data, { statfs: statfs(1e9), minBytes: 2e9 }), (err) => /1\.0 GB free/.test(err.message) && /Operations/.test(err.hint ?? ''));
  assert.doesNotThrow(() => assertDiskSpace(paths.data, { statfs: () => { throw new Error('not supported'); } }), 'a disk that cannot be measured is not a reason to stop');
});

test('a removed export folder takes its row with it; old leftovers in tmp go too', () => {
  const db = freshDb();
  fs.mkdirSync(paths.exports, { recursive: true });
  fs.mkdirSync(paths.tmp, { recursive: true });
  const dir = path.join(paths.exports, 'cnt_gone');
  fs.mkdirSync(dir, { recursive: true });
  aged(dir, 90);
  db.run("INSERT INTO exports (id, content_id, version_id, dir_path, manifest_json, created_at) VALUES ('exp_gone', 'cnt_x', 'ver_x', ?, '{}', '2026-07-01T00:00:00Z')", dir);
  const left = path.join(paths.tmp, 'take_leftover.mp4');
  const fresh = path.join(paths.tmp, 'take_running.mp4');
  fs.writeFileSync(left, 'x');
  fs.writeFileSync(fresh, 'x');
  aged(left, 3);
  const r = pruneLogsAndExports({ db });
  assert.equal(db.get("SELECT COUNT(*) AS n FROM exports WHERE id = 'exp_gone'").n, 0);
  assert.ok(r.tmp >= 1);
  assert.deepEqual([fs.existsSync(left), fs.existsSync(fresh)], [false, true], 'a working file of today stays');
  fs.rmSync(fresh, { force: true });
});

test('freeze logs are kept 14 days (the daily app logs 30); other files in the log folder stay', () => {
  fs.mkdirSync(paths.logs, { recursive: true });
  const old = path.join(paths.logs, 'freeze-2026-11-01.jsonl');
  const recent = path.join(paths.logs, 'freeze-2026-12-10.jsonl');
  const appLog = path.join(paths.logs, 'app-2026-11-20.jsonl');
  const stray = path.join(paths.logs, 'freeze-notes.txt');
  for (const f of [old, recent, appLog, stray]) fs.writeFileSync(f, 'x');
  aged(old, 15);
  aged(recent, 13);
  aged(appLog, 20);
  aged(stray, 40);
  const r = pruneLogsAndExports();
  assert.equal(r.logs, 1);
  assert.deepEqual([old, recent, appLog, stray].map((f) => fs.existsSync(f)), [false, true, true, true]);
});
