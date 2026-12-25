// UI3 step 6: the take book-keeping of the recorder: several takes per line, the pick, what is saved and what is not, the level meter.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../public/v5/features/record/capture.model.js';

const take = (id, extra = {}) => ({ id, url: `blob:${id}`, seconds: 4.2, bytes: 1000, source: 'voice', ...extra });

test('it starts idle, voice only, with nothing recorded', () => {
  const s = C.initial();
  assert.equal(s.phase, 'idle');
  assert.equal(s.source, 'voice');
  assert.deepEqual(C.unsaved(s), []);
  assert.ok(Object.isFrozen(s));
});

test('the phases follow one path and a problem stops it with its key', () => {
  let s = C.asking(C.initial());
  assert.equal(s.phase, 'asking');
  s = C.ready(s, { mics: [{ id: 'm1', label: 'Desk mic' }], cams: [], micId: 'm1', camId: '' });
  assert.equal(s.phase, 'ready');
  assert.equal(s.micId, 'm1');
  s = C.counting(s, 3);
  assert.deepEqual([s.phase, s.count], ['counting', 3]);
  s = C.recording(s);
  assert.deepEqual([s.phase, s.seconds], ['recording', 0]);
  s = C.elapsed(s, 7.4);
  assert.equal(s.seconds, 7.4);
  s = C.failed(s, 'recorder', 'x');
  assert.deepEqual([s.phase, s.problem.key, s.problem.why], ['problem', 'recorder', 'x']);
  assert.equal(C.ready(s, { mics: [], cams: [], micId: '', camId: '' }).problem, null, 'ready clears the problem');
});

test('changing voice or camera forgets the open devices and goes back to idle (the next press asks again)', () => {
  const s = C.ready(C.asking(C.initial()), { mics: [], cams: [], micId: '', camId: '' });
  const t = C.withSource(s, 'camera');
  assert.equal(t.source, 'camera');
  assert.equal(t.phase, 'idle');
  assert.equal(C.withSource(s, 'nonsense').source, 'voice');
});

test('takes of one line are kept per line, newest last, and the newest is the one on show', () => {
  let s = C.initial();
  s = C.addTake(s, 2, take('a'));
  s = C.addTake(s, 2, take('b'));
  s = C.addTake(s, 3, take('c'));
  assert.deepEqual(C.takesOf(s, 2).map((t) => t.id), ['a', 'b']);
  assert.deepEqual(C.takesOf(s, 3).map((t) => t.id), ['c']);
  assert.deepEqual(C.takesOf(s, 9), []);
  assert.equal(C.chosenOf(s, 2).id, 'b');
  assert.equal(C.unsaved(s).length, 3);
});

test('he can pick another take; a pick of a take that is not there is ignored', () => {
  let s = C.addTake(C.addTake(C.initial(), 0, take('a')), 0, take('b'));
  s = C.pick(s, 0, 'a');
  assert.equal(C.chosenOf(s, 0).id, 'a');
  assert.equal(C.pick(s, 0, 'zzz'), s);
});

test('no more than five takes of a line: the sixth is refused, never a take silently dropped', () => {
  let s = C.initial();
  for (let i = 0; i < C.MAX_TAKES; i += 1) { assert.equal(C.canAdd(s, 1), true); s = C.addTake(s, 1, take(`t${i}`)); }
  assert.equal(C.canAdd(s, 1), false);
  assert.equal(C.takesOf(C.addTake(s, 1, take('x')), 1).length, C.MAX_TAKES);
  assert.equal(C.canAdd(s, 2), true);
});

test('deleting a take removes it and the pick moves to the newest left', () => {
  let s = C.addTake(C.addTake(C.addTake(C.initial(), 0, take('a')), 0, take('b')), 0, take('c'));
  s = C.removeTake(s, 0, 'c');
  assert.deepEqual(C.takesOf(s, 0).map((t) => t.id), ['a', 'b']);
  assert.equal(C.chosenOf(s, 0).id, 'b');
  s = C.removeTake(C.removeTake(s, 0, 'a'), 0, 'b');
  assert.equal(C.chosenOf(s, 0), null);
  assert.deepEqual(C.unsaved(s), []);
});

test('a saved take is no longer unsaved, cannot be deleted here, and marks its line as saved', () => {
  let s = C.addTake(C.addTake(C.initial(), 0, take('a')), 0, take('b'));
  s = C.saving(s, 'a');
  assert.equal(s.savingId, 'a');
  s = C.saved(s, 0, 'a');
  assert.equal(s.savingId, '');
  assert.equal(C.lineSaved(s, 0), true);
  assert.equal(C.lineSaved(s, 1), false);
  assert.deepEqual(C.unsaved(s).map((u) => u.take.id), ['b'], 'the other take of the line was not used and is still his to keep or delete');
  assert.equal(C.removeTake(s, 0, 'a'), s, 'a saved take stays in the list');
});

test('a failed save keeps the take and says why', () => {
  let s = C.addTake(C.initial(), 0, take('a'));
  s = C.saveFailed(C.saving(s, 'a'), 'full', 'no room');
  assert.equal(s.savingId, '');
  assert.deepEqual(s.saveProblem, { key: 'full', why: 'no room' });
  assert.equal(C.unsaved(s).length, 1);
  assert.equal(C.saving(s, 'a').saveProblem, null, 'trying again clears the problem');
});

