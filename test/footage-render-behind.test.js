// The effects behind him through the real host and the real drawing: the frame the print stops on, his pixels as filmed,
// the frames round the effect as they were, and plain footage with one sentence when he cannot be cut out.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { renderFootageParts } from '../src/media/footage-render.js';
import { onSharpest, sharpness, shutEyes } from '../src/media/footage-still.js';
import { planFootage } from '../src/footage-fx/index.js';
import { depth } from '../src/footage-fx/core/outline.js';
import { anchor, clip, WORDS } from './footage-fx-helpers.js';
import { HIM, drawnHim } from './footage-fx-behind.js';
import { dir, ff, H, noBrowser, planes, ROOMY, W } from './footage-render-helpers.js';

const LENGTH = 60;
/** Drawn: stripes that are sharp in frame 22 and soft in every other one of the frames round it. */
const source = () => {
  const file = path.join(dir, 'behind.mp4');
  ff(['-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=30,format=yuv420p,geq=lum='if(eq(N,22),90+110*gt(mod(X+Y,12),5),90+55*(1+sin((X+Y)/6)))+mod(N,3)':cb=128:cr=128`,
    '-frames:v', String(LENGTH), '-c:v', 'libx264', '-preset', 'veryfast', '-qp', '0', '-pix_fmt', 'yuv420p', file]);
  return file;
};
const effect = (name, params = {}) => ({ id: 'fx1', effect: name, v: 1, anchor: anchor(3), params, by: 'owner' });
const partOf = (e) => planFootage({ clip: clip({ frames: LENGTH, cuts: [], cutOut: true, him: { boxes: HIM } }), words: WORDS, effects: [e] }).parts[0];
const HIS = drawnHim(depth, HIM, W, H);
const wall = new Uint8Array(W * H * 4).fill(130);
const himOf = (asked) => async ({ first, count }) => { asked.push([first, count]); return { at: (n) => (n >= first && n < first + count ? HIS : null), wall, width: W, height: H }; };
const quiet = { stopIfAsked: () => {}, log: () => {} };
/** Largest difference of brightness where `where` says. */
const worst = (a, b, where) => a.subarray(0, W * H).reduce((max, v, i) => (where(i) ? Math.max(max, Math.abs(v - b[i])) : max), 0);

test('sharpness: a crisp edge counts for more than a soft one', () => {
  const picture = (soft) => Uint8Array.from({ length: 40 * 40 * 4 }, (_, i) => {
    const x = Math.floor(i / 4) % 40;
    return soft ? Math.round(127 + 120 * Math.sin(x / 3)) : x % 8 < 4 ? 20 : 230;
  });
  const box = { x: 0, y: 0, w: 40, h: 40 };
  assert.ok(sharpness(picture(false), 40, box) > 5 * sharpness(picture(true), 40, box));
});

test('the print stops on the sharpest frame just before its word', async () => {
  const part = partOf(effect('freeze'));
  const [from, to] = part.inputs.him.among;
  assert.ok(from <= 22 && to >= 22, `the sharp frame is among ${from} to ${to}`);
  const chosen = await onSharpest(part, source(), quiet);
  assert.deepEqual(chosen.inputs.him.frames, [22]);
  assert.equal(chosen.scene.print.still, 22 - part.startFrame);
  assert.deepEqual(part.inputs.him.frames, [to], 'the plan itself is not changed');
  assert.equal((await onSharpest(part, path.join(dir, 'gone.mp4'), quiet)), part);
  const [best] = chosen.inputs.him.frames;
  const other = await onSharpest(part, source(), { ...quiet, eyes: async () => new Set([best]) });
  assert.notEqual(other.inputs.him.frames[0], best, 'a frame with his eyes shut is not printed');
  const all = new Set(Array.from({ length: to - from + 1 }, (_, i) => from + i));
  assert.deepEqual((await onSharpest(part, source(), { ...quiet, eyes: async () => all })).inputs.him.frames, [best], 'shut in every one: the sharpest');
});

test('shut eyes are read from the frames round the stop, and are none when this PC cannot tell', async () => {
  const file = source();
  let seen = null;
  const scan = async (clip, options) => { seen = options.rate; return { rows: [[0, 0, 0, 0.05], [1 / 30, 0, 0, 0.6], [2 / 30, 0, 0, 0.02]] }; };
  assert.deepEqual([...await shutEyes(file, 18, 24, { scan, python: 'stand-in' })], [18, 20]);
  assert.equal(seen, 30, 'every frame is read');
  assert.deepEqual([...await shutEyes(file, 18, 24, { scan, python: null })], []);
  assert.deepEqual([...await shutEyes(file, 18, 24, { scan: async () => { throw new Error('no'); }, python: 'stand-in' })], []);
});

test('drawn by the host: him as filmed, the print stands, the live picture returns, and a refusal leaves one sentence', { skip: noBrowser, timeout: 160_000 }, async () => {
  const file = source();
  const film = planes(file);
  const asked = [];
  const freeze = partOf(effect('freeze'));
  const word = partOf(effect('wallword', { word: 'GO' }));
  const files = { presenter: file, joined: file, him: himOf(asked) };
  const [printed, painted] = await renderFootageParts({ ...ROOMY, parts: [freeze, word], files, dir, forceSoftware: true });
  assert.equal(printed.failed ?? painted.failed, undefined, printed.failed ?? painted.failed);
  assert.deepEqual(asked, [[22, 1], [word.startFrame, word.frames]]);
  const inside = (i) => HIS[i] >= 250;
  const got = planes(printed.file);
  const { at } = freeze.scene.print;
  assert.equal(got.length, freeze.frames);
  assert.ok(worst(got[0], film[freeze.startFrame], () => true) <= 3, 'live before the stop');
  assert.ok(worst(got[at], film[22], inside) <= 3, `him as filmed on the frame it stopped on: ${worst(got[at], film[22], inside)}`);
  assert.ok(worst(got[at], film[freeze.startFrame + at], () => true) > 25, 'the print is not the live picture');
  assert.ok(worst(got.at(-1), got[at], () => true) <= 3, 'it stands still');
  const lettered = planes(painted.file);
  lettered.forEach((picture, k) => assert.ok(worst(picture, film[word.startFrame + k], inside) <= 3, `inside him on frame ${k}: ${worst(picture, film[word.startFrame + k], inside)}`));
  assert.ok(worst(lettered.at(-1), film[word.startFrame + word.frames - 1], () => true) > 40, 'the word is there');
  const [refused] = await renderFootageParts({ ...ROOMY, parts: [word], files: { ...files, him: async () => ({ failed: 'Not clean enough here.' }) }, dir });
  assert.deepEqual(refused, { failed: 'Not clean enough here.', attempts: 0 });
});
