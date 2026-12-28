// A word he cuts (words.cut) is gone from the captions too: which script words he never says, and the caption words
// left without them. Made-up words only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { heardCaptionWords } from '../src/edit/captions.js';
import { markUnsaid, beatsSaid } from '../src/edit/cut-captions.js';
import { deepFreeze } from './edit-diff-helpers.js';

const STEP = 0.5;
const SAID = 0.4;
const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * One take that says `heard` and a script sentence `script`; `cut` = the ranges of heard words he cut ([first, last]).
 * The joined clip holds every heard word but the cut ones, each at its own take time (one segment per run of kept words).
 */
function fixture(script, heard, cut = [], { stillSaid = [] } = {}) {
  const words = heard.split(' ').map((text, i) => ({ text, start: r3(i * STEP), end: r3(i * STEP + SAID) }));
  const gone = new Set(cut.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, k) => a + k)).filter((i) => !stillSaid.includes(i)));
  const segments = [];
  words.forEach((w, i) => {
    if (gone.has(i)) return;
    const last = segments.at(-1);
    if (last && last.lastWord === i - 1) Object.assign(last, { out: w.end, lastWord: i });
    else segments.push({ takeId: 'tk', in: w.start, out: w.end, lastWord: i });
  });
  const line = { id: 'hook:1', sceneId: 'hook', text: script, start: 0, end: words.at(-1).end };
  return deepFreeze({
    scenes: [{ id: 'hook', narration: script }],
    lines: [line],
    joined: words.filter((_, i) => !gone.has(i)),
    context: {
      told: [{ id: 'hook:1', takeId: 'tk', status: 'kept', start: 0, end: words.at(-1).end }],
      wordCuts: cut.length ? [{ takeId: 'tk', ranges: cut.map(([a, b]) => ({ firstWord: a, lastWord: b, from: words[a].start, to: words[b].end })) }] : undefined,
      wordsByTake: { tk: words },
      segments: segments.map(({ lastWord: _l, ...s }) => s),
      shifts: { tk: 0 },
    },
  });
}

const captionsOf = (f) => heardCaptionWords({ scenes: f.scenes, lines: markUnsaid(f.lines, f.context), words: f.joined })[0];
const shown = (f) => captionsOf(f).map((w) => w.text).join(' ');

const SCRIPT = 'Toh basically yeh app bilkul free hai.';

test('a cut word is not in the captions, and the others keep their own times', () => {
  const f = fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[1, 1]]);
  const words = captionsOf(f);
  assert.deepEqual(words.map((w) => w.text), ['Toh', 'yeh', 'app', 'bilkul', 'free', 'hai.']);
  assert.deepEqual(words.map((w) => w.start), [0, 1, 1.5, 2, 2.5, 3]);
});

test('what nobody understood has no caption, with and without word cuts; its neighbours keep theirs', () => {
  const lines = [['hook:1', 'Phir dekho.', 0, 1], ['hook:2', '(not understood).', 1.2, 8], ['hook:3', 'Bill banao.', 8.2, 9.2]].map(([id, text, start, end]) => ({ id, sceneId: 'hook', text, start, end }));
  const words = [['phir', 0, 0.4], ['dekho', 0.5, 1], ['bill', 8.2, 8.6], ['banao', 8.7, 9.2]].map(([text, start, end]) => ({ text, start, end }));
  const scenes = [{ id: 'hook', narration: lines.map((l) => l.text).join(' ') }];
  const marked = markUnsaid(lines, {});
  assert.deepEqual(marked[1].unsaid, [{ at: 0, word: '(not' }, { at: 1, word: 'understood).' }]);
  assert.deepEqual([marked[0], marked[2]], [lines[0], lines[2]]);
  assert.deepEqual(heardCaptionWords({ scenes, lines: marked, words })[0].map((w) => [w.text, w.start]), [['Phir', 0], ['dekho.', 0.5], ['Bill', 8.2], ['banao.', 8.7]]);
  const f = fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[1, 1]]);
  assert.deepEqual(markUnsaid([...f.lines, lines[1]], f.context).map((l) => l.unsaid.length), [1, 2]);
  const beat = (word) => ({ kind: 'word', word, text: word });
  assert.deepEqual(beatsSaid([beat('understood'), beat('bill')], marked, 'hook').map((b) => b.word), ['bill'], 'no pop-up of it either');
});

test('no word cuts: the lines come back as they are and the captions are the same', () => {
  const f = fixture(SCRIPT, 'toh basically ye app bilkul free hai');
  assert.equal(markUnsaid(f.lines, f.context), f.lines);
  assert.equal(markUnsaid(f.lines, { ...f.context, wordCuts: [] }), f.lines);
  assert.equal(shown(f), SCRIPT);
});

