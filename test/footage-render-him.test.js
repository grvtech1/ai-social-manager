// A part that puts something behind him: he is cut out before a page is open, his own pixels stay the camera's, and
// without a clean cut-out the part gives one sentence. Drawn pictures, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFootagePart, renderFootageParts } from '../src/media/footage-render.js';
import { dir, files, H, nothingLeft, planes, ROOMY, still, video, W } from './footage-render-helpers.js';
import { pageWithoutBrowser } from './footage-render-him-page.js';

const LENGTH = 40;
/** A round shape that is somewhere else in every frame. */
const shape = (n) => ({ x: 60 + n * 3, y: 200, r: 50 });
const cutOut = (n) => {
  const { x, y, r } = shape(n);
  return Uint8Array.from({ length: W * H }, (_, i) => Math.round(255 * Math.min(1, Math.max(0, r + 2 - Math.hypot((i % W) - x, Math.floor(i / W) - y)) / 4)));
};
const wall = new Uint8Array(W * H * 4).fill(120);
/** The part with something behind him; the plan says in `behindId` which effect of the part that is. */
const behind = (part, frames = 'part') => ({ ...part, behindId: part.id, inputs: { ...part.inputs, him: { frames, wall: true } } });
const himOf = (asked, more = {}) => async ({ part, first, count }) => {
  asked.push([part.startFrame, first, count]);
  return { at: (n) => (n >= first && n < first + count ? cutOut(n) : null), wall, width: W, height: H, ...more };
};
const render = (part, him, more) => renderFootagePart({ ...ROOMY, part, files: { ...files(LENGTH), him }, dir, launch: pageWithoutBrowser(), ...more });
/** Brightness at a place of a drawn picture. */
const at = (picture, x, y) => picture[y * W + x];
const near = (a, b, most = 3) => Math.abs(a - b) <= most;

test('him in a part: his cut-out of exactly its frames, the camera inside him, the new picture outside', async () => {
  const asked = [];
  const part = behind(still({ startFrame: 7 }));
  const done = await render(part, himOf(asked));
  assert.equal(done.failed, undefined, done.failed);
  assert.deepEqual(asked, [[7, 7, 6]], 'asked once, for the frames of the part');
  const got = planes(done.file);
  assert.equal(got.length, 6);
  got.forEach((picture, k) => {
    const [n, { x, y, r }] = [7 + k, shape(7 + k)];
    for (const [dx, dy] of [[0, 0], [r - 8, 0], [8 - r, 0], [0, r - 8]]) assert.ok(near(at(picture, x + dx, y + dy), at(video().frames[n], x + dx, y + dy)), `frame ${n}, inside him at ${dx},${dy}`);
    // outside him: the camera, the wall out, the new colour in
    const [u, v] = [x + r + 12, y];
    assert.ok(!near(at(picture, u, v), at(video().frames[n], u, v), 8), `frame ${n}, beside him`);
  });
});

test('him in a part: standing still on one frame, the cut-out of that frame every time', async () => {
  const asked = [];
  const part = behind(still({ startFrame: 9, first: 9, count: 1 }), [9]);
  const done = await render(part, himOf(asked));
  assert.equal(done.failed, undefined, done.failed);
  assert.deepEqual(asked, [[9, 9, 1]]);
  const { x, y, r } = shape(9);
  for (const picture of planes(done.file)) assert.ok(near(at(picture, x + r - 6, y), at(video().frames[9], x + r - 6, y)));
});

test('him in a part: a cut-out that is not clean gives its sentence, the other parts are drawn', async () => {
  const opened = [];
  const parts = [behind(still({ startFrame: 14 })), still({ startFrame: 22 })];
  const him = async () => { assert.equal(opened.length, 0, 'before a page is open'); return { failed: 'Not clean enough here.' }; };
  const [refused, drawn] = await renderFootageParts({ ...ROOMY, parts, files: { ...files(LENGTH), him }, dir, launch: pageWithoutBrowser(opened) });
  assert.deepEqual(refused, { failed: 'Not clean enough here.', attempts: 0 });
  assert.equal(drawn.frames, 6);
  assert.equal(opened.length, 1);
  nothingLeft('fx-under-14-');
});

test('him in a part: nobody to cut him out, one that breaks, another size or no memory is a sentence, not an error', async () => {
  const part = behind(still({ startFrame: 15 }));
  const never = { launch: async () => assert.fail('no page for this') };
  assert.match((await render(part, undefined, never)).failed, /not ready/);
  const said = [];
  const broken = await render(part, async () => { throw new Error('model broke'); }, { ...never, log: (line) => said.push(line) });
  assert.match(broken.failed, /could not be cut out/);
  assert.match(said.join('\n'), /model broke/);
  assert.match((await render(part, himOf([], { width: W - 2 }))).failed, /not the same size/);
  const low = await render(part, async () => ({ failed: 'Too little memory.', lowMemory: true }), never);
  assert.equal(low.failed, 'Too little memory.');
  nothingLeft('fx-under-15-');
});

test('him in a part: too little memory for him is waited for once, and the parts without him are still drawn', async () => {
  let asked = 0;
  const him = async () => { asked += 1; return { failed: 'Too little memory.', lowMemory: true }; };
  const parts = [behind(still({ startFrame: 24 })), behind(still({ startFrame: 31 })), still({ startFrame: 17 })];
  const [first, second, drawn] = await renderFootageParts({ ...ROOMY, parts, files: { ...files(LENGTH), him }, dir, launch: pageWithoutBrowser() });
  assert.equal(asked, 1);
  assert.equal(drawn.frames, 6);
  // no lowMemory in the answers: it would keep the effects over the changes from being tried
  for (const refused of [first, second]) assert.deepEqual(refused, { failed: 'Too little memory.', attempts: 0 });
});

test('him in a part: a cancel while he is cut out ends the job', async () => {
  const stop = new AbortController();
  const reason = new Error('stopped by the owner');
  const him = async ({ signal }) => { stop.abort(reason); signal.throwIfAborted(); };
  await assert.rejects(render(behind(still({ startFrame: 16 })), him, { signal: stop.signal }), reason);
});
