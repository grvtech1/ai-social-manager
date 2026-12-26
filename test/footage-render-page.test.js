// The render host with a printed effect: the page picture and the stamp's font reach the drawing page. Made-up pictures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { renderFootageParts } from '../src/media/footage-render.js';
import { planFootage } from '../src/footage-fx/index.js';
import { ON_PAGE, WORDS, anchor, clip, passageOf } from './footage-fx-helpers.js';
import { W, dir, ff, files, noBrowser as skip, planes, ROOMY, video, worst } from './footage-render-helpers.js';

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

/** How strongly the lines of a page show between these rows of the 1080 x 1920 picture: the spread of the rows' light. */
function lines(frame, from, to) {
  const rows = [];
  for (let y = Math.round(from / 4); y < Math.round(to / 4); y += 1) rows.push(frame.subarray(y * W + 10, (y + 1) * W - 10).reduce((a, b) => a + b, 0) / (W - 20));
  return Math.max(...rows) - Math.min(...rows);
}

test('footage render: a tall page fills the frame, and its text is calmer where the captions stand', { skip }, async () => {
  const lined = path.join(dir, 'lined.png');
  ff(['-f', 'lavfi', '-i', "color=c=white:s=1800x3600,format=gray,geq=lum='if(lt(mod(Y,90),36),0,255)'", '-frames:v', '1', '-pix_fmt', 'rgb24', lined]);
  const box = passageOf([[9, 130], [8, 130]], { y: 1700 });
  const [part] = planFootage({ clip: clip({ cuts: [] }), words: WORDS, effects: [effect('fx1', 'page', 10, 20, { page: { ref: 'lined', width: 1800, height: 3600 }, box })] }).parts;
  const [done] = await renderFootageParts({ ...ROOMY, parts: [part], files: { ...files(), pages: { lined } }, dir });
  assert.equal(done.failed, undefined, done.failed);
  const frame = planes(done.file)[Math.floor(part.frames / 2)];
  const open = lines(frame, 1720, 1900);
  assert.ok(lines(frame, 0, 200) > 20 && open > 20, `lines at the top and the bottom of the frame: ${lines(frame, 0, 200)}, ${open}`);
  const calm = lines(frame, 1320, 1520);
  assert.ok(calm < 0.7 * open && calm > 0.15 * open, `behind the captions ${calm}, below them ${open}`);
});
