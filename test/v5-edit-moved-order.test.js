// A recording of ONE take whose video is no longer in the order he said it (a later sentence opens it): everything on the Edit screen stays true. The words
// stand in the order of the video, a press on one of them names the right word of his recording, the times, the player, the spoken word, the captions and what
// stands on the moved sentence all follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { insertSpans, lengthText, lineTime, outputClock, takeTime, videoOrder, videoTime } from '../public/v5/features/edit/clock.model.js';
import { planClock } from '../public/v5/features/edit/plan.model.js';
import { playFrom, playStep } from '../public/v5/features/edit/play.model.js';
import { captionRows, captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionCues, cueAt } from '../public/v5/features/edit/cap.cues.js';
import { spokenAt } from '../public/v5/features/edit/spoken.js';
import { toggleWord } from '../public/v5/features/edit/cut.model.js';
import { timelineView } from '../public/v5/features/edit/timeline.view.js';
import { sendable } from '../public/v5/features/edit/roll.plan.model.js';
import { FIRST_MOVED, MOVED, SECONDS, SENTENCES, TAKE, WORDS, planOf, raw, recording } from './v5-edit-openings-fixture.js';

const read = (pkg, over) => {
  const s = screenState(raw(pkg, over));
  return { s, doc: buildDoc({ pkg: s.pkg, take: s.take, rules: s.rules, captionLines: s.captionLines }) };
};
const estimate = ({ s, doc }) => outputClock(doc, { rules: s.rules, speed: s.speed, order: videoOrder(doc, s.pkg.takePlan), breaks: s.take.roll && new Set(s.take.roll.pieces.map((p) => p.first)) });
const kept = (doc) => doc.lines.filter((l) => l.kind === 'kept');
const textOf = (doc, l) => l.words.map((i) => doc.words[i].text).join(' ');
const near = (a, b, by = 0.02) => Math.abs(a - b) <= by;
const { first, last } = SENTENCES[MOVED];
/** What he hears of his recording when he presses Play: one look of the player every 20 ms. */
function heard(parts, inTake) {
  let { part, seek: t } = playFrom(parts, 0);
  const out = [];
  for (let n = 0; n < 5000; n += 1) {
    const step = playStep(parts, t, part);
    if (!step.part) return out;
    part = step.part;
    if (step.seek !== null) t = step.seek;
    const word = WORDS.findIndex((w) => inTake(t) >= w.start && inTake(t) <= w.end);
    if (word >= 0 && out.at(-1) !== word) out.push(word);
    t += 0.02;
  }
  throw new Error('it never ends');
}

test('the words stand in the order of the video, none is lost and none is there twice', () => {
  const { doc } = read(recording(FIRST_MOVED));
  assert.deepEqual(kept(doc).map((l) => textOf(doc, l)), FIRST_MOVED.map((n) => SENTENCES[n].text));
  assert.deepEqual(doc.words.map((w) => w.text).sort(), WORDS.map((w) => w.text).sort());
});

test('a recording in the order he said it is read exactly as before', () => {
  const { s, doc } = read(recording());
  assert.equal(s.take.id, TAKE);
  assert.equal(s.take.roll, undefined);
  assert.equal(s.pkg, s.plan);
  assert.deepEqual(doc.words.map((w) => w.start), WORDS.map((w) => w.start));
});

test('the times beside the sentences run on down the page, in the estimate and in the join\'s own plan', () => {
  const at = read(recording(FIRST_MOVED));
  for (const clock of [estimate(at), planClock(planOf(recording(FIRST_MOVED)), at.doc, at.s.take.roll)]) {
    const times = kept(at.doc).map((l) => lineTime(at.doc, clock, l));
    assert.ok(times.every((t) => typeof t === 'number'));
    assert.deepEqual(times, times.toSorted((a, b) => a - b));
    assert.ok(times[0] < 0.2, `the moved sentence is said at once (${times[0]})`);
  }
});

test('Play says his words in the order of the page, each once', () => {
  const at = read(recording(FIRST_MOVED));
  const clock = planClock(planOf(recording(FIRST_MOVED)), at.doc, at.s.take.roll);
  const said = heard(clock.pieces, (t) => (at.s.take.roll ? at.s.take.roll.at(t).time : t));
  assert.deepEqual(said, FIRST_MOVED.flatMap((n) => WORDS.slice(SENTENCES[n].first, SENTENCES[n].last + 1).map((w) => w.index)));
});

test('the word that is spoken, and its caption, are the ones he hears', () => {
  const at = read(recording(FIRST_MOVED));
  const plan = planOf(recording(FIRST_MOVED));
  const clock = planClock(plan, at.doc, at.s.take.roll);
  const cues = captionCues(at.doc, captionRows(at.doc, at.s.captionLines), captionStyle(at.s.pkg, {}), { clock, width: (text) => text.length * 20, room: 900 });
  for (const w of WORDS) {
    const t = plan.takes[0].starts[w.index];
    if (t === null) continue;
    const middle = t + 0.15;
    assert.equal(at.doc.words[spokenAt(clock, middle)].text, w.text);
    const cue = cueAt(cues, middle);
    assert.ok(cue.words.some((x) => x.text === w.text && x.from <= middle && x.to >= middle), `${w.text} at ${middle} is under ${cue.words.map((x) => x.text).join(' ')}`);
  }
});

