// The printed blocks in a real browser on the software path: what the page close-up needs, and where the marker draws.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planFootage } from '../src/footage-fx/index.js';
import { ON_PAGE, ON_SCREEN, WORDS, anchor, clip } from './footage-fx-helpers.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

const effect = (name, extra) => ({ id: 'fx1', effect: name, v: 1, anchor: anchor(10, 12), params: {}, ...extra });
const part = (name, extra) => planFootage({ clip: clip(), words: WORDS, effects: [effect(name, extra)] }).parts[0];

const FONT = fs.readFileSync(new URL('../assets/fonts/Inter_800ExtraBold.ttf', import.meta.url)).toString('base64');

test('page, marker and ink blocks', { skip: noBrowser, timeout: 100_000 }, async (t) => {
  const page = await openPage(t);

  await t.test('a page needs its picture, then draws without any video, the same every time, and comes closer', async () => {
    const seen = await page(async ({ part, plain, words }) => {
      const without = await window.compositor(part, 270, 480).then(() => '', (err) => err.message);
      const rt = await window.compositor(part, 270, 480, window.printed(part.scene.page, words));
      const draw = (k) => { rt.draw(k, {}); return window.base64(rt.read()); };
      const [first, again, last] = [draw(0), draw(0), draw(part.frames - 1)];
      await rt.load(plain); // the next part has no page: it draws the footage again
      rt.draw(0, { a: window.chart(270, 480) });
      const after = window.base64(rt.read()) === window.base64(window.chart(270, 480).data);
      rt.close();
      return { without, same: first === again, moved: first !== last, after };
    }, { part: part('page', ON_PAGE), plain: part('marker', ON_SCREEN), words: ON_PAGE.box.words });
    assert.match(seen.without, /No page picture/);
    assert.deepEqual([seen.same, seen.moved, seen.after], [true, true, true]);
  });

  await t.test('the marker draws only where the words are, nothing before the word, and only grows', async () => {
    const marked = part('marker', ON_SCREEN);
    const seen = await page(async (part) => {
      const rt = await window.compositor(part, 270, 480);
      const source = window.chart(270, 480);
      const out = [];
      // every third frame and the last: drawing all of them on the software path takes longer than one call may
      for (const k of [...Array(Math.ceil((part.frames - 1) / 3)).keys()].map((i) => i * 3).concat(part.frames - 1)) {
        rt.draw(k, { a: source });
        const now = rt.read();
        let [count, left, right, top, bottom] = [0, 270, 0, 480, 0];
        for (let i = 0; i < now.length; i += 4) {
          if (Math.abs(now[i] - source.data[i]) + Math.abs(now[i + 1] - source.data[i + 1]) + Math.abs(now[i + 2] - source.data[i + 2]) < 12) continue;
          const [x, y] = [(i / 4) % 270, Math.floor(i / 1080)];
          [count, left, right, top, bottom] = [count + 1, Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
        }
        out.push({ count, left, right, top, bottom });
      }
      rt.close();
      return out;
    }, marked);
    assert.equal(seen[0].count, 0, 'nothing before he says the word');
    const drawn = seen.filter((s) => s.count);
    assert.ok(drawn.length > 6);
    assert.ok(seen.every((s, k) => !k || s.count >= seen[k - 1].count - 2), 'it only grows');
    const end = seen.at(-1);
    // the words are at x 240..830, y 520..590 of 1080 wide: a quarter of that on 270
    assert.ok(end.left >= 55 && end.right <= 214 && end.top >= 142 && end.bottom <= 156, JSON.stringify(end));
  });

  await t.test('a stamp needs its font, draws only around its slip, lands in held poses and then holds still', async () => {
    const stamped = part('stamp', { params: { word: 'never' } });
    const [made] = stamped.scene.stamps;
    const seen = await page(async ({ part, font }) => {
      const without = await window.compositor(part, 270, 480).then(() => '', (err) => err.message);
      const rt = await window.compositor(part, 270, 480, null, font);
      const source = window.chart(270, 480);
      const shots = [0, 1, 2, 4, 6, 8, 9].map((j) => {
        rt.draw(part.scene.stamps[0].at + j, { a: source });
        return rt.read();
      });
      rt.close();
      const { box } = part.scene.stamps[0];
      let outside = 0;
      let red = 0;
      const rest = shots.at(-1);
      for (let i = 0; i < rest.length; i += 4) {
        const [x, y] = [((i / 4) % 270) * 4, Math.floor(i / 4 / 270) * 4];
        const far = x < box.x - 60 || x > box.x + box.w + 60 || y < box.y - 60 || y > box.y + box.h + 80;
        if (far && Math.abs(rest[i] - source.data[i]) > 4) outside += 1;
        if (!far && rest[i] > 150 && rest[i + 1] < 90 && source.data[i + 1] > 90) red += 1;
      }
      const same = (a, b) => window.base64(a) === window.base64(b);
      return { without, outside, red, held: same(shots[0], shots[1]), poses: [1, 2, 3, 4].filter((n) => same(shots[n], shots[n + 1])).length, still: same(shots[5], shots[6]) };
    }, { part: stamped, font: FONT });
    assert.match(seen.without, /No font/);
    assert.equal(seen.outside, 0, 'the picture is untouched away from the slip');
    assert.ok(seen.red > 40, `${seen.red} red pixels`);
    assert.deepEqual([made.text, seen.held, seen.poses, seen.still], ['NEVER', true, 0, true]);
  });
});