test('the level meter reads the loudness of the samples (128 is silence) between 0 and 1', () => {
  assert.equal(C.levelOf(new Uint8Array([128, 128, 128])), 0);
  assert.equal(C.levelOf(new Uint8Array([])), 0);
  const loud = C.levelOf(new Uint8Array([255, 0, 255, 0]));
  assert.ok(loud > 0.9 && loud <= 1);
  const soft = C.levelOf(new Uint8Array([138, 118, 138, 118]));
  assert.ok(soft > 0 && soft < 0.2);
});

test('a take with no length or no data is empty', () => {
  assert.equal(C.isEmptyTake({ bytes: 0, seconds: 3 }), true);
  assert.equal(C.isEmptyTake({ bytes: 500, seconds: 0 }), true);
  assert.equal(C.isEmptyTake({ bytes: 500, seconds: 0.3 }), true);
  assert.equal(C.isEmptyTake({ bytes: 500, seconds: 2 }), false);
});

test('the clock reads minutes and seconds', () => {
  assert.equal(C.clock(0), '0:00');
  assert.equal(C.clock(7.4), '0:07');
  assert.equal(C.clock(75), '1:15');
});

test('size limits follow the server: 60 MB for a voice narration, 600 MB for a camera take; a warning from 80%, full at the limit', () => {
  assert.equal(C.limitOf('voice'), 60e6);
  assert.equal(C.limitOf('camera'), 600e6);
  assert.equal(C.limitStatus('voice', 10e6), 'ok');
  assert.equal(C.limitStatus('voice', 47.9e6), 'ok');
  assert.equal(C.limitStatus('voice', 48e6), 'warn');
  assert.equal(C.limitStatus('voice', 53.9e6), 'warn');
  assert.equal(C.limitStatus('voice', 54e6), 'full', 'it stops at 90% so the last chunk still fits');
  assert.equal(C.limitStatus('voice', 60e6), 'full');
  assert.equal(C.limitStatus('camera', 480e6), 'warn');
  assert.equal(C.limitStatus('camera', 539e6), 'warn');
  assert.equal(C.limitStatus('camera', 540e6), 'full');
  assert.equal(C.limitStatus('camera', 700e6), 'full');
});

test('the size reads in plain units', () => {
  assert.equal(C.sizeText(0), '0 KB');
  assert.equal(C.sizeText(512_000), '500 KB');
  assert.equal(C.sizeText(3_200_000), '3.1 MB');
  assert.equal(C.sizeText(250e6), '238.4 MB');
});

test('while recording the state carries the bytes so far, and a notice can be set and cleared', () => {
  let s = C.recording(C.initial());
  assert.equal(s.bytes, 0);
  s = C.progress(s, 7.4, 1_500_000);
  assert.deepEqual([s.seconds, s.bytes], [7.4, 1_500_000]);
  s = C.withNotice(s, 'limit');
  assert.equal(s.notice, 'limit');
  assert.equal(C.recording(s).notice, '', 'a new recording clears it');
  assert.equal(C.counting(C.withNotice(C.initial(), 'limit'), 3).notice, '');
});

test('a saved take lets go of its picture or sound: the server has it, so the page does not hold it in memory', () => {
  let s = C.addTake(C.withSource(C.initial(), 'camera'), 0, { id: 'a', url: 'blob:a', seconds: 5, bytes: 9e6, source: 'camera' });
  s = C.saved(s, 0, 'a');
  assert.deepEqual([s.takes[0][0].used, s.takes[0][0].url], [true, '']);
});

test('what waits unsaved in the page is capped in total, with its own reason', () => {
  const big = (id) => ({ id, url: `blob:${id}`, seconds: 60, bytes: 200e6, source: 'camera' });
  let s = C.withSource(C.initial(), 'camera');
  s = C.addTake(s, 0, big('a'));
  assert.equal(C.canAdd(s, 1), true);
  assert.equal(C.keptBytes(s), 200e6);
  s = C.addTake(s, 1, big('b'));
  assert.equal(C.canAdd(s, 2), false, '400 MB waiting is the cap');
  assert.equal(C.whyNoAdd(s, 2), 'memory');
  assert.equal(C.whyNoAdd(s, 1), 'memory');
  s = C.saved(s, 0, 'a');
  assert.equal(C.keptBytes(s), 200e6, 'a saved take no longer counts');
  assert.equal(C.canAdd(s, 2), true);
  let many = C.withSource(C.initial(), 'voice');
  for (let i = 0; i < C.MAX_TAKES; i += 1) many = C.addTake(many, C.WHOLE, { id: `t${i}`, url: 'u', seconds: 3, bytes: 10, source: 'voice' });
  assert.equal(C.whyNoAdd(many, C.WHOLE), 'count');
});

test('a save problem can be cleared without touching the take', () => {
  let s = C.addTake(C.withSource(C.initial(), 'camera'), 0, { id: 'a', url: 'u', seconds: 5, bytes: 9, source: 'camera' });
  s = C.saveFailed(C.saving(s, 'a'), 'unchecked', '');
  const c = C.clearSaveProblem(s);
  assert.equal(c.saveProblem, null);
  assert.equal(c.takes[0].length, 1);
});
