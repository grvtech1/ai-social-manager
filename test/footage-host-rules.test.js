// Host rules of the effects: what a replaced card takes with it, what the engine is told is on screen, what happens when
// something fails. Pure: nothing is drawn or encoded.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutCardSounds } from '../src/media/footage-effects.js';
import { INTERMEDIATE } from '../src/media/render-files.js';

test('a card a close-up replaced takes its sounds with it', () => {
  const cards = [{ sceneId: 's1', times: [1.2, 1.5] }, { sceneId: 's2', times: [8] }];
  assert.deepEqual(withoutCardSounds([1.2, 1.5, 4, 8], cards, ['s1']), [4, 8]);
  assert.deepEqual(withoutCardSounds([1.2, 8], cards, []), [1.2, 8]);
  assert.deepEqual(withoutCardSounds([1.2], cards, undefined), [1.2], 'no effects in this render');
});

test('the hit sounds of every loudness are cleared with the other working files', () => {
  for (const name of ['hit.wav', 'hit_30.wav', 'hit_100.wav']) assert.match(name, INTERMEDIATE, name);
  assert.doesNotMatch('hit_me.wav', INTERMEDIATE);
});
