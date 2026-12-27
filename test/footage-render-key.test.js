// What a drawn part is kept by (footage-render-keep.js): everything that changes its pictures, and nothing it does not
// show. Made-up pictures and files; no browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { partKey } from '../src/media/footage-render-keep.js';
import { stageKey } from '../src/media/stage-cache.js';
import { dir, ff, numbered, still } from './footage-render-helpers.js';

const file = (name, text) => {
  const made = path.join(dir, name);
  fs.writeFileSync(made, text);
  return made;
};
const plain = numbered('key-plain.mp4', 30);
/** The same video with one of its pictures changed. */
const changedAt = (n) => {
  const made = path.join(dir, `key-changed-${n}.mp4`);
  ff(['-i', plain, '-vf', `drawbox=x=0:y=0:w=64:h=64:color=white:t=fill:enable='eq(n,${n})'`, '-c:v', 'libx264', '-preset', 'veryfast', '-qp', '0', '-pix_fmt', 'yuv420p', made]);
  return made;
};
const [inside, outside] = [changedAt(7), changedAt(20)]; // the part below shows video frames 5 to 10
const font = file('key-font.ttf', 'a made-up font');
const pages = { report: file('key-page.png', 'a made-up page') };

const keyOf = async ({ video = plain, part = still(), him = null, software = false, lettering = font, sheets = pages } = {}) => stageKey('effect pictures', await partKey({
  part, inputs: [{ key: 'a', file: video }], size: { width: 270, height: 480 }, files: { pages: sheets }, him, software, font: lettering,
}), dir);

test('the key of a drawn part: its plan, the pictures it shows, the lettering, and chip or processor', async () => {
  const key = await keyOf();
  assert.equal(await keyOf(), key, 'the same again');
  assert.notEqual(await keyOf({ part: { ...still(), scene: { ...still().scene, grain: 1 } } }), key, 'another plan');
  assert.notEqual(await keyOf({ part: still({ startFrame: 6 }) }), key, 'another place in the video');
  assert.notEqual(await keyOf({ software: true }), key, 'drawn by the processor');
  assert.notEqual(await keyOf({ lettering: file('key-font-2.ttf', 'another made-up font') }), key, 'another lettering');
  assert.notEqual(await keyOf({ video: inside }), key, 'a picture it shows is another one');
  assert.equal(await keyOf({ video: outside }), key, 'a picture it never shows may change');
});

test('the key of a part under a page: the page picture counts, the video under it does not', async () => {
  const under = { ...still(), inputs: { ...still().inputs, page: { ref: 'report' } } };
  const all = { ...under, scene: { ...under.scene, page: { at: 0, frames: 6 } } };
  const half = { ...under, scene: { ...under.scene, page: { at: 0, frames: 3 } } };
  const key = await keyOf({ part: all });
  assert.equal(await keyOf({ part: all, video: inside }), key);
  assert.notEqual(await keyOf({ part: all, sheets: { report: file('key-page-2.png', 'the page, captured again') } }), key);
  assert.equal(await keyOf({ part: half, video: changedAt(6) }), await keyOf({ part: half }), 'frame 6 lies under the page');
  assert.notEqual(await keyOf({ part: half, video: changedAt(9) }), await keyOf({ part: half }), 'frame 9 is seen');
});

test('the key of a part with him cut out: every cut-out picture it uses, and the wall', async () => {
  const part = { ...still(), inputs: { ...still().inputs, him: { frames: 'part' } } };
  const him = ({ changed = -1, wall = 'an empty wall' } = {}) => ({ wall: Buffer.from(wall), at: (n) => Buffer.from([n, n === changed ? 1 : 0]) });
  const key = await keyOf({ part, him: him() });
  assert.notEqual(await keyOf({ part }), key, 'without him');
  assert.equal(await keyOf({ part, him: him({ changed: 20 }) }), key, 'a picture of him the part does not use');
  assert.notEqual(await keyOf({ part, him: him({ changed: 8 }) }), key);
  assert.notEqual(await keyOf({ part, him: him({ wall: 'another wall' }) }), key);
  const stopped = { ...part, inputs: { ...part.inputs, him: { frames: [7] } } };
  assert.notEqual(await keyOf({ part: stopped, him: him({ changed: 7 }) }), await keyOf({ part: stopped, him: him() }), 'the one he stands still on');
});
