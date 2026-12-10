// P1C PR C3: the filler and slip finder (src/edit/fillers.js). Inside kept lines only: sound fillers always cut, talk
// fillers only when loose (alone between pauses), the first copy of a word said twice, retake words; never every word of a
// line, never more than 20% of the take's words. Pauses are information only: shown when the join would shorten them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findCuts, findPauses } from '../src/edit/fillers.js';
import { scaledRules } from '../src/edit/cut.js';

const W = 0.28;
const r3 = (x) => Math.round(x * 1000) / 1000;
/** Words said in order: [text, gap after (s, default 0.08)]; every word 0.28 s long. Frozen. */
function said(parts) {
  let t = 0.5;
  return Object.freeze(parts.map(([text, gap = 0.08]) => {
    const w = Object.freeze({ text, start: r3(t), end: r3(t + W) });
    t += W + gap;
    return w;
  }));
}
const split = (sentence, lastGap = 0.6) => sentence.split(' ').map((text, k, all) => [text, k === all.length - 1 ? lastGap : 0.08]);
const PAD = 'Aaj hum ek naya tool dekhenge jo bilkul free hai aur bahut tez chalta hai sabke liye.';
/** The take of these sentences (each one kept line) plus a clean padding line, so the 20% stop is not reached. */
function take(sentences, { pad = true } = {}) {
  const parts = [...sentences.flatMap((s) => (Array.isArray(s) ? s : split(s))), ...(pad ? split(PAD) : [])];
  const words = said(parts);
  const lines = [];
  let at = 0;
  for (const s of [...sentences, ...(pad ? [PAD] : [])]) {
    const n = Array.isArray(s) ? s.length : s.split(' ').length;
    lines.push(Object.freeze({ id: `l${lines.length}`, status: 'kept', takeId: 'tk', start: words[at].start, end: words[at + n - 1].end }));
    at += n;
  }
  return { words, lines: Object.freeze(lines) };
}
const cutWords = (words, cuts) => cuts.flatMap((c) => words.slice(c.firstWord, c.lastWord + 1).map((w) => w.text));

test('sound fillers ("umm", "aaa", "uh") are always cut, each as a filler', () => {
  const { words, lines } = take(['Ye umm tool aaa bilkul uh free hai.']);
  const { cuts, stopped } = findCuts(words, lines);
  assert.deepEqual(cuts, [
    { firstWord: 1, lastWord: 1, kind: 'sound', why: 'filler' },
    { firstWord: 3, lastWord: 3, kind: 'sound', why: 'filler' },
    { firstWord: 5, lastWord: 5, kind: 'sound', why: 'filler' },
  ]);
  assert.equal(stopped, false);
});

test('"toh" is cut only when loose: "Hi dosto, toh <1.4 s pause>" yes, "toh hum karte hain" no', () => {
  const loose = take([[['Hi'], ['dosto,'], ['toh', 1.4], ['aaj'], ['main'], ['aapko'], ['dikhata'], ['hoon.', 0.6]]]);
  assert.deepEqual(findCuts(loose.words, loose.lines).cuts, [{ firstWord: 2, lastWord: 2, kind: 'talk', why: 'filler' }]);
  const tight = take(['toh hum karte hain ye kaam roz.', 'Agar limit khatam ho jaye toh kal phir se try karo.']);
  assert.deepEqual(findCuts(tight.words, tight.lines).cuts, []);
  // the word itself ending in a comma counts as a pause after it
  const comma = take(['Basically, ye tool free hai.']);
  assert.deepEqual(cutWords(comma.words, findCuts(comma.words, comma.lines).cuts), ['Basically,']);
});

test('a word group said twice in a row cuts the first copy; a single repeated word cuts one', () => {
  const twice = take(['Maine ye galti, ye galti kar di thi.']);
  assert.deepEqual(findCuts(twice.words, twice.lines).cuts, [{ firstWord: 1, lastWord: 2, kind: 'repeat', why: 'said twice' }]);
  const main = take(['Aaj main main aapko dikhata hoon.']);
  assert.deepEqual(findCuts(main.words, main.lines).cuts, [{ firstWord: 1, lastWord: 1, kind: 'repeat', why: 'said twice' }]);
  // Hindi says some words twice on purpose ("dheere dheere"): never cut
  const dheere = take(['Ise dheere dheere seekho.']);
  assert.deepEqual(findCuts(dheere.words, dheere.lines).cuts, []);
  // more than 2.5 s apart is not a slip
  const far = take([[['main', 2.6], ['main'], ['aapko'], ['dikhata'], ['hoon.', 0.6]]]);
  assert.deepEqual(findCuts(far.words, far.lines).cuts, []);
});

