// Fix 2: real render integration test — face-first video with an approved move timeline.
// Renders a synthetic presenter clip, inserts the fixture count-up move, and checks:
// - The move zone (top, y~80) has the move's blue pixels at the move's midpoint.
// - Without a timeline the same zone is background-coloured (no blue).
// - With a timeline the render fingerprint differs from the no-timeline render.
// Skipped when FFmpeg is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { renderContent } from '../src/media/render.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { nowIso, sha256File, newId } from '../src/core/util.js';
import { registry } from '../src/moves/registry.js';
import { move as fixtureMod } from './fixtures/moves/count-up-fixture.js';

registry.register(fixtureMod);

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';

/** Extract mean RGB of a 16×16 crop at (x,y) from a video frame at time t. */
async function meanRgbAt(file, t, x, y) {
  const out = path.join(paths.tmp, `px-mv-${Date.now()}.rgb`);
  fs.mkdirSync(paths.tmp, { recursive: true });
  await ffmpeg(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1',
    '-vf', `crop=16:16:${x}:${y},format=rgb24`, '-f', 'rawvideo', '-y', out]);
  const buf = fs.readFileSync(out);
  fs.rmSync(out, { force: true });
  const n = buf.length / 3;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < n; i++) { r += buf[i * 3]; g += buf[i * 3 + 1]; b += buf[i * 3 + 2]; }
  return { r: r / n, g: g / n, b: b / n };
}

/** Make a synthetic presenter clip: a flat-coloured 720×1280 at 30fps for `dur` seconds. */
async function makeSyntheticClip(dir, name, dur = 3, color = '0x445566') {
  const clip = path.join(dir, name);
  await ffmpeg([
    '-f', 'lavfi', '-i', `color=c=${color}:s=720x1280:r=30:d=${dur}`,
    '-f', 'lavfi', '-i', `sine=frequency=220:duration=${dur}`,
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip,
  ]);
  return clip;
}

