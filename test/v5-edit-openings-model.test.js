// "Try another opening" on the Edit screen, the pure part: which seconds of an opening are heard, what the strips say, and which one button is the black one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { planClock } from '../public/v5/features/edit/plan.model.js';
import { captionRows, captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionCues, cueAt } from '../public/v5/features/edit/cap.cues.js';
import { videoTime } from '../public/v5/features/edit/clock.model.js';
import { playFrom, playStep } from '../public/v5/features/edit/play.model.js';
import { HEAR, blackOf, firstSeconds, partsBetween, placeLeft, stripsOf } from '../public/v5/features/edit/openings.model.js';
import { openingsView } from '../public/v5/features/edit/openings.view.js';
import { OPENINGS as O } from '../public/v5/strings/en.openings.js';
import { FIRST_MOVED, MOVED, SENTENCES, WORDS, answerFor, raw, recording } from './v5-edit-openings-fixture.js';

const near = (a, b) => Math.abs(a - b) < 1e-6;
function read(pkg) {
  const s = screenState(raw(pkg));
  return { s, doc: buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules, captionLines: s.captionLines }) };
}
const { s, doc } = read(recording());
const answer = answerFor(recording(), 3, { line: 'p2:0' });
const opening = (key) => answer.openings.find((o) => o.key === key);
const clockOf = (key) => planClock(opening(key).plan, doc, null);

/** The words he hears when these parts play, by their number in his recording. */
function heard(parts) {
  let { part, seek: t } = playFrom(parts, parts[0].from);
  t ??= parts[0].from;
  const out = [];
  for (let n = 0; n < 4000; n += 1) {
    const step = playStep(parts, t, part);
    if (!step.part) return { words: out, t };
    part = step.part;
    if (step.seek !== null) t = step.seek;
    const word = WORDS.findIndex((w) => t >= w.start && t <= w.end);
    if (word >= 0 && out.at(-1) !== word) out.push(word);
    t += 0.02;
  }
  throw new Error('it never ends');
}
const from = (n) => WORDS.slice(SENTENCES[n].first, SENTENCES[n].last + 1).map((w) => w.index);

test('the first seconds of an opening: about six, ending after a whole word, never in the next one', () => {
  for (const key of ['asis', 'result', 'straight', 'own']) {
    const clock = clockOf(key);
    const at = firstSeconds(clock);
    assert.equal(at.from, 0);
    assert.ok(at.to > HEAR - 1.5 && at.to <= HEAR + 0.2, `${key}: ${at.to}`);
    assert.ok(clock.ends.some((t) => t !== null && at.to >= t && at.to - t <= 0.2), `${key} ends after a word`);
    assert.ok(!clock.starts.some((t, i) => t !== null && at.to > t + 1e-6 && at.to < clock.ends[i] - 1e-6), `${key} cuts no word`);
  }
});

test('a video shorter than that is heard whole', () => {
  const clock = { ...clockOf('asis'), end: 4, starts: [0, 1, 2], ends: [0.5, 1.5, 3.2] };
  assert.deepEqual(firstSeconds(clock), { from: 0, to: 4 });
});

test('what is heard is the new order, with the real cuts: the moved sentence, then his old first one', () => {
  const clock = clockOf('result');
  const { from: a, to: b } = firstSeconds(clock);
  const { words } = heard(partsBetween(clock.pieces, a, b));
  assert.deepEqual(words.slice(0, from(MOVED).length), from(MOVED));
  assert.equal(words[from(MOVED).length], from(0)[0]);
  assert.equal(words.at(-1), clock.ends.findIndex((t) => t === Math.max(...clock.ends.filter((x) => x !== null && x <= HEAR))));
  assert.ok(!heard(partsBetween(clockOf('straight').pieces, 0, 5)).words.some((i) => from(0).includes(i)), 'without the greeting');
});

test('parts keep the seconds the join plays beyond the screen, and their speed', () => {
  const pieces = [{ from: 1, to: 3, at: 0.2, rate: 1, lead: 0.2, tail: 0.1 }, { from: 8, to: 10, at: 2.3, rate: 1.25 }];
  assert.deepEqual(partsBetween(pieces, 0, 10), pieces);
  const [p, q, ...rest] = partsBetween(pieces, 1.2, 2.8);
  assert.equal(rest.length, 0);
  assert.ok(near(p.from, 2) && p.to === 3 && p.tail === 0.1 && !('lead' in p));
  assert.ok(q.from === 8 && near(q.to, 8.625) && q.rate === 1.25);
});

