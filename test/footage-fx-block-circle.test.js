// Hand circle: the loop goes round the words without crossing them, stays open where the hand stops, and is drawn in
// held poses with the marker's ink.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { SQUARE, HOLD, POSES, ringBounds, ringOf, ringsAt } from '../src/footage-fx/blocks/circle.js';
import { ON_PAGE, ON_SCREEN, WORDS, anchor, clip } from './footage-fx-helpers.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

const circle = (extra = {}) => ({ id: 'fx1', effect: 'circle', v: 1, anchor: anchor(10, 11), params: {}, ...ON_SCREEN, ...extra });
const plan = (effects, extra = {}) => planFootage({ clip: clip(extra), words: WORDS, effects });

test('the loop goes round every corner of the words and is left open', () => {
  for (const boxes of [[{ x: 200, y: 500, w: 90, h: 60 }], [{ x: 100, y: 500, w: 800, h: 70 }], ON_SCREEN.box.words]) {
    for (const seed of [1, 77, 4096, 99999]) {
      const ring = ringOf(boxes, seed);
      for (const b of boxes) {
        for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
          assert.ok((Math.abs(x - ring.cx) / ring.rx) ** SQUARE + (Math.abs(y - ring.cy) / ring.ry) ** SQUARE < 1, `corner ${x},${y} outside`);
        }
      }
      const open = 2 * Math.PI - ring.sweep;
      assert.ok(open > 0.2 && open < 0.6, `open ${open}`);
    }
  }
});

test('it is drawn from the word on, in six to eight held poses that only grow', () => {
  assert.ok(POSES.length >= 6 && POSES.length <= 8 && HOLD >= 2);
  const { parts: [part], notes } = plan([circle()]);
  assert.deepEqual(notes, []);
  const [mark] = part.scene.marks;
  const drawn = Array.from({ length: part.frames }, (_, k) => ringsAt(part.scene.marks, k).pens[1]);
  assert.equal(drawn[mark.at - 1], 0);
  assert.equal(new Set(drawn.filter((v) => v > 0)).size, POSES.length);
  assert.ok(drawn.every((v, i) => !i || v >= drawn[i - 1]));
  assert.equal(drawn[mark.at], drawn[mark.at + 1], 'held');
  assert.ok(Math.abs(drawn.at(-1) - mark.ring.sweep) < 1e-6);
});

test('on the picture it is refused over him or the captions; on a page it follows the words there', () => {
  const him = { boxes: [{ x: 300, y: 400, w: 400, h: 500 }] };
  assert.match(plan([circle()], { him }).notes[0].message, /face, hands or mic/);
  const zones = [{ name: 'captions', x: 0, y: 600, w: 1080, h: 300 }];
  assert.match(plan([circle()], { zones }).notes[0].message, /captions/, 'the loop counts, not only the word');
  const page = { id: 'fx0', effect: 'page', v: 1, anchor: anchor(10, 17), params: {}, ...ON_PAGE };
  const on = plan([page, circle({ page: ON_PAGE.page, box: { words: ON_PAGE.box.words.slice(7, 9) } })]);
  assert.deepEqual(on.notes, []);
  const [mark] = on.parts[0].scene.marks;
  const sheet = on.parts[0].scene.page.sheet;
  const { cx, rx, width } = mark.ring; // the line at its two sides, where the words are widest
  assert.equal(mark.on, 'page');
  assert.ok(cx - rx - width > -2 && cx + rx + width < sheet.w + 2, `on the slip: ${cx - rx} to ${cx + rx} of ${sheet.w}`);
});

test('a stamp keeps off the whole loop', () => {
  const marked = { box: { words: [{ x: 330, y: 330, w: 420, h: 70 }] } };
  const { parts, notes } = plan([circle(marked), { id: 'fx2', effect: 'stamp', v: 1, anchor: anchor(10, 11), params: { word: 'NO' } }]);
  const stamps = parts.flatMap((p) => p.scene.stamps ?? []);
  if (!stamps.length) { assert.match(notes[0].message, /no free place/); return; }
  const loop = ringBounds(parts.flatMap((p) => p.scene.marks ?? [])[0].ring);
  const { box } = stamps[0];
  assert.ok(box.x + box.w <= loop.x || loop.x + loop.w <= box.x || box.y + box.h <= loop.y || loop.y + loop.h <= box.y);
});

test('drawn: a loop round the words, nothing on the words themselves, the gap left open', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);
  const [part] = plan([circle()]).parts;
  const seen = await page(async (part) => {
    const rt = await window.compositor(part, 540, 960);
    const source = window.picture(540, 960, () => [235, 232, 226]);
    const inked = (k) => {
      rt.draw(k, { a: source });
      const now = rt.read();
      const at = [];
      for (let i = 0; i < now.length; i += 4) if (now[i + 1] < 180) at.push([((i / 4) % 540) * 2, Math.floor(i / 4 / 540) * 2]);
      return at;
    };
    const [none, early, full] = [inked(0), inked(part.scene.marks[0].at), inked(part.frames - 1)];
    rt.close();
    return { none: none.length, early: early.length, full };
  }, part);
  const [mark] = part.scene.marks;
  assert.equal(seen.none, 0);
  assert.ok(seen.early > 0 && seen.early < seen.full.length / 3, `${seen.early} of ${seen.full.length}`);
  for (const word of ON_SCREEN.box.words) {
    const on = seen.full.filter(([x, y]) => x > word.x + 8 && x < word.x + word.w - 8 && y > word.y + 8 && y < word.y + word.h - 8);
    assert.equal(on.length, 0, 'the word stays clean');
  }
  const { cx, cy, rx, ry, start, sweep } = mark.ring;
  const middle = start + sweep + (2 * Math.PI - sweep) / 2;
  const [c, s] = [Math.cos(middle), Math.sin(middle)];
  const out = 1 / Math.cbrt(Math.abs(c) ** 3 + Math.abs(s) ** 3);
  const gap = seen.full.filter(([x, y]) => Math.hypot(x - (cx + c * out * rx), y - (cy + s * out * ry)) < 6);
  assert.equal(gap.length, 0, 'open where the hand stopped');
});

test('round a thing on the picture the loop gives more air than round words on a page', () => {
  const boxes = [{ x: 425, y: 1100, w: 70, h: 56 }];
  const [page, screen] = [ringOf(boxes, 5), ringOf(boxes, 5, 'screen')];
  assert.ok(screen.rx >= page.rx + 10 && screen.ry >= page.ry + 10 && screen.width >= 12, JSON.stringify({ page, screen }));
});

test('round a thing on the picture it is rounder, and still clear of every corner', () => {
  for (const [w, h] of [[70, 56], [400, 300], [800, 300], [90, 400]]) {
    const ring = ringOf([{ x: 100, y: 500, w, h }], 7, 'screen');
    assert.ok(ring.square < SQUARE, 'rounder than round words');
    assert.ok((w / 2 / ring.rx) ** ring.square + (h / 2 / ring.ry) ** ring.square < 1, `${w}x${h} corners outside`);
  }
});
