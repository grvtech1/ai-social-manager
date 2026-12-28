// His look (editor plan Phase 3, decision 1): review 104's light polish by ffmpeg alone. One luma curve per clip lifts
// the face and eases a bright wall (fitted on 104: face 111 -> 124, wall 179 -> 173), never generating anything.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { curveAt, lookFilter, lookOf, lookPoints, measureLook } from '../src/media/look.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { freshDb, settingsFor } from './helpers.js';

const studio = (y) => (y - 16) / 219;
const levels = (x) => 16 + 219 * x;

test('the curve lifts the face and eases a bright wall, as on review 104; blacks stay, whites keep a little shape', () => {
  const points = lookPoints({ face: 110.9, background: 179.1 });
  assert.equal(points.length, 4);
  // The curve passes through its face point (111 -> 132); applied to every pixel of 104's face, whose tones spread
  // round that mean, the face's mean lands near 124 (the approved value: AI-PopUp-work/rechecks/look/module-check.mjs).
  assert.ok(Math.abs(levels(curveAt(points, studio(110.9))) - 132) < 0.5, 'the curve through its face point');
  assert.ok(levels(curveAt(points, studio(179.1))) < 179.1, 'the wall is eased');
  assert.equal(levels(curveAt(points, 0)), 16);
  assert.ok(levels(curveAt(points, 1)) > 230 && levels(curveAt(points, 1)) < 235);
});

test('the curve never turns back (any face and background), and a bright face or a dark wall is left as it is', () => {
  for (let face = 30; face < 150; face += 7) {
    for (let background = 16; background <= 235; background += 9) {
      const points = lookPoints({ face, background });
      let prev = -1;
      for (let i = 0; i <= 219; i += 1) {
        const v = curveAt(points, i / 219);
        assert.ok(v >= prev - 1e-9 && v >= 0 && v <= 1, `face ${face} background ${background} at ${i}`);
        prev = v;
      }
    }
  }
  assert.equal(lookPoints({ face: 160, background: 200 }), null, 'a face already bright gets no curve');
  assert.equal(lookPoints({ face: 110, background: 60 }).length, 3, 'a darker background is not eased');
  assert.equal(lookPoints({ face: Number.NaN }), null);
});

test('the filter: denoise, luma-only sharpening, the curve (which clips to studio range), warmth, vibrance', () => {
  const full = lookFilter({ face: 110.9, background: 179.1 });
  assert.match(full, /^hqdn3d=[^,]+,unsharp=5:5:0\.5:5:5:0,lutyuv=y='16\+219\*clip\(.+',colorbalance=rm=0\.02:bm=-0\.02,vibrance=intensity=0\.08$/);
  assert.match(lookFilter({ face: 160 }), /unsharp=[^,]+,lutyuv=y='clip\(val,16,235\)',/, 'no curve: the sharpened edges are still clipped');
});

test('only a camera clip in his own room takes the look, and only when the video chose it (older videos stay as rendered)', () => {
  const pkg = (presenter) => ({ presenter });
  assert.equal(lookOf(pkg({ mode: 'camera', look: 'polish' })), 'polish');
  assert.equal(lookOf(pkg({ mode: 'camera' })), 'original', 'a package from before the look keeps its picture');
  assert.equal(lookOf(pkg({ mode: 'camera', look: 'polish', background: 'studio' })), 'original', 'the studio has its own grade');
  assert.equal(lookOf(pkg({ mode: 'photo', look: 'polish' })), 'original');
  assert.equal(lookOf(pkg({ mode: 'avatar', look: 'polish' })), 'original');
});

test('measureLook reads the face box and the band above the head; the look keeps studio range', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-test-look-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A light wall with a darker face where the clip has its face (0.56 of its height).
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xbebebe:s=1080x1920:d=3:r=30', '-vf', 'drawbox=x=440:y=1000:w=200:h=150:color=0x6a6a6a:t=fill,format=yuv420p', '-c:v', 'libx264', '-crf', '10', 'clip.mp4'], { cwd: dir });
  const m = await measureLook({ file: path.join(dir, 'clip.mp4'), frameFilter: 'scale=out_range=tv', w: 1080, h: 1920, faceY: 0.56, duration: 3, cwd: dir });
  assert.ok(m.face > 90 && m.face < 115, `face ${m.face}`);
  assert.ok(m.background > 170 && m.background < 195, `background ${m.background}`);
  // Black and white in, studio-range black and white out: nothing is pushed out of range.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=0.1,format=yuv420p', '-f', 'lavfi', '-i', 'color=c=white:s=64x64:d=0.1,format=yuv420p', '-filter_complex', `[0][1]hstack,${lookFilter(m)},signalstats,metadata=print:file=stats.txt`, '-f', 'null', '-'], { cwd: dir });
  const stats = fs.readFileSync(path.join(dir, 'stats.txt'), 'utf8');
  assert.ok(Number(stats.match(/YMIN=(\d+)/)[1]) >= 16 && Number(stats.match(/YMAX=(\d+)/)[1]) <= 235, stats.slice(0, 300));
});

