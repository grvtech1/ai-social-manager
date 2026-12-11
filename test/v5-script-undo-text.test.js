// App v5 P1B (PR B5): what the screen says after POST /api/ai-picks/:id/undo answers, and the address of the Make step. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { undoText } from '../public/v5/features/script/undo.model.js';
import { makeHref, lineFromAnswer } from '../public/v5/features/script/script.data.js';

test('undoText (looks): taken back; his own picks that were kept are counted (a list or a number)', () => {
  assert.equal(undoText({ kind: 'look', restored: 5, kept: [] }), 'Looks taken back.');
  assert.equal(undoText({ kind: 'look', restored: 5 }), 'Looks taken back.');
  assert.equal(undoText({ kind: 'look', restored: 3, kept: ['s3'] }), 'Looks taken back. One of your own picks was kept.');
  assert.equal(undoText({ kind: 'look', restored: 3, kept: ['s3', 's4'] }), 'Looks taken back. 2 of your own picks were kept.');
  assert.equal(undoText({ kind: 'look', restored: 3, kept: 3 }), 'Looks taken back. 3 of your own picks were kept.');
});

test('undoText (hook): put back; a new OK and a new render are named when the OK was taken away', () => {
  assert.equal(undoText({ kind: 'hook', approvalRevoked: false }), 'Hook put back. The video is being made again.');
  assert.equal(undoText({ kind: 'hook', approvalRevoked: true }), 'Hook put back. The video needs a new OK and is being made again.');
});

test('undoText: any other answer is a plain "Done."; nothing throws on an empty answer', () => {
  assert.equal(undoText({ kind: 'cover' }), 'Cover put back.');
  assert.equal(undoText(null), 'Done.');
  assert.equal(undoText({}), 'Done.');
});

test('makeHref: Next: Make opens the video page of the second interface for this id (the id is encoded)', () => {
  assert.equal(makeHref('cnt_1'), '/?ui=2#/videos/cnt_1');
  assert.equal(makeHref('a b&c'), '/?ui=2#/videos/a%20b%26c');
});

test('lineFromAnswer: the line the server answered to PUT, cleaned like every line; anything else is null (the screen reloads)', () => {
  const raw = { lineId: 's3', n: 3, role: 'point', narration: 'x', at: 9, look: 'riso', source: 'owner', reason: '', rev: 4, frame: { kind: 'sample', url: '/v5/looks/riso.jpg', text: null, real: false }, pickId: null };
  const line = lineFromAnswer({ line: raw });
  assert.deepEqual(line, raw);
  assert.ok(Object.isFrozen(line));
  assert.equal(lineFromAnswer(null), null);
  assert.equal(lineFromAnswer({}), null);
  assert.equal(lineFromAnswer({ line: { n: 1 } }), null);
});
