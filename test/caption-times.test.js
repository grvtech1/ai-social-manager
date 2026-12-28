// When each word of a caption lights up, and which words a caption leaves out: his corrected words follow the voice as calmly as the heard ones, and what he
// cut is in no caption. Made-up sentences only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { captionLinesFor } from '../src/content/caption-lines.js';
import { joinedCaptionWords } from '../src/content/caption-words.js';
import { heardCaptionWords, onScreenWords, shownTimes } from '../src/edit/captions.js';
import { markUnsaid } from '../src/edit/cut-captions.js';
import { captionLimits, pointCues } from '../src/media/captions.js';
import { layoutFrame } from '../src/media/slides.js';
import { captionCues } from '../public/v5/features/edit/cap.cues.js';
import { captionRows } from '../public/v5/features/edit/cap.model.js';
import { outputClock, pauseRules } from '../public/v5/features/edit/clock.model.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { defaultSettings } from './helpers.js';

const LIT = 0.12;
const NO_DB = { get: () => null }; // the clip's lines are marked already
const LIMITS = captionLimits(defaultSettings(), layoutFrame(defaultSettings()));
const r3 = (x) => Math.round(x * 1000) / 1000;
const textOf = (words) => words.map((w) => w.text).join(' ');
/** Words one right after the other: [[text, seconds], ...], from `start` on. */
const said = (list, start = 0) => list.reduce((out, [text, seconds]) => { const at = out.at(-1)?.end ?? start; return [...out, { text, start: r3(at), end: r3(at + seconds) }]; }, []);
const point = (narration, words, more = {}) => ({ scenes: [{ id: 'a', narration }], lines: [{ id: 'a:1', sceneId: 'a', start: words[0].start, end: words.at(-1).end, ...more }], words });

const HEARD = said([['wo', 0.2], ['likhta', 0.4], ['hai', 0.2], ['maine', 0.4], ['dekha', 0.5]]);

test('corrected words that match nothing heard share the time of their neighbours by length; the other words keep their time', () => {
  const [words] = onScreenWords(point('Wo likhta hai maine dekha.', HEARD, { caption: { text: 'Wo likhta hai ki aaj maine dekha.' } })).map((p) => p.words);
  assert.equal(textOf(words), 'Wo likhta hai ki aaj maine dekha.');
  const time = Object.fromEntries(words.map((w) => [w.text, w]));
  assert.deepEqual([time.Wo, time.likhta, time['dekha.']].map((w) => [w.start, w.end]), [[0, 0.2], [0.2, 0.6], [1.2, 1.7]], 'well-matched words keep their time');
  const shared = ['hai', 'ki', 'aaj', 'maine'].map((t) => time[t]);
  assert.deepEqual([shared[0].start, shared.at(-1).end], [0.6, 1.2], 'the time of "hai" and "maine"');
  const long = shared.map((w) => r3((w.end - w.start) / w.text.length));
  assert.ok(Math.max(...long) - Math.min(...long) < 0.002, `by length: ${long}`);
  assert.ok(shared.every((w, i) => !i || w.start === shared[i - 1].end), 'one after the other');
});

test('a corrected word at the start or the end of a sentence, and a correction where he said something else', () => {
  const at = (text) => onScreenWords(point('Wo likhta hai maine dekha.', HEARD, { caption: { text } }))[0].words;
  for (const text of ['Dekho wo likhta hai maine dekha.', 'Wo likhta hai maine dekha tha.']) {
    const lit = pointCues([at(text)], LIMITS, 1.7).flatMap((c) => c.wordTimes);
    assert.ok(lit.every((w, i) => (lit[i + 1]?.start ?? 1.7) - w.start >= LIT - 1e-9), `${text} ${JSON.stringify(lit)}`);
  }
  const other = at('Wo likhta hai kal subah dekha.'); // "maine" was misheard: the two words that stand for it take its time
  assert.deepEqual([other[3].start, other[4].end], [0.8, 1.2]);
  assert.deepEqual([other[2].start, other[2].end], [0.6, 0.8], 'the word before keeps its time');
});

test('no word on the screen is lit under 0.12 s, and none before the one before it ends', () => {
  const quick = said([['is', 0.04], ['ka', 0.06], ['matlab', 0.5], ['ye', 0.02], ['hai', 0.4]]);
  const cues = pointCues([quick], LIMITS, 3);
  const lit = cues.flatMap((c) => c.wordTimes);
  lit.forEach((w, i) => assert.ok((lit[i + 1]?.start ?? cues.at(-1).end) - w.start >= LIT - 1e-9, `${i}: ${JSON.stringify(lit)}`));
  assert.ok(lit.every((w, i) => !i || w.start >= lit[i - 1].end - 1e-9));
});

test('the page is told the same times', () => {
  const text = 'Wo likhta hai ki aaj maine dekha.';
  assert.deepEqual(shownTimes(text, HEARD), onScreenWords(point('Wo likhta hai maine dekha.', HEARD, { caption: { text } }))[0].words.map((w) => [w.start, w.end]));
});

test('two sentences without a full stop between them share no caption', () => {
  const words = said([['Naya', 0.3], ['tool', 0.4], ['Kaam', 0.3], ['likho', 0.4]]);
  const both = { scenes: [{ id: 'a', narration: 'Naya tool. Kaam likho.' }], lines: [{ id: 'a:1', sceneId: 'a', start: 0, end: 0.7, caption: { text: 'Naya tool' } }, { id: 'a:2', sceneId: 'a', start: 0.7, end: 1.4 }], words };
  assert.deepEqual(pointCues([onScreenWords(both)[0].words], LIMITS, 2).map((c) => c.text), ['Naya tool', 'Kaam likho.']);
});