test('the place a sentence leaves: a few seconds on both sides, whole words, the sentence itself is not in it', () => {
  const clock = clockOf('result');
  const { left } = opening('result');
  const at = placeLeft(clock, left);
  assert.ok(at.from < left - 1 && at.to > left + 1 && at.to - at.from < 6.5, JSON.stringify(at));
  const { words } = heard(partsBetween(clock.pieces, at.from, at.to));
  assert.ok(words.includes(from(2).at(-1)) && words.includes(from(4)[0]), 'the sentence before and the one after');
  assert.ok(!words.some((i) => from(MOVED).includes(i)));
});

test('the caption in the player is the sentence that is said, or none', () => {
  for (const key of ['asis', 'result', 'straight', 'own']) {
    const clock = { ...clockOf(key), trial: true };
    const cues = captionCues(doc, captionRows(doc, s.captionLines), captionStyle(s.pkg, {}), { clock, width: (t) => t.length * 20, room: 900 });
    const inVideo = videoTime(clock);
    for (const p of partsBetween(clock.pieces, 0, firstSeconds(clock).to)) {
      for (let t = p.from; t < p.to; t += 0.04) {
        const word = WORDS.findIndex((w) => t >= w.start && t <= w.end);
        const cue = cueAt(cues, inVideo(t));
        if (word >= 0) assert.ok(cue?.words.some((w) => w.text === WORDS[word].text), `${key}: ${WORDS[word].text} is under ${cue?.words.map((w) => w.text).join(' ')}`);
      }
    }
  }
});

test('a sentence that only loses its first words has no caption with the words that went', () => {
  const o = opening('straight');
  const [first] = SENTENCES;
  const starts = o.plan.takes[0].starts.map((t, i) => (i === first.first + 2 ? 0.1 : i === first.first + 3 ? 0.5 : i === first.first + 4 ? 0.9 : t === null ? null : t + 1.4));
  const plan = { ...o.plan, takes: [{ ...o.plan.takes[0], starts, ends: starts.map((t) => (t === null ? null : t + 0.3)) }], lines: [{ id: 'hook:0', shown: { text: 'kaise ho aap?', words: [['kaise', 0.1, 0.4], ['ho', 0.5, 0.8], ['aap?', 0.9, 1.2]] } }] };
  const clock = { ...planClock(plan, doc, null), trial: true };
  const cues = captionCues(doc, captionRows(doc, s.captionLines), captionStyle(s.pkg, {}), { clock, width: (t) => t.length * 20, room: 900 });
  assert.equal(cueAt(cues, 0.2).words.map((w) => w.text).join(' '), 'kaise ho aap?');
});

test('the strips: his words, one line of advice, why it was found, and what can be pressed', () => {
  const strips = stripsOf(answer);
  assert.deepEqual(strips.map((x) => [x.key, x.use, x.place]), [['asis', false, false], ['result', true, true], ['straight', true, false], ['own', true, true]]);
  assert.equal(strips[0].advice, O.advice.greeting);
  assert.equal(strips[1].how, O.how.number);
  assert.equal(strips[2].how, O.how.straight);
  assert.equal(strips[1].words, SENTENCES[MOVED].text);
  const hidden = stripsOf(answerFor(recording(), 3, { hidden: 3.4 }))[0];
  assert.equal(hidden.advice, 'A clip covers the start. You are heard, not seen.', 'what hides him counts more than a greeting');
  assert.equal(stripsOf({ openings: [{ ...opening('asis'), words: Array.from({ length: 30 }, (_, n) => `w${n}`).join(' ') }] })[0].words.split(' ').length, 16, 'the first words of a very long sentence');
  assert.equal(stripsOf({ openings: [{ ...opening('asis'), advice: ['somethingNew'] }] })[0].advice, '', 'a code this page does not know says nothing');
});

