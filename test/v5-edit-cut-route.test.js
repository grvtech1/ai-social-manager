// Cutting at his pace, on the REAL Edit route (stand-in page, real command function). What he chooses goes out with one press, sentences and single words together: ONE change
// that is saved whole or not at all, so one Undo takes it back. The keys do the same as the bar. Why something could not be done stands under the sentence he pressed.
// The recording: hook:1 = words 0-7, hook:2 = 8-15, s2:1 = 16-23, s2:2 = 24-31, s3:1 = 32-39, s3:2 = 40-47.
import test from 'node:test';
import assert from 'node:assert/strict';
import { open } from './v5-edit-route-kit.js';
import { baseProject } from './edit-diff-helpers.js';

const sent = (p) => p.writes.map((w) => w.path.split('/').pop());
const commands = (p, n = -1) => { const { body } = p.writes.at(n); return body.commands ?? [body.command]; };
const out = (p) => p.truth().takePlan.lines.filter((l) => l.status === 'dropped').map((l) => l.id);
const doc = (p) => p.shown('#e-doc');
const struck = (p) => [...doc(p).matchAll(/data-w="(\d+)"[^>]*aria-pressed="true"/g)].map((m) => Number(m[1]));
const gone = (p) => [...doc(p).matchAll(/class="ln[^"]*dropped[^"]*"[^>]*data-line="(\d+)"/g)].map((m) => Number(m[1]));
const strip = (p) => doc(p).match(/<div class="estrip">[\s\S]*?(?=<div class="(?:ln|edock)|<\/div>$)/)?.[0] ?? '';
const said = (p) => doc(p).match(/<div class="esaid" role="alert"><p class="say bad">([^<]*)<\/p>/)?.[1] ?? null;
/** The number of the sentence the strip stands under. */
const under = (p) => Number(doc(p).split('<div class="estrip">')[0].match(/data-line="(\d+)"(?![\s\S]*data-line=")/)?.[1] ?? NaN);
const focused = (p) => Number(p.active().match(/data-w="(\d+)"/)?.[1] ?? NaN);
/** A press on the bar, which stands under sentence `k` as on the real page. */
const bar = (p, what, k) => p.click({ sel: what }, { closest(sel) { return sel === '.tx > *' ? { previousElementSibling: { matches: () => true, dataset: { line: String(k) } } } : this; } });
/** The sentence of a word, and `more` after it, chosen with Shift+Down. */
const choose = async (p, word, more = 0) => { for (let i = 0; i <= more; i += 1) await p.key('ArrowDown', { shift: true, word }); };

test('two sentences and three words: the bar says so, one press sends ONE change, one Undo brings everything back', async (t) => {
  const p = await open(t);
  await choose(p, 16, 1); // s2:1 and s2:2
  assert.match(strip(p), /data-sel="apply">Cut 2 sentences</);
  assert.equal(under(p), 3, 'under the sentence where he stopped');
  await p.key('ArrowLeft', { shift: true, word: 31 }); // one word back
  assert.match(strip(p), /Cut 1 sentence and 7 words</);
  await p.click({ sel: 'apply' });
  assert.deepEqual(sent(p), ['commands']);
  assert.deepEqual(commands(p), [{ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 24, lastWord: 30 }], cut: true }, { type: 'line.decision', lineId: 's2:1', decision: 'drop' }]);
  assert.deepEqual([out(p), gone(p), struck(p).length], [['s2:1'], [2], 7]);
  assert.equal(strip(p), '', 'the bar is gone');
  await p.ctrlZ();
  assert.deepEqual(sent(p), ['commands', 'undo']);
  assert.deepEqual([out(p), gone(p), struck(p)], [[], [], []], 'one Undo for all of it');
});

test('over the border of a point, from the middle of a sentence to the middle of another, and backwards: the same one change', async (t) => {
  const p = await open(t);
  await p.click({ w: '43' }); // the word he starts from is cut
  await p.click({ w: '20' }, { shiftKey: true }); // Shift+click: everything up to here with it
  assert.deepEqual(sent(p), ['command', 'commands']);
  assert.deepEqual(commands(p), [
    { type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 20, lastWord: 23 }, { firstWord: 40, lastWord: 42 }], cut: true },
    { type: 'lines.decision', lineIds: ['s2:2', 's3:1'], decision: 'drop' },
  ]);
  assert.deepEqual(out(p), ['s2:2', 's3:1']);
  await p.ctrlZ();
  assert.deepEqual([out(p), struck(p)], [[], [43]], 'the first press is a step of its own');
});

test('words that are out: the bar offers Put back, for sentences and words together, in one change', async (t) => {
  const p = await open(t);
  await choose(p, 24);
  await p.key('Delete');
  await p.key('ArrowRight', { shift: true, word: 32 });
  await p.key('Delete');
  assert.deepEqual([gone(p), struck(p)], [[3], [32, 33]]);
  for (let i = 0; i < 9; i += 1) await p.key('ArrowLeft', { shift: true, word: 33 }); // up to the first word of the sentence that is out
  assert.match(strip(p), /data-sel="apply">Put back 1 sentence and 2 words</);
  assert.doesNotMatch(strip(p), /data-sel="(?:play|over|fx)"/, 'nothing to hear or to put something over');
  await bar(p, 'apply', 3);
  assert.deepEqual([out(p), gone(p), struck(p)], [[], [], []]);
  assert.equal(sent(p).length, 3, 'one press, one change');
});

test('some of the chosen words are out already: only what is still in goes, and the bar counts only that', async (t) => {
  const p = await open(t);
  await p.click({ w: '18' });
  await p.key('ArrowRight', { shift: true, word: 17 });
  await p.key('ArrowRight', { shift: true, word: 17 });
  assert.match(strip(p), /Cut 2 words</);
  await p.key('Delete');
  assert.deepEqual(commands(p), [{ type: 'words.cut', takeId: 'tk_a', ranges: [{ firstWord: 17, lastWord: 17 }, { firstWord: 19, lastWord: 19 }], cut: true }]);
});

test('Delete cuts the word he is at and goes on to the next one, Backspace to the one before; a held key cuts once', async (t) => {
  const p = await open(t);
  assert.equal(await p.key('Delete', { word: 3 }), true, 'the page takes the key');
  assert.deepEqual([struck(p), focused(p)], [[3], 4]);
  await p.key('Backspace', { word: 4 });
  assert.deepEqual([struck(p), focused(p)], [[3, 4], 2], 'the next word that is still in, before it');
  assert.equal(await p.key('Delete', { word: 5, repeat: true }), true);
  assert.deepEqual([struck(p), sent(p).length], [[3, 4], 2]);
  assert.equal(await p.key('Delete'), false, 'nothing chosen and no word in focus: not our key');
});

test('Delete on something that is out already changes nothing and says so there', async (t) => {
  const p = await open(t);
  await p.key('Delete', { word: 20 });
  await p.key('Delete', { word: 20 });
  assert.equal(sent(p).length, 1);
  assert.equal(said(p), 'This is out of your video already.');
  assert.equal(under(p), 2);
  await p.click({ w: '30' });
  assert.equal(said(p), null, 'it goes with the next thing he does');
});

test('one sentence needs one press: no question', async (t) => {
  const p = await open(t);
  await choose(p, 16);
  await p.click({ sel: 'apply' });
  assert.deepEqual([out(p), sent(p)], [['s2:1'], ['command']]);
  assert.doesNotMatch(doc(p), /data-offer/);
});

test('a card he wrote himself stands on the sentence: the question names it; Keep it leaves everything as it is, the other answer is one change', async (t) => {
  const p = await open(t);
  await p.click({ goline: '2' });
  await p.click({ look: 'text' });
  const before = sent(p).length;
  await choose(p, 16);
  await p.key('Delete');
  assert.equal(sent(p).length, before, 'nothing is sent before he answers');
  assert.match(strip(p), /role="alert"><b>This also takes out your card &quot;A seed holds a tiny plant…&quot;\.<\/b>/);
  assert.match(strip(p), /data-offer="drop">Cut 1 sentence</);
  assert.equal(p.active(), '[data-offer="drop"]', 'Enter says yes');
  await p.click({ offer: 'cancel' });
  assert.equal(sent(p).length, before);
  assert.match(strip(p), /data-sel="apply">Cut 1 sentence</, 'the words stay chosen');
  await p.key('Delete');
  await p.click({ offer: 'drop' });
  assert.equal(sent(p).length, before + 1);
  assert.deepEqual(commands(p).map((c) => c.type), ['insert.clear', 'line.decision']);
  await p.ctrlZ();
  assert.deepEqual(out(p), []);
  assert.match(doc(p), /class="tag lk-text"/, 'the card is back too');
});

/** His card stands on sentence 2 (words 16 to 23), all of it is cut but its last word, and a press on that one asks. */
const askedAtLastWord = async (t) => {
  const p = await open(t);
  await p.click({ goline: '2' });
  await p.click({ look: 'text' });
  for (let word = 16; word < 23; word += 1) await p.key('Delete', { word });
  await p.click({ w: '23' });
  assert.match(strip(p), /data-offer="drop"/);
  return p;
};

test('the question came from a press on a word: after the answer the focus is on that word, not lost', async (t) => {
  const p = await askedAtLastWord(t);
  await p.click({ offer: 'drop' });
  assert.deepEqual([out(p), focused(p)], [['s2:1'], 23]);
});

test('Undo while the question stands: the text is another one, so the question goes and nothing more is cut', async (t) => {
  const p = await askedAtLastWord(t);
  await p.ctrlZ();
  assert.doesNotMatch(doc(p), /data-offer/);
  assert.deepEqual([out(p), struck(p), focused(p)], [[], [16, 17, 18, 19, 20, 21], 23]);
});

test('a web page that shows on a point is named before the last sentence of that point goes', async (t) => {
  const plain = baseProject().package;
  const p = await open(t, { pkg: { ...plain, generation: { ...plain.generation, provider: 'recording' }, scenes: plain.scenes.map((s) => (s.id === 's2' ? { ...s, broll: { kind: 'page', assetId: 'ast_page' } } : s)) } });
  await choose(p, 16, 1);
  await p.key('Delete');
  assert.deepEqual(sent(p), []);
  assert.match(strip(p), /This also takes out the web page that shows there\./);
});

test('the server refuses in the middle of a change: nothing is half saved, the reason stands under the sentence he pressed, and Retry sends the same change', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, { code: 'validation_failed', message: 'Command 2 of 2 failed: The app could not read this sentence.' });
  await choose(p, 16);
  await p.key('ArrowRight', { shift: true, word: 23 });
  await p.key('ArrowRight', { shift: true, word: 23 });
  await bar(p, 'apply', 3);
  assert.deepEqual([out(p), gone(p), struck(p)], [[], [], []]);
  assert.equal(said(p), 'Could not save that change: The app could not read this sentence.', 'the place in the list of commands is nothing to him');
  assert.equal(under(p), 3);
  assert.match(strip(p), /data-retry/);
  assert.doesNotMatch(p.shown('#e-head'), /Could not save/, 'not at the top of the page');
  assert.match(p.text('#e-alert'), /Could not save/, 'and it stays counted');
  await p.click({ retry: '' });
  assert.deepEqual(p.writes[1].body.commands, p.writes[0].body.commands);
  assert.deepEqual([out(p), gone(p), said(p)], [['s2:1'], [2], null]);
});

