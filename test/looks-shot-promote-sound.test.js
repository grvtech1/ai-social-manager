// Saving a repair shot WITH its own sound (src/looks/shot-promote.js, src/looks/shot-sound-files.js): the picture, the stem and the receipt are written as <id>.mp4, <id>.stem.wav and
// <id>.sfx-receipt.json in the uploads folder, the manifest names both hashes and the three events, and everything is checked again on the COPIES before one transaction saves the row.
// The engine is not run: the repair master job rows are made by hand with a tiny REAL master and a pair of sound files built by the test (looks-master-helpers.js `finishMaster({ sound })`).
// Rules pinned here: a bad pair never costs the picture (it is saved silent); an old silent save is never replaced; a crash before the commit leaves no file; the same save twice is one asset.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { AppError } from '../src/core/errors.js';
import { sha256, sha256File } from '../src/core/util.js';
import { promoteShot } from '../src/looks/shot-promote.js';
import { stemShaOf } from '../src/looks/shot-manifest.js';
import { stemPathOf, verifiedStem } from '../src/media/shot-stem.js';
import { registerContent } from '../src/web/api-content.js';
import { createRouter } from '../src/web/http.js';
import { approvalState } from './looks-make-helpers.js';
import {
  addedUploads, callRoute, finishMaster, finishPreview, queueShotJob, real, setLook, spyTx, uploadNames, world3d,
} from './looks-master-helpers.js';

const rowsOf = (db, contentId) => db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'ai_video' AND json_extract(meta_json, '$.shot') IS NOT NULL ORDER BY created_at, rowid", contentId);

/** A video whose line s1 is a 3D line with a repair preview and a succeeded repair master (its pair in the scratch folder as `sound` says). */
async function ready(t, { sound = 'ready', action = 'repair' } = {}) {
  const w = world3d(t, { promotion: true });
  setLook(w, 's1', '3d');
  finishPreview(w, queueShotJob(w, { mode: 'preview', seconds: 1, action }));
  const entry = queueShotJob(w, { mode: 'master', seconds: 1, action });
  const master = await finishMaster(w, entry, { sound });
  const soundDir = path.join(w.scratch, entry.reelId, 'make', 'sound', entry.job.id);
  const promote = (jobId = entry.job.id) => promoteShot(w.ctx, w.item.id, 's1', { versionId: w.version.id, jobId });
  return { ...w, entry, master, soundDir, promote, before: uploadNames() };
}
const refused = async (promise) => {
  const err = await promise.then(() => null, (e) => e);
  assert.ok(err instanceof AppError, `expected an AppError, got ${err}`);
  return err;
};
const manifestOf = (row) => JSON.parse(row.meta_json).shot;
const companionsOf = (row) => ({ stem: path.join(paths.uploads, `${row.id}.stem.wav`), receipt: path.join(paths.uploads, `${row.id}.sfx-receipt.json`) });

test('a repair shot with its sound: three files named by the asset, the manifest names both hashes and the three events, the answer says the sound is saved', real, async (t) => {
  const f = await ready(t);
  const answer = await f.promote();
  assert.equal(answer.state, 'saved');
  assert.equal(answer.sound, 'saved');
  const [row] = rowsOf(f.db, f.item.id);
  const files = companionsOf(row);
  assert.deepEqual(addedUploads(f.before).sort(), [`${row.id}.mp4`, `${row.id}.sfx-receipt.json`, `${row.id}.stem.wav`].sort(), 'exactly these three files, no .part left');
  const shot = manifestOf(row);
  assert.equal(shot.origin.template, 'repair3d');
  assert.equal(shot.sound.stemSha256, await sha256File(files.stem));
  assert.equal(shot.sound.receiptSha256, await sha256File(files.receipt));
  assert.equal(shot.sound.stemSha256, f.master.sound.stemSha256, 'the saved copy is the stem the job made');
  assert.deepEqual(shot.events, [{ id: 'guide', frame: 6, t: 0.2, kind: 'event' }, { id: 'seat', frame: 18, t: 0.6, kind: 'event' }, { id: 'latch', frame: 24, t: 0.8, kind: 'event' }]);
  assert.equal(stemShaOf(row), shot.sound.stemSha256);
  assert.equal(stemPathOf(row), files.stem);
  const copy = path.join(f.base, 'stem-copy.wav');
  assert.equal(await verifiedStem({ ...row, id: row.id }, { dir: f.base, name: 'stem-copy.wav' }), copy, 'the render accepts the saved pair as it is');
});

test('a replacement sound (a recording could not be used) is saved too', real, async (t) => {
  const f = await ready(t, { sound: 'fallback' });
  assert.equal((await f.promote()).sound, 'saved');
  assert.ok(manifestOf(rowsOf(f.db, f.item.id)[0]).sound.stemSha256);
});

test('a job that made no sound (silent) saves the picture only: no companion files, both hashes null, the answer says so', real, async (t) => {
  const f = await ready(t, { sound: 'silent' });
  const answer = await f.promote();
  assert.equal(answer.sound, 'none');
  const [row] = rowsOf(f.db, f.item.id);
  assert.deepEqual(addedUploads(f.before), [`${row.id}.mp4`]);
  assert.deepEqual(manifestOf(row).sound, { stemSha256: null, receiptSha256: null });
  assert.deepEqual(manifestOf(row).events, []);
  assert.equal(manifestOf(row).origin.template, 'repair3d');
});

