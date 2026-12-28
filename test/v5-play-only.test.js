// Edit plays only the words he chose (public/v5/features/edit/play.only.js). A stand-in player; made-up words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayOnly, within } from '../public/v5/features/edit/play.only.js';
import { world } from './v5-over-fixture.js';

function desk(over = {}) {
  const told = [];
  let changes = 0;
  let paused = true;
  const player = { ready: () => over.ready !== false, play: () => { paused = false; told.push('play'); }, stop: () => { paused = true; told.push('stop'); }, seek: (t) => told.push(`seek ${t}`), paused: () => paused };
  const { doc, clock } = world(over);
  const only = createPlayOnly({ state: () => ({ doc, clock }), player, changed: () => { changes += 1; } });
  return { only, told, player, changes: () => changes };
}
const about = (parts) => parts.map(({ from, to, rate = 1 }) => [Math.round(from * 100) / 100, Math.round(to * 100) / 100, rate]);

test('it goes to the first of the words and plays up to the last, without the cut ones', () => {
  const { only, told } = desk({ cut: [[6, 7]] });
  assert.equal(only.parts(), null, 'nothing chosen: the whole video');
  only.start('sel', { fromWord: 4, toWord: 9 });
  assert.deepEqual(told, ['stop', 'seek 2', 'play']);
  assert.equal(only.key(), 'sel');
  assert.deepEqual(about(only.parts()), [[2, 2.95, 1], [3.95, 4.9, 1]], 'with the quiet the video keeps at the cut');
});

test('a faster video plays them faster here too', () => {
  const { only } = desk({ speed: 1.2 });
  only.start('sel', { fromWord: 4, toWord: 5 });
  assert.deepEqual(about(only.parts()), [[2, 2.9, 1.2]]);
});

test('when they are over, the whole video is there again; the stop before the start does not count', () => {
  const { only, player, changes } = desk();
  only.start('sel', { fromWord: 4, toWord: 9 });
  only.playing(false); // told late: the player plays already
  assert.equal(only.key(), 'sel');
  player.stop();
  only.playing(false);
  assert.equal(only.key(), null);
  assert.equal(only.parts(), null);
  assert.equal(changes(), 2);
});

test('Play, or a press on the recording, gives him the whole video back at once', () => {
  const { only, changes } = desk();
  only.start('sel', { fromWord: 4, toWord: 9 });
  only.release();
  only.release();
  assert.equal(only.parts(), null);
  assert.equal(changes(), 2, 'said once');
});

test('without a video on the page nothing starts', () => {
  const { only, told, changes } = desk({ ready: false });
  assert.equal(only.can(), false);
  only.start('sel', { fromWord: 4, toWord: 9 });
  assert.deepEqual([only.key(), told, changes()], [null, [], 0]);
  assert.equal(desk().only.can(), true);
});

test('a stretch that ends between two words keeps what is inside', () => {
  assert.deepEqual(within([{ from: 0, to: 4 }, { from: 5, to: 9, rate: 1.5 }, { from: 10, to: 12 }], { from: 3, to: 6 }), [{ from: 3, to: 4 }, { from: 5, to: 6, rate: 1.5 }]);
});
