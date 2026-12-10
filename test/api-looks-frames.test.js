// P1B B3: the picture shown for each script line (src/looks/frames.js). Real pictures only where the app really has them:
// a captured page, a card drawn from the line, a frame of his take. Everything else is a sample, marked real: false.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { freshDb } from './helpers.js';
import { lineFrames } from '../src/looks/frames.js';
import { nowIso } from '../src/core/util.js';

const DATA = path.resolve('C:/data-test-frames');

function asset(db, id, kind, file, meta = {}, createdAt = nowIso()) {
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
     VALUES (?, ?, ?, ?, 'aaaa', 'user_upload', 'owned', '["youtube"]', 1, 0, 1, ?, ?)`,
    id, kind, file, path.basename(file), createdAt, JSON.stringify(meta));
}
const take = (db, id, seconds, createdAt) => asset(db, id, 'take_video', path.join(DATA, 'uploads', `${id}.webm`), seconds === null ? {} : { takeLook: { seconds } }, createdAt);
const scene = (id, narration, broll) => ({ id, narration, role: 'point', ...(broll ? { broll } : {}) });
const frames = (db, scenes, looks, takePlan = null) => lineFrames({ db, dataDir: DATA, scenes, looks: new Map(Object.entries(looks)), takePlan });

test('screen with a captured page: the page picture by its /files url, never the disk path', () => {
  const db = freshDb();
  asset(db, 'ast_page1', 'page_still', path.join(DATA, 'uploads', 'pages', 'gemini tasks.png'));
  const out = frames(db, [scene('s1', 'Gemini app kholo, Tasks pe jao.', { kind: 'page', assetId: 'ast_page1', page: { marks: [] } })], { s1: 'screen' });
  assert.deepEqual(out.get('s1'), { kind: 'page', url: '/files/uploads/pages/gemini%20tasks.png', text: null, real: true });
  assert.ok(!JSON.stringify([...out.values()]).includes('C:'), 'no disk path');
});

test('screen whose page is missing, not a page still, or outside the data folder: a sample, not real', () => {
  const db = freshDb();
  asset(db, 'ast_other', 'screenshot', path.join(DATA, 'uploads', 'shot.png'));
  asset(db, 'ast_far', 'page_still', 'C:/elsewhere/page.png');
  const out = frames(db, [
    scene('s1', 'a', { kind: 'page', assetId: 'ast_gone', page: { marks: [] } }),
    scene('s2', 'b', { kind: 'page', assetId: 'ast_other', page: { marks: [] } }),
    scene('s3', 'c', { kind: 'page', assetId: 'ast_far', page: { marks: [] } }),
    scene('s4', 'd'),
  ], { s1: 'screen', s2: 'screen', s3: 'screen', s4: 'screen' });
  for (const id of ['s1', 's2', 's3', 's4']) assert.deepEqual(out.get(id), { kind: 'sample', url: '/v5/looks/scr.jpg', text: null, real: false }, id);
});

test('text: a card with the first text of the motion card, else the first 6 words of the line', () => {
  const db = freshDb();
  const out = frames(db, [
    scene('s1', 'Naya feature: Tasks. Kaam likho.', { kind: 'motion', motion: { type: 'big', kicker: 'New', value: 'Tasks' } }),
    scene('s2', 'India mein free hai, bina subscription ke bilkul.'),
  ], { s1: 'text', s2: 'text' });
  assert.deepEqual(out.get('s1'), { kind: 'card', url: null, text: 'New', real: true });
  assert.deepEqual(out.get('s2'), { kind: 'card', url: null, text: 'India mein free hai, bina subscription', real: true });
});

test('face: the frame of the line\'s own take, at the start the take plan gives', () => {
  const db = freshDb();
  take(db, 'ast_take1', 30);
  const takePlan = { points: [{ sceneId: 's1', takeId: 'ast_take1', start: 4.26, end: 7 }] };
  const out = frames(db, [scene('s1', 'Hello there')], { s1: 'face' }, takePlan);
  assert.deepEqual(out.get('s1'), { kind: 'take', url: '/api/takes/ast_take1/frame?t=4.3', text: null, real: true });
});

test('face: a start past the end of the take is held inside it; an unmeasured take is not used', () => {
  const db = freshDb();
  take(db, 'ast_short', 10);
  const takePlan = { points: [{ sceneId: 's1', takeId: 'ast_short', start: 50, end: 60 }] };
  assert.equal(frames(db, [scene('s1', 'a')], { s1: 'face' }, takePlan).get('s1').url, '/api/takes/ast_short/frame?t=9.9');
  // the plan's take is not measured and no other take is: a sample of his face
  const bare = freshDb();
  take(bare, 'ast_raw', null);
  const raw = { points: [{ sceneId: 's2', takeId: 'ast_raw', start: 2, end: 3 }] };
  assert.deepEqual(frames(bare, [scene('s2', 'b')], { s2: 'face' }, raw).get('s2'), { kind: 'sample', url: '/v5/looks/face.jpg', text: null, real: false });
});

test('face with no take in the plan: the newest measured take of his, at 1 second; unmeasured ones are skipped', () => {
  const db = freshDb();
  take(db, 'ast_old', 20, '2026-12-01T10:00:00.000Z');
  take(db, 'ast_new_raw', null, '2026-12-09T10:00:00.000Z');
  take(db, 'ast_new', 20, '2026-12-08T10:00:00.000Z');
  const out = frames(db, [scene('s1', 'a'), scene('s2', 'b')], { s1: 'face', s2: 'face' }, { points: [{ sceneId: 's2', takeId: null, start: 0, end: 1 }] });
  for (const id of ['s1', 's2']) assert.deepEqual(out.get(id), { kind: 'take', url: '/api/takes/ast_new/frame?t=1', text: null, real: true }, id);
});

test('face: a take shorter than 1 second is shown at its start', () => {
  const db = freshDb();
  take(db, 'ast_tiny', 0.8);
  const out = frames(db, [scene('s1', 'a')], { s1: 'face' });
  assert.equal(out.get('s1').url, '/api/takes/ast_tiny/frame?t=0');
});

test('3d, Paper drawing and AI clip are samples; no look is "none"; each sample names its own still', () => {
  const db = freshDb();
  const out = frames(db, [scene('s1', 'a'), scene('s2', 'b'), scene('s3', 'c'), scene('s4', 'd')], { s1: '3d', s2: 'riso', s3: 'clip', s4: null });
  assert.deepEqual(out.get('s1'), { kind: 'sample', url: '/v5/looks/d3a.jpg', text: null, real: false });
  assert.deepEqual(out.get('s2'), { kind: 'sample', url: '/v5/looks/riso.jpg', text: null, real: false });
  assert.deepEqual(out.get('s3'), { kind: 'sample', url: '/v5/looks/clip.jpg', text: null, real: false });
  assert.deepEqual(out.get('s4'), { kind: 'none', url: null, text: null, real: false });
});

test('the frames are frozen, and an unknown look key is a sample of nothing, not a crash', () => {
  const db = freshDb();
  const out = frames(db, [scene('s1', 'a')], { s1: 'bogus' });
  assert.ok(Object.isFrozen(out.get('s1')));
  assert.equal(out.get('s1').kind, 'none');
});
