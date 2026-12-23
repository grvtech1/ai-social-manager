// When one sentence backs another (research/fact-match.js): the year rule of figures.js, "N of M" and digit lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, anchorCount, backs } from '../src/research/fact-match.js';

const backing = (a, b) => backs(analyse(a), analyse(b));

test('a four-digit count is an anchor, a dated year is not', () => {
  for (const text of ['The store added 2,000 titles.', 'The store added 2000 titles.', 'The store sells it for ₹1999.']) assert.equal(anchorCount(analyse(text)), 1, text);
  for (const text of ['The store opened in 2025.', 'The store opened in October 2025.', 'The store opened. 2025.']) assert.equal(anchorCount(analyse(text)), 0, text);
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