test('retake words are cut only when loose: "Isse aap, sorry, apne notes" yes; "Isko dobara run karo", "Build ka wait karo" no', () => {
  const loose = take(['Isse aap, sorry, apne notes bana sakte ho.']);
  assert.deepEqual(findCuts(loose.words, loose.lines).cuts, [{ firstWord: 2, lastWord: 2, kind: 'retake', why: 'retake word' }]);
  for (const said of ['Isko dobara run karo.', 'Build ka wait karo.', 'Isse aap sorry apne notes bana sakte ho.']) {
    const { words, lines } = take([said]);
    assert.deepEqual(findCuts(words, lines).cuts, [], said);
  }
});

test('"aa" is the verb "come": cut only when loose; "aaa" and longer are always cut', () => {
  const verb = take(['Result aa gaya dekho.']);
  assert.deepEqual(findCuts(verb.words, verb.lines).cuts, []);
  const loose = take(['Hi, aa, dosto aaj ka video.']);
  assert.deepEqual(findCuts(loose.words, loose.lines).cuts, [{ firstWord: 1, lastWord: 1, kind: 'talk', why: 'filler' }]);
  const long = take(['Ye aaaa tool free hai.']);
  assert.deepEqual(findCuts(long.words, long.lines).cuts, [{ firstWord: 1, lastWord: 1, kind: 'sound', why: 'filler' }]);
});

test('one word said twice is cut only for small function words, never for emphasis; a first copy ending a sentence is kept', () => {
  for (const said of ['Ye aur aur tez hai.', 'Ye very very fast hai.', 'Ye bilkul bilkul free hai.', 'Chalo chalo shuru karte hain.', 'Nahi nahi, aisa mat karo.', 'Haan haan, ye sahi hai.', 'Kal kal hi aaya.']) {
    const { words, lines } = take([said]);
    assert.deepEqual(findCuts(words, lines).cuts, [], said);
  }
  for (const said of ['Aaj hum hum seekhenge.', 'Ye kaam aap aap karo.', 'It is the the best tool.']) {
    const { words, lines } = take([said]);
    assert.equal(findCuts(words, lines).cuts.length, 1, said);
  }
  const stop = take([[['Main.'], ['Main'], ['aaya'], ['tha'], ['kal.', 0.6]]]);
  assert.deepEqual(findCuts(stop.words, stop.lines).cuts, []);
  const groups = take([[['Ye'], ['tool'], ['hai!'], ['ye'], ['tool'], ['hai'], ['free.', 0.6]]]);
  assert.deepEqual(findCuts(groups.words, groups.lines).cuts, []);
});

test('talk fillers: "like" is never cut; haan/na/ok/okay/dekho stay in an answer and at the end of a line', () => {
  const like = take(['Ye, like, free hai.']);
  assert.deepEqual(findCuts(like.words, like.lines).cuts, []);
  const answer = take(['Kya ye free hai?', 'Haan, ye bilkul free hai.']);
  assert.deepEqual(findCuts(answer.words, answer.lines).cuts, []);
  const end = take(['Ye bilkul free hai, ok.']);
  assert.deepEqual(findCuts(end.words, end.lines).cuts, []);
  // not an answer: the same "Haan," is a loose filler
  const plain = take(['Ye tool free hai.', 'Haan, ye bilkul free hai.']);
  assert.deepEqual(cutWords(plain.words, findCuts(plain.words, plain.lines).cuts), ['Haan,']);
});

test('a cluster too big for the 20% limit is skipped; smaller later cuts are still made, and it says it stopped', () => {
  const { words, lines } = take(['So, basically, toh, matlab, ye tool free hai.', 'Ye umm tool bahut tez chalta hai.'], { pad: false });
  assert.equal(words.length, 15); // limit floor(15 * 0.2) = 3; the cluster is 4 words
  const { cuts, stopped } = findCuts(words, lines);
  assert.deepEqual(cutWords(words, cuts), ['umm']);
  assert.equal(stopped, true);
  // the 7-word line alone: its 4-word cluster does not fit (limit 1), so nothing is cut and it says it stopped
  const seven = take(['So, basically, toh, matlab, ye kaam karo.'], { pad: false });
  assert.deepEqual(findCuts(seven.words, seven.lines), { cuts: [], stopped: true });
  // nothing skipped: not stopped
  const fits = take(['Ye umm tool free hai.']);
  assert.equal(findCuts(fits.words, fits.lines).stopped, false);
});