test('face render with approved move timeline: move zone has move pixels; without timeline it does not', {
  skip: noFfmpeg,
  timeout: 300_000,
}, async (t) => {
  // ── DB + settings ───────────────────────────────────────────────────────
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'upload' } },
    hardware: { x264Preset: 'ultrafast' },
    review: { humanOnly: true },
  });

  // ── synthetic presenter clip ─────────────────────────────────────────────
  const uploadsDir = paths.uploads;
  fs.mkdirSync(uploadsDir, { recursive: true });
  const clip = await makeSyntheticClip(uploadsDir, 'moves-test-clip.mp4', 3);

  // ── content item + presenter asset ──────────────────────────────────────
  const item = createContentItem(db, { title: 'Moves integration test', series: 'ai-in-30', pillar: 'tutorial' });
  const assetId = 'ast_moves_test';
  db.run(
    `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    assetId, 'presenter_video', clip, 'moves-test.mp4',
    await sha256File(clip), 'user_upload', 'owned', 1, 1, item.id, nowIso(),
  );

  // ── package: face-first layout ───────────────────────────────────────────
  const idea = getIdea('counter-arguments');
  let pkg = packageFromIdea(idea, settings);
  pkg = applyPresenter(pkg, { mode: 'camera', assetId, layout: 'face', background: 'original' });
  addVersion(db, item.id, pkg, { createdBy: 'test' });

  // ── render WITHOUT moves (baseline) ─────────────────────────────────────
  const baseline = await renderContent({ db, secrets: null, settings, contentId: item.id });
  const baseRender = db.get('SELECT * FROM renders WHERE id = ?', baseline.renderId);
  assert.ok(fs.existsSync(baseRender.video_path), 'baseline render must produce a video');

  // ── add approved move timeline with fixture move ─────────────────────────
  const currentVersion = db.get('SELECT id FROM content_versions WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  const movesJson = JSON.stringify([{
    uid: 'test-move-1',
    move: 'count-up-fixture',
    moveVersion: 1,
    params: { from: 0, to: 100, label: '' },
    place: { zone: 'top', layer: 'above' },
    start: 1.0,
    end: 2.5,
  }]);
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, currentVersion.id, 'approved', 'baseline', movesJson, '{}', nowIso(), nowIso(),
  );

  // ── render WITH moves (force re-render since fingerprint changed) ────────
  const withMoves = await renderContent({ db, secrets: null, settings, contentId: item.id, force: true });
  const movesRender = db.get('SELECT * FROM renders WHERE id = ?', withMoves.renderId);
  assert.ok(fs.existsSync(movesRender.video_path), 'moves render must produce a video');
  assert.notEqual(movesRender.video_path, baseRender.video_path, 'must produce a different video file');

  // ── pixel check at move midpoint (t = 1.75s) ────────────────────────────
  // fixture move: blue rect fill="#1C36D6" (R=28, G=54, B=214)
  // zone 'top' is at y=80; check at centre of the move's expected position
  const moveT = 1.75;
  // Sample at x=390 y=180 (centre of the top zone in 1080×1920 with zone w=1000, x=40, centred)
  // After layout: x = 40 + (1000-300)/2 = 390, y = 80 + (320-120)/2 = 180
  const sampleX = 390;
  const sampleY = 180;

  const baseRgb = await meanRgbAt(baseRender.video_path, moveT, sampleX, sampleY);
  const movesRgb = await meanRgbAt(movesRender.video_path, moveT, sampleX, sampleY);

  // Fixture move renders a blue rectangle (#1C36D6 = R:28, G:54, B:214 in full range;
  // after BT.709 limited-range conversion the blue channel will still be noticeably elevated)
  // The baseline should have the presenter's grey-blue synthetic clip at that position.
  // We check that:
  // 1. The moves render has a higher blue channel at the move zone than the baseline
  // 2. The face region (centre of frame, y=640-960) is not significantly changed
  assert.ok(
    movesRgb.b > baseRgb.b + 10,
    `Move zone must be bluer in the moves render: baseline B=${baseRgb.b.toFixed(1)}, moves B=${movesRgb.b.toFixed(1)}`,
  );

  // Face region check: y=640 (centre of 1080px frame in face-first layout)
  // The synthetic clip has a uniform color; both renders should be very similar there
  const faceCX = 540, faceCY = 640;
  const baseRgbFace = await meanRgbAt(baseRender.video_path, moveT, faceCX, faceCY);
  const movesRgbFace = await meanRgbAt(movesRender.video_path, moveT, faceCX, faceCY);
  const diff = Math.abs(movesRgbFace.r - baseRgbFace.r) + Math.abs(movesRgbFace.g - baseRgbFace.g) + Math.abs(movesRgbFace.b - baseRgbFace.b);
  assert.ok(diff < 30, `Face region must be nearly unchanged: sum-diff=${diff.toFixed(1)}`);
});

test('fingerprint changes when an approved timeline is added (render reuse is invalidated)', {
  skip: noFfmpeg,
  timeout: 300_000,
}, async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, {
    production: { motion: 'none', sfx: { enabled: false }, voice: { provider: 'upload' } },
    hardware: { x264Preset: 'ultrafast' },
    review: { humanOnly: true },
  });

  const uploadsDir = paths.uploads;
  fs.mkdirSync(uploadsDir, { recursive: true });
  const clip = await makeSyntheticClip(uploadsDir, 'fp-test-clip.mp4', 3);

  const item = createContentItem(db, { title: 'Fingerprint test', series: 'ai-in-30', pillar: 'tutorial' });
  const assetId = 'ast_fp_test';
  db.run(
    `INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    assetId, 'presenter_video', clip, 'fp-test.mp4',
    await sha256File(clip), 'user_upload', 'owned', 1, 1, item.id, nowIso(),
  );

  const idea = getIdea('counter-arguments');
  let pkg = packageFromIdea(idea, settings);
  pkg = applyPresenter(pkg, { mode: 'camera', assetId, layout: 'face', background: 'original' });
  addVersion(db, item.id, pkg, { createdBy: 'test' });

  // First render: no moves
  const r1 = await renderContent({ db, secrets: null, settings, contentId: item.id });
  const render1 = db.get('SELECT fingerprint FROM renders WHERE id = ?', r1.renderId);

  // Add approved timeline
  const ver = db.get('SELECT id FROM content_versions WHERE content_id = ? ORDER BY created_at DESC LIMIT 1', item.id);
  db.run(
    `INSERT INTO move_timelines (id,content_id,version_id,status,director,moves_json,checks_json,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    newId('mt'), item.id, ver.id, 'approved', 'baseline',
    JSON.stringify([{ uid: 'fp-move-1', move: 'count-up-fixture', moveVersion: 1, params: { from: 0, to: 100, label: '' }, place: { zone: 'top' }, start: 1.0, end: 2.0 }]),
    '{}', nowIso(), nowIso(),
  );

  // Second render: with moves — must NOT reuse (different fingerprint)
  const r2 = await renderContent({ db, secrets: null, settings, contentId: item.id, force: true });
  const render2 = db.get('SELECT fingerprint FROM renders WHERE id = ?', r2.renderId);
  assert.notEqual(render1.fingerprint, render2.fingerprint, 'fingerprint must differ after adding a move timeline');
  assert.equal(r2.reused, false, 'must not reuse the old render when timeline was added');
});