test('a caption never stays up into the sentence after it', () => {
  const at = read(recording(FIRST_MOVED));
  const clock = planClock(planOf(recording(FIRST_MOVED)), at.doc, at.s.take.roll);
  const cues = captionCues(at.doc, captionRows(at.doc, at.s.captionLines), captionStyle(at.s.pkg, {}), { clock, width: (text) => text.length * 20, room: 900 });
  assert.deepEqual(cues.map((c) => c.from), cues.map((c) => c.from).toSorted((a, b) => a - b));
  for (const [n, c] of cues.entries()) assert.ok(!cues[n + 1] || c.to <= cues[n + 1].from + 1e-6, `${c.words.map((w) => w.text).join(' ')} ends at ${c.to}`);
});

test('a word of the moved sentence that he cuts is that word of his recording, and so is the whole sentence', () => {
  const at = read(recording(FIRST_MOVED));
  const plan = at.s.plan;
  const wire = (command) => (at.s.take.roll ? sendable(command, at.s.take.roll, plan) : [command]);
  const line = kept(at.doc).find((l) => textOf(at.doc, l) === SENTENCES[MOVED].text);
  const step = toggleWord(at.doc, line.words[2]);
  assert.deepEqual(step.commands.flatMap(wire), [{ type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: first + 2, lastWord: first + 2 }], cut: true }]);
  assert.equal(line.id, 'hook:0', 'the sentence goes by the name the server gave it');
});

test('what he put on the moved sentence stands on the same words', () => {
  const at = read(recording(FIRST_MOVED, { inserts: [[first + 2, first + 4]], effects: [[first, last]], cut: [[first + 1, first + 1]] }));
  const clock = planClock(planOf(recording(FIRST_MOVED, { cut: [[first + 1, first + 1]] })), at.doc, at.s.take.roll);
  const [insert] = at.doc.inserts;
  const [effect] = at.doc.effects;
  const say = (x) => at.doc.words.slice(x.fromWord, x.toWord + 1).map((w) => w.text).join(' ');
  assert.equal(say(insert), WORDS.slice(first + 2, first + 5).map((w) => w.text).join(' '));
  assert.equal(say(effect), SENTENCES[MOVED].text);
  assert.deepEqual(at.doc.words.filter((w) => w.cut).map((w) => w.text), [WORDS[first + 1].text]);
  const [span, ...more] = insertSpans(at.doc, clock, insert);
  assert.equal(more.length, 0);
  assert.ok(span.from < 1.5, `it shows while the first sentence is said (${span.from})`);
  assert.equal(at.doc.stale, false);
});

test('a second of the video and a second of his recording lead to each other', () => {
  const at = read(recording(FIRST_MOVED));
  const clock = planClock(planOf(recording(FIRST_MOVED)), at.doc, at.s.take.roll);
  for (let t = 0.2; t < clock.end - 0.2; t += 0.35) assert.ok(near(videoTime(clock)(takeTime(clock)(t)), t, 0.21), `second ${t}`);
});

test('the length of his recording is still the length of his recording', () => {
  const before = read(recording());
  const after = read(recording(FIRST_MOVED));
  const said = (x) => lengthText(x.s.take.recorded ?? x.s.take.seconds, estimate(x)).split(' ')[0];
  assert.equal(said(after), said(before));
  assert.equal(before.s.take.seconds, SECONDS);
});

test('a sentence that is out does not make another order of the video', () => {
  const pkg = recording(SENTENCES.map((_, n) => n), { drop: [1] });
  const swapped = { ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.toSorted((a, b) => (a.status === 'dropped') - (b.status === 'dropped')) } };
  assert.equal(read(swapped).s.take.id, TAKE);
});

test('a pause chip is a pause of the video: none where two sentences stand side by side that he said apart, the others as in his recording', () => {
  const at = (order, scale) => { const { doc } = read({ ...recording(order), takePlan: { ...recording(order).takePlan, pauseScales: { face: scale } } }); return doc.pauses.map((p) => [doc.words[p.afterWord].text, p.seconds]); };
  const before = at(undefined, 0.6);
  const apart = [SENTENCES[MOVED].last, SENTENCES[MOVED - 1].last].map((i) => WORDS[i].text); // what follows these in the video is not what followed them when he spoke
  assert.ok(apart.every((text) => before.some(([x]) => x === text)), 'he paused after both');
  assert.deepEqual(at(FIRST_MOVED, 0.6), before.filter(([text]) => !apart.includes(text)));
});

test('the timeline runs with the video: its stills are of the sentence that is said there', () => {
  const { s, doc } = read(recording(FIRST_MOVED));
  const markup = String(timelineView({ doc, seconds: s.take.seconds, takeId: TAKE, frame: s.take.roll.frame }));
  const stills = [...markup.matchAll(/frame\?t=([\d.]+)/g)].map((m) => Number(m[1]));
  assert.ok(stills[0] >= WORDS[first].start - 0.2 && stills[0] <= WORDS[last].end + 0.2, `the first still is of second ${stills[0]}`);
  assert.ok(stills[3] < WORDS[first].start, `then he is at the start of his recording (${stills[3]})`);
});