test('a script word the recogniser missed or misheard next to a cut is kept', () => {
  assert.equal(shown(fixture(SCRIPT, 'toh basically zzz app bilkul free hai', [[1, 1]])), 'Toh yeh app bilkul free hai.');
  assert.equal(shown(fixture(SCRIPT, 'toh basically app bilkul free hai', [[1, 1]])), 'Toh yeh app bilkul free hai.');
});

test('a word the recogniser misheard between two words of one cut goes with them', () => {
  assert.equal(shown(fixture(SCRIPT, 'toh basically ye app bilkul qqqq hai', [[4, 6]])), 'Toh basically yeh app.');
});

test('the same misheard word between two different cuts is kept', () => {
  assert.equal(shown(fixture(SCRIPT, 'toh basically ye app bilkul qqqq hai', [[4, 4], [6, 6]])), 'Toh basically yeh app free.');
});

test('said twice, one telling cut: the word stays, whichever telling he cut', () => {
  assert.equal(shown(fixture('App bilkul free hai.', 'app bilkul bilkul free hai', [[1, 1]])), 'App bilkul free hai.');
  assert.equal(shown(fixture('App bilkul free hai.', 'app bilkul bilkul free hai', [[2, 2]])), 'App bilkul free hai.');
});

test('said twice and spelled differently each time: the telling still in the clip keeps the word', () => {
  assert.equal(shown(fixture('App bilkul free hai.', 'app bilkool bilkul free hai', [[2, 2]])), 'App bilkul free hai.');
});

test('a doubled word in the script, one of them cut: one stays', () => {
  assert.equal(shown(fixture('App bahut bahut accha hai.', 'app bahut bahut accha hai', [[1, 1]])), 'App bahut accha hai.');
  assert.equal(shown(fixture('App bahut bahut accha hai.', 'app bahut bahut accha hai', [[2, 2]])), 'App bahut accha hai.');
});

test('a cut greeting at the start of a line: no caption starts with a comma or a dash', () => {
  assert.equal(shown(fixture('Hello dosto, aaj ek naya tool.', 'hello dosto aaj ek naya tool', [[0, 1]])), 'aaj ek naya tool.');
  assert.equal(shown(fixture('Hello — aaj ek naya tool.', 'hello aaj ek naya tool', [[0, 0]])), 'aaj ek naya tool.');
  assert.equal(shown(fixture('Hello , aaj ek naya tool.', 'hello aaj ek naya tool', [[0, 0]])), 'aaj ek naya tool.');
});

test('a cut at the very end: the end mark moves to the new last word', () => {
  assert.equal(shown(fixture('Kya app free hai?', 'kya app free hai', [[3, 3]])), 'Kya app free?');
  assert.equal(shown(fixture('App free hai, yaar.', 'app free hai yaar', [[3, 3]])), 'App free hai.');
  assert.equal(shown(fixture('Yeh free hai।', 'ye free hai', [[2, 2]])), 'Yeh free।');
});

test('a cut over several words, and two cuts in one line', () => {
  assert.equal(shown(fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[1, 2]])), 'Toh app bilkul free hai.');
  assert.equal(shown(fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[1, 1], [4, 4]])), 'Toh yeh app free hai.');
});

test('a cut the join did not apply is still shown: stale times, or its sound stayed in the clip', () => {
  const f = fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[1, 1]], { stillSaid: [1] });
  assert.equal(shown(f), SCRIPT);
  const g = fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[1, 1]]);
  const stale = [{ takeId: 'tk', ranges: [{ firstWord: 1, lastWord: 1, from: 0.6, to: 1.0 }] }];
  assert.equal(shown({ ...g, context: { ...g.context, wordCuts: stale } }), SCRIPT);
});

test('a line that already says which words are not said is not worked out again', () => {
  const f = fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[1, 1]]);
  const lines = [{ ...f.lines[0], unsaid: [] }];
  assert.deepEqual(markUnsaid(lines, f.context), lines);
});

test('a pop-up that would show a cut word is left out; a list step stays', () => {
  const lines = markUnsaid(fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[4, 4]]).lines, fixture(SCRIPT, 'toh basically ye app bilkul free hai', [[4, 4]]).context);
  const beats = [{ word: 'bilkul', text: 'bilkul free', kind: 'keyword' }, { word: 'app', text: 'app', kind: 'keyword' }, { word: 'bilkul', text: 'Free plan', kind: 'check' }];
  assert.deepEqual(beatsSaid(beats, lines, 'hook').map((b) => b.text), ['app', 'Free plan']);
  assert.equal(beatsSaid(beats, fixture(SCRIPT, 'toh').lines, 'hook'), beats);
});
