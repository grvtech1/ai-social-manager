// When one sentence backs another (research/fact-match.js): the year rule of figures.js, "N of M" and digit lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, anchorCount, backs, sentencesIn } from '../src/research/fact-match.js';

const backing = (a, b) => backs(analyse(a), analyse(b));

test('a four-digit count is an anchor, a dated year is not', () => {
  for (const text of ['The store added 2,000 titles.', 'The store sells it for ₹1999.']) assert.equal(anchorCount(analyse(text)), 1, text);
  // a bare four-digit number may be a year, so here it ties nothing even before a counted word
  for (const text of ['The store opened in 2025.', 'The store opened in October 2025.', 'The store opened. 2025.', 'The store added 2000 titles.']) assert.equal(anchorCount(analyse(text)), 0, text);
});

test('"2,000 titles" ties two sentences as "4,000 titles" does', () => {
  for (const n of ['4,000', '2,000']) assert.equal(backing(`Acme store added ${n} titles.`, `Acme store now lists ${n} titles.`), true, n);
});

test('a bare year before a noun does not tie two sentences', () => {
  assert.equal(backing('Acme published the 2026 security report on Tuesday.', 'Critics attacked the 2026 budget report.'), false);
});

test('"N of M" and digit lists must be in the backing sentence', () => {
  assert.equal(backing('Step 3 of 5 sets up the Acme billing page.', 'Step 4 of 5 sets up the Acme billing page.'), false);
  assert.equal(backing('Acme update adds game levels 1,2,3 today for players.', 'Acme update adds game levels 4,5,6 today for players.'), false);
  assert.equal(backing('Step 3 of 5 sets up the Acme billing page today.', 'Step 3 of 5 sets up the Acme billing page today.'), true);
});

test('a page sentence is not cut at the dot of "Rs." before a figure', () => {
  const sentence = 'The Pro plan costs Rs. 1,999 a year for one shop.';
  assert.deepEqual(sentencesIn(`${sentence} Setup is free.`), [sentence, 'Setup is free.']);
  assert.deepEqual(sentencesIn('The Pro plan costs Rs.\n1,999 a year for one shop.'), [sentence], 'a line wrapped after "Rs."');
  assert.deepEqual(sentencesIn('It is billed in rs. 500 steps.'), ['It is billed in rs.', '500 steps.'], '"in" is no lead-in to a price');
  assert.deepEqual(sentencesIn('He works for 5 hrs. 20 people joined.'), ['He works for 5 hrs.', '20 people joined.'], '"hrs." is not "Rs."');
  assert.deepEqual(sentencesIn('All prices are in Rs. Plans start today.'), ['All prices are in Rs.', 'Plans start today.'], 'no figure after it');
});

test('a price and a count in one sentence do not stand for each other', () => {
  assert.equal(backing('Acme has 999 users on the Pro plan.', 'Acme has 500 users on the Pro plan, which costs Rs. 999.'), false);
  assert.equal(backing('The Acme Pro plan costs ₹500.', 'The Acme Pro plan costs Rs. 999 and has 500 users.'), false);
  assert.equal(backing('The Acme Pro plan costs ₹999.', 'The Acme Pro plan costs Rs. 999 and has 500 users.'), true);
});

test('"Rs." after a number still ends a page sentence', () => {
  assert.deepEqual(sentencesIn('The basic plan costs 499 Rs. 2,999 users bought the pro plan.'), ['The basic plan costs 499 Rs.', '2,999 users bought the pro plan.']);
  assert.deepEqual(sentencesIn('Jio ka naya plan sirf 349 rs.\n3,999 logon ne recharge kiya.'), ['Jio ka naya plan sirf 349 rs.', '3,999 logon ne recharge kiya.']);
});

test('a count is not backed by a year of the same digits', () => {
  assert.equal(backing('The company hired 2,026 workers last quarter.', 'In 2026 the company hired more workers.'), false);
  assert.equal(backing('Infosys hired 2,024 freshers this quarter.', 'Infosys hired freshers in 2024 across India.'), false);
  assert.equal(backing('Over 2,000 developers joined the beta program.', 'By 2000 developers had joined the beta program.'), false);
  assert.equal(backing('Acme published the 2026 security report for small shop owners.', 'Acme published the 2026 security report for small shop owners.'), true);
});

test('"the 2026 report" ties nothing, for the anchor count as for backing', () => {
  assert.equal(anchorCount(analyse('Acme published the 2026 security report.')), 0);
});

test('a count of another word does not back a word the sentence counts itself', () => {
  const page = 'Acme has 500 users and sells a plan at Rs. 99 to 20 shops.';
  assert.equal(backing('Acme has 20 users.', page), false);
  assert.equal(backing('Acme has 500 users.', page), true);
});

test('"out of" is compared as "of" when one sentence backs another', () => {
  assert.equal(backing('Acme says 9 out of 10 shops use the billing page.', 'Acme says 7 out of 10 shops use the billing page.'), false);
  assert.equal(backing('Acme says 9 of 12 shops use the billing page.', 'Acme says 9 out of 12 shops use the billing page.'), true);
});

test('"Rs." joins its figure only after a clear lead-in to a price', () => {
  const joined = ['Price: Rs. 999 a month.', 'The plan (Rs. 999 a month) is new.', 'Rs. 999 a month is the price.', 'Pro = Rs. 999 a month.', 'Pro plan - Rs. 999 a month.',
    'Iski keemat Rs. 999 hai.', 'Iska daam sirf Rs. 999 hai.', 'It is priced at just Rs. 999 now.', 'It is yours for only Rs. 999 now.', 'The Pro plan Rs. 999 is new.', 'A fee of Rs. 999 applies.', 'PRICE Rs. 999 ONLY TODAY.'];
  for (const text of joined) assert.deepEqual(sentencesIn(text), [text], text);
  const split = ['12 lakh Rs. 300 students placed hue.', '12 lakh rupees Rs. 300 students placed hue.', '1.5 crore Rs. 250 logon ne liya.', '5 lakh Rs. 2,999 users bought it.',
    '499  Rs. 2,999 users bought it.', '349 rs. 3,999 logon ne liya.', 'The price is listed in Rs. 3,999 people bought it.', 'It costs 499/- Rs. 2,999 users bought it.',
    'It costs 499 - Rs. 2,999 users bought it.', 'It costs 499 only Rs. 2,999 users bought it.', 'It costs 12 lakh only Rs. 300 students placed hue.', 'Amounts are MRP Rs. 999 people know.'];
  for (const text of split) assert.equal(sentencesIn(text).length, 2, text);
});

test('a count is not backed by a number that may be a year, whatever word follows it', () => {
  assert.equal(backing('The firm hired 2,026 workers this year.', 'The 2026 report says the firm hired workers.'), false);
  assert.equal(backing('Infosys hired 2,024 freshers this quarter.', 'Infosys 2024 batch ke freshers hire kiye gaye.'), false);
  assert.equal(backing('Infosys hired 2,024 freshers this quarter.', 'Infosys hired freshers in its 2024 campus drive.'), false);
});

test('a lead-in that follows a number does not let "Rs." join: the number was the price', () => {
  for (const text of ['It costs 499 plan Rs. 2,999 users bought it.', 'It costs 499 sirf Rs. 2,999 users bought it.', 'It costs 499/- just Rs. 2,999 users bought it.',
    'It costs 499 for only Rs. 2,999 users bought it.', 'Prize 12 lakh - Rs. 300 students placed hue.', 'Prize 5 crore plan Rs. 300 students placed hue.']) {
    assert.equal(sentencesIn(text).length, 2, text);
  }
});