test('one black button: hear the first other opening, then use the one he heard', () => {
  const strips = stripsOf(answer);
  const three = strips.filter((x) => x.key !== 'own');
  assert.equal(blackOf(three, null), 'hear:result');
  assert.equal(blackOf(three, 'result'), 'use:result');
  assert.equal(blackOf(three, 'straight'), 'use:straight');
  assert.equal(blackOf(three, 'asis'), 'hear:result', 'what he has now needs no press');
  assert.equal(blackOf(strips, null), 'hear:own', 'the sentence he chose himself comes first');
  assert.equal(blackOf([strips[0]], null), 'choose');
});

const text = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const black = (markup) => [...String(markup).matchAll(/<button[^>]*class="btn[^"]* k"[^>]*>/g)].length;

test('the slip: his title, three strips, "Now" on the one he has, one black button, no style attribute', () => {
  const strips = stripsOf(answerFor(recording(), 3));
  const view = openingsView({ phase: 'open', strips, black: blackOf(strips, null), lang: 'hi-Latn' });
  assert.match(text(view), /^How should your video start\?/);
  assert.equal((String(view).match(/<li /g) ?? []).length, 3);
  assert.equal((String(view).match(/class="op-stamp"/g) ?? []).length, 1);
  assert.equal(black(view), 1);
  assert.match(String(view), /lang="hi-Latn"/);
  assert.doesNotMatch(String(view), /style=/);
  assert.match(String(view), /aria-label="Hear it: Result first"/);
  assert.match(text(view), /Choose a sentence yourself/);
});

test('the slip while something is heard, while he chooses, while it is looked for, and when it cannot be read', () => {
  const strips = stripsOf(answer);
  const on = openingsView({ phase: 'open', strips, black: 'use:result', playing: 'result' });
  assert.match(String(on), /aria-label="Stop: Result first"[^>]*>.*?Stop/s);
  assert.match(text(on), /You hear “Result first”\. Nothing is changed yet\./);
  assert.match(text(openingsView({ phase: 'open', strips, black: '', playing: 'result:left' })), /the place where the sentence was/);
  const pick = openingsView({ phase: 'pick', strips, note: '' });
  assert.equal(text(pick), `${O.pick} ${O.cancel}`);
  assert.match(text(openingsView({ phase: 'open', strips: [], busy: true })), new RegExp(O.reading));
  const failed = openingsView({ phase: 'open', strips: [], failed: 'The app does not answer.' });
  assert.match(text(failed), /The app does not answer\. Try again/);
  assert.equal(black(failed), 1);
  assert.match(text(openingsView({ phase: 'done', done: O.used })), /This sentence opens the video now\. Undo brings the old opening back\./);
  assert.match(text(openingsView({ phase: 'open', strips: [strips[0]], black: 'choose', none: O.none })), /No other sentence stands out\. Choose one yourself\./);
});

test('his own words are escaped', () => {
  const strips = stripsOf({ openings: [{ ...opening('asis'), words: '<b>Namaste</b>' }] });
  assert.match(String(openingsView({ phase: 'open', strips, black: '' })), /&lt;b&gt;Namaste/);
});

test('a video whose fourth sentence opens it already is told in its own order', () => {
  const moved = read(recording(FIRST_MOVED));
  const plan = answerFor(recording(), 3).openings[1].plan;
  const clock = planClock({ ...plan, lines: [] }, moved.doc, moved.s.take.roll);
  const [p] = partsBetween(clock.pieces, 0, 1);
  const { takeId, time } = moved.s.take.roll.at(p.from + 0.2);
  assert.equal(takeId, 'tk_a');
  assert.ok(time >= WORDS[SENTENCES[MOVED].first].start - 0.2 && time <= WORDS[SENTENCES[MOVED].last].end);
});

test('one line of advice at most, and the words for his own choice when the next sentence leans on it', () => {
  const [said] = stripsOf({ openings: [{ ...opening('own'), advice: ['long', 'leaves', 'greeting'] }] });
  assert.equal(said.advice, 'The next sentence may miss it: it follows on from this one.');
});

test('without a plan: no place to hear', () => {
  const [said] = stripsOf({ openings: [{ ...opening('result'), plan: null, left: null, advice: ['hidden'] }] });
  assert.equal(said.place, false);
  assert.equal(said.advice, O.advice.hidden);
});
