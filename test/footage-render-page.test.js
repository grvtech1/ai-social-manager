// The render host with a printed effect: the page picture and the stamp's font reach the drawing page. Made-up pictures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { renderFootageParts } from '../src/media/footage-render.js';
import { planFootage } from '../src/footage-fx/index.js';
import { ON_PAGE, WORDS, anchor, clip } from './footage-fx-helpers.js';
import { dir, ff, files, noBrowser as skip, planes, ROOMY, video, worst } from './footage-render-helpers.js';

const pagePicture = path.join(dir, 'report.png');
const bars = ON_PAGE.box.words.map((b) => `drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=black:t=fill`).join(',');
ff(['-f', 'lavfi', '-i', `color=c=white:s=1800x1800,format=rgb24,${bars}`, '-frames:v', '1', pagePicture]);

const effect = (id, name, first, last, extra) => ({ id, effect: name, v: 1, anchor: anchor(first, last), params: {}, by: 'owner', ...extra });
const planned = () => planFootage({
  clip: clip({ cuts: [] }),
  words: WORDS,
  effects: [
    effect('fx1', 'page', 10, 20, ON_PAGE),
    effect('fx2', 'marker', 14, 15, { page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(3, 5) } }),
    effect('fx3', 'stamp', 33, 33, { params: { word: 'NO', size: 'medium' } }),
  ],
}).parts;

test('footage render: a page close-up with its marker, and a stamp, are drawn from the page picture and the font', { skip }, async () => {
  const parts = planned();
  assert.deepEqual(parts.map((p) => p.id), ['fx1+fx2', 'fx3']);
  const made = await renderFootageParts({ ...ROOMY, parts, files: { ...files(), pages: { report: pagePicture } }, dir });
  made.forEach((done, i) => assert.equal(done.failed, undefined, `${parts[i].id}: ${done.failed}`));
  const [sheet, slip] = made.map((done) => planes(done.file));
  assert.equal(sheet.length, parts[0].frames);
  const mid = Math.floor(parts[0].frames / 2);
  const under = video().frames[parts[0].startFrame + mid];
  assert.ok(worst(sheet[mid], under) > 60, 'the page covers the picture');
  assert.ok(worst(slip.at(-1), video().frames[parts[1].startFrame + parts[1].frames - 1]) > 60, 'the slip is on the picture');
});

test('footage render: without its page picture a close-up is left out, with a reason, and no browser is opened', async () => {
  const parts = planned().slice(0, 1);
  const [done] = await renderFootageParts({ ...ROOMY, parts, files: files(), dir, launch: () => assert.fail('no browser for a part that cannot be drawn') });
  assert.equal(done.failed, 'A picture this effect needs is not ready.');
});
