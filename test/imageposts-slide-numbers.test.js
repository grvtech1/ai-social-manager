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

/** 'ok', 'look' (a person looks at it) or 'wrong' (it goes back to the AI once) for one text beside one source. */
const verdict = (body, source, other) => {
  const [n] = numbersNotInSource(news(body), [page('e1', source), page('e2', other ?? 'Nothing here.')]);
  return !n ? 'ok' : n.sure ? 'wrong' : 'look';
};

test('a normal slide is left alone: the same number in other words, a date, a version, a list', () => {
  for (const [body, source] of [
    ['Company ne ₹500 Cr lagaye.', 'It invested ₹500 crore.'],
    ['₹5 lakh crore ka plan.', 'A plan of ₹5,00,000 crore.'],
    ['50 lakh log.', 'Five million people use it.'],
    ['5 million log.', 'Used by five million people.'],
    ['10 lakh log.', 'One million people joined.'],
    ['5 hazaar log.', '5,000 people joined.'],
    ['$1.5T ki company.', 'Now worth $1.5 trillion.'],
    ['Version 2.1 aaya.', 'Today we release v2.1.'],
    ['Qwen 3.5 aaya.', 'Meet Qwen3.5, our new model.'],
    ['16 October ko aaya, 2026 ka report.', 'Published 2026-10-16.'],
    ['2 minute mein samjho.', 'A long page.'],
    ['24/7 chalta hai.', 'It never sleeps.'],
    ['Top 10 tools.', 'A list of tools.'],
    ['Tool #12 dekho.', 'A list of tools.'],
    ['₹15 crores ka deal.', 'A deal of ₹15 crore.'],
    ['₹5 lac mein.', 'It costs ₹5 lakhs.'],
    ['₹2,000 Crs lagaye.', 'It invested ₹2,000 crore.'],
    ['₹5 लाख करोड़ का प्लान.', 'A plan of ₹5 lakh crore.'], // hinglish-ok: what a slide says
    ['$5 ट्रिलियन की कंपनी.', 'Worth $5 trillion.'], // hinglish-ok: what a slide says
    ['₹15 lakh se shuru.', 'It costs ₹15-20 lakh.'],
    ['₹15-20 lakh mein.', 'It costs between ₹15 lakh and ₹20 lakh.'],
    ['$8 billion tak.', 'It raised $8 to 10 billion.'],
    ['₹50,000-1 lakh mein.', 'It costs between ₹50,000 and ₹1 lakh.'],
    ['₹82,900 se shuru.', 'From INR 82,900, with a cheaper one at Rs. 59,900.'],
    ['$1 trillion ki company.', 'A trillion dollar company; its rival is at $900 billion.'],
    ['$500 ka jurmana.', 'A five hundred dollar fine, not the $50 one.'],
    ['90% log.', 'Ninety percent of them, up from 80%.'],
    ['$40 billion ka deal.', 'The deal is worth USD 40 billion. Last year it was $2 billion.'],
  ]) assert.equal(verdict(body, source), 'ok', body);
  const heading = news('Crore log use karte hain.', { heading: 'SIRF ₹500' });
  assert.deepEqual(numbersNotInSource(heading, [page('e1', 'Just ₹500 a month.'), page('e2', 'Text.')]), [], 'a heading and the text under it are not "₹500 crore"');
});

test('a dash, "to" or "se" between two numbers is not always a range: both ways to read it are tried', () => {
  for (const [body, source] of [
    ['iPhone 17 — ₹82,900 se.', 'iPhone 17 starts at ₹82,900.'],
    ['Redmi Note 15 - ₹18,999.', 'Redmi Note 15 is priced at Rs 18,999.'],
    ['Gemini 3 - 40% tez.', 'Gemini 3 is 40% faster than the old one, 10% cheaper.'],
    ['iPhone 16 se 30% tez chip.', 'The chip is 30% faster than the one in iPhone 16.'],
    ['Gemini 2.5 se 50% sasta.', 'The new model is 50% cheaper than Gemini 2.5.'],
    ['₹399 - 5 crore users.', 'The plan costs ₹399. It has 5 crore users.'],
    ['₹999 - 50% off.', 'It costs ₹999 after a 50% discount.'],
    ['₹999-50% off.', 'It costs ₹999 after a 50% discount.'],
    ['₹20 mein.', 'Priced at ₹20 - 40 lakh users in a month.'],
    ['₹20 mein, 30% sasta.', 'The plan is now ₹20 - 30% less than before, when it was ₹29, up 5%.'],
    ['₹15 - 20 lakh mein.', 'It costs between ₹15 lakh and ₹20 lakh.'],
    ['$8 to 10 billion lagenge.', 'It needs $8 billion to $10 billion.'],
  ]) assert.equal(verdict(body, source), 'ok', body);
  assert.equal(verdict('iPhone 17 — ₹82,900 se.', 'The new phone starts at ₹82,900.'), 'look', 'the source does not say 17, but nobody wrote ₹17');
  assert.equal(verdict('iPhone 17 — ₹62,900 se.', 'iPhone 17 starts at ₹82,900.'), 'wrong');
  assert.equal(verdict('Gemini 3 - 70% tez.', 'Gemini 3 is 40% faster.'), 'wrong');
  assert.equal(verdict('10 se 50% tak sasta.', 'Prices fall by 10 to 20%.'), 'wrong');
  assert.equal(verdict('₹15 - 25 lakh mein.', 'It costs between ₹15 lakh and ₹20 lakh.'), 'look', 'it may be ₹15, and 25 lakh of something');
});

