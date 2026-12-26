// What goes behind him, drawn: inside him the pixels are the camera's own, the wall changes only where something lies or
// his shadow falls, a word comes on as he says it, a sheet swings once, and the print gives way to the live picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { planFootage } from '../src/footage-fx/index.js';
import { showOf, swingAt } from '../src/footage-fx/runtime/behind.js';
import { composePrint } from '../src/footage-fx/blocks/print.js';
import { lightOf } from '../src/footage-fx/blocks/him.js';
import { ON_PAGE, WORDS, anchor, clip } from './footage-fx-helpers.js';
import { HIM, ROOM } from './footage-fx-behind.js';
import { noBrowser, openPage } from './footage-fx-browser.js';

const [W, H] = [270, 480];
const effect = (name, params = {}, more = {}) => ({ id: 'fx1', effect: name, v: 1, anchor: anchor(10, 11), params, by: 'owner', ...more });
const partOf = (e) => planFootage({ clip: clip({ cutOut: true, him: { boxes: HIM } }), words: WORDS, effects: [e] }).parts[0];
const font = () => fs.readFileSync(new URL('../assets/fonts/Inter_800ExtraBold.ttf', import.meta.url)).toString('base64');

test('the light of the room: the shadow falls away from the lighter side', () => {
  const wall = (left, right) => {
    const data = new Uint8Array(40 * 40 * 4);
    for (let i = 0; i < 1600; i += 1) data.fill(i % 40 < 20 ? left : right, 4 * i, 4 * i + 3);
    return { data, width: 40, height: 40 };
  };
  assert.ok(lightOf(wall(200, 90)).fall[0] > 0);
  assert.ok(lightOf(wall(90, 200)).fall[0] < 0);
  assert.ok(lightOf(wall(90, 200)).fall[1] > 0, 'and down');
});

test('a word is brushed on from its own frame, a paper word is pressed on, a sheet swings once and stops', () => {
  const behind = { at: 0, ups: [4, 12], standing: false, feel: 'paint' };
  assert.deepEqual(showOf(behind, 0, 3), [0, 1]);
  const painted = [4, 5, 6, 7, 8, 9].map((k) => showOf(behind, 0, k)[0]);
  assert.ok(painted.every((v, i) => !i || v > painted[i - 1]) && painted.at(-1) === 1, `${painted}`);
  assert.deepEqual(showOf(behind, 1, 9), [0, 1], 'the second word waits for its own');
  assert.deepEqual(showOf({ ...behind, standing: true }, 1, 0), [1, 1]);
  assert.ok(showOf({ ...behind, feel: 'paper' }, 0, 4)[1] > 1);
  assert.equal(showOf({ ...behind, feel: 'paper' }, 0, 12)[1], 1);
  const swung = Array.from({ length: 30 }, (_, j) => swingAt(0.06, j));
  assert.ok(Math.max(...swung) > 0.02 && Math.min(...swung) < -0.005, 'out and back');
  assert.ok(swung.slice(20).every((v) => v === 0), 'then it hangs still');
});

// a 90 x 160 still: a wall, and him as a block in the lower middle with one soft column at each side
const STILL = (() => {
  const [width, height] = [90, 160];
  const him = new Uint8Array(width * height);
  const still = new Uint8Array(width * height * 4);
  const wall = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      const share = y < 60 ? 0 : x >= 30 && x < 60 ? 255 : x === 29 || x === 60 ? 128 : 0;
      him[at] = share;
      wall.set([200, 170, 130, 255], 4 * at);
      still.set(share === 255 ? [(x * 7) % 256, (y * 3) % 256, 90, 255] : share ? [110, 100, 85, 255] : [200, 170, 130, 255], 4 * at);
    }
  }
  return { still, wall, him, width, height };
})();

test('the print: him as filmed, a paper edge round him, his wall dimmed, never dark, and a shadow on one side', () => {
  const made = composePrint({ ...STILL, edge: 36, light: 0.68, seed: 3 });
  const at = (x, y) => [...made.subarray(4 * (y * 90 + x), 4 * (y * 90 + x) + 3)];
  for (let y = 61; y < 160; y += 1) for (let x = 30; x < 60; x += 1) assert.deepEqual(at(x, y), [...STILL.still.subarray(4 * (y * 90 + x), 4 * (y * 90 + x) + 3)], `inside him at ${x}, ${y}`);
  const paper = at(28, 110);
  assert.ok(paper.every((v) => v > 225), `paper beside him: ${paper}`);
  const bare = at(4, 20);
  [200, 170, 130].forEach((v, c) => assert.ok(bare[c] / v > 0.8 && bare[c] / v < 0.9, `the wall stays at about two thirds of its light: ${bare}`));
  assert.ok(at(66, 120)[0] < at(23, 120)[0] - 8, `his print casts its shadow to one side: ${at(66, 120)} ${at(23, 120)}`);
  const edge = at(60, 110);
  assert.ok(edge[0] > 150, `no rim of the old wall between him and the paper: ${edge}`);
});

