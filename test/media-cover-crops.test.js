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
import { EYES_OPEN_MIN, NUMBER_MIN_SIZE, eyesCheck, numberCheck } from '../src/media/cover-checks.js';
import { PHONE_MIN_PX } from '../src/imageposts/phone-floor.js';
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

const SAME_SIZE = { kind: 'same_size', sentence: 'This video is already cover size, so there is one crop, not three.' };

test('H1: a frame that is already cover size gives ONE crop (medium) and says why, not three look-alikes', () => {
  const native = coverCrops({ width: 1080, height: 1920, face: { cx: 540, cy: 760, h: 420 } });
  assert.deepEqual(native.map((c) => c.name), ['medium']);
  assert.ok(native[0].issues.some((i) => i.kind === 'same_size' && i.sentence === SAME_SIZE.sentence), JSON.stringify(native[0].issues));
  assert.ok(native[0].place.scale <= 1.02);
});

test('H1: a 4K frame (bigger than the cover) gives three crops whose SCALES differ, with no same-size issue', () => {
  const crops = coverCrops({ width: 3840, height: 2160, face: { cx: 1920, cy: 900, h: 600 } });
  assert.deepEqual(crops.map((c) => c.name), ['close', 'medium', 'wide']);
  assert.equal(new Set(crops.map((c) => c.place.scale)).size, 3, crops.map((c) => c.place.scale).join(' '));
  assert.ok(crops.every((c) => !c.issues.some((i) => i.kind === 'same_size')));
});

test('eyes that cannot fit under the cover line are said, not hidden', () => {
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

test('H2/M3: the number check is about the figure only; the same figure in other words is fine', () => {
  const state = (line, claim) => numberCheck({ line, claim }).state;
  assert.equal(state('₹500 *bachao*', 'You can save ₹500 every month.'), 'ok', 'the reviewer\'s case: same price, other words');
  assert.equal(state('50% *OFF*?', 'This is 50% off only for students.'), 'ok', 'the reviewer\'s case: same percent, other words');
  assert.equal(state('12 *galtiyan*', 'People make 12 mistakes with tokens every day.'), 'ok', 'same figure, other language and words');
  assert.equal(state('5 *free* tools', 'There are 5 free tools.'), 'ok');
});

test('H2/M3: a figure with another value or size is refused, in the plain words', () => {
  const said = (line, claim) => numberCheck({ line, claim });
  const million = said('12 *users*', 'Over 12 million users signed up.');
  assert.deepEqual([million.state, million.text], ['refused', 'Number checked: the cover says 12, the video says 12 million. Change the cover line.'], '12 is not 12 million');
  const free = said('3 *FREE* tools', 'There are 5 free tools.');
  assert.deepEqual([free.state, free.text], ['refused', 'Number checked: the cover says 3, the video says 5. Change the cover line.']);
  assert.equal(said('₹500 *bachao*', 'You can save ₹900 every month.').state, 'refused');
  assert.equal(said('50% *OFF*', 'You get 30% off today.').state, 'refused');
});

test('M4: the size floor is PHONE_MIN_PX x 9 (a cover is a profile-grid tile: 120 px of a 360 px phone, 1/9 of 1080); 88 px fails, 100 px passes', () => {
  assert.equal(NUMBER_MIN_SIZE, PHONE_MIN_PX * 9);
  assert.equal(NUMBER_MIN_SIZE, 90);
  const eleven = '12 galtiyan jo har roz sab log karte hain aur seekhte'; // drawn at 100 px
  assert.equal(numberCheck({ line: eleven, claim: eleven }).state, 'ok', '100 px passes');
  assert.equal(numberCheck({ line: `${eleven} nahi`, claim: eleven }).state, 'too_small', '88 px fails');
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
function spyRunners({ frames = 1, cutouts = false, native = false } = {}) {
  const calls = { picker: 0, refiner: 0, matte: 0, exec: 0 };
  const [w, h, face] = cutouts || native ? [1080, 1920, { cx: 540, cy: cutouts ? 600 : 760, h: 420 }] : [1440, 2560, { cx: 720, cy: 1200, h: 620 }];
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

test('H1: crops on a take that is already cover size: one candidate (1A, medium) that carries the plain sentence as an issue string', async () => {
  const manifest = await makeCovers({ take: take(), dir: fs.mkdtempSync(path.join(paths.media, 'covers-')), request: CROPS, run: spyRunners({ native: true }) });
  assert.deepEqual(manifest.candidates.map((c) => [c.id, c.crop]), [['1A', 'medium']]);
  assert.ok(manifest.candidates[0].issues.includes(SAME_SIZE.sentence), JSON.stringify(manifest.candidates[0].issues));
  assert.ok(manifest.candidates[0].issues.every((i) => typeof i === 'string'), 'the screens read issues as plain strings');
});

test('L7: with crops the badge and the prop are not drawn, so covers.json does not record them', async () => {
  const manifest = await makeCovers({ take: take(), dir: fs.mkdtempSync(path.join(paths.media, 'covers-')), request: { ...CROPS, badge: '3 FIX', prop: 'lock' }, run: spyRunners() });
  assert.deepEqual([manifest.badge, manifest.prop], ['', '']);
  const off = await makeCovers({ take: take(), dir: fs.mkdtempSync(path.join(paths.media, 'covers-')), request: { line: 'AI ka *FAKE* source?', badge: '3 FIX', prop: 'lock' }, run: spyRunners({ cutouts: true }) });
  assert.deepEqual([off.badge, off.prop], ['3 FIX', 'lock'], 'guard: crops off keeps both');
});

test('M6: a redraw of a crops run stays in crops mode without the caller sending crops again', async () => {
  const root = fs.mkdtempSync(path.join(paths.media, 'render-'));
  const first = path.join(root, 'covers', '20261220T030000Z');
  fs.mkdirSync(first, { recursive: true });
  await makeCovers({ take: take(), dir: first, request: CROPS, run: spyRunners() });
  const second = path.join(root, 'covers', '20261220T040000Z');
  fs.mkdirSync(second, { recursive: true });
  const manifest = await redrawCovers({ fromRun: '20261220T030000Z', dir: second, request: coverRequest({ line: '12 *galtiyan* se bacho' }) });
  assert.deepEqual(manifest.candidates.map((c) => c.crop), ['close', 'medium', 'wide']);
  assert.equal(manifest.crops, true);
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

test('lead ruling: an answer line with no figure in it cannot prove the cover wrong, so the number is not checked', () => {
  const out = numberCheck({ line: '12 *galtiyan* jo sab karte hain', claim: 'Ye galtiyan sab karte hain, aur inka hal simple hai.' });
  assert.equal(out.state, 'not_checked');
  assert.equal(out.text, 'Number not checked yet. You decide.');
});
