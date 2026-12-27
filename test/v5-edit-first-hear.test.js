// Listening to a question's lines (public/v5/features/edit/first.hear.model.js) and the player that goes on by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answerOf, endsInCuts, goOn, hearAside, heardLines, isAtEnd, isAway, keepAt, pieceOf, playedTo, progressOf, startHearing } from '../public/v5/features/edit/first.hear.model.js';
import { createPlayer } from '../public/v5/features/edit/edit.player.js';
import { fakeVideo } from './v5-edit-route-kit.js';

const PIECES = [{ id: 'a', from: 10, to: 14, rate: 1.5 }, { id: 'b', from: 3, to: 6, rate: 1.5 }, { id: 'c', from: 20, to: 23, rate: 1.5 }];
const start = () => startHearing('again', PIECES);

test('the lines play one after another, in any order of time, and then it is over', () => {
  const second = goOn(start());
  assert.equal(pieceOf(second).id, 'b');
  assert.equal(goOn(goOn(second)), null);
  assert.ok(endsInCuts(second) && !endsInCuts(startHearing('out', PIECES)));
});

test('"Keep this one" means the line that plays; in the first second of the next line, the one before', () => {
  const b = goOn(start());
  assert.deepEqual(keepAt(b, 5).kept, ['b']);
  assert.deepEqual(keepAt(b, 3.9).kept, ['a'], 'a late press');
  assert.deepEqual(keepAt(keepAt(b, 3.9), 4).kept, ['a', 'b'], 'the one before is kept already');
  assert.deepEqual(keepAt(goOn(start(), { ranOn: false }), 3.2).kept, ['b'], 'he went to this line himself');
  assert.deepEqual(keepAt(keepAt(b, 5), 5.5).kept, [], 'a second press takes it back');
});

test('at the end what he did not keep leaves, and only what is still asked about', () => {
  const h = keepAt(goOn(start()), 5);
  assert.deepEqual(answerOf(h, ['a', 'b', 'c']), { drop: ['a', 'c'], keep: ['b'] });
  assert.deepEqual(answerOf(h, ['b', 'c']), { drop: ['c'], keep: ['b'] });
});

test('a line in between is heard, then the same line again from its start', () => {
  const h = hearAside(goOn(start()), { from: 40, to: 42, rate: 1.5 });
  assert.equal(pieceOf(h).from, 40);
  assert.equal(pieceOf(goOn(h)).id, 'b');
  assert.deepEqual(keepAt(goOn(h), 3.1).kept, ['b']);
});

test('a line is heard when 80 of 100 of it played; a jump is no playing', () => {
  const run = (h, from, to) => { let x = playedTo(h, from); for (let t = from; t < to; t += 0.1) x = playedTo(x, t + 0.1); return x; };
  assert.deepEqual(heardLines(run(start(), 10, 13.4)), ['a']);
  assert.deepEqual(heardLines(run(start(), 10, 12)), []);
  assert.deepEqual(heardLines(playedTo(playedTo(start(), 10), 13.9)), []);
});

test('where it is, and when somebody moved the player', () => {
  assert.equal(progressOf(start(), 12), 0.2);
  assert.ok(isAway(start(), 30) && isAway(start(), 2) && !isAway(start(), 14.1));
  assert.ok(isAtEnd(start(), 13.96) && !isAtEnd(start(), 12));
});

test('the player asks what comes after the last stretch, and goes on without stopping', async () => {
  const video = fakeVideo();
  const states = [];
  const frames = [];
  let at = PIECES[0];
  let after = PIECES[1];
  const player = createPlayer({ video, spans: () => [at], onTime: () => {}, onState: (p) => states.push(p), signal: undefined,
    onEnd: () => { if (!after) return null; at = after; after = null; return at.from; },
    frames: { requestAnimationFrame: (fn) => frames.push(fn), cancelAnimationFrame: () => {} } });
  video.currentTime = 10;
  player.toggle();
  frames.shift()();
  assert.equal(video.playbackRate, 1.5);
  video.currentTime = 14.01;
  frames.shift()();
  assert.deepEqual([video.currentTime, video.paused, states], [3, false, [true]]);
  video.currentTime = 6.01;
  frames.shift()();
  assert.deepEqual([video.paused, states], [true, [true, false]]);
});
