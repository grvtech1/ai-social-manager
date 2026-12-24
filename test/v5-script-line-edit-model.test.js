// UI3 step 4, part A: the rules of editing the words of one script line by hand (line-edit.model.js). Pure and immutable.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { LINE_EDIT } from '../public/v5/strings/en.line-edit.js';
import { WORDS_MAX, WORDS_MIN, canEditLine, checkWords, cleanWords, editConfirm, editResult, sameWords } from '../public/v5/features/script/line-edit.model.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const state = (o = {}, kind = 'free') => fromLooks({ ...DATA, lineVoice: kind }, o);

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

test('checkWords: a letter or a digit is needed; control and direction characters are refused; the joiners Hindi uses are fine', () => {
  assert.equal(checkWords('!!! ... ???').error, 'Write a few words.');
  assert.equal(checkWords('12').ok, true);
  const hidden = 'These words hold a hidden character. Remove it and try again.';
  for (const bad of ['fine\u0000 words', 'fine\u0007 words', 'fine \u202Ewords', 'fine \u2066words\u2069', 'fine\u200E words', 'fine\u061C words']) {
    assert.deepEqual(checkWords(bad), { ok: false, error: hidden }, JSON.stringify(bad));
  }
  assert.equal(checkWords('\u0915\u094D\u200D\u0937 aur \u0915\u094D\u200C\u0937').ok, true);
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

test('canEditLine: not the first line (its words are the hook), not on the phone, not when his own recording plays', () => {
  const s = state();
  assert.equal(canEditLine(s, s.lines[0].lineId), false);
  assert.equal(canEditLine(s, s.lines[1].lineId), true);
  assert.equal(canEditLine(s, 'nope'), false);
  const phone = fromLooks({ ...DATA, canWrite: false });
  assert.equal(canEditLine(phone, phone.lines[1].lineId), false);
  for (const kind of ['own', 'baked']) {
    const blocked = state({}, kind);
    assert.equal(canEditLine(blocked, blocked.lines[1].lineId), false, kind);
  }
});

const OK = ' The OK is taken back. The video needs a new OK.';
const POST = ' Your scheduled post will stop.';

test('the question says what a save does to the video and its voice, by the kind of voice', () => {
  const made = 'This makes a new version, and the video is made again.';
  const plain = editConfirm(state());
  assert.equal(plain.title, 'Save these words?');
  assert.equal(plain.yes, 'Save the new words');
  assert.equal(plain.no, 'Keep the old words');
  assert.equal(plain.why, `${made} The voice of the whole video is made again.`);
  assert.equal(editConfirm(state({}, 'paid')).why, `${made} The voice of the whole video may be made again with a paid voice service. That costs credits.`);
  assert.equal(
    editConfirm(state({}, 'stored')).why,
    'This makes a new version. If the saved AI voice no longer matches the new words, the video is not made again yet. To make a new voice, open this video in the older app, choose AI voice video and press Start. That can use cloud time. It also takes your presenter off the video and plans the pictures again, so some may change.',
  );
  assert.equal(
    editConfirm(state({}, 'animated')).why,
    'This makes a new version, but the video is not made again yet. The old voice would still be used, so make a new voice first: open this video in the older app, choose AI voice video and press Start. Then press Make animated video. A new voice also takes your presenter off the video and plans the pictures again, so some may change.',
  );
  assert.equal(editConfirm(state({}, 'waiting')).why, 'This makes a new version. The video is made once you add what it is waiting for.');
});

test('a kind of voice the screen does not know gets the strongest warning (paid)', () => {
  const unknown = fromLooks({ ...DATA, lineVoice: 'something-new' });
  assert.equal(unknown.voice.kind, 'unknown');
  assert.equal(editConfirm(unknown).why, editConfirm(state({}, 'paid')).why);
  assert.equal(editConfirm(fromLooks({ ...DATA, lineVoice: undefined })).why, editConfirm(state({}, 'paid')).why);
});

test('the OK and the scheduled post are added after the voice sentence', () => {
  const free = editConfirm(state()).why;
  assert.equal(editConfirm(state({ approved: true })).why, `${free}${OK}`);
  assert.equal(editConfirm(state({ approved: true, scheduled: true })).why, `${free}${OK}${POST}`);
  assert.equal(editConfirm(state({ approved: true, scheduled: true }, 'stored')).why, `${editConfirm(state({}, 'stored')).why}${OK}${POST}`);
});

test('the question is frozen and does not change the state', () => {
  const s = state({ approved: true });
  const before = JSON.stringify(s);
  assert.ok(Object.isFrozen(editConfirm(s)));
  assert.equal(JSON.stringify(s), before);
});

test('editResult: what the screen says after the server answers', () => {
  assert.equal(editResult({ queued: true, approvalTakenBack: false, postsStopped: 0, dropped: [] }), 'Words saved. The video is being made again.');
  assert.equal(editResult({ queued: true, approvalTakenBack: true, postsStopped: 0, dropped: [] }), 'Words saved. The video is being made again. The OK is taken back.');
  assert.equal(editResult({ queued: true, approvalTakenBack: true, postsStopped: 1, dropped: [] }), 'Words saved. The video is being made again. The OK is taken back. Your scheduled post was stopped.');
  assert.equal(editResult({ queued: true, approvalTakenBack: true, postsStopped: 2, dropped: [] }), 'Words saved. The video is being made again. The OK is taken back. 2 scheduled posts were stopped.');
  assert.equal(editResult({ waitingFor: 'a new AI voice', approvalTakenBack: false, dropped: [] }), 'Words saved. The video is not made again yet. It waits for a new AI voice.');
  assert.equal(editResult({ waitingFor: 'a new animated video', approvalTakenBack: true, dropped: [] }), 'Words saved. The video is not made again yet. It waits for a new animated video. The OK is taken back.');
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
    assert.doesNotMatch(text, /\b(api|json|http|server|stale|undefined|null|request|payload|error code|kaggle|\d{3} )\b/i, text);
    for (const sentence of text.split(/(?<=[.?!])\s+/)) assert.ok(sentence.split(/\s+/).length <= 30, sentence);
  }
});

test('a finished file is named with the own words of the app for it', () => {
  assert.equal(LINE_EDIT.baked, 'This video was brought in as a finished file. Make changes in the original project.');
});
