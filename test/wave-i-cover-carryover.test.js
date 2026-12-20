// Wave I item 2: cover choice carries forward to a new render.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { paths, ensureDataDirs } from '../src/config.js';
import { createContentItem } from '../src/content/store.js';
import { newId, nowIso } from '../src/core/util.js';
import { carryOverCover } from '../src/media/cover-carryover.js';

// Valid RUN_NAME-format timestamp: 20241025T120000Z
const FAKE_RUN = '20241025T120000Z';
// Valid COVER_ID: [1-4][A-D]
const FAKE_COVER_ID = '1A';

// Build minimal render rows without needing FFmpeg.
function fakeRender(db, contentId, { withChoice = false, choiceT = null, look = 'pro' } = {}) {
  ensureDataDirs();
  const renderId = newId('rnd');
  const dir = path.join(paths.media, contentId, renderId);
  const coversDir = path.join(dir, 'covers', FAKE_RUN);
  fs.mkdirSync(coversDir, { recursive: true });
  const coverPng = path.join(coversDir, `cover-${FAKE_COVER_ID}-${look}.png`);
  fs.writeFileSync(coverPng, Buffer.from('PNG\x00fake'));
  const videoPng = path.join(dir, 'cover.png');
  fs.writeFileSync(videoPng, Buffer.from('PNG\x00default'));
  const videoPath = path.join(dir, 'final.mp4');
  fs.writeFileSync(videoPath, Buffer.from('video'));

  const choice = withChoice
    ? JSON.stringify({ run: FAKE_RUN, id: FAKE_COVER_ID, look, take: 'take1', t: choiceT ?? null, line: 'Test line', avatar: false, chosenAt: nowIso() })
    : null;
  db.run(
    `INSERT INTO renders (id, content_id, version_id, status, dir, video_path, cover_path, cover_choice_json, tts_provider, created_at, finished_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?, 'upload', ?, ?)`,
    renderId, contentId, newId('ver'), dir, videoPath,
    withChoice ? coverPng : videoPng,
    choice,
    nowIso(), nowIso(),
  );
  return { renderId, dir, coverPng, videoPath };
}

test('carryOverCover: copies a designed cover (no t) from the previous render', async () => {
  const db = freshDb();
  ensureDataDirs();
  const item = createContentItem(db, { title: 'Cover test', series: 'x', pillar: 'tutorial' });

  const { renderId: prevId, coverPng } = fakeRender(db, item.id, { withChoice: true, choiceT: null });
  const { renderId: newId_ } = fakeRender(db, item.id, { withChoice: false });

  // Before carry-over the new render has no choice.
  assert.equal(db.get('SELECT cover_choice_json FROM renders WHERE id = ?', newId_).cover_choice_json, null);

  const result = await carryOverCover(db, item.id, newId_);

  // After carry-over it must have a cover choice and the carry-from field.
  const row = db.get('SELECT cover_choice_json, cover_carried_from, cover_path FROM renders WHERE id = ?', newId_);
  assert.ok(row.cover_choice_json, 'new render should have cover_choice_json after carry-over');
  assert.equal(row.cover_carried_from, prevId, 'cover_carried_from should point to the previous render');
  assert.ok(row.cover_path, 'cover_path should be set');
  assert.ok(result.carried, 'carryOverCover should report carried=true');
  assert.equal(result.fromRenderId, prevId);
});

test('carryOverCover: does nothing when the previous render has no choice', async () => {
  const db = freshDb();
  ensureDataDirs();
  const item = createContentItem(db, { title: 'Cover no-choice test', series: 'x', pillar: 'tutorial' });

  fakeRender(db, item.id, { withChoice: false });
  const { renderId: newId_ } = fakeRender(db, item.id, { withChoice: false });

  const result = await carryOverCover(db, item.id, newId_);
  assert.equal(result.carried, false);
  assert.equal(db.get('SELECT cover_carried_from FROM renders WHERE id = ?', newId_).cover_carried_from, null);
});

test('carryOverCover: does nothing when the item has only one render', async () => {
  const db = freshDb();
  ensureDataDirs();
  const item = createContentItem(db, { title: 'Solo render', series: 'x', pillar: 'tutorial' });

  const { renderId } = fakeRender(db, item.id, { withChoice: true });
  const result = await carryOverCover(db, item.id, renderId);
  assert.equal(result.carried, false, 'No previous render → nothing to carry from');
});

test('carryOverCover: does not overwrite an existing cover choice on the new render', async () => {
  const db = freshDb();
  ensureDataDirs();
  const item = createContentItem(db, { title: 'Already chosen', series: 'x', pillar: 'tutorial' });

  fakeRender(db, item.id, { withChoice: true });
  const { renderId: newId_ } = fakeRender(db, item.id, { withChoice: true });

  const originalChoice = db.get('SELECT cover_choice_json FROM renders WHERE id = ?', newId_).cover_choice_json;
  const result = await carryOverCover(db, item.id, newId_);
  assert.equal(result.carried, false, 'Should not overwrite an existing choice');
  assert.equal(
    db.get('SELECT cover_choice_json FROM renders WHERE id = ?', newId_).cover_choice_json,
    originalChoice,
    'Existing choice must not be changed',
  );
});

// P09 3c review L12: a chosen crop ("bold" look, with a frame time) carries over like any other cover.
test('carryOverCover: a chosen "bold" crop cover carries to the new render when its frame matches', async () => {
  const db = freshDb();
  ensureDataDirs();
  const item = createContentItem(db, { title: 'Crop carry', series: 'x', pillar: 'tutorial' });
  const { renderId: prevId } = fakeRender(db, item.id, { withChoice: true, choiceT: 4, look: 'bold' });
  const { renderId: newId_ } = fakeRender(db, item.id, { withChoice: false });
  const sameFrame = async (args) => { fs.writeFileSync(args.at(-1), Buffer.alloc(64, 7)); return { stdout: '' }; };
  const result = await carryOverCover(db, item.id, newId_, { ffmpegFn: sameFrame });
  assert.deepEqual([result.carried, result.fromRenderId, result.method], [true, prevId, 'frame']);
  const row = db.get('SELECT cover_choice_json, cover_carried_from, cover_path FROM renders WHERE id = ?', newId_);
  assert.equal(JSON.parse(row.cover_choice_json).look, 'bold');
  assert.equal(row.cover_carried_from, prevId);
  assert.match(path.basename(row.cover_path), /^cover-1A-bold\.png$/);
  assert.ok(fs.existsSync(row.cover_path));
});
