// The two lists over his words (pure): where they stand in the document, the line, the list of what the app corrected, and one step of the walk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { enterDoes, isQuiet, nextCheck, sameCheck, spotOf } from '../public/v5/features/edit/words.model.js';
import { fixedView, lineView, walkView } from '../public/v5/features/edit/words.view.js';

const say = (id, from, text) => ({ line: { id, sceneId: 's', text, status: 'kept', takeId: 'tk', start: from, end: from + text.split(' ').length / 2 }, words: text.split(' ').map((w, i) => ({ text: w, start: from + i / 2, end: from + i / 2 + 0.4 })) });
const [one, two] = [say('a:1', 0, 'ye zentari hai'), say('b:1', 5, 'raju nahi dost ko')];
const check = { lineId: 'b:1', from: 1, to: 1, at: [1, 1], why: 'turns', key: 'raju nahi dost', text: '"Raju nahi, dost ko', now: ['Raju', 'nahi', 'dost ko'], offers: [{ text: 'Raju ne dost ko', words: ['Raju', 'ne', 'dost ko'] }] };
const other = { ...check, lineId: 'a:1', key: 'zentari', why: 'unknown', text: 'ye <b> hai', now: ['ye', '<b>', 'hai'], offers: [] };
const doc = buildDoc({ pkg: { takePlan: { engine: 'lines', lines: [one.line, two.line], wordCuts: [] }, generation: { provider: 'recording' } }, take: { id: 'tk', words: [...one.words, ...two.words] }, rules: { long: 1, keep: 0.3 },
  heardWords: { changed: [{ lineId: 'gone', from: 0, to: 0, heard: 'x', now: 'y', back: '' }], checks: [check, other] } });

test('each entry knows its words in the document, in their order; one of a sentence that is not there is left out', () => {
  assert.deepEqual(doc.look.checks.map((c) => [c.lineId, c.fromWord, c.toWord]), [['a:1', 1, 1], ['b:1', 4, 4]]);
  assert.deepEqual(doc.look.changed, []);
  assert.deepEqual(doc.words.filter((w) => w.ask).map((w) => w.text), ['zentari', 'nahi']);
});

test('the walk goes on to the next word, and from the last one to the first that is left', () => {
  const [a, b] = doc.look.checks;
  assert.equal(nextCheck([a, b], null), a);
  assert.equal(nextCheck([a, b], a), b);
  assert.equal(nextCheck([a], b), a);
  assert.equal(nextCheck([], b), null);
  assert.equal(sameCheck([a, b], { ...b }), b);
  assert.equal(sameCheck([a], b), null);
});

test('the word is chosen without its marks; Enter says what it does', () => {
  const [from, to] = spotOf(check);
  assert.equal(check.text.slice(from, to), 'nahi');
  assert.deepEqual(spotOf({ text: 'x', at: [4, 4] }), [0, 1]);
  assert.equal(enterDoes(check, null), 'right');
  assert.equal(enterDoes(check, ` ${check.text} `), 'right');
  assert.equal(enterDoes(check, 'Raju ne'), 'save');
  assert.equal(enterDoes(check, '  '), 'empty');
});

test('nothing is asked on a video that is approved as it is, or on a draft that must be reset', () => {
  const s = (approved, dirty, stale) => ({ approved, draft: { dirty, stale } });
  assert.deepEqual([s(true, false, false), s(true, true, false), s(false, false, true), s(false, false, false)].map(isQuiet), [true, false, true, false]);
});

test('the line counts both, and stands only while there is something to say', () => {
  const text = (x) => String(lineView(x)).replace(/<span>(\S+ )<span class="wd-w">(.*?)<\/span>(.*?)<\/span>/g, '$1$2$3').replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
  assert.equal(String(lineView({ fixed: 0, checks: 0 })), '');
  assert.equal(text({ fixed: 1, checks: 1 }), '|Your words|1 word corrected|1 word to check|');
  assert.equal(text({ fixed: 8, checks: 5 }), '|Your words|8 words corrected|5 words to check|');
  assert.equal(text({ fixed: 0, checks: 0, done: true }), '|Your words|Your words are checked.|');
});

test('the list names each press for a screen reader, and his words are never markup', () => {
  const out = String(fixedView({ rows: [{ n: 0, time: '0:04', heard: '<i>krta', now: 'karta' }], can: false }));
  assert.match(out, /aria-label="Put back &lt;i&gt;krta for karta"/);
  assert.match(out, /data-words="play:0"[^>]*aria-disabled="true"/);
  const walk = (c, more = {}) => String(walkView({ check: c, n: 2, of: 5, can: true, ...more }));
  assert.match(walk(other), /<b>&lt;b&gt;<\/b>/);
  assert.doesNotMatch(walk(other), /Or did you say|Arrow down/);
  assert.match(walk(check), /Word 2 of 5[\s\S]*changes the meaning[\s\S]*Or did you say[\s\S]*Raju <b>ne<\/b> dost ko/);
  assert.match(walk(check, { can: false }), /preview is still being made/);
  assert.doesNotMatch(walk(check, { main: false }), /btn k"/);
});