// ---- wired into the app ----
async function scriptPackage(settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const idea = getIdea('counter-arguments');
  return { idea, pkg: packageFromIdea(idea, settings) };
}

test('a camera presenter keeps its look, also through a try of the photo layout; a first camera clip takes Setup\'s default', async () => {
  const { applyPresenter } = await import('../src/content/presenter.js');
  const { newCameraLook } = await import('../src/content/presenter-actions.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const { pkg: base } = await scriptPackage(settings);
    const camera = { ...base, presenter: { mode: 'camera', assetId: 'a1', focusY: 0.4, look: 'polish' } };
    assert.equal(applyPresenter(camera, { mode: 'camera', assetId: 'a2' }).presenter.look, 'polish');
    const photo = applyPresenter(camera, { mode: 'photo', assetId: 'p1' });
    assert.equal(lookOf(photo), 'original', 'a photo is never polished');
    // He chose "as recorded", tried the photo layout, came back to his camera clip: still as recorded (review, 18 Oct).
    const asRecorded = applyPresenter({ ...camera, presenter: { ...camera.presenter, look: 'original' } }, { mode: 'photo', assetId: 'p1' });
    assert.equal(newCameraLook(settings, asRecorded, 'camera'), null);
    assert.equal(applyPresenter(asRecorded, { mode: 'camera', assetId: 'a3' }).presenter.look, 'original');
    assert.equal(settings.presenter.look, 'polish', 'his decision: new camera videos get the light polish');
    assert.equal(newCameraLook(settings, base, 'camera'), 'polish', 'a first camera clip');
    assert.equal(newCameraLook(settings, { ...base, presenter: { mode: 'camera', assetId: 'a1' } }, 'camera'), null, 'a camera video from before keeps its picture');
    assert.equal(newCameraLook(settings, base, 'avatar'), null);
  } finally {
    db.close();
  }
});

test('setLook: a new version with this video\'s look, recorded as his decision; studio, photo and unknown looks refused', async () => {
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { setLook } = await import('../src/content/presenter-actions.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const { idea, pkg } = await scriptPackage(settings);
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, { ...pkg, presenter: { mode: 'photo', assetId: null, focusY: 0.4 } }, { createdBy: 'template' });
    assert.throws(() => setLook(db, settings, item.id, 'polish'), /camera clip/);
    addVersion(db, item.id, { ...pkg, presenter: { mode: 'camera', assetId: null, focusY: 0.4, background: 'studio' } }, { createdBy: 'owner' });
    assert.throws(() => setLook(db, settings, item.id, 'polish'), /studio/);
    addVersion(db, item.id, { ...pkg, presenter: { mode: 'camera', assetId: null, focusY: 0.4 } }, { createdBy: 'owner' });
    const before = currentVersion(db, item.id).version_no;
    assert.equal(setLook(db, settings, item.id, 'polish').look, 'polish');
    const v = currentVersion(db, item.id);
    assert.equal(v.version_no, before + 1);
    assert.equal(v.package.presenter.look, 'polish');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE content_id = ? AND kind = 'look.presenter'", item.id).n, 1);
    assert.deepEqual(setLook(db, settings, item.id, 'polish'), { unchanged: true, look: 'polish' });
    assert.throws(() => setLook(db, settings, item.id, 'cinematic'), /polish|original/);
  } finally {
    db.close();
  }
});

