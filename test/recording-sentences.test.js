// P1C, PR C1: the lines of a recording made from its own words (src/edit/transcript-sentences.js). A sentence ends on a
// word ending in . ? !, on a pause of 0.7 s or more, or after 22 words; a decimal ("4.5") is not an end. A sentence said
// again right after (a retake or a false start) keeps only the later copy. Pure: words in, sentences out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRetakes, sentencesFromWords } from '../src/edit/transcript-sentences.js';
import { romaniseToken } from '../src/media/romanise.js';
import { FIXTURE_WORDS, SAID_SENTENCES } from './recording-60s-fixture.js';

/** Words said one after another from t0 (0.3 s each, `gap` between), frozen. */
function said(text, t0 = 0, gap = 0.1) {
  let t = t0;
  return Object.freeze(text.split(' ').map((w) => {
    const word = Object.freeze({ text: w, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 });
    t += 0.3 + gap;
    return word;
  }));
}
const spans = (sentences) => sentences.map((s) => [s.firstWord, s.lastWord]);

test('a sentence ends on a word ending in . ? or !, with its times and its text', () => {
  const words = said('Hi dosto. Kya haal hai? Bahut badhiya!');
  const out = sentencesFromWords(words);
  assert.deepEqual(spans(out), [[0, 1], [2, 4], [5, 6]]);
  assert.deepEqual(out.map((s) => s.text), ['Hi dosto.', 'Kya haal hai?', 'Bahut badhiya!']);
  assert.equal(out[1].start, words[2].start);
  assert.equal(out[1].end, words[4].end);
});

test('a pause of 0.7 s or more ends a sentence (its text gets a full stop); a shorter one does not', () => {
  const words = Object.freeze([...said('aaj hum dekhenge', 0), ...said('ek naya tool', 1.9, 0.1)]);
  // "dekhenge" ends at 1.1 s, "ek" starts at 1.9 s: 0.8 s.
  const out = sentencesFromWords(words);
  assert.deepEqual(spans(out), [[0, 2], [3, 5]]);
  assert.equal(out[0].text, 'aaj hum dekhenge.', 'a full stop added, so the script splits there too');
  assert.equal(out[1].text, 'ek naya tool.');
  const close = Object.freeze([...said('aaj hum dekhenge', 0), ...said('ek naya tool', 1.7, 0.1)]); // 0.6 s
  assert.deepEqual(spans(sentencesFromWords(close)), [[0, 5]]);
  assert.deepEqual(spans(sentencesFromWords(words, { gapSeconds: 1 })), [[0, 5]], 'the gap is an option');
});

test('what nobody understood is a sentence of its own: it ends the one before it and joins nothing', () => {
  const words = [...said('aaj main aapko'), { text: '(not understood)', start: 1.3, end: 14.9, unheard: true }, ...said('dikhaunga kaise', 15)];
  const out = sentencesFromWords(words);
  assert.deepEqual(out.map((s) => [s.text, s.unheard]), [['aaj main aapko.', undefined], ['(not understood).', true], ['dikhaunga kaise.', undefined]]);
  assert.deepEqual([spans(out)[1], out[1].start, out[1].end], [[3, 3], 1.3, 14.9]);
});

test('a sentence holds at most 22 words; a trailing comma becomes a full stop', () => {
  const long = said(Array.from({ length: 30 }, (_, i) => `shabd${i}`).join(' '));
  const out = sentencesFromWords(long);
  assert.deepEqual(spans(out), [[0, 21], [22, 29]]);
  assert.deepEqual(spans(sentencesFromWords(long, { maxWords: 10 })), [[0, 9], [10, 19], [20, 29]]);
  const comma = said('pehle ye, phir wo,');
  assert.equal(sentencesFromWords(comma)[0].text, 'pehle ye, phir wo.');
});

test('a sentence of very long words stops before 300 characters (a line and a point hold at most 400)', () => {
  const long = said(Array.from({ length: 20 }, (_, i) => `${'a'.repeat(36)}${String(i).padStart(3, '0')}`).join(' '));
  const out = sentencesFromWords(long);
  assert.ok(out.length >= 3, `${out.length} sentences`);
  assert.ok(out.every((s) => s.text.length <= 300), out.map((s) => s.text.length).join(','));
  assert.equal(out.at(-1).lastWord, 19, 'every word is in a sentence');
});

test('"4.5" is not a sentence end; a comma is not either', () => {
  const words = said('Gemini 4.5 Flash aaya hai, aur ye free hai.');
  const out = sentencesFromWords(words);
  assert.equal(out.length, 1);
  assert.equal(out[0].text, 'Gemini 4.5 Flash aaya hai, aur ye free hai.');
});

test('words with nothing to say (only marks) never make a sentence of their own; no words, no sentences', () => {
  const words = Object.freeze([...said('ye sach hai.'), Object.freeze({ text: '...', start: 2, end: 2.2 }), ...said('aur ye bhi.', 3.5)]);
  const out = sentencesFromWords(words);
  assert.deepEqual(out.map((s) => s.text), ['ye sach hai.', 'aur ye bhi.']);
  assert.deepEqual(sentencesFromWords([]), []);
});