test('the 20% stop counts only the words in kept lines', () => {
  const { words, lines } = take(['Ye umm tool umm free umm hai umm sach mein yaar.', 'Wo tool bhi free hai aur bahut tez chalta hai sabke liye aaj se.']);
  const leftOut = lines.map((l, i) => (i === 0 ? l : { ...l, status: 'left-out' }));
  const { cuts, stopped } = findCuts(words, leftOut);
  assert.deepEqual(cuts.map((c) => c.firstWord), [1, 3]); // floor(11 * 0.2) of the kept line, not 20% of every word
  assert.equal(stopped, true);
});

test('never the only word of a line; never words outside kept lines or with estimated times', () => {
  const only = take(['Umm.', 'Ye tool free hai.']);
  assert.deepEqual(findCuts(only.words, only.lines).cuts, []);
  const { words, lines } = take(['Ye umm tool free hai.', 'Wo umm tool free hai.']);
  const leftOut = lines.map((l, i) => (i === 1 ? { ...l, status: 'left-out' } : l));
  assert.deepEqual(findCuts(words, leftOut).cuts.map((c) => c.firstWord), [1]);
  const est = words.map((w, i) => (i === 1 ? { ...w, est: true } : w));
  assert.deepEqual(findCuts(est, lines).cuts.map((c) => c.firstWord), [6]);
});

test('touching cuts merge into one range; its reasons are joined', () => {
  const { words, lines } = take(['Ye umm aaa tool free hai.']);
  assert.deepEqual(findCuts(words, lines).cuts, [{ firstWord: 1, lastWord: 2, kind: 'sound', why: 'filler' }]);
  const mixed = take(['Ye umm, sorry, tool free hai.']);
  assert.deepEqual(findCuts(mixed.words, mixed.lines).cuts, [{ firstWord: 1, lastWord: 2, kind: 'sound', why: 'filler, retake word' }]);
});

test('stops at 20% of the take\'s words and says so', () => {
  const { words, lines } = take(['Ye umm tool umm free umm hai umm sach mein yaar.'], { pad: false });
  assert.equal(words.length, 11);
  const { cuts, stopped } = findCuts(words, lines);
  assert.equal(cuts.reduce((n, c) => n + c.lastWord - c.firstWord + 1, 0), 2); // floor(11 * 0.2)
  assert.deepEqual(cuts.map((c) => c.firstWord), [1, 3]);
  assert.equal(stopped, true);
});

test('the inputs are never changed', () => {
  const { words, lines } = take(['Ye umm tool free hai.']);
  const copy = structuredClone({ words, lines });
  findCuts(words, lines);
  findPauses(words, lines, scaledRules(1).face);
  assert.deepEqual({ words, lines }, copy);
});

test('a pause of 1.4 s shows with 1.1 s saved at scale 1; scale 1.4 changes both numbers; 0.5 s is not shown', () => {
  const { words, lines } = take([[['Pehle', 1.4], ['ye'], ['karo', 1.0], ['aur'], ['phir', 0.5], ['wo'], ['karo.', 0.6]]], { pad: false });
  assert.deepEqual(findPauses(words, lines, scaledRules(1).face), [
    { afterWord: 0, seconds: 1.4, saved: 1.1 },
    { afterWord: 2, seconds: 1, saved: 0.7 },
  ]);
  // at 1.4 a pause is long from 1.12 s and keeps 0.42 s: the 1.0 s pause is no longer shown
  assert.deepEqual(findPauses(words, lines, scaledRules(1.4).face), [{ afterWord: 0, seconds: 1.4, saved: 0.98 }]);
});

test('pauses: only between two kept words; a cut word next to the gap hides it', () => {
  const { words, lines } = take([[['Pehle', 1.4], ['ye'], ['karo.', 1.2]], [['Phir'], ['wo'], ['karo.', 0.6]]], { pad: false });
  assert.deepEqual(findPauses(words, lines, scaledRules(1).face).map((p) => p.afterWord), [0, 2]);
  const leftOut = lines.map((l, i) => (i === 1 ? { ...l, status: 'left-out' } : l));
  assert.deepEqual(findPauses(words, leftOut, scaledRules(1).face).map((p) => p.afterWord), [0]);
  assert.deepEqual(findPauses(words, lines, scaledRules(1).face, [{ firstWord: 1, lastWord: 1 }]).map((p) => p.afterWord), [2]);
});
