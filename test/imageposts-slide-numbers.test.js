// A number on a news slide is the number of its source (src/imageposts/slide-numbers.js): "5%" is not "17.5%".
import test from 'node:test';
import assert from 'node:assert/strict';
import { numbersNotInSource } from '../src/imageposts/slide-numbers.js';
import { valueCheck } from '../src/imageposts/value-check.js';

const page = (id, excerpt) => ({ id, title: 'A page', summary: null, excerpt });
const news = (body, extra = {}) => ({
  kind: 'news', template: 'breaking', sources: [{ id: 's1', evidenceId: 'e1' }, { id: 's2', evidenceId: 'e2' }],
  slides: [
    { type: 'cover', badge: 'AI NEWS', hook: 'Naya *model* aaya?', sub: null },
    { type: 'point', heading: 'KYA HUA', body, sourceIds: ['s1'], teaser: 'Kaise?', ...extra },
    { type: 'cta', headline: 'Aap kya sochte ho?', sub: null },
  ],
});
const strange = (body, source, other = 'Nothing here.') => numbersNotInSource(news(body), [page('e1', source), page('e2', other)]).map((n) => n.said).length;

test('a changed number is noticed: part of a number, zeros, a decimal, a unit', () => {
  assert.equal(strange('Error 5% kam hua.', 'Errors fell by 17.5% in the test.'), 1);
  assert.equal(strange('Ab ₹15,000 mein.', 'It costs ₹1,500 now.'), 1);
  assert.equal(strange('Score 5% badha.', 'The score rose 0.5%.'), 1);
  assert.equal(strange('Sirf $20 mahina.', 'It costs ₹20 a month.'), 1);
});

test('the same number written another way is the same number', () => {
  assert.equal(strange('Error 17.5% kam hua.', 'Errors fell by 17.5% in the test.'), 0);
  assert.equal(strange('Ab ₹1,500 mein.', 'It costs ₹1500 now.'), 0);
  assert.equal(strange('5 lakh log.', '500,000 people use it.'), 0);
});

test('a slide is compared with the source it names; without a name, with all of them', () => {
  const rows = [page('e1', 'Nothing here.'), page('e2', 'Errors fell by 17.5%.')];
  assert.deepEqual(numbersNotInSource(news('Error 17.5% kam hua.'), rows).map((n) => n.slide), [2], 'the number is in s2, the slide names s1');
  assert.deepEqual(numbersNotInSource(news('Error 17.5% kam hua.', { sourceIds: [] }), rows), []);
});

test('a prompt to copy and the closing question are no news; without saved sources nothing is compared', () => {
  const spec = news('Naya model.');
  const asked = { ...spec, slides: [...spec.slides, { type: 'prompt', label: 'Copy', prompt: 'Likho 250 words mein.', note: null }, { type: 'cta', headline: '45 din mein seekhoge?', sub: null }] };
  assert.deepEqual(numbersNotInSource(asked, [page('e1', 'Text.'), page('e2', 'Text.')]), []);
  assert.deepEqual(numbersNotInSource(news('Error 5% kam hua.'), []), []);
});

test('the value check: a number the whole source does not say goes back once; when only a part is saved it is for the person to look at', () => {
  const rowOf = (source) => valueCheck(news('Error 5% kam hua.'), { evidence: [page('e1', source), page('e2', 'Text.')] }).items.find((i) => i.id === 'slideNumbers');
  const sure = rowOf('Errors fell by 17.5%.');
  assert.deepEqual([sure.ok, sure.critical], [false, true]);
  assert.match(sure.fix, /Slide 2 says 5\s?%, but its source does not/);
  const part = rowOf(`Errors fell by 17.5%. ${'word '.repeat(1200)}`.slice(0, 6000));
  assert.deepEqual([part.ok, part.critical], [false, false]);
  assert.match(part.fix, /the saved part of its source does not/);
  assert.equal(rowOf('Errors fell by 5%.').ok, true);
  assert.equal(valueCheck(news('Error 5% kam hua.')).items.some((i) => i.id === 'slideNumbers'), false, 'without sources there is no such row');
});