/** Frames `ks` of a part over the drawn room; what differs from the camera, inside him and outside him. */
async function drawn(page, part, ks, { source = null, lettering = null, cut = true } = {}) {
  return page(async ({ ROOM, HIM, part, ks, source, lettering, cut, W, H }) => {
    new Function(ROOM)();
    const { camera, wall, him } = await window.room(W, H, HIM);
    const sheet = source && window.printed(source.page, source.words);
    const rt = await window.compositor(part, W, H, sheet, lettering, cut ? wall : null);
    const seen = [];
    for (let k = 0; k <= Math.max(...ks); k += 1) {
      const still = part.scene.print?.still === k;
      if (!ks.includes(k) && !still) continue;
      // every frame of this camera differs a little, so a picture held from another frame shows
      const now = { ...camera, data: camera.data.map((v, i) => (i % 4 === 3 ? v : Math.min(255, v + (k % 5)))) };
      rt.draw(k, cut ? { a: now, him } : { a: now });
      if (!ks.includes(k)) continue;
      const made = rt.read();
      let [inside, changed, far, sum, moved] = [0, 0, 0, 0, 0];
      for (let i = 0; i < W * H; i += 1) {
        const d = Math.max(Math.abs(made[4 * i] - now.data[4 * i]), Math.abs(made[4 * i + 1] - now.data[4 * i + 1]), Math.abs(made[4 * i + 2] - now.data[4 * i + 2]));
        if (him.data[i] >= 248) inside = Math.max(inside, d);
        if (d > 12) changed += 1;
        moved = Math.max(moved, d);
        if (i % W < 30 && i < W * 30) far = Math.max(far, d); // a top corner: nothing lies there, no shadow reaches it
        sum += made[4 * i] + made[4 * i + 1] + made[4 * i + 2];
      }
      seen.push({ k, inside, changed, far, sum, moved });
    }
    rt.close();
    return seen;
  }, { ROOM, HIM, part, ks, source, lettering, cut, W, H });
}

test('drawn: a word on the wall comes on behind him; inside him and away from it the camera is untouched', { skip: noBrowser, timeout: 150_000 }, async (t) => {
  const page = await openPage(t);
  const part = partOf(effect('wallword', { word: 'GO UP' }));
  const [first, second] = part.scene.behind.ups;
  const seen = await drawn(page, part, [first + 1, first + 7, second + 7, part.frames - 1], { lettering: font() });
  for (const f of seen) {
    assert.equal(f.inside, 0, `frame ${f.k}: inside him`);
    assert.ok(f.far <= 1, `frame ${f.k}: the far corner of the wall moved by ${f.far}`);
  }
  const [begun, one, both, last] = seen.map((f) => f.changed);
  assert.ok(begun < one && one < both, `it comes on word by word: ${seen.map((f) => f.changed)}`);
  assert.ok(last > 1500, `the letters are large: ${last} px`);
  const rough = await drawn(page, part, [part.frames - 1], { lettering: font(), cut: false });
  assert.ok(rough[0].changed > 1000, 'the live picture draws it too, with a rough shape of him');
  const [before] = await drawn(page, part, [0], { lettering: font(), cut: false });
  assert.ok(before.moved <= 1, `no shadow of a guessed shape before a word is up: ${before.moved}`);
});

test('drawn: a page on the wall behind him', { skip: noBrowser, timeout: 150_000 }, async (t) => {
  const page = await openPage(t);
  const part = partOf(effect('wallpage', {}, ON_PAGE));
  const source = { page: ON_PAGE.page, words: ON_PAGE.box.words };
  const seen = await drawn(page, part, [1, 6, 30, 31], { source });
  for (const f of seen) assert.equal(f.inside, 0, `frame ${f.k}: inside him`);
  assert.ok(seen[2].changed > 6000, `a large sheet: ${seen[2].changed} px`);
  assert.notEqual(seen[0].changed, seen[1].changed, 'it swings when it lands');
});

test('drawn: the print holds for its second and the live picture is back on the exact frame', { skip: noBrowser, timeout: 150_000 }, async (t) => {
  const page = await openPage(t);
  const part = partOf(effect('freeze'));
  const { at, frames } = part.scene.print;
  const after = { ...part, frames: at + frames + 2, inputs: { ...part.inputs, a: { ...part.inputs.a, count: at + frames + 2 } } };
  const seen = await drawn(page, after, [at - 1, at, at + 7, at + frames - 1, at + frames]);
  const [before, stopped, middle, end, live] = seen;
  assert.deepEqual([before.changed, before.inside, live.changed, live.inside], [0, 0, 0, 0], 'live before and after');
  assert.equal(stopped.inside, 0, 'the frame it stops on: him as filmed');
  assert.ok(stopped.changed > 20_000, `the wall is dimmed: ${stopped.changed}`);
  assert.deepEqual([middle.sum, end.sum], [stopped.sum, stopped.sum], 'the picture stands still while the camera goes on');
});
