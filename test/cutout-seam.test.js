// From the effects host to the check of the cut-out, on a drawn video: the place of an effect decides which faults count for
// it. What stands in: the two models, the drawing page, the app's list of takes and its encode.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOT_CLEAN } from '../src/media/cutout/check.js';
import { cutOutFrames } from '../src/media/cutout/cutout.js';
import { himFor } from '../src/media/cutout/him.js';
import { renderFootageParts } from '../src/media/footage-render.js';
import { partWriter } from '../src/media/footage-render-frames.js';
import { draw, SIZE } from './cutout-helpers.js';
import { dir, ROOMY, still } from './footage-render-helpers.js';
import { pageWithoutBrowser } from './footage-render-him-page.js';

const here = fileURLToPath(import.meta.url); // any file that is there
const nets = fileURLToPath(new URL('./cutout-drawn-nets.mjs', import.meta.url));
async function video(name, pictures) {
  const writer = partWriter(path.join(dir, name), SIZE);
  for (const { picture } of pictures) await writer.write(picture);
  await writer.end();
  return path.join(dir, name);
}
const presenter = await video('him.mp4', Array.from({ length: 5 }, (_, n) => draw({ side: n / 3, seed: n + 1 })));
const wall = await video('wall.mp4', [draw({ him: false, noise: 0 })]);

/** A part as the plan asks for it: what lies on his wall names its place, a print shows all of him and names none. */
const part = (id, him, given) => ({ ...still(given), id, behindId: id, inputs: { ...still(given).inputs, him: { wall: true, ...him } } });
const onWall = (id, box) => part(id, { frames: 'part', box }, { startFrame: 1, frames: 3 });
const word = onWall('word', { x: 30, y: 130, width: 300, height: 100 }); // around his head
const lowWord = onWall('low word', { x: 6, y: 540, width: 60, height: 60 });
const print = part('print', { frames: [2], among: [2, 2] }, { startFrame: 1, frames: 3, first: 2, count: 1 });

/** What becomes of the parts when every cut-out has this fault: its sentence, or 'drawn'. */
async function render(fault, parts) {
  const him = himFor({
    db: { get: () => ({ id: 'take', path: here, sha256: 'aa' }) }, contentId: 'c1', effects: parts.map(({ id }) => ({ id, anchor: { takeId: 'take' } })),
    presenter, zooms: [], ownRoom: true, log: () => {},
    encode: async (file) => file,
    models: async () => ({ finding: 'not used', matting: 'not used' }),
    find: async () => ({ file: wall, known: null, wallKnown: 100 }),
    cut: (job) => cutOutFrames({ ...job, nets, size: SIZE, root: path.join(dir, fault), freeMb: async () => 16_000, startMs: 20 * 60_000, pictureMs: 20 * 60_000 }),
  });
  process.env.CUTOUT_TEST = fault;
  try {
    const made = await renderFootageParts({ ...ROOMY, parts, files: { presenter, him }, dir, launch: pageWithoutBrowser() });
    return made.map(({ failed, frames }) => failed ?? `drawn ${frames}`);
  } finally { delete process.env.CUTOUT_TEST; }
}

test('cut-out seam: a fault in a far corner does not refuse a word on his wall, one at the word does', async () => {
  assert.deepEqual(await render('a patch in the corner', [word, lowWord]), ['drawn 3', NOT_CLEAN]);
});

test('cut-out seam: a broken lower body refuses the print, which shows all of him, and not the word above it', async () => {
  assert.deepEqual(await render('a broken lower body', [word, print]), ['drawn 3', NOT_CLEAN]);
});

test('cut-out seam: with a clean cut-out all of them are drawn', async () => {
  assert.deepEqual(await render('clean', [word, lowWord, print]), ['drawn 3', 'drawn 3', 'drawn 3']);
});