test('the presenter encode applies the look: the face comes out brighter, the matte untouched', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 180_000 }, async (t) => {
  const { encodePresenter, presenterLook } = await import('../src/media/split.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-test-look-enc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = freshDb();
  t.after(() => db.close());
  const settings = settingsFor(db, {});
  // His face (darker box) at 0.56 of the clip's height, on a light wall; the clip is already 1080x1920, so it stays there.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xbebebe:s=1080x1920:d=2:r=30', '-vf', 'drawbox=x=440:y=1000:w=200:h=150:color=0x6a6a6a:t=fill,format=yuv420p', '-c:v', 'libx264', '-crf', '10', 'clip.mp4'], { cwd: dir });
  const sourceFile = path.join(dir, 'clip.mp4');
  const look = await presenterLook({ dir, sourceFile, faceY: 0.56, total: 2 });
  assert.match(look.filter, /lutyuv/, 'a dark face on a light wall gets the curve');
  const shot = { dir, settings, pkg: { presenter: { mode: 'camera', focusY: 0.5 } }, asset: { path: sourceFile }, sourceFile, total: 2, narrationWav: null, frame: { presH: 1920 }, faceAt: 0.56, faceY: 0.5 };
  await encodePresenter({ ...shot, out: 'plain.mp4' });
  await encodePresenter({ ...shot, out: 'polished.mp4', look: look.filter });
  const faceOf = async (file) => (await measureLook({ file: path.join(dir, file), frameFilter: 'null', w: 1080, h: 1920, faceY: 0.56, duration: 2, cwd: dir })).face;
  const [plain, polished] = [await faceOf('plain.mp4'), await faceOf('polished.mp4')];
  assert.ok(polished > plain + 5, `face ${plain} -> ${polished}`);
});

test('the look in the pushed-down frame, on the cover still, and never on a clip that could not be measured', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 240_000 }, async (t) => {
  const { encodePresenter, presenterLook, presenterStill } = await import('../src/media/split.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-test-look-more-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = freshDb();
  t.after(() => db.close());
  const settings = settingsFor(db, {});
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xbebebe:s=1080x1920:d=2:r=30', '-vf', 'drawbox=x=440:y=1000:w=200:h=150:color=0x6a6a6a:t=fill,format=yuv420p', '-c:v', 'libx264', '-crf', '10', 'clip.mp4'], { cwd: dir });
  const sourceFile = path.join(dir, 'clip.mp4');
  const look = await presenterLook({ dir, sourceFile, faceY: 0.56, total: 2 });
  const faceAt = async (file, faceY) => (await measureLook({ file: path.join(dir, file), frameFilter: 'null', w: 1080, h: 1920, faceY, duration: 2, cwd: dir })).face;
  // His picture is pushed down and his wall goes on above it: the long curve sits inside that graph.
  const shot = { dir, settings, pkg: { presenter: { mode: 'camera', focusY: 0.5 } }, asset: { path: sourceFile }, sourceFile, total: 2, narrationWav: null, frame: { presH: 1920 }, faceAt: 0.56, faceY: 0.5, stand: { cropY: 0, shift: 120, hairAt: 900, measured: true } };
  await encodePresenter({ ...shot, out: 'shift_plain.mp4' });
  await encodePresenter({ ...shot, out: 'shift_polished.mp4', look: look.filter });
  const moved = (1000 + 75 + 120) / 1920;
  assert.ok(await faceAt('shift_polished.mp4', moved) > await faceAt('shift_plain.mp4', moved) + 5, 'the pushed-down face is polished too');
  // The cover's still comes polished like the video (PLAYBOOK §19).
  const pkg = { presenter: { mode: 'camera' } };
  fs.mkdirSync(path.join(dir, 'a'));
  fs.mkdirSync(path.join(dir, 'b'));
  const plainStill = await presenterStill({ dir: path.join(dir, 'a'), pkg, asset: { path: sourceFile }, sourceFile });
  const polishedStill = await presenterStill({ dir: path.join(dir, 'b'), pkg, asset: { path: sourceFile }, sourceFile, look: look.filter });
  const stillFace = async (file) => (await measureLook({ file, frameFilter: 'scale=out_range=tv', w: 1080, h: 1920, faceY: 0.56, duration: 1, cwd: dir })).face;
  assert.ok(await stillFace(polishedStill.file) > await stillFace(plainStill.file) + 5, 'the cover face is polished');
  // A clip with no picture to measure: the look refuses, so the render keeps the clip as recorded.
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=d=1', 'sound.m4a'], { cwd: dir });
  await assert.rejects(presenterLook({ dir, sourceFile: path.join(dir, 'sound.m4a'), faceY: 0.5, total: 1 }));
});