test('a rule of his video is said, with the way on beside it; it is not a change that got lost', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, { code: 'validation_failed', message: 'This is the only sentence of point 2 of your script.', details: { rule: 'onlyOfPoint' } });
  await choose(p, 16);
  await p.key('Delete');
  assert.equal(said(p), 'This is the only sentence of point 2 of your script.');
  assert.match(strip(p), /<a class="btn sm" href="#\/script\/cnt_1">Open Script<\/a>/);
  assert.doesNotMatch(strip(p), /data-retry/);
  assert.doesNotMatch(p.text('#e-alert'), /Could not save/);
  assert.equal(p.leave(), false, 'leaving the page asks nothing');
});

test('many cuts one after the other: each shows at once while the ones before are still being saved, and all of them are there at the end', async (t) => {
  const p = await open(t);
  p.hold();
  await p.key('Delete', { word: 2 });
  await choose(p, 16);
  await p.key('Delete');
  await choose(p, 32, 1);
  await p.key('ArrowLeft', { shift: true, word: 47 });
  await p.key('Delete');
  assert.equal(p.writes.length, 1, 'one is on its way, the others wait');
  assert.deepEqual([gone(p), struck(p)], [[2, 4], [2, 40, 41, 42, 43, 44, 45, 46]], 'all of it is on the screen');
  await p.release();
  assert.deepEqual([gone(p), struck(p)], [[2, 4], [2, 40, 41, 42, 43, 44, 45, 46]]);
  assert.deepEqual(out(p), ['s2:1', 's3:1']);
  await p.ctrlZ();
  assert.deepEqual([gone(p), struck(p)], [[2], [2]], 'the last press alone');
});

test('a refusal in a row of quick cuts takes back only its own', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, { code: 'validation_failed', message: 'No.' });
  p.hold();
  await choose(p, 16);
  await p.key('Delete');
  await p.key('Delete', { word: 34 });
  await p.release();
  assert.deepEqual([gone(p), struck(p)], [[], [34]]);
});

test('without a mouse: the sentence, one more, out; the focus is on the next word, so he goes on from there', async (t) => {
  const p = await open(t);
  await p.key('ArrowDown', { shift: true, word: 10 }); // from the middle of a sentence: that sentence
  assert.match(strip(p), /Cut 1 sentence</);
  await p.key('ArrowDown', { shift: true, word: 15 });
  assert.match(strip(p), /Cut 2 sentences</);
  await p.key('ArrowUp', { shift: true, word: 23 });
  assert.match(strip(p), /Cut 1 sentence</, 'Shift+Up gives the last one back');
  await p.key('Delete');
  assert.deepEqual([gone(p), focused(p)], [[1], 16]);
});
