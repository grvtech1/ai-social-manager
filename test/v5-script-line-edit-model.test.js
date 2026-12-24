// UI3 step 4, part A: the rules of editing the words of one script line by hand (line-edit.model.js). Pure and immutable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { LINE_EDIT } from '../public/v5/strings/en.line-edit.js';
import { WORDS_MAX, WORDS_MIN, canEditLine, checkWords, cleanWords, editConfirm, editResult, sameWords } from '../public/v5/features/script/line-edit.model.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = (o = {}) => fromLooks(DATA, o);

test('cleanWords makes line breaks and runs of spaces one space and trims both ends, as the server keeps the words', () => {
  assert.equal(cleanWords('  one \n two   three  '), 'one two three');
  assert.equal(cleanWords(undefined), '');
  assert.equal(cleanWords(42), '42');
});

test('checkWords: a few words are needed, 400 letters at most, counted after cleaning', () => {
  assert.equal(WORDS_MIN, 2);
  assert.equal(WORDS_MAX, 400);
  assert.deepEqual(checkWords('  a  '), { ok: false, error: 'Write a few words.' });
  assert.deepEqual(checkWords('   '), { ok: false, error: 'Write a few words.' });
  assert.deepEqual(checkWords('ok'), { ok: true, words: 'ok' });
  assert.deepEqual(checkWords('y'.repeat(400)), { ok: true, words: 'y'.repeat(400) });
  assert.deepEqual(checkWords('y'.repeat(401)), { ok: false, error: 'Use 400 letters at most.' });
  assert.deepEqual(checkWords(`${'y '.repeat(150)}\n\n  `), { ok: true, words: 'y '.repeat(150).trim() });
});

test('checkWords answers are frozen', () => {
  assert.ok(Object.isFrozen(checkWords('fine words')));
  assert.ok(Object.isFrozen(checkWords('')));
});

test('sameWords: the words the line has now, compared after cleaning', () => {
  const line = state().lines[1];
  assert.equal(sameWords(line, ` ${line.narration}\n`), true);
  assert.equal(sameWords(line, `${line.narration} more`), false);
});

test('canEditLine: not the first line (its words are the hook), and not on the phone', () => {
  const s = state();
  assert.equal(canEditLine(s, s.lines[0].lineId), false);
  assert.equal(canEditLine(s, s.lines[1].lineId), true);
  assert.equal(canEditLine(s, 'nope'), false);
  const phone = fromLooks({ ...DATA, canWrite: false });
  assert.equal(canEditLine(phone, phone.lines[1].lineId), false);
});

test('the question says what a save does, in four steps: no OK, OK given, scheduled, paid voice', () => {
  const base = 'This makes a new version, and the video is made again. The voice for this line is made again.';
  const plain = editConfirm(state());
  assert.equal(plain.title, 'Save these words?');
  assert.equal(plain.why, base);
  assert.equal(plain.yes, 'Save the new words');
  assert.equal(plain.no, 'Keep the old words');
  const ok = editConfirm(state({ approved: true }));
  assert.equal(ok.why, `${base} The OK is taken back. The video needs a new OK.`);
  const scheduled = editConfirm(state({ approved: true, scheduled: true }));
  assert.equal(scheduled.why, `${base} The OK is taken back. The video needs a new OK. Your scheduled post will stop.`);
  const paid = editConfirm(state({ paidVoice: true }));
  assert.equal(paid.why, `${base} The voice may be made again with a paid voice service. That costs credits.`);
  const all = editConfirm(state({ approved: true, scheduled: true, paidVoice: true }));
  assert.equal(all.why, `${base} The OK is taken back. The video needs a new OK. Your scheduled post will stop. The voice may be made again with a paid voice service. That costs credits.`);
});

test('the question is frozen and does not change the state', () => {
  const s = state({ approved: true });
  const before = JSON.stringify(s);
  assert.ok(Object.isFrozen(editConfirm(s)));
  assert.equal(JSON.stringify(s), before);
});

test('editResult: what the screen says after the server answers', () => {
  assert.equal(editResult({ queued: true, approvalTakenBack: false, dropped: [] }), 'Words saved. The video is being made again.');
  assert.equal(editResult({ queued: true, approvalTakenBack: true, dropped: [] }), 'Words saved. The video is being made again. The OK is taken back.');
  assert.equal(editResult({ waitingFor: 'your camera clip', approvalTakenBack: false, dropped: [] }), 'Words saved. The video is made once your camera clip is there.');
  assert.equal(editResult({ unchanged: true }), 'These words are already in the script.');
  assert.equal(editResult(undefined), 'Words saved. The video is being made again.');
  assert.equal(
    editResult({ queued: true, approvalTakenBack: false, dropped: ['Workflow', 'July'] }),
    'Words saved. The video is being made again. These no longer match the new words and were left out: "Workflow", "July".',
  );
});

test('the strings are simple English: short sentences, no code words', () => {
  const all = [];
  const walk = (v) => (typeof v === 'string' ? all.push(v) : Object.values(v).forEach(walk));
  walk(LINE_EDIT);
  assert.ok(all.length > 10);
  for (const text of all) {
    assert.doesNotMatch(text, /\b(api|json|http|server|stale|undefined|null|request|payload|error code|\d{3} )\b/i, text);
    for (const sentence of text.split(/(?<=[.?!])\s+/)) assert.ok(sentence.split(/\s+/).length <= 25, sentence);
  }
});
