// "Change the slides", the rules: what may move, be copied or be taken out. Every answer of the page is compared with the server's own check
// (src/imageposts/spec.js) on the app's sample post of every look, so the page never offers what the server refuses and never refuses what it takes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATE_SAMPLES, CLASSIC_SAMPLE } from '../src/imageposts/templates/samples.js';
import { validateImagePost } from '../src/imageposts/spec.js';
import { copied, copyProblem, dropPlace, moved, moveProblem, outProblem, slotsOf, without } from '../public/v5/features/pictures/arrange.model.js';
import { docOf, samePlaces, slideKeyOf } from '../public/v5/features/pictures/picture.doc.model.js';
import { MAKE } from '../public/v5/strings/en.pictures-make.js';

const A = MAKE.slides;
const SAMPLES = Object.freeze({ ...TEMPLATE_SAMPLES, classic: CLASSIC_SAMPLE });
const docFrom = (spec) => docOf({ spec });
const takes = (spec, doc) => validateImagePost(structuredClone({ ...spec, slides: doc.slides })).ok;
const places = (doc) => doc.slides.map((_, i) => i);
const longer = (spec) => { const at = spec.slides.length - 2; const middle = spec.slides[at]; return { ...spec, slides: [...spec.slides.slice(0, at), middle, ...spec.slides.slice(at)] }; };

for (const [look, sample] of Object.entries(SAMPLES)) {
  test(`${look}: every move, copy and removal the page allows is one the server takes, and the other way round`, () => {
    const counted = { quiz: 'answer', top3: 'rank', mistake: 'example' }[look];
    const plain = sample.slides.at(-2).type === counted ? sample : longer(sample); // one slide more, so that taking one out is not only about the number of slides
    for (const spec of [sample, plain]) {
      const doc = docFrom(spec);
      assert.ok(takes(spec, doc), 'the sample itself is a post the server takes');
      for (const from of places(doc)) {
        for (const to of places(doc)) assert.equal(moveProblem(doc, look, from, to) === '', takes(spec, moved(doc, from, to)), `move ${from + 1} to ${to + 1} (${doc.slides[from].type})`);
        assert.equal(copyProblem(doc, look, from) === '', takes(spec, copied(doc, from)), `copy ${from + 1} (${doc.slides[from].type})`);
        assert.equal(outProblem(doc, look, from) === '', takes(spec, without(doc, from)), `take out ${from + 1} (${doc.slides[from].type})`);
      }
    }
  });
}

test('a refusal is one plain sentence about the app\u2019s rule', () => {
  const quiz = docFrom(SAMPLES.quiz);
  const last = quiz.slides.length - 1;
  assert.equal(moveProblem(quiz, 'quiz', 0, 2), A.firstStays);
  assert.equal(moveProblem(quiz, 'quiz', 2, 0), A.firstStays);
  assert.equal(moveProblem(quiz, 'quiz', last, 1), A.lastStays);
  assert.equal(moveProblem(quiz, 'quiz', 2, last), A.lastStays);
  assert.equal(moveProblem(quiz, 'quiz', 1, 2), A.order.quiz);
  assert.equal(copyProblem(quiz, 'quiz', 0), A.endsCopy);
  assert.equal(copyProblem(quiz, 'quiz', 1), A.once.quiz);
  assert.equal(outProblem(quiz, 'quiz', 0), A.endsOut);
  assert.equal(outProblem(quiz, 'quiz', 1), A.needs.quiz);
});

test('a slide that can go nowhere lies taped; the first and the last always do', () => {
  for (const [look, sample] of Object.entries(SAMPLES)) {
    const doc = docFrom(sample);
    const slots = slotsOf(doc, look);
    assert.equal(slots[0].fixed, true, look);
    assert.equal(slots.at(-1).fixed, true, look);
    for (const i of places(doc)) assert.equal(slots[i].fixed, places(doc).every((to) => to === i || moveProblem(doc, look, i, to) !== ''), `${look} ${i + 1}`);
  }
  assert.deepEqual(slotsOf(docFrom(SAMPLES.top3), 'top3').slice(1, 4).map((s) => s.fixed), [true, true, true]);
});

test('a post that is out of order already is not held by the look\u2019s order: the app judges it', () => {
  const odd = docFrom({ ...SAMPLES.quiz, slides: SAMPLES.quiz.slides.filter((s) => s.type !== 'answer') });
  assert.equal(moveProblem(odd, 'quiz', 1, 1), '');
  const five = docFrom({ ...SAMPLES.quiz, slides: [SAMPLES.quiz.slides[0], ...SAMPLES.quiz.slides.filter((s) => s.type === 'list'), ...SAMPLES.quiz.slides.filter((s) => s.type === 'list'), SAMPLES.quiz.slides.at(-1)] });
  assert.equal(moveProblem(five, 'quiz', 1, 2), '');
});

test('the changes are new documents: the words and the caption stay, a copy has no id, the old document is untouched', () => {
  const spec = structuredClone(SAMPLES.breaking);
  spec.slides = spec.slides.map((s, i) => ({ ...s, id: `sl_${i}` }));
  const doc = docFrom(spec);
  const before = JSON.stringify(doc);
  const m = moved(doc, 2, 1);
  assert.deepEqual(m.slides.map((s) => s.id).slice(0, 3), ['sl_0', 'sl_2', 'sl_1']);
  assert.equal(m.caption, doc.caption);
  const c = copied(doc, 1);
  assert.equal(c.slides.length, doc.slides.length + 1);
  assert.equal('id' in c.slides[2], false, 'two slides may not share an id');
  assert.equal(slideKeyOf(c.slides[1]), slideKeyOf(c.slides[2]), 'the copy says the same');
  assert.deepEqual(without(doc, 1).slides.map((s) => s.id), doc.slides.filter((_, i) => i !== 1).map((s) => s.id));
  assert.equal(JSON.stringify(doc), before);
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.slides[1]));
});

test('the same places: other words are, another order, a copy or a slide less are not', () => {
  const doc = docFrom(SAMPLES.breaking);
  assert.equal(samePlaces(doc, { ...doc, slides: doc.slides.map((s, i) => (i === 0 ? { ...s, hook: 'Other words' } : s)) }), true);
  assert.equal(samePlaces(doc, copied(doc, 1)), false);
  assert.equal(samePlaces(doc, without(doc, 1)), false);
  const kinds = doc.slides.map((s) => s.type);
  const other = kinds.findIndex((k, i) => i > 1 && i < kinds.length - 1 && k !== kinds[1]);
  assert.ok(other > 1);
  assert.equal(samePlaces(doc, moved(doc, 1, other)), false);
});

test('where a dragged slide lands: between the middles of the others', () => {
  const middles = [50, 150, 250, 350];
  assert.equal(dropPlace(middles, 1, 160), 1, 'over its own place it stays');
  assert.equal(dropPlace(middles, 1, 249), 1);
  assert.equal(dropPlace(middles, 1, 251), 2);
  assert.equal(dropPlace(middles, 1, 999), 3);
  assert.equal(dropPlace(middles, 2, 149), 1);
  assert.equal(dropPlace(middles, 2, 10), 0);
});
