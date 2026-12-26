// The second pack together: cards, loops and tags on the same seconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { ringsAt } from '../src/footage-fx/blocks/circle.js';
import { tagPose } from '../src/footage-fx/blocks/tag.js';
import { viewAt } from '../src/footage-fx/runtime/state.js';
import { ON_SCREEN, WORDS, anchor, clip } from './footage-fx-helpers.js';

const fx = (id, effect, word, extra = {}) => ({ id, effect, v: 1, anchor: anchor(word), params: {}, ...extra });
const plan = (effects, extra = {}, more = {}) => planFootage({ clip: clip(extra), words: WORDS, effects, ...more });
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test('two cards that share a part are both drawn', () => {
  const { parts: [part], notes } = plan([fx('t1', 'tilt', 10), fx('n', 'tag', 13), fx('t2', 'tilt', 17)]);
  assert.deepEqual(notes.filter((n) => !n.drawn), []);
  const lain = Array.from({ length: part.frames }, (_, k) => viewAt(part.scene, k)[3]);
  const rises = lain.filter((v, i) => i && v > 0 && lain[i - 1] === 0).length;
  assert.equal(rises, 2);
});

test('a loop leaves when its own time is over, though the part goes on', () => {
  const { parts: [part] } = plan([fx('c', 'circle', 10, ON_SCREEN), fx('n1', 'tag', 12), fx('n2', 'tag', 19)]);
  const drawn = (k) => ringsAt(part.scene.marks, k).pens[1];
  assert.ok(drawn(part.scene.marks[0].at) > 0);
  assert.equal(drawn(part.frames - 1), 0);
});

test('a card is refused over a marked word on the picture, which would stay behind', () => {
  const { notes } = plan([fx('c', 'circle', 10, ON_SCREEN), fx('t', 'tilt', 10)]);
  assert.deepEqual(notes.filter((n) => !n.drawn).map((n) => n.message), ['A card on the desk would leave the marked words behind.']);
});

test('a fifth loop at one time is refused in words, never silently missing', () => {
  const effects = [10, 10, 11, 11, 12].map((word, i) => fx(`c${i}`, 'circle', word, ON_SCREEN));
  const refused = plan(effects).notes.filter((n) => !n.drawn);
  assert.deepEqual(refused.map((n) => [n.id, n.message]), [['c4', 'Four loops are already on screen here.']]);
});

test('a stamp keeps off him where the card carries him', () => {
  const him = { boxes: [{ x: 300, y: 1200, w: 400, h: 250 }] };
  const { parts, notes } = plan([fx('t', 'tilt', 10), fx('s', 'stamp', 12, { params: { word: 'FREE' } })], { him }, { face: { x: 0.5, y: 0.25 } });
  const stamps = parts.flatMap((p) => p.scene.stamps ?? []);
  if (!stamps.length) { assert.match(notes.find((n) => n.id === 's').message, /no free place/); return; }
  // the card draws the lower boxes of him up to about here
  assert.ok(apart(stamps[0].box, { x: 350, y: 1100, w: 380, h: 220 }), `stamp at ${JSON.stringify(stamps[0].box)}`);
});

test('a tag\'s largest pose stays inside what was checked for room', () => {
  const zones = [{ name: 'captions', x: 0, y: 1230, w: 1080, h: 300 }];
  for (const id of 'abcdefghij') {
    const made = plan([fx(id, 'tag', 10)], { zones }).parts[0].scene.tags[0];
    const { box } = made;
    const [px, py] = [box.x + box.w / 2, box.y + 30];
    const { scale, turn } = tagPose(made, made.at);
    for (const [cx, cy] of [[-box.w / 2, -30], [box.w / 2, -30], [-box.w / 2, box.h - 30], [box.w / 2, box.h - 30]]) {
      const x = px + scale * (Math.cos(turn) * cx - Math.sin(turn) * cy);
      const y = py + scale * (Math.sin(turn) * cx + Math.cos(turn) * cy);
      assert.ok(x >= made.room.x && x <= made.room.x + made.room.w && y >= made.room.y && y <= made.room.y + made.room.h, `${id}: corner ${x},${y}`);
    }
  }
});

test('a list is placed in the order he says it, also across two takes', () => {
  const late = { ...fx('n2', 'tag', 16, { params: { number: '2' } }), anchor: { ...anchor(16), from: 0.1 } };
  const { parts } = plan([late, fx('n1', 'tag', 10)]);
  const tags = parts.flatMap((p) => p.scene.tags ?? []);
  const first = plan([fx('n1', 'tag', 10)]).parts[0].scene.tags[0].box;
  assert.deepEqual(tags.find((t) => t.number === '1').box, first);
});
