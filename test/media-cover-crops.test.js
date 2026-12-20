// P09 step 3c (D4): three intentional crops of one real frame (numbers only here, never a face image), the eyes check with an
// injected detector, the key-number check against the verified claim, and the crops path on kept frames (no Python, no cut-out).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { SAFE, thumbnailSvg } from '../src/media/thumbnail.js';
import { svgToPng } from '../src/media/slides.js';
import { KEY_BAND, coverCrops } from '../src/media/cover-crops.js';
import { EYES_OPEN_MIN, eyesCheck, numberCheck } from '../src/media/cover-checks.js';
import { COVER_LOOKS, coverRequest, listCoverRuns, makeCovers, redrawCovers } from '../src/media/covers.js';

fs.mkdirSync(paths.media, { recursive: true });
const png = (file, w = 1080, h = 1920) => fs.writeFileSync(file, svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#456"/></svg>`));
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

// A frame record as the picker keeps it: numbers only.
const FRAME = Object.freeze({ width: 2160, height: 3840, face: Object.freeze({ cx: 1080, cy: 1500, h: 700 }) });

test('three crops of one frame record are distinct, inside the frame, never upscaled past 1.02, eyes in the safe band and under no words', () => {
  const crops = coverCrops(FRAME);
  assert.deepEqual(crops.map((c) => c.name), ['close', 'medium', 'wide']);
  assert.equal(new Set(crops.map((c) => JSON.stringify(c.window))).size, 3, 'three different pictures');
  for (const c of crops) {
    assert.ok(c.window.x >= 0 && c.window.y >= 0 && c.window.x + c.window.w <= FRAME.width && c.window.y + c.window.h <= FRAME.height, `${c.name} inside the frame`);
    assert.ok(c.place.scale <= 1.02, `${c.name} scale ${c.place.scale}`);
    assert.ok(c.eyesY >= SAFE.top && c.eyesY <= SAFE.bottom, `${c.name} eyes at ${c.eyesY}`);
    assert.ok(c.eyesY - 30 > KEY_BAND.bottom, `${c.name} eyes under the key-number band`);
    assert.deepEqual(c.issues, []);
  }
  assert.ok(Object.isFrozen(crops) && Object.isFrozen(crops[0]), 'a new record, never changed in place');
  assert.deepEqual(FRAME.face, { cx: 1080, cy: 1500, h: 700 }, 'the frame record is not touched');
});

test('a native 1080x1920 frame: the crops still differ and never pass 1.02; eyes that cannot fit under the cover line are said, not hidden', () => {
  const native = coverCrops({ width: 1080, height: 1920, face: { cx: 540, cy: 760, h: 420 } });
  assert.equal(new Set(native.map((c) => JSON.stringify(c.window))).size, 3);
  for (const c of native) assert.ok(c.place.scale <= 1.02);
  const low = coverCrops({ width: 2160, height: 3840, face: { cx: 1080, cy: 3700, h: 700 } }); // no picture below him to move up
  assert.ok(low.every((c) => c.issues.some((i) => /eyes do not fit under the cover line/.test(i))), 'the picture cannot move up, so the eyes sit too low');
});

test('guard (green before and after): crops off, the bold, box and badge covers are exactly today\'s', () => {
  const dir = fs.mkdtempSync(path.join(paths.media, 'crops-guard-'));
  const file = path.join(dir, 'still.png');
  png(file, 1440, 2560);
  const still = { file, width: 1440, height: 2560, face: { cx: 720, cy: 1150, h: 620 } };
  const seen = ['bold', 'box', 'badge'].map((look) => {
    const { svg, issues } = thumbnailSvg({ still, line: 'AI ka *12* galtiyan?', look, badge: '3 FIX' });
    assert.deepEqual(issues, []);
    return sha(svg.replace(/href="data:[^"]*"/, 'href="IMG"'));
  });
  assert.deepEqual(seen, ['80f1cc89946bf0ac', '320a43dc5e5df311', 'f34416c7b099a0e8']);
});

// ---- eyes -----------------------------------------------------------------------------------------------------------------

const fakeEyes = (eyes_open, faces = 1) => async () => ({ faces, eyes_open, gaze: 0.01 });

test('eyes: the named fake detector, fixed numbers, no MediaPipe: 0.20 is closed, 0.30 and up is open', async () => {
  assert.equal(EYES_OPEN_MIN, 0.30);
  const closed = await eyesCheck('cover.png', { detector: fakeEyes(0.20) });
  assert.deepEqual([closed.state, closed.text], ['closed', 'Eyes checked: closed. You decide.']);
  const edge = await eyesCheck('cover.png', { detector: fakeEyes(0.30) });
  assert.deepEqual([edge.state, edge.text], ['open', 'Eyes checked: open.']);
  assert.equal((await eyesCheck('cover.png', { detector: fakeEyes(0.41) })).state, 'open');
});

test('eyes: no checker, a checker that fails, no face, or a broken answer is "not_checked", never a pass', async () => {
  const words = 'Eyes not checked yet. You decide.';
  const none = await eyesCheck('cover.png');
  assert.deepEqual([none.state, none.text], ['not_checked', words]);
  const broke = await eyesCheck('cover.png', { detector: async () => { throw new Error('Covers need Python with MediaPipe on this PC'); } });
  assert.deepEqual([broke.state, broke.text], ['not_checked', words]);
  assert.equal((await eyesCheck('cover.png', { detector: fakeEyes(null, 0) })).state, 'not_checked');
  assert.equal((await eyesCheck('cover.png', { detector: async () => ({ error: 'the eye check gave no result' }) })).state, 'not_checked');
  assert.equal((await eyesCheck('cover.png', { detector: async () => 'nonsense' })).state, 'not_checked');
});

// ---- key number -----------------------------------------------------------------------------------------------------------

test('number: the cover line must say the verified claim\'s figure', () => {
  const refused = numberCheck({ line: '20 *galtiyan* jo sab karte hain', claim: '12 galtiyan jo sab karte hain' });
  assert.deepEqual([refused.state, refused.text], ['refused', 'Number checked: the cover says 20, the video says 12. Change the cover line.']);
  const ok = numberCheck({ line: '12 *galtiyan* jo sab karte hain', claim: '12 galtiyan jo sab karte hain' });
  assert.deepEqual([ok.state, ok.text], ['ok', 'Number checked: 12 is readable.']);
  assert.equal(numberCheck({ line: 'ChatGPT *bhool* gaya?', claim: '12 galtiyan' }).state, 'none', 'no figure on the cover: nothing to check');
  const unverified = numberCheck({ line: '12 *galtiyan*', claim: null });
  assert.equal(unverified.state, 'not_checked', 'no verified claim: never a pass');
  assert.equal(unverified.text, 'Number not checked yet. You decide.');
});

test('number: under the size floor or clipped is an issue with the plain words', () => {
  const long = '12 galtiyan jo har roz sab log karte hain aur seekhte nahi';
  const small = numberCheck({ line: long, claim: long });
  assert.deepEqual([small.state, small.text], ['too_small', 'Number checked: 12 is too small to read. Make it bigger.']);
  const huge = '12 Supercalifragilistic Pneumonoultramicroscopic Floccinaucinihilipilification';
  const cut = numberCheck({ line: huge, claim: huge });
  assert.deepEqual([cut.state, cut.text], ['cut_off', 'Number checked: 12 is cut off. Make the line shorter.']);
  for (const line of ['12', '12 *galtiyan*', '12 *galtiyan* jo sab karte hain']) assert.equal(numberCheck({ line, claim: line.replace(/\*/g, '') }).state, 'ok', line);
});

// ---- the crops path (frames kept, no Python, no cut-out) -------------------------------------------------------------------

/** Runners that count every program call; the picker makes synthetic frames (flat colour, numbers for the face). `cutouts` = today's looks need them. */
function spyRunners({ frames = 1, cutouts = false } = {}) {
  const calls = { picker: 0, refiner: 0, matte: 0, exec: 0 };
  const [w, h, face] = cutouts ? [1080, 1920, { cx: 540, cy: 600, h: 420 }] : [1440, 2560, { cx: 720, cy: 1200, h: 620 }];
  return {
    calls,
    ffmpeg: 'ffmpeg', ffprobe: 'ffprobe',
    python: async ([script, ...args]) => {
      if (script.endsWith('thumb_frames.py')) {
        calls.picker += 1;
        const [dir] = args;
        const stills = Array.from({ length: frames }, (_, i) => {
          const file = path.join(dir, `frame_0${i + 1}.png`);
          png(file, w, h);
          return { file, take: 'take.mp4', t: 3 + i * 10, width: w, height: h, face };
        });
        return { stdout: `progress\n${JSON.stringify(stills)}` };
      }
      calls.refiner += 1;
      if (!cutouts) throw new Error('the cut-out refiner must not run for crops');
      const [frame, , out] = args;
      const name = path.basename(frame, '.png');
      for (const part of ['cutout', 'outline']) png(path.join(out, `${name}_${part}.png`));
      return { stdout: JSON.stringify({ cutout: path.join(out, `${name}_cutout.png`), outline: path.join(out, `${name}_outline.png`), edges: null, bbox: [290, 380, 790, 1919] }) };
    },
    matte: async () => {
      calls.matte += 1;
      if (!cutouts) throw new Error('the cut-out must not run for crops');
      return { stdout: '{"event":"done","frames":2}' };
    },
    exec: async (bin, args) => {
      calls.exec += 1;
      fs.writeFileSync(args.at(-1), 'x');
      return { stdout: '' };
    },
  };
}
const take = () => {
  const file = path.join(fs.mkdtempSync(path.join(paths.media, 'crops-take-')), 'take.mp4');
  fs.writeFileSync(file, 'fake take');
  return file;
};
const CROPS = { line: '12 *galtiyan* jo sab karte hain', crops: true };

test('request: crops are off unless asked; asked, there is one look and one frame', () => {
  assert.deepEqual(coverRequest({ line: 'ChatGPT *bhool* gaya?' }), { line: 'ChatGPT *bhool* gaya?', badge: '', prop: '', looks: COVER_LOOKS, frames: 3 });
  const on = coverRequest(CROPS);
  assert.equal(on.crops, true);
  assert.deepEqual([...on.looks], ['bold']);
  assert.equal(on.frames, 1);
  assert.equal(coverRequest({ ...CROPS, frames: 2 }).frames, 2);
});

test('crops on: letters A-C are the crops, one look, no cut-out, no refiner, the picture is never changed, no face is made', async () => {
  const dir = fs.mkdtempSync(path.join(paths.media, 'covers-'));
  const run = spyRunners();
  const manifest = await makeCovers({ take: take(), dir, request: CROPS, run });
  assert.deepEqual(manifest.candidates.map((c) => [c.id, c.look, c.crop, c.file]), [
    ['1A', 'bold', 'close', 'cover-1A-bold.png'], ['1B', 'bold', 'medium', 'cover-1B-bold.png'], ['1C', 'bold', 'wide', 'cover-1C-bold.png'],
  ]);
  assert.equal(manifest.crops, true);
  assert.deepEqual(run.calls, { picker: 1, refiner: 0, matte: 0, exec: 0 }, 'only the frame picker ran; nothing was cut out');
  for (const c of manifest.candidates) assert.ok(fs.statSync(path.join(dir, c.file)).size > 1000, c.file);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['cover-1A-bold.png', 'cover-1B-bold.png', 'cover-1C-bold.png', 'covers.json', 'frames']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'frames')), ['frame_01.png'], 'the take\'s own frame, nothing generated beside it');
  assert.equal(new Set(manifest.candidates.map((c) => sha(fs.readFileSync(path.join(dir, c.file)).toString('base64')))).size, 3, 'three different covers');
});

