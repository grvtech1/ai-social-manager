// The second pack (torn paper, hand circle, print roll, number tag, tilt card) goes through the same host paths as the
// first. Pure: nothing is drawn.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planOn, printedOn } from '../src/media/footage-effects.js';
import { extrasOf } from '../src/media/footage-render.js';
import { RECIPES } from '../src/footage-fx/recipes/index.js';
import { WORDS, anchor } from './footage-fx-helpers.js';

const use = (id, effect, first, params = {}) => ({ id, effect, v: 1, anchor: anchor(first, first + 1), params });

test('a circle gets the marked words of the page, and shares the marks of a point with a marker in the order said', () => {
  const word = (text, x) => [text, x, 100, 40, 20, 0];
  const meta = { css: { w: 900, h: 900 }, words: [word('Claude', 10), word('Haiku', 60), word('had', 110), word('selected', 160), word('webpages.', 210)], blocks: [[10, 100, 240, 20]] };
  const scene = { id: 's1', broll: { kind: 'page', assetId: 'ast', page: { marks: [{ text: 'Claude Haiku' }, { text: 'selected webpages' }] } } };
  const lefts = (effects) => printedOn(effects, { scenes: [scene] }, () => ({ width: 900, height: 900, meta })).effects.map((e) => e.box?.words[0]?.x);
  assert.deepEqual(lefts([use('a', 'circle', 12)]), [10]);
  assert.deepEqual(lefts([use('b', 'circle', 30), use('a', 'marker', 12)]), [160, 10]);
});

test('a number tag gets the lettering, as a stamp does', async () => {
  for (const scene of [{ tags: [{}] }, { stamps: [{}] }]) assert.ok((await extrasOf({ inputs: {}, scene }, {})).font.length > 1000);
  assert.equal((await extrasOf({ inputs: {}, scene: { camera: [] } }, {})).font, null);
});

test('every sound an effect asks for is one the render plays', () => {
  const cues = Object.values(RECIPES).flatMap((r) => (r.recipe ?? r).sound ?? []).map((s) => s.cue);
  assert.ok(cues.length >= 10, `${cues.length} cues`);
  assert.deepEqual([...new Set(cues)].sort(), ['soft-hit', 'whoosh']);
});

const SHAPE = { headTop: 0.25, neck: 0.55, faceX: 0.5, head: { left: 0.3, right: 0.7, top: 0.25, bottom: 0.55 } };

test('a number tag moves away from a pop-up over the place it would hang', () => {
  const tag = (overlays) => planOn({ shape: SHAPE, words: WORDS, effects: [use('fx1', 'tag', 10)], clip: { frames: 450, presenter: true, zooms: [], splits: [] }, overlays }).parts[0]?.scene.tags[0].box;
  const alone = tag([]);
  const covers = { x: alone.x - 10, y: alone.y - 10, w: alone.w + 20, h: alone.h + 20 };
  const moved = tag([{ x: covers.x, y: covers.y, covers, start: 0, end: 12 }]);
  assert.ok(moved.x >= covers.x + covers.w || moved.x + moved.w <= covers.x || moved.y >= covers.y + covers.h || moved.y + moved.h <= covers.y, JSON.stringify(moved));
});
