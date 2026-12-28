// "Above, you below": where the file ends, where the caption stands and where his head is under it, for every size of head and
// every shape of picture (public/v5/features/edit/over.shape.js seamFor). The video and the player both take their rows from here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { halfOf } from '../src/media/over-captions.js';
import { boxAbove, fillAbove, holdOf, seamFor, sizeAt, slideAt, SLIDE } from '../public/v5/features/edit/over.shape.js';
import { himBelow } from '../public/v5/features/edit/over.stage.model.js';

const settings = defaultSettings();
const LINE = 1920 - settings.production.safeArea.bottom; // the platform's own caption begins here
const LETTERS = Math.round(settings.production.captions.fontSize * 1.3);
// rows of the finished frame: his hair where it is highest, the end of his chin and beard
const HEADS = { usual: [534, 1119], near: [200, 1180], 'very near': [300, 1500], far: [700, 950], 'cut by the edge': [-60, 820], high: [240, 800], low: [1000, 1560] };
const FILES = { wide: [1920, 1080], page: [1600, 1000], square: [1000, 1000], phone: [1080, 1920], strip: [4000, 700], long: [1080, 5200] };
const half = ([hairAt, neckAt]) => halfOf(settings, { hairAt, neckAt, faceAt: 0.4 });

test('his whole head stands under the file with air over it, the caption touches neither hair nor face, and his chin is above the line of the platform', () => {
  for (const [who, rows] of Object.entries(HEADS)) {
    for (const [what, [iw, ih]] of Object.entries(FILES)) {
      const at = seamFor(half(rows), { iw, ih });
      const [hair, chin] = rows.map((row) => at.y + at.scale * Math.max(0, row));
      const name = `${who}, ${what}: ${JSON.stringify(at)}, hair ${hair}, chin ${chin}`;
      assert.ok(at.captionBottom <= at.seam && at.captionBottom - LETTERS >= at.up, `the caption stands between the file and him: ${name}`);
      if (who === 'cut by the edge') assert.ok(Math.abs(hair - at.seam) <= 2, `what the take cut off ends at the file: ${name}`);
      else assert.ok(hair >= at.seam + 22, `air over his hair: ${name}`);
      if (who === 'low') assert.equal(at.y, 0, `he is not lifted off the bottom of the frame: ${name}`);
      else if (who === 'very near') assert.ok(at.y + at.scale * 1920 <= 1922, `his chin is as high as his picture allows, which ends with the frame: ${name}`);
      else assert.ok(chin <= LINE + 2, `his chin: ${name}`);
      assert.ok(at.y <= at.seam && at.y + at.scale * 1920 >= 1920 - 1e-6, `his picture fills his part: ${name}`);
      assert.ok(at.seam <= 1100, `never lower than the half picture of a script video: ${name}`);
      assert.equal(at.seam % 2 + at.y % 2, 0);
      const { side, w, h } = sizeAt(at.scale);
      const player = himBelow({ vw: 1080, vh: 1920 }, {}, at);
      assert.ok(side % 2 === 0 && w + 2 * side === 1080 && at.y + h >= 1920, `whole columns, the same number of them at both sides: ${name}`);
      assert.deepEqual([player.x, player.w, player.h], [side, w, h], 'the player shows him in the same rows and columns');
    }
  }
});

test('he keeps the size he filmed himself in; only a head that leaves no room for the file gets smaller', () => {
  for (const who of ['usual', 'far', 'high', 'low']) for (const [iw, ih] of Object.values(FILES)) assert.equal(seamFor(half(HEADS[who]), { iw, ih }).scale, 1, who);
  const near = seamFor(half(HEADS.near), { iw: 1600, ih: 1000 });
  assert.ok(near.scale < 1 && near.scale > 0.6 && near.up >= 598, JSON.stringify(near));
});

test('the part of the file is as tall as the file needs, never taller', () => {
  for (const rows of Object.values(HEADS)) {
    const { up } = seamFor(half(rows), { iw: 1920, ih: 1080 });
    const { y, h } = boxAbove({ iw: 1920, ih: 1080 }, up);
    assert.ok(up - (y + h) === 16 && y <= settings.production.safeArea.top, `the free rows are over it, under the icons of the platform: ${y}, ${h} of ${up}`);
  }
});

test('a head that nobody measured is taken to be as large as the app takes it to be elsewhere', () => {
  const at = seamFor(halfOf(settings, { hairAt: 438, neckAt: null, faceAt: 0.4 }), { iw: 1600, ih: 1000 });
  assert.ok(at.scale === 1 && at.y + 438 >= at.seam + 22 && at.y + 0.4 * 1920 + 240 <= LINE + 2, JSON.stringify(at));
});

test('a file that fits at the width of the video is never cut at its sides; a tall one still goes down', () => {
  const box = { w: 1080, h: 730 };
  assert.deepEqual(fillAbove({ iw: 1600, ih: 1000 }, box, { seconds: 4 }), { fit: true });
  assert.equal(fillAbove({ iw: 1080, ih: 1800 }, box, { seconds: 9 }).glide.way, 1070);
  assert.deepEqual(boxAbove({ iw: 1600, ih: 1000 }, 730), { x: 0, y: 38, w: 1080, h: 676 });
  assert.deepEqual(boxAbove({ iw: 1080, ih: 1920 }, 730), { x: 0, y: 16, w: 1080, h: 698 }, 'a clip or an AI picture that is taller is shown whole in it');
});

test('it comes in and goes in a third of a second: quick at the full picture, soft where it stands; hard where the plan says so and when it is short', () => {
  const way = (how, frames = 60) => Array.from({ length: frames }, (_, k) => slideAt(k, frames, how));
  const both = way({ arrives: true, leaves: true });
  assert.ok(both[0] > 0.2 && both[0] < 0.4 && both[SLIDE - 1] === 1 && both[60 - SLIDE] === 1);
  assert.deepEqual(both.map((e) => e.toFixed(6)), [...both].reverse().map((e) => e.toFixed(6)));
  assert.ok(both.slice(0, SLIDE).every((e, k, all) => !k || e > all[k - 1]));
  assert.ok(way({ arrives: false, leaves: false }).every((e) => e === 1));
  assert.ok(way({ arrives: true, leaves: true }, 29).every((e) => e === 1));
});

test('while it comes in and goes no caption lies on his hair: it waits a fifth of a second, and goes as much before the end', () => {
  const [frames, how] = [60, { arrives: true, leaves: true }];
  const [first, last] = holdOf(frames, how).map((s) => Math.round(s * 30));
  for (const [who, rows] of Object.entries(HEADS)) for (const [iw, ih] of Object.values(FILES)) {
    const { captionBottom, scale, y } = seamFor(half(rows), { iw, ih });
    if (scale < 1) continue; // he does not move then
    for (let k = first; k < frames - last; k += 1) assert.ok(half(rows).hair + y * slideAt(k, frames, how) >= captionBottom - 14, `${who}, frame ${k}: ${half(rows).hair + y * slideAt(k, frames, how)} under ${captionBottom}`);
  }
  assert.deepEqual([holdOf(20, how), holdOf(60, { arrives: false, leaves: false })], [[0, 0], [0, 0]]);
});