test('Devanagari heard and romanised (its danda is lost) splits on the pause; a danda still there ends a sentence too', () => {
  const heard = [...said('आज हम एक नया tool देखेंगे।', 0), ...said('ये बिल्कुल free है।', 3.2)];
  const words = Object.freeze(heard.map((w) => Object.freeze({ ...w, text: romaniseToken(w.text) })));
  const out = sentencesFromWords(words);
  const as = (from, to) => `${words.slice(from, to).map((w) => w.text).join(' ')}.`;
  assert.deepEqual(out.map((s) => s.text), [as(0, 6), as(6, 10)]);
  assert.match(out[0].text, /^aaj .* dekhenge\.$/);
  const raw = Object.freeze(said('आज हम एक नया tool देखेंगे। ये बिल्कुल free है।'));
  const kept = sentencesFromWords(raw);
  assert.equal(kept.length, 2);
  assert.ok(kept.every((s) => /[.?!]$/.test(s.text)), `each ends in a stop the script reads: ${kept.map((s) => s.text).join(' | ')}`);
});

test('mergeRetakes: a sentence said again within 8 s keeps only the later copy; a false start goes too', () => {
  const words = Object.freeze([
    ...said('Ye tool bilkul free hai.', 0),
    ...said('Ye tool bilkul free hai aur bahut fast bhi.', 3),
    ...said('Ab dekhte hain kaise.', 8),
  ]);
  const merged = mergeRetakes(sentencesFromWords(words), words);
  assert.deepEqual(merged.map((s) => s.text), ['Ye tool bilkul free hai aur bahut fast bhi.', 'Ab dekhte hain kaise.']);
});

test('mergeRetakes: the same words said far apart (8 s or more) or a different sentence are both kept', () => {
  const far = Object.freeze([...said('Ye tool bilkul free hai.', 0), ...said('Ye tool bilkul free hai.', 12)]);
  assert.equal(mergeRetakes(sentencesFromWords(far), far).length, 2);
  const other = Object.freeze([...said('Ye tool bilkul free hai.', 0), ...said('Iska naam Gemini hai.', 3)]);
  assert.equal(mergeRetakes(sentencesFromWords(other), other).length, 2);
});

test('mergeRetakes keeps real short sentences: a question before its answer, two words before a fuller sentence', () => {
  const question = Object.freeze([...said('Ye kya hai?', 0), ...said('Ye ek AI tool hai ki kya kar sakta hai.', 1.6)]);
  assert.equal(mergeRetakes(sentencesFromWords(question), question).length, 2, 'the question stays');
  const short = Object.freeze([...said('Toh ye.', 0), ...said('Toh ye tool free hai.', 1.2)]);
  assert.equal(mergeRetakes(sentencesFromWords(short), short).length, 2, 'two words are never a retake');
  const otherStart = Object.freeze([...said('Bilkul free hai ye tool.', 0), ...said('Aur ye tool bilkul free hai sach mein.', 2.6)]);
  assert.equal(mergeRetakes(sentencesFromWords(otherStart), otherStart).length, 2, 'a later sentence that starts with another word is not a retake');
  const spread = Object.freeze([...said('Ye tool free hai.', 0), ...said('Ye bahut naya tool hai aur free bhi hai.', 2.2)]);
  assert.equal(mergeRetakes(sentencesFromWords(spread), spread).length, 2, 'words found far apart in the later one are not a retake');
});

test('sentence text drops control and hidden format characters (keeps the joiners) and has single spaces', () => {
  const words = Object.freeze([
    Object.freeze({ text: 'Ye\u202E', start: 0, end: 0.3 }),
    Object.freeze({ text: '\u0007tool\u200B', start: 0.4, end: 0.7 }),
    Object.freeze({ text: 'free\t\nhai', start: 0.8, end: 1.1 }),
    Object.freeze({ text: 'क्\u200Dष.', start: 1.2, end: 1.5 }),
  ]);
  const [s] = sentencesFromWords(words);
  assert.equal(s.text, 'Ye tool free hai क्\u200Dष.');
  assert.ok(!/[\u0000-\u001F\u007F\u200B\u202E]/.test(s.text));
  const hidden = Object.freeze([Object.freeze({ text: 'ab', start: 0, end: 0.3 }), Object.freeze({ text: '\u2066\u2069', start: 0.4, end: 0.6 }), Object.freeze({ text: 'cd.', start: 0.7, end: 1 })]);
  assert.equal(sentencesFromWords(hidden)[0].text, 'ab cd.', 'a word of only hidden characters leaves no double space');
});

test('the 60 s fixture: 14 sentences said, the false start left out, inputs unchanged', () => {
  const before = JSON.stringify(FIXTURE_WORDS);
  const sentences = sentencesFromWords(FIXTURE_WORDS);
  assert.equal(sentences.length, SAID_SENTENCES);
  const merged = mergeRetakes(sentences, FIXTURE_WORDS);
  assert.equal(merged.length, SAID_SENTENCES - 1);
  assert.ok(!merged.some((s) => s.text === 'Isse aap apne notes se seedha.'));
  assert.equal(JSON.stringify(FIXTURE_WORDS), before);
  assert.notEqual(merged, sentences, 'a new list');
});
