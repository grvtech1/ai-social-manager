// What the player shows for a file over his words (public/v5/features/edit/over.stage.model.js): the numbers of the video.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clipTime, grownAt, himBelow, nearest, pictureIn, shownOver, slideIn, standingAt } from '../public/v5/features/edit/over.stage.model.js';
import { fillOf, GROW } from '../public/v5/features/edit/over.shape.js';
import { CLIP, LAY, PICTURE, world } from './v5-over-fixture.js';

const near = (got, want, by = 1e-6) => assert.ok(Math.abs(got - want) <= by, `${got}, expected ${want}`);
const FULL = { x: 0, y: 0, w: 1080, h: 1920 };
const known = new Map([CLIP, PICTURE].map((f) => [f.id, f]));
const over = (assetId, extra = {}) => ({ assetId, start: 0, place: 'full', ...extra });

test('each file stands over its own words, in seconds of the video', () => {
  const { doc, clock } = world({
    inserts: [{ fromWord: 4, toWord: 7, file: over(CLIP.id, { start: 12 }) }, { fromWord: 14, toWord: 16, file: over(PICTURE.id, { place: 'print' }) }, { fromWord: 18, toWord: 20, look: 'text', text: 'A card' }, { fromWord: 30, toWord: 33, file: over('ast_unknown') }],
    cut: [[0, 1]],
  });
  const list = shownOver(doc, clock, known);
  assert.deepEqual(list.map((x) => [x.item.id, x.start, x.place]), [[CLIP.id, 12, 'full'], [PICTURE.id, 0, 'print']], 'not the text card, not a file nobody knows');
  near(list[0].from, 1);
  near(list[0].to, 2.9);
  assert.equal(standingAt(list, 0.99), null);
  assert.equal(standingAt(list, 1).item.id, CLIP.id);
  assert.equal(standingAt(list, 2.95), null, 'it leaves with the last word');
  assert.equal(shownOver(doc, clock, known, { 4: { start: 3.5, place: 'above' } })[0].start, 3.5, 'what he is changing shows at once');
});

test('nothing stands when all its words are cut, or when its file is gone', () => {
  const cut = world({ inserts: [{ fromWord: 4, toWord: 7, file: over(CLIP.id) }], cut: [[4, 7]] });
  assert.deepEqual(shownOver(cut.doc, cut.clock, known), []);
  const { doc, clock } = world({ inserts: [{ fromWord: 4, toWord: 7, file: over(CLIP.id) }] });
  assert.deepEqual(shownOver(doc, clock, new Map([[CLIP.id, { ...CLIP, url: null }]])), []);
});

test('the clip goes on in step with the video and holds its last picture', () => {
  const one = { start: 12, from: 1, to: 4 };
  assert.equal(clipTime(one, 1, 30), 12);
  assert.equal(clipTime(one, 2.5, 30), 13.5);
  near(clipTime(one, 3.9, 13), 12.95);
  assert.equal(clipTime(one, 0.5, 30), 11.5);
  assert.equal(grownAt(one, 2.5), 0.5);
  assert.equal(grownAt(one, 9), 1);
});

test('the one that stands and the next ones are held ready', () => {
  const list = [1, 5, 9, 13].map((from) => ({ key: from, from, to: from + 2 }));
  assert.deepEqual(nearest(list, 6).map((x) => x.key), [5, 9, 13]);
  assert.deepEqual(nearest(list, 10).map((x) => x.key), [9, 13, 1]);
});

test('a phone screen fills the picture, a wide one is shown whole, and neither is stretched', () => {
  const cut = pictureIn({ iw: 1080, ih: 2400 }, FULL, fillOf({ iw: 1080, ih: 2400 }, FULL));
  assert.deepEqual([cut.sx, cut.sy, cut.sw, cut.sh, cut.w, cut.h], [0, 240, 1080, 1920, 1080, 1920]);
  const whole = pictureIn({ iw: 1920, ih: 1080 }, FULL, fillOf({ iw: 1920, ih: 1080 }, FULL));
  assert.deepEqual([whole.sw, whole.sh, whole.x, whole.w], [1920, 1080, 0, 1080]);
  near(whole.h, 607.5);
  near(whole.y, (1920 - 607.5) / 2);
  const page = pictureIn({ iw: 1080, ih: 5400 }, FULL, fillOf({ iw: 1080, ih: 5400 }, FULL));
  assert.equal(page.sy, 0, 'a long page from its top');
});

test('a picture grows round its middle; a whole one has its full width only at the end', () => {
  const size = { iw: 1080, ih: 1920 };
  const [a, b] = [0, 1].map((g) => pictureIn(size, FULL, { fit: false, focus: 0.5 }, g));
  assert.deepEqual([a.sx, a.sw], [0, 1080]);
  near(b.sw, 1080 / (1 + GROW));
  near(b.sx + b.sw / 2, 540);
  const wide = [0, 1].map((g) => pictureIn({ iw: 1920, ih: 1080 }, FULL, { fit: true }, g).w);
  near(wide[0], 1080 / (1 + GROW));
  near(wide[1], 1080);
});

test('he stands under a file as the video shows him: the 9:16 middle of his recording, moved down, and with the file while it comes in', () => {
  const at = { scale: 1, y: 330 };
  assert.deepEqual(himBelow({ vw: 1080, vh: 1920 }, {}, at), { sx: 0, sy: 0, sw: 1080, sh: 1920, x: 0, y: 330, w: 1080, h: 1920 });
  const wide = himBelow({ vw: 1920, vh: 1080 }, { shift: 100 }, at, 0.5);
  assert.deepEqual([wide.sx, wide.sy, wide.sw, wide.sh, wide.y], [656.25, 0, 607.5, 1080, 265]);
  const small = himBelow({ vw: 1080, vh: 1920 }, { shift: 100 }, { scale: 0.8, y: 600 });
  assert.deepEqual([small.x, small.y, small.w, small.h].map(Math.round), [108, 680, 864, 1536]);
});

test('a file above him comes in and goes, but not where another one touches it or the video ends', () => {
  const one = { place: 'above', from: 2, to: 4, skip: 0, of: 2 };
  const at = (t, list = [one], end = 9) => slideIn(list[0], list, t, end);
  assert.ok(at(2) > 0 && at(2) < 0.4 && at(3) === 1 && at(3.97) < 0.4);
  assert.equal(at(3.97, [one], 4), 1);
  const next = { place: 'full', from: 4, to: 5, skip: 0, of: 1 };
  assert.equal(at(3.97, [one, next]), 1);
  assert.equal(at(2, [{ ...one, skip: 1, of: 3 }]), 1, 'it goes on after a cutaway');
  assert.equal(at(2, [{ ...one, place: 'print' }]), 1);
});
