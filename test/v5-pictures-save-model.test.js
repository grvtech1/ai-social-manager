// UI3 step 9 (S4): the status line of the autosave in words, true at every moment, and why Approve waits. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { approveBlock, statusOf } from '../public/v5/features/pictures/picture.save.model.js';

const st = (over = {}) => ({ phase: 'idle', error: '', unknown: false, conflict: null, inflight: false, ...over });

test('every phase has its sentence; idle says nothing', () => {
  assert.deepEqual(statusOf(st()), { text: '', kind: 'quiet', action: null, alert: false });
  assert.match(statusOf(st({ phase: 'waiting' })).text, /Not saved yet\. It saves by itself when you pause/);
  assert.equal(statusOf(st({ phase: 'saving' })).text, 'Saving…');
  assert.equal(statusOf(st({ phase: 'saving' })).kind, 'busy');
  assert.equal(statusOf(st({ phase: 'saved' })).text, 'Saved.');
  assert.equal(statusOf(st({ phase: 'drawing' })).text, 'Saved. Drawing the new pictures…');
  assert.match(statusOf(st({ phase: 'checking' })).text, /Checking/);
});

test('not saved: the server\u2019s own reason and Try again; a lost reply says nothing went again and offers Check and try again; a conflict has its own panel', () => {
  const failed = statusOf(st({ phase: 'failed', error: 'A link cannot be in the text.' }));
  assert.equal(failed.text, 'Not saved. A link cannot be in the text.');
  assert.deepEqual(failed.action, { key: 'retry', label: 'Try again' });
  assert.equal(failed.alert, true);
  const unknown = statusOf(st({ phase: 'failed', unknown: true, error: 'x' }));
  assert.match(unknown.text, /Not saved\. We could not tell if the last change went through, so nothing was sent again/);
  assert.deepEqual(unknown.action, { key: 'retry', label: 'Check and try again' });
  const conflict = statusOf(st({ phase: 'conflict', conflict: {} }));
  assert.match(conflict.text, /Not saved\. This post changed since you opened it/);
  assert.equal(conflict.action, null);
  assert.equal(conflict.alert, true);
});

test('a reason is shown as text only: it is the view\u2019s job to escape it, and a markup-looking reason stays text here', () => {
  assert.equal(statusOf(st({ phase: 'failed', error: '<b>x</b>' })).text, 'Not saved. <b>x</b>');
});

test('Approve waits with a reason while text is not saved, while pictures are drawn and while a conflict is open; otherwise it does not', () => {
  assert.equal(approveBlock(st(), false), '');
  assert.equal(approveBlock(st({ phase: 'saved' }), false), '');
  assert.match(approveBlock(st({ phase: 'waiting' }), true), /not saved yet/i);
  assert.match(approveBlock(st({ phase: 'saving' }), true), /not saved yet/i);
  assert.match(approveBlock(st({ phase: 'failed' }), true), /could not be saved/i); // a failed save is not a wait: it names what to do
  assert.match(approveBlock(st({ phase: 'drawing' }), false), /drawn/i);
  assert.match(approveBlock(st({ phase: 'conflict', conflict: {} }), true), /which version/i);
});

test('a refused text: the page\u2019s words with the place, no Try again (the same text would be refused again), and it saves by itself when fixed', () => {
  const refusal = { text: 'Slide 1, Hook is too long: 92 of 80 characters.', lines: [] };
  const s = statusOf(st({ phase: 'failed', refused: true, error: 'The post is not valid: slides.0.hook: Too big', refusal }));
  assert.equal(s.text, 'Not saved. Slide 1, Hook is too long: 92 of 80 characters. Fix it and it saves by itself.');
  assert.equal(s.action, null);
  assert.equal(s.alert, true);
});

test('Approve after a failed save does not say "wait" for a Saved that never comes: a refused text says what to fix, any other failure says Try again', () => {
  const refusal = { text: 'Slide 2, Text cannot be empty.', lines: [] };
  assert.equal(approveBlock(st({ phase: 'failed', refused: true }), true, refusal), 'Fix the text first: Slide 2, Text cannot be empty.');
  assert.equal(approveBlock(st({ phase: 'failed' }), true), 'The last change could not be saved. Press Try again first.');
  assert.doesNotMatch(approveBlock(st({ phase: 'failed' }), true), /wait/i);
});