test('a number and the line under it may be one: both ways to read them are tried', () => {
  const stat = (value, label, source) => {
    const [n] = numbersNotInSource(news('', { type: 'stat', value, label }), [page('e1', source), page('e2', 'Nothing here.')]);
    return !n ? 'ok' : n.sure ? 'wrong' : 'look';
  };
  assert.equal(stat('₹10,372', 'crore ka IndiaAI Mission', 'The mission has an outlay of ₹10,372 crore.'), 'ok');
  assert.equal(stat('$40', 'billion ki funding', 'It raised $40 billion.'), 'ok');
  assert.equal(stat('₹500', 'Crore log use karte hain', 'Just ₹500 a month. A crore people use it.'), 'ok');
  assert.equal(stat('$40', 'million ki funding', 'It raised $40 billion.'), 'wrong');
});

test('a PDF that was saved as its bytes proves nothing wrong', () => {
  assert.equal(verdict('It grew 19.7% a year.', '%PDF-1.6 2 0 obj \uFFFD\uFFFD4%\uFFFD'), 'look');
  assert.equal(verdict('It grew 19.7% a year.', 'The growth was 4%.'), 'wrong');
});

test('the "1" of an exchange rate is no price', () => {
  for (const rate of ['1 dollar = ₹88', '1 USD = ₹88', '$1 = ₹88']) assert.equal(verdict(`${rate}, yaani ₹1,760.`, 'It costs $20 a month.'), 'look', rate);
  assert.equal(verdict('1 dollar ka plan.', 'It costs $20 a month.'), 'wrong');
});

test('a number that may be worked out, or stands there as another kind of thing, is for the person to look at', () => {
  assert.equal(verdict('Yaani ₹1,760.', 'It costs $20 a month, and $1 = ₹88.'), 'look', 'a price worked out from another currency');
  assert.equal(verdict('Yaani ₹1,760.', 'It costs $20 a month.'), 'look');
  assert.equal(verdict('Error 30% kam hua.', 'Errors fell from 10 to 7.'), 'look', 'no percent is written there');
  assert.equal(verdict('Ab ₹999 mein.', '999 users joined.'), 'look', 'a count is no price');
  assert.equal(verdict('Score 40% badha.', '40 teams took part.'), 'look', 'a count is no percent');
  assert.equal(verdict('9,000 log aaye.', '4,000 people came.'), 'look', 'a count may be of something else');
  assert.equal(verdict('500 crore users.', '500 million users.'), 'look', 'the same digits with another size');
  assert.equal(verdict('100% free.', 'It is free, with 99.9% uptime.'), 'look', 'a way to say "all"');
  assert.equal(verdict('5 ghante lage.', 'It took nine hours.'), 'look');
});

test('another size is another number', () => {
  assert.equal(verdict('₹500 Cr lagaye.', 'It invested ₹500 lakh.'), 'wrong');
  assert.equal(verdict('$5T ki company.', 'Worth $5 billion.'), 'wrong');
  assert.equal(verdict('₹5 hazaar mein.', 'It costs ₹50,000.'), 'wrong');
  assert.equal(verdict('5-20% tak sasta.', 'Prices fall by 10-20%.'), 'wrong', 'one end of a range');
  assert.equal(verdict('Top 5% mein India.', 'India is in the top 15%.'), 'wrong');
});

test('a bare number, or a price in another currency, does not cover for a changed one', () => {
  assert.equal(verdict('Error 5% kam hua.', 'Errors fell by 17.5%. Step 5 is next.'), 'wrong');
  assert.equal(verdict('Ab ₹15,000 mein.', 'It costs ₹1,500. Over 15,000 units were sold.'), 'wrong');
  assert.equal(verdict('Ab ₹15,000 mein.', 'It costs ₹1,500 ($18).'), 'wrong', '₹15,000 is not worked out from $18');
  assert.equal(verdict('Ab ₹1,760 mein.', 'It costs $20, or ₹1,999 in India.'), 'look', '$20 is about ₹1,760');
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
  const look = rowOf('Errors fell from 10 to 7.');
  assert.deepEqual([look.ok, look.critical], [false, false]);
  assert.match(look.fix, /Slide 2 says 5%\. That was not found in its source: look at the source/);
  assert.equal(rowOf('Errors fell by 5%.').ok, true);
  assert.equal(valueCheck(news('Error 5% kam hua.')).items.some((i) => i.id === 'slideNumbers'), false, 'without sources there is no such row');
});
