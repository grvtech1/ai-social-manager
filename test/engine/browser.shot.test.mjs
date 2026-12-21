// browser.shot.test.mjs - P06 R7 (plan section 7), HEAVY + BROWSER: the lead runs it alone (one chrome, swiftshader, the render lock); nothing else starts a browser for a shot.
// Fixture: the app's real one-beat hero3d spec (fixtures/shot/app.spec.json + scenes/shot.js = a copy of templates/hero3d.js), made 9 s long so the render has two windows
// (0-8 s and 8-9 s) and the window join is covered. Pattern: browser.repair.test.mjs. Set SHOT_STILLS_DIR to keep the pictures.
//  1. the page boots clean (__error null, no PAGEERROR / HTTP 4xx), the beat is paper, and at start / mid / end the presenter, headline and strip regions carry no ink
//  2. control: with nothing hidden the presenter region DOES carry ink, so the ink measurement can see what it claims to be absent
//  3. stills differ over time (the camera moves)
//  4. seek-safety: the pixel md5 of a window of frames rendered forward equals the same frames rendered in reverse order with a jump to the end before each seek
//  5. render.mjs --gate on: exit 0, lint prints the shot profile, a 1080x1920 30 fps mp4 without audio, the shot gate prints its numbers (measured 21 Dec: they froze the numbers of bar-shot.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { withSession } from '../../src/reels/engine/lib/session.mjs';
import { SHOT_HIDE } from '../../src/reels/engine/lib/shot-profile.mjs';
import { probeVideo } from '../../src/reels/engine/lib/ff.mjs';
import { parseResult } from '../../src/reels/engine/lib/result.mjs';
import { HERE } from './helpers.mjs';
import { RUNNER } from './helpers/v13.mjs';
import { makeTmp } from './helpers/tmpdir.mjs';
import { frameRgb, mad, videoClock } from './helpers/range-fixture.mjs';
import { shotCopy } from './helpers/shot.mjs';

const FPS = 30, DUR = 9, W = 1080;
const MIN_LUMA = 110;                                                          // a cream paper frame is ~230; a dark frame is ~30
const INK_MAX = 0.001;                                                         // share of a region's pixels that differ from its own background by more than INK_DIFF
const INK_DIFF = 90;                                                           // summed over the 3 channels. Measured 21 Dec: the paper grid lines reach ~40-60 (2 % of a region at 40), hidden regions read <= 0.0001 at 90, the shown presenter reads 0.40
const REGIONS = { presenter: { x: 400, y: 1300, w: 680, h: 620 }, headline: { x: 56, y: 112, w: 968, h: 240 }, strip: { x: 56, y: 50, w: 968, h: 44 } };
const STILLS = [['start', 0], ['mid', Math.round((DUR * FPS) / 2)], ['end', DUR * FPS - 1]];
const WINDOW = [0, 1, 2, 15, 45, 72, 100, 150, 200, DUR * FPS - 1];

const S = shotCopy(test, (r) => ({ ...r, duration: DUR, beats: [{ ...r.beats[0], b: DUR }] }));
const dir = path.dirname(S.file);
fs.copyFileSync(path.join(HERE, 'fixtures', 'mouth.json'), path.join(dir, 'mouth.json'));   // inside the spec folder: the server refuses a mouth file outside it
const stillsDir = process.env.SHOT_STILLS_DIR ? path.resolve(process.env.SHOT_STILLS_DIR) : path.join(dir, 'stills');
fs.mkdirSync(stillsDir, { recursive: true });

const run = (hide, fn) => withSession(S, { gpu: 'swiftshader', hide, mouthFile: path.join(dir, 'mouth.json'), owner: 'reel engine runner (tests)' }, fn);
const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');
const meanLuma = (rgb) => { let s = 0, n = 0; for (let i = 0; i + 2 < rgb.length; i += 3 * 97) { s += 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2]; n++; } return s / n; };

/** share of the region's pixels that differ from the region's median colour by more than INK_DIFF (summed over the channels), from a full-frame rgb24 buffer */
function ink(rgb, { x, y, w, h }) {
  const at = (i, j) => (j * W + i) * 3;
  const med = [0, 1, 2].map((c) => { const v = []; for (let j = y; j < y + h; j += 7) for (let i = x; i < x + w; i += 7) v.push(rgb[at(i, j) + c]); return v.sort((p, q) => p - q)[v.length >> 1]; });
  let n = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) { const o = at(i, j); if (Math.abs(rgb[o] - med[0]) + Math.abs(rgb[o + 1] - med[1]) + Math.abs(rgb[o + 2] - med[2]) > INK_DIFF) n++; }
  return n / (w * h);
}
/** seek to frame f, write its png, return { file, md5 of the decoded pixels } */
async function grab(s, f, name) {
  await s.seek(f / FPS);
  const file = path.join(stillsDir, `shot-${name}.png`);
  fs.writeFileSync(file, await s.shot());
  return { file, md5: md5(frameRgb(file, 0)) };
}