// ---- what he cut ----
const TAKE = said([['agent', 0.4], ['chala', 0.4], ['raha', 0.5], ['ki', 0.2], ['kya', 0.3], ['hua', 0.4], ['phir', 0.4], ['band', 0.4], ['hua', 0.4]]);
const cutOf = (first, last) => ({ takeId: 'tk', ranges: [{ firstWord: first, lastWord: last, from: TAKE[first].start, to: TAKE[last].end }] });
const marked = (text, cut, segments) => markUnsaid([{ id: 'a:1', sceneId: 'a', text, start: 0, end: TAKE.at(-1).end }], {
  told: [{ id: 'a:1', takeId: 'tk', status: 'kept', start: 0, end: TAKE.at(-1).end }], wordCuts: [cut], wordsByTake: { tk: TAKE }, segments: segments.map(([from, to]) => ({ takeId: 'tk', in: from, out: to })), shifts: {},
})[0];
const SENTENCE = 'Agent chala raha ki kya hua phir band hua.';

test('a cut word is in no caption, also when the join let the sound before it ring on into its middle', () => {
  const cut = cutOf(2, 5); // "raha ki kya hua", 0.8 to 2.2 s
  assert.deepEqual(marked(SENTENCE, cut, [[0, 0.8], [2.2, 3.4]]).unsaid.map((u) => u.word), ['raha', 'ki', 'kya', 'hua']);
  assert.deepEqual(marked(SENTENCE, cut, [[0, 1.2], [2.2, 3.4]]).unsaid.map((u) => u.word), ['raha', 'ki', 'kya', 'hua'], 'the kept piece runs 0.4 s into "raha"');
  assert.deepEqual(marked(SENTENCE, cut, [[0, 3.4]]).unsaid, [], 'a cut the join did not make: all of it is said, so all of it is shown');
});

/** A video of two points; of the second one's only sentence he cut every word but the first. */
const LEFT = (() => {
  const text = ['Agent ne file bhej di.', 'To further koi problem nahi hai.'];
  const heard = text.map((t) => t.toLowerCase().replace('.', '').split(' '));
  const take = said(heard.flat().map((w) => [w, 0.4]));
  const [n, m] = [heard[0].length, take.length];
  const line = (k, from, to) => ({ id: `${'ab'[k]}:1`, sceneId: 'ab'[k], text: text[k], status: 'kept', takeId: 'tk', start: take[from].start, end: take[to].end });
  const plan = { engine: 'lines', lines: [line(0, 0, n - 1), line(1, n, m - 1)], wordCuts: [{ takeId: 'tk', ranges: [{ firstWord: n + 1, lastWord: m - 1, from: take[n + 1].start, to: take[m - 1].end }] }] };
  const pkg = { scenes: text.map((narration, k) => ({ id: 'ab'[k], narration })), takePlan: plan };
  const unsaid = heard[1].slice(1).map((_, i) => ({ at: i + 1, word: text[1].split(' ')[i + 1] }));
  const clip = { lines: [{ ...plan.lines[0], unsaid: [] }, { ...plan.lines[1], end: take[n].end, unsaid }] };
  return { pkg, take, clip, words: take.slice(0, n + 1) };
})();

test('a small word left over from a sentence he cut has no caption; the sentence stands in his words as before', () => {
  const { pkg, clip, words } = LEFT;
  const { onScreen, words: script } = joinedCaptionWords({ db: NO_DB, pkg, joinedFrom: clip, words });
  assert.deepEqual(onScreen.map((p) => textOf(p.words)), ['Agent ne file bhej di.', '']);
  assert.deepEqual(onScreen[1].changed.map((c) => c.words), [[]], 'as a sentence whose caption is hidden: the caption before it goes when it starts');
  assert.equal(textOf(script[1]), 'To.', 'the video still says it');
  const typed = { ...pkg, editSettings: { captions: { lines: [{ lineId: 'b:1', was: pkg.scenes[1].narration, from: 'To.', text: 'To?' }] } } };
  assert.equal(textOf(joinedCaptionWords({ db: NO_DB, pkg: typed, joinedFrom: clip, words }).onScreen[1].words), 'To?', 'a caption he typed is always shown');
});

test('the player shows no caption there either', () => {
  const { pkg, take } = LEFT;
  const doc = buildDoc({ pkg, take: { id: 'tk', words: take }, rules: pauseRules(1) });
  const rows = captionRows(doc, captionLinesFor(pkg, { tk: take }));
  assert.equal(rows[1].text, 'To.');
  const cues = captionCues(doc, rows, { maxWords: 2, lines: 2, chars: 24, size: 76 }, { clock: outputClock(doc), width: LIMITS.width, room: LIMITS.room });
  assert.deepEqual(cues.map((c) => textOf(c.words)), ['Agent ne file bhej di.', '']);
});

test('the heard words of a video without cuts or corrections keep the times they had', () => {
  assert.deepEqual(heardCaptionWords(point('Wo likhta hai maine dekha.', HEARD))[0].map((w) => [w.start, w.end]), HEARD.map((w) => [w.start, w.end]));
});
