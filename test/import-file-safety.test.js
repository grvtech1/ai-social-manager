// MEDIUM 1: afterRenderFiled failure must never delete a committed render.
// Before the fix the call was inside the try whose catch runs rmSync(dir).
// After: it uses afterRenderFiledSafe (isolated wrapper that only logs a warning).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { freshDb, settingsFor } from './helpers.js';
import { afterRenderFiled, afterRenderFiledSafe } from '../src/content/after-render.js';
import { REEL_MAX_SECONDS } from '../src/publishing/facebook.js';

function insertFakeRender(db, { renderId, dir, videoPath, durationS = 95 } = {}) {
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, tts_provider, created_at, finished_at)
     VALUES (?, 'cnt_safe', 'ver_safe', 'succeeded', ?, ?, ?, 'upload', datetime('now'), datetime('now'))`,
    renderId, dir, videoPath, durationS,
  );
}

test('afterRenderFiledSafe: logs a warning when afterRenderFiled throws (broken jobs table)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  const renderId = 'rnd_safe1';
  insertFakeRender(db, { renderId, dir: '/fake', videoPath: '/fake/final.mp4', durationS: REEL_MAX_SECONDS + 5 });

  // Break the jobs table so enqueue throws
  db.run('DROP TABLE jobs');

  const warnings = [];
  await afterRenderFiledSafe(db, renderId, { settings, log: (m) => warnings.push(m) });

  assert.equal(warnings.length, 1, 'must emit exactly one warning');
  assert.match(warnings[0], /warn/i, 'warning message must contain "warn"');
  assert.match(warnings[0], new RegExp(renderId), 'warning must include the renderId');
});

test('afterRenderFiledSafe: does not propagate afterRenderFiled errors', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  const renderId = 'rnd_safe2';
  insertFakeRender(db, { renderId, dir: '/fake', videoPath: '/fake/final.mp4', durationS: REEL_MAX_SECONDS + 5 });
  db.run('DROP TABLE jobs');

  // afterRenderFiled itself throws when jobs table is gone
  await assert.rejects(() => afterRenderFiled(db, renderId, { settings }), /no such table|table.*jobs/i);

  // afterRenderFiledSafe must NOT throw
  await assert.doesNotReject(() => afterRenderFiledSafe(db, renderId, { settings, log: () => {} }));
});

test('afterRenderFiledSafe: committed render file survives a failing afterRenderFiled', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  const renderId = 'rnd_safe3';
  const dir = path.join(os.tmpdir(), `arf-safety-${Date.now()}`);
  const videoPath = path.join(dir, 'final.mp4');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(videoPath, Buffer.alloc(4));

  insertFakeRender(db, { renderId, dir, videoPath, durationS: REEL_MAX_SECONDS + 5 });

  // Break enqueue
  db.run('DROP TABLE jobs');

  await afterRenderFiledSafe(db, renderId, { settings, log: () => {} });

  // File and render row must be intact
  assert.ok(fs.existsSync(videoPath), 'final.mp4 must survive afterRenderFiledSafe failure');
  assert.ok(db.get('SELECT id FROM renders WHERE id = ?', renderId), 'render row must survive');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('afterRenderFiledSafe: is a no-op when afterRenderFiled succeeds normally', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { platforms: ['facebook'] } });
  const renderId = 'rnd_safe4';
  insertFakeRender(db, { renderId, dir: '/fake', videoPath: '/fake/final.mp4', durationS: REEL_MAX_SECONDS + 5 });

  const warnMsgs = [];
  await afterRenderFiledSafe(db, renderId, { settings, log: (m) => { if (/\[warn\]/i.test(m)) warnMsgs.push(m); } });

  assert.equal(warnMsgs.length, 0, 'no [warn] messages when afterRenderFiled succeeds');
  const job = db.get("SELECT id FROM jobs WHERE type = 'content.fb_version'");
  assert.ok(job, 'fb_version job must still be enqueued on success');
});
