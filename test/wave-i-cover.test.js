// Finding 6: cover carry-over — run name, conditional update, fail-closed, path safety.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { carryOverCover } from '../src/media/cover-carryover.js';
import { RUN_NAME } from '../src/media/covers.js';
import { paths } from '../src/config.js';
import { nowIso, newId } from '../src/core/util.js';

function insertRender(db, contentId, { dir, status = 'succeeded', coverChoiceJson = null, coverPath = null } = {}) {
  const renderId = newId('rnd');
  const videoPath = path.join(dir, 'final.mp4');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(videoPath, 'fakevideo');
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, video_sha256, duration_s, tts_provider, cover_choice_json, cover_path, created_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 30, 'upload', ?, ?, ?, ?)`,
    renderId, contentId, newId('ver'), status, dir, videoPath, 'sha256fake', coverChoiceJson, coverPath, nowIso(), nowIso(),
  );
  return renderId;
}

function makePrevRender(db, contentId, baseDir) {
  const dir = path.join(baseDir, 'prev');
  const renderId = insertRender(db, contentId, { dir });
  // Create a valid cover in a RUN_NAME-compliant directory
  const runName = '20261025T120000Z';
  const coversDir = path.join(dir, 'covers', runName);
  fs.mkdirSync(coversDir, { recursive: true });
  const coverFile = path.join(coversDir, 'cover-1A-pro.png');
  fs.writeFileSync(coverFile, 'PNG');
  const choice = { run: runName, id: '1A', look: 'pro', t: null };
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', JSON.stringify(choice), renderId);
  return { renderId, coversDir, coverFile, choice };
}

// ── test 1: carried run name matches RUN_NAME ──────────────────────────────

test('carryOverCover: carried run name matches RUN_NAME', async () => {
  const db = freshDb();
  const contentId = newId('cnt');
  const baseDir = path.join(paths.media, contentId);

  const { renderId: prevId } = makePrevRender(db, contentId, baseDir);
  void prevId;

  const newDir = path.join(baseDir, 'new');
  const newRenderId = insertRender(db, contentId, { dir: newDir });

  const noop = async () => null; // pretend ffmpeg returns null (no frame-match attempt)
  const result = await carryOverCover(db, contentId, newRenderId, { ffmpegFn: noop });

  assert.equal(result.carried, true, 'should carry over the cover');

  const updated = db.get('SELECT cover_choice_json FROM renders WHERE id = ?', newRenderId);
  const choice = JSON.parse(updated.cover_choice_json);
  assert.ok(RUN_NAME.test(choice.run), `carried run name "${choice.run}" must match RUN_NAME`);
});

// ── test 2: extraction failure → no carry ─────────────────────────────────

test('carryOverCover: frame extraction failure → no carry (fail closed)', async () => {
  const db = freshDb();
  const contentId = newId('cnt');
  const baseDir = path.join(paths.media, contentId);

  // prev render with a frame-based choice (t is set)
  const dir = path.join(baseDir, 'prev2');
  const renderId = insertRender(db, contentId, { dir });
  const runName = '20261025T120000Z';
  const coversDir = path.join(dir, 'covers', runName);
  fs.mkdirSync(coversDir, { recursive: true });
  const coverFile = path.join(coversDir, 'cover-1A-pro.png');
  fs.writeFileSync(coverFile, 'PNG');
  const choice = { run: runName, id: '1A', look: 'pro', t: 2.5 }; // frame-based
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', JSON.stringify(choice), renderId);

  const newDir = path.join(baseDir, 'new2');
  const newRenderId = insertRender(db, contentId, { dir: newDir });

  // ffmpegFn throws → extraction fails
  const failingFfmpeg = async () => { throw new Error('ffmpeg not found'); };
  const result = await carryOverCover(db, contentId, newRenderId, { ffmpegFn: failingFfmpeg });

  assert.equal(result.carried, false, 'extraction failure must mean no carry (fail closed)');
});

// ── test 3: manual pick not overwritten (conditional update) ───────────────

test('carryOverCover: does not overwrite a cover pick made during FFmpeg window', async () => {
  const db = freshDb();
  const contentId = newId('cnt');
  const baseDir = path.join(paths.media, contentId);

  const { } = makePrevRender(db, contentId, baseDir);

  const newDir = path.join(baseDir, 'new3');
  const newRenderId = insertRender(db, contentId, { dir: newDir });

  // Simulate a manual pick set before carryOverCover runs
  const manualChoice = JSON.stringify({ run: '20261025T130000Z', id: '2B', look: 'pro' });
  const manualCoverDir = path.join(newDir, 'covers', '20261025T130000Z');
  fs.mkdirSync(manualCoverDir, { recursive: true });
  fs.writeFileSync(path.join(manualCoverDir, 'cover-2B-pro.png'), 'PNG');
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', manualChoice, newRenderId);

  const noop = async () => null;
  const result = await carryOverCover(db, contentId, newRenderId, { ffmpegFn: noop });

  // carryOverCover should detect the existing choice and bail
  assert.equal(result.carried, false, 'must not overwrite an existing cover choice');

  const updated = db.get('SELECT cover_choice_json FROM renders WHERE id = ?', newRenderId);
  assert.deepEqual(JSON.parse(updated.cover_choice_json), JSON.parse(manualChoice));
});

// ── test 4: dHash threshold — frames that differ too much → noMatch ────────

test('carryOverCover: frames differ beyond threshold → noMatch', async () => {
  const db = freshDb();
  const contentId = newId('cnt');
  const baseDir = path.join(paths.media, contentId);

  const dir = path.join(baseDir, 'prev4');
  const renderId = insertRender(db, contentId, { dir });
  const runName = '20261025T120000Z';
  const coversDir = path.join(dir, 'covers', runName);
  fs.mkdirSync(coversDir, { recursive: true });
  fs.writeFileSync(path.join(coversDir, 'cover-1A-pro.png'), 'PNG');
  db.run('UPDATE renders SET cover_choice_json = ? WHERE id = ?', JSON.stringify({ run: runName, id: '1A', look: 'pro', t: 1.0 }), renderId);

  const newDir = path.join(baseDir, 'new4');
  const newRenderId = insertRender(db, contentId, { dir: newDir });

  // Inject an ffmpegFn that writes maximally different frames to os.tmpdir().
  // old = all zeros (dark), new = all 255 (bright) → Hamming distance = 56 > threshold 20.
  // dHash compares each pixel to the next within a row: all-same images (all 0, all 255)
  // give the same hash. Use alternating patterns so bits differ maximally.
  // old: [255,0,255,0,255,0,255,0] × 8 → 4 T bits per row (cols 0,2,4,6)
  // new: [0,255,0,255,0,255,0,255] × 8 → 3 T bits per row (cols 1,3,5) — XOR gives 56 diffs > threshold 20
  const oldRow = Buffer.from([255, 0, 255, 0, 255, 0, 255, 0]);
  const newRow = Buffer.from([0, 255, 0, 255, 0, 255, 0, 255]);
  const oldPixels = Buffer.concat(Array(8).fill(oldRow));
  const newPixels = Buffer.concat(Array(8).fill(newRow));
  let callCount = 0;
  const differentFramesFfmpeg = async (args) => {
    const outFile = args[args.length - 1];
    const pixels = callCount === 0 ? oldPixels : newPixels;
    callCount += 1;
    fs.writeFileSync(outFile, pixels);
  };

  const result = await carryOverCover(db, contentId, newRenderId, { ffmpegFn: differentFramesFfmpeg });

  assert.equal(result.carried, false, 'frames differ too much → no carry');
  assert.equal(result.noMatch, true, 'noMatch must be set');
});