test('the shot boots clean, the beat is paper, and the presenter, headline and strip regions carry no ink at start / mid / end; the stills differ', async () => {
  const got = {};
  await run(SHOT_HIDE, async (s) => {
    assert.equal(await s.page.evaluate('window.__error || null'), null, 'the page booted with an error');
    for (const [name, f] of STILLS) {
      got[name] = await grab(s, f, name);
      const r = await s.report();
      assert.deepEqual([r.id, r.theme], ['b1', 'paper'], name);
    }
    assert.deepEqual(s.logs.filter((l) => /PAGEERROR|HTTP 4/.test(l)), [], 'page errors or 404s');
  });
  for (const [name] of STILLS) {
    const rgb = frameRgb(got[name].file, 0);
    assert.ok(meanLuma(rgb) >= MIN_LUMA, `${name}: a dark frame (mean luma ${meanLuma(rgb).toFixed(0)} < ${MIN_LUMA})`);
    for (const [region, box] of Object.entries(REGIONS)) assert.ok(ink(rgb, box) <= INK_MAX, `${name}: the ${region} region carries ink (${ink(rgb, box).toFixed(4)} > ${INK_MAX})`);
  }
  assert.equal(new Set(STILLS.map(([name]) => got[name].md5)).size, STILLS.length, 'two stills are the same picture');
  const moved = mad(frameRgb(got.start.file, 0), frameRgb(got.mid.file, 0));
  assert.ok(moved > 0.3, `the camera barely moves between the start and the middle (mad ${moved.toFixed(3)})`);
});

test('control: with nothing hidden the presenter region carries ink (the measurement can see it)', async () => {
  let still;
  await run('', async (s) => { still = await grab(s, FPS, 'control'); });
  const share = ink(frameRgb(still.file, 0), REGIONS.presenter);
  assert.ok(share > 0.01, `no ink in the presenter region with the presenter shown (${share.toFixed(4)}): the ink test above proves nothing`);
});

test('seek-safety: the pixel md5 of a window of frames, rendered forward, equals the same frames rendered in reverse order with a jump to the end before each seek', async () => {
  const fwd = new Map(), rev = new Map();
  await run(SHOT_HIDE, async (s) => { for (const f of WINDOW) fwd.set(f, (await grab(s, f, `fwd-${f}`)).md5); });
  await run(SHOT_HIDE, async (s) => { for (const f of [...WINDOW].reverse()) { await s.seek((DUR * FPS - 1) / FPS); rev.set(f, (await grab(s, f, `rev-${f}`)).md5); } });
  for (const f of WINDOW) assert.equal(rev.get(f), fwd.get(f), `frame ${f}: reverse random-access differs from forward`);
  assert.ok(new Set(fwd.values()).size >= WINDOW.length - 1, 'the window must be a window of different pictures, or the equality proves nothing');
});

test('render.mjs --gate on renders the 9 s shot (two windows): exit 0, the shot profile in the lint, 1080x1920 30 fps without audio, the shot gate prints its numbers', { timeout: 900000 }, (t) => {
  const scratch = makeTmp(t, 'shot-render-'), out = path.join(scratch, 'shot.mp4');
  const r = spawnSync(process.execPath, [path.join(RUNNER, 'render.mjs'), S.file, '--out', out, '--gate', 'on', '--gpu', 'swiftshader', '--scratch', scratch, '--reel-id', 'shot'],
    { cwd: RUNNER, encoding: 'utf8', timeout: 840000 });
  assert.equal(r.status, 0, r.stderr + r.stdout.slice(-800));
  const R = parseResult(r.stdout);
  assert.deepEqual([R.ok, R.code, R.windows], [true, 'ok', { total: 2, cached: 0, rendered: 2 }]);
  assert.match(r.stdout, /profile: shot/); assert.match(r.stdout, /LINT OK/);
  const v = probeVideo(out);
  assert.deepEqual([v.w, v.h, v.fps, v.frames], [W, 1920, FPS, DUR * FPS]);
  assert.equal(videoClock(out).audioDur, null, 'a shot has no audio stream');
  const lines = r.stdout.split(/\r?\n/).filter((l) => /^gate w\d+/.test(l));
  assert.equal(lines.length, 2);
  for (const l of lines) { t.diagnostic(l); assert.match(l, /motion [\d.]+\/255 \(low 2s [\d.]+\), still [\d.]+s/); }   // the numbers behind bar-shot.mjs
  assert.equal((r.stdout.match(/GATE OK/g) || []).length, 2);
});