test('crops on kept frames (redraw): no runner is even passed in, and it draws the three crops from the first run frame', async () => {
  const root = fs.mkdtempSync(path.join(paths.media, 'render-'));
  const first = path.join(root, 'covers', '20261220T010000Z');
  fs.mkdirSync(first, { recursive: true });
  await makeCovers({ take: take(), dir: first, request: CROPS, run: spyRunners() });
  const second = path.join(root, 'covers', '20261220T020000Z');
  fs.mkdirSync(second, { recursive: true });
  const manifest = await redrawCovers({ fromRun: '20261220T010000Z', dir: second, request: { ...CROPS, line: '12 *galtiyan* se bacho' } });
  assert.deepEqual(manifest.candidates.map((c) => c.crop), ['close', 'medium', 'wide']);
  assert.equal(manifest.from, '20261220T010000Z');
  const listed = listCoverRuns(root).find((r) => r.run === '20261220T020000Z');
  assert.deepEqual(listed.candidates.map((c) => [c.id, c.look, c.crop]), [['1A', 'bold', 'close'], ['1B', 'bold', 'medium'], ['1C', 'bold', 'wide']], 'the list keeps the crop and the new look');
  assert.equal(listed.crops, true);
});

test('crops on: each cover carries its eyes and number checks; no checker or claim means "not_checked", never a pass', async () => {
  const none = await makeCovers({ take: take(), dir: fs.mkdtempSync(path.join(paths.media, 'covers-')), request: CROPS, run: spyRunners() });
  assert.deepEqual(none.candidates.map((c) => [c.checks.eyes.state, c.checks.number.state]), Array(3).fill(['not_checked', 'not_checked']));
  const seen = [];
  const checks = { detector: async (file) => { seen.push(path.basename(file)); return { faces: 1, eyes_open: 0.2 }; }, claim: '20 galtiyan jo sab karte hain' };
  const checked = await makeCovers({ take: take(), dir: fs.mkdtempSync(path.join(paths.media, 'covers-')), request: CROPS, run: spyRunners(), checks });
  assert.deepEqual(seen, ['cover-1A-bold.png', 'cover-1B-bold.png', 'cover-1C-bold.png']);
  for (const c of checked.candidates) {
    assert.equal(c.checks.eyes.text, 'Eyes checked: closed. You decide.');
    assert.equal(c.checks.number.text, 'Number checked: the cover says 12, the video says 20. Change the cover line.');
  }
});

test('guard (green before and after): crops off, the candidates carry no crop and no checks, and the manifest no crops key', async () => {
  const dir = fs.mkdtempSync(path.join(paths.media, 'covers-'));
  const manifest = await makeCovers({ take: take(), dir, request: { line: 'AI ka *FAKE* source?' }, run: spyRunners({ cutouts: true }) });
  assert.deepEqual(manifest.candidates.map((c) => c.id), ['1A', '1B', '1C']);
  assert.ok(manifest.candidates.every((c) => !('crop' in c) && !('checks' in c)));
  assert.ok(!('crops' in manifest));
});
