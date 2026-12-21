// Bug #11: An AI clip shown full screen on a face-layout point must use fitOverFill (the whole
// picture over a soft blurred fill) so its corner watermark and edge content stay visible.
// A cover crop destroys 420 px each side of a 960×960 LTX clip. The fix marks the overlay with
// { fit: true } in render.js and composeFace builds fitOverFill for it rather than the
// scale+crop chain.  Pages and motion-card overlays keep their cover crop (no watermark, they
// fill edge-to-edge by design).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { composeFace } from '../src/media/split.js';

/**
 * Build overlays whose files live in a fresh temp dir, call composeFace, and return the
 * face_filter.txt it writes before invoking ffmpeg.  The ffmpeg call itself will fail on the
 * empty stub files — that is expected and ignored; only the filter script matters here.
 *
 * @param {Array<{fileName:string, [overlay props]}>} specs  overlay descriptors; `fileName` names
 *   the stub file created inside the temp dir, the rest become the overlay object properties.
 */
async function filterScriptFor(specs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-fit-'));
  try {
    fs.writeFileSync(path.join(dir, 'presenter.mp4'), '');
    const overlays = specs.map(({ fileName, ...rest }) => {
      const file = path.join(dir, fileName);
      // Create the stub so composeFace's input list references something on disk.
      fs.writeFileSync(file, '');
      return { ...rest, file };
    });
    try {
      await composeFace({ dir, presenterFile: path.join(dir, 'presenter.mp4'), overlays, total: 0.5 });
    } catch {
      // ffmpeg will fail on empty files; face_filter.txt is already written synchronously before
      // the ffmpeg call, so the failure is expected and irrelevant for this check.
    }
    return fs.readFileSync(path.join(dir, 'face_filter.txt'), 'utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('composeFace: a fit:true video overlay uses fitOverFill — decrease-scale for the foreground, no direct cover-crop→setsar chain', async () => {
  const script = await filterScriptFor([
    { fileName: 'ai_clip.mp4', video: true, fit: true, x: 0, y: 0, start: 0, end: 0.5, fadeIn: false, slide: false },
  ]);

  // fitOverFill's foreground path scales with force_original_aspect_ratio=decrease so the whole
  // frame is visible (no edge pixels are discarded).
  assert.ok(
    script.includes('force_original_aspect_ratio=decrease'),
    'fit overlay: filter graph uses fitOverFill (decrease-scale for the foreground)',
  );

  // The cover-crop source chain is "[N:v]scale=...,crop=1080:1920,setsar=1,...".
  // "crop=1080:1920,setsar=1" (comma-setsar) uniquely identifies it.
  // fitOverFill's blur-fill uses "crop=1080:1920:(iw-...)..." (colon-offset), so the
  // comma-setsar string is absent when fitOverFill is used.
  assert.ok(
    !script.includes('crop=1080:1920,setsar=1'),
    'fit overlay: no direct cover-crop → setsar transition in the filter graph',
  );
});

// P07 S10: a saved 3D shot (exact: true) is held on its last frame when it is a frame short, never looped or slowed.
// The input options (-stream_loop) are not in face_filter.txt; the ffmpeg case in test/layout-slides.test.js covers them.
test('composeFace: an exact fit overlay holds its last frame (a tpad clone in its chain), after the picture is made', async () => {
  const script = await filterScriptFor([
    { fileName: 'shot.mp4', video: true, fit: true, exact: true, x: 0, y: 0, start: 1, end: 3, fadeIn: true, slide: true },
  ]);
  const hold = script.split(';').find((part) => part.includes('tpad=stop_mode=clone')); // composeFace joins its parts with ';'
  assert.ok(hold, 'the exact overlay has a tpad clone');
  assert.ok(hold.includes('tpad=stop_mode=clone:stop=1,'), 'a hold of one frame at most (the render only plays a master exactly when it is within a frame of its beat), never a long freeze');
  assert.ok(!hold.includes('stop_duration'), 'not a duration: the hold does not grow with the point');
  assert.ok(hold.indexOf('fps=30') < hold.indexOf('tpad='), 'the hold comes after the picture is made, so the held frames are not re-processed');
  assert.ok(hold.indexOf('tpad=') < hold.indexOf('trim=duration=2.000'), 'and before the trim that ends the overlay');
  assert.ok(!hold.includes('setpts=1'), 'no slow-down');
});

test('composeFace: an exact fit overlay differs from a plain one by the tpad hold alone (and exact: false is the plain chain)', async () => {
  const shot = { fileName: 'shot.mp4', video: true, fit: true, x: 0, y: 0, start: 1, end: 3, fadeIn: true, slide: true };
  const plain = await filterScriptFor([shot]);
  assert.equal(await filterScriptFor([{ ...shot, exact: false }]), plain, 'exact: false changes nothing');
  assert.equal((await filterScriptFor([{ ...shot, exact: true }])).replace('tpad=stop_mode=clone:stop=1,', ''), plain);
});

test('guard (green before and after): a plain fit overlay has no tpad', async () => {
  const script = await filterScriptFor([
    { fileName: 'ai_clip.mp4', video: true, fit: true, x: 0, y: 0, start: 1, end: 3, fadeIn: true, slide: true },
  ]);
  assert.ok(!script.includes('tpad'), 'an ordinary AI clip overlay is not held (it is looped by its input)');
});

test('guard (green before and after): a slowed (bounced) fit overlay keeps its slow-down and has no tpad', async () => {
  const script = await filterScriptFor([
    { fileName: 'bounced.mp4', video: true, fit: true, slow: 1.263, x: 0, y: 0, start: 0, end: 0.5, fadeIn: false, slide: false },
  ]);
  assert.ok(script.includes('setpts=1.263*PTS'), 'the bounce slow-down is still there');
  assert.ok(!script.includes('tpad'));
});

test('composeFace: a video overlay without fit keeps the cover-crop chain unchanged', async () => {
  const script = await filterScriptFor([
    { fileName: 'page_clip.mp4', video: true, x: 0, y: 0, start: 0, end: 0.5, fadeIn: false, slide: false },
  ]);

  // Page/motion-card overlays have no watermark and fill the frame by design: cover crop is correct.
  assert.ok(
    script.includes('crop=1080:1920,setsar=1'),
    'non-fit overlay: filter graph keeps the cover-crop → setsar chain',
  );
  assert.ok(
    !script.includes('force_original_aspect_ratio=decrease'),
    'non-fit overlay: no decrease-scale from fitOverFill',
  );
});