test('a title master has no sound field in its answer and saves exactly as before', real, async (t) => {
  const f = await ready(t, { sound: null, action: null });
  const answer = await f.promote();
  assert.deepEqual(Object.keys(answer).sort(), ['assetId', 'next', 'state']);
  const [row] = rowsOf(f.db, f.item.id);
  assert.deepEqual(addedUploads(f.before), [`${row.id}.mp4`]);
});

test('a bad pair never costs the picture: missing WAV, a changed receipt, a hard link, a WAV of another length each give a silent save and no companion file', real, async (t) => {
  const breakers = {
    'missing wav': (dir) => fs.rmSync(path.join(dir, 'sfx_dry.wav')),
    'changed receipt': (dir) => fs.appendFileSync(path.join(dir, 'sfx-receipt.json'), ' '),
    'changed wav': (dir) => fs.appendFileSync(path.join(dir, 'sfx_dry.wav'), Buffer.alloc(4)),
    'hard link': (dir) => fs.linkSync(path.join(dir, 'sfx_dry.wav'), path.join(dir, '..', 'alias.wav')),
    'a folder in place of the receipt': (dir) => { fs.rmSync(path.join(dir, 'sfx-receipt.json')); fs.mkdirSync(path.join(dir, 'sfx-receipt.json')); },
  };
  for (const [why, breakIt] of Object.entries(breakers)) {
    const f = await ready(t);
    breakIt(f.soundDir);
    const answer = await f.promote();
    assert.equal(answer.sound, 'none', why);
    const row = rowsOf(f.db, f.item.id)[0];
    assert.deepEqual(addedUploads(f.before), [`${row.id}.mp4`], `${why}: only the picture`);
    assert.deepEqual(manifestOf(row).sound, { stemSha256: null, receiptSha256: null }, why);
  }
});

test('a pair that changes after it was copied and before the commit: the save is retried once as silent, the pair is removed, the picture is saved', real, async (t) => {
  const f = await ready(t);
  let tampered = false;
  const spy = spyTx(f.db, {
    before: () => {
      if (tampered) return;
      tampered = true;
      const stem = addedUploads(f.before).find((n) => n.endsWith('.stem.wav'));
      fs.appendFileSync(path.join(paths.uploads, stem), Buffer.alloc(8));
    },
  });
  t.after(() => spy.restore());
  const answer = await f.promote();
  assert.equal(answer.sound, 'none');
  const [row] = rowsOf(f.db, f.item.id);
  assert.deepEqual(addedUploads(f.before), [`${row.id}.mp4`]);
  assert.deepEqual(manifestOf(row).sound, { stemSha256: null, receiptSha256: null });
});

test('a failure before the commit leaves nothing: no row, no picture, no pair, no .part', real, async (t) => {
  const f = await ready(t);
  const state = approvalState(f.db, f.item.id);
  const spy = spyTx(f.db, { before: () => { throw new AppError('boom', 'the database stopped', { status: 500 }); } });
  t.after(() => spy.restore());
  await refused(f.promote());
  assert.equal(rowsOf(f.db, f.item.id).length, 0);
  assert.deepEqual(addedUploads(f.before), []);
  assert.equal(approvalState(f.db, f.item.id), state);
});

test('the same save twice is one asset with one pair (a lost answer can be asked again)', real, async (t) => {
  const f = await ready(t);
  const first = await f.promote();
  const second = await f.promote();
  assert.equal(second.assetId, first.assetId);
  assert.equal(rowsOf(f.db, f.item.id).length, 1);
  assert.equal(addedUploads(f.before).length, 3);
  assert.equal(second.sound, 'saved');
});

test('an old silent save is never replaced: a later job with sound for the same picture is refused, in plain words, and the old row and files stay', real, async (t) => {
  const f = await ready(t, { sound: 'silent' });
  const first = await f.promote();
  assert.equal(first.sound, 'none');
  const second = queueShotJob(f, { mode: 'master', seconds: 1, action: 'repair' });
  await finishMaster(f, second, { sound: 'ready' });
  const err = await refused(f.promote(second.job.id));
  assert.equal(err.code, 'promotion_conflict');
  assert.match(err.message, /Start a new version to change its sound/);
  const [row] = rowsOf(f.db, f.item.id);
  assert.equal(row.id, first.assetId);
  assert.deepEqual(manifestOf(row).sound, { stemSha256: null, receiptSha256: null });
  assert.deepEqual(addedUploads(f.before), [`${row.id}.mp4`], 'the refused pair left no file');
});

test('the sound files are recognised by their hash, not by their name (sha256 of the saved stem is the one in the manifest)', real, async (t) => {
  const f = await ready(t);
  await f.promote();
  const [row] = rowsOf(f.db, f.item.id);
  assert.equal(sha256(fs.readFileSync(companionsOf(row).stem)), manifestOf(row).sound.stemSha256);
});

test('deleting the saved shot removes its sound pair with it (no orphan files)', real, async (t) => {
  const f = await ready(t);
  const { assetId } = await f.promote();
  assert.equal(addedUploads(f.before).length, 3);
  const router = createRouter();
  registerContent(router, { db: f.db, getSettings: () => f.settings, secrets: { has: () => false } });
  const reply = await callRoute(router, 'DELETE', `/api/assets/${assetId}`);
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.deepEqual(addedUploads(f.before), []);
});
