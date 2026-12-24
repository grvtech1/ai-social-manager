// Figures as values with units, figures worked out from others, and pages the app could not read whole (18 Oct 2026:
// six videos warned "not in its source" for "$0.60" on a page saying "$0.6", for ₹ prices worked out at a stated rate,
// and for figures on pages read only 6,000 characters deep or not at all).
import test from 'node:test';
import assert from 'node:assert/strict';
import { backs, figuresIn, numbersIn, ratesIn, sameFigure, small, spelledIn, workedOut } from '../src/research/figures.js';
import { claimProof, dateConflicts, factsToLookFor, proofChecks } from '../src/scripting/fact-proof.js';
import { textState } from '../src/research/source-words.js';
import { PAGE_TEXT_MAX } from '../src/research/fetch.js';

const check = (id, group, label, status, detail) => ({ id, group, label, status, detail });
const fig = (text) => figuresIn(text)[0];
const proofOf = (pkg, evidence) => Object.fromEntries(claimProof(pkg, Object.fromEntries(evidence.map((e) => [e.id, e]))).map((p) => [p.claimId, p]));
const pkgOf = (claims, sources) => ({ sources, claims: claims.map(([id, text, sourceIds]) => ({ id, text, type: 'confirmed_fact', sourceIds })) });
const src = (id, evidenceId) => ({ id, publisher: id, url: `https://example.com/${id}`, evidenceId });

test('figures are values with units: written-out sizes, trailing zeros and Hinglish units', () => {
  assert.ok(sameFigure(fig('$0.60'), fig('$0.6')));
  assert.ok(sameFigure(fig('10 lakh tokens'), fig('per 1M tokens')));
  assert.ok(sameFigure(fig('₹1,13,857'), fig('₹113,857')));
  assert.ok(sameFigure(fig('65.0%'), fig('65% of tasks')));
  assert.ok(sameFigure(fig('34 ghante'), fig('Up to 34 hours video playback')));
  assert.ok(!sameFigure(fig('36 ghante'), fig('Pay over 36 months')), 'months are not hours');
  assert.ok(!sameFigure(fig('$36'), fig('36 hours')), 'a price is not a duration');
  assert.deepEqual(figuresIn('48MP camera, $10M ARR, 2.5x faster').map((f) => [f.value, f.unit]), [[48, 'mp'], [10e6, '$'], [2.5, 'x']]);
  assert.deepEqual(figuresIn('2B parameters, 1M tokens, 10 m away, 5 mm thin').map((f) => [f.value, f.unit]), [[2e9, ''], [1e6, 'tokens'], [10, ''], [5, 'mm']], 'a size only when the letter is attached');
});

test('times, ISO dates, version tags and word tails are not figures', () => {
  assert.deepEqual(numbersIn('peak 01:00-04:00 UTC, rate of 2026-10-16, DeepSWE v1.15 on the A20 chip').map((n) => n.text), []);
  assert.deepEqual(numbersIn('On 18 July, 23,000 merchants (40%) paid ₹1,499 in 2026 for 2 tips').map((n) => n.digits), ['23000', '40', '1499']);
  assert.deepEqual(ratesIn('ECB rate (16 Oct 2026, $1 = ₹94.96) pe').map((r) => [r.from, r.to, r.value]), [['$', '₹', 94.96]]);
});

test('workedOut: a stated rate, a difference, GST taken off, a ratio and a rounded result', () => {
  const rates = ratesIn('$1 = ₹94.96');
  assert.match(workedOut(fig('₹1,13,857'), [fig('$1,199')], { rates }).how, /\$1,199 × 94\.96/);
  assert.match(workedOut(fig('₹25,889'), [fig('₹1,39,746'), fig('₹1,13,857')]).how, /₹1,39,746 − ₹1,13,857/);
  assert.match(workedOut(fig('₹1,39,746'), [fig('₹1,64,900'), fig('18% GST')]).how, /₹1,64,900 ÷ \(1 \+ 18%\)/);
  assert.match(workedOut(fig('83 guna'), [fig('$50'), fig('$0.60')]).how, /\$50 ÷ \$0\.60/);
  assert.match(workedOut(fig('lagbhag ₹1,700'), [fig('₹44,300'), fig('₹42,637')]).how, /₹44,300 − ₹42,637/, '₹1,663 is ₹1,700 to the hundred');
  assert.match(workedOut(fig('12.4 points'), [fig('84.2%'), fig('71.8%')]).how, /84\.2% − 71\.8%/);
  assert.equal(workedOut(fig('₹1,15,000'), [fig('$1,199')], { rates }), null, 'a wrong conversion is not worked out');
  assert.equal(workedOut(fig('84 guna'), [fig('$50'), fig('$0.60')]), null, '83.3 is not 84');
  assert.equal(workedOut(fig('19 scores'), [fig('84.2%'), fig('65.0%')]), null, 'a plain count is never worked out by chance');
  // A ratio may take its other figure from a claim on the same source; nothing else may.
  assert.match(workedOut(fig('42 guna'), [fig('$50')], { shared: [fig('$1.20')] }).how, /\$50 ÷ \$1\.20/);
  assert.equal(workedOut(fig('₹57'), [fig('₹50')], { shared: [fig('₹7')] }), null);
});

test('claimProof: worked-out prices pass, a figure on another of the video\'s sources passes, a stated rate needs its source', () => {
  const pkg = pkgOf([
    ['c1', 'Meta India store: "Starting at ₹44,300".', ['s2']],
    ['c4', 'US price "starting at $449 USD"; ECB rate (16 Oct 2026, $1 = ₹94.96) pe lagbhag ₹42,637. India ₹44,300 se farak lagbhag ₹1,700.', ['s1', 's4']],
  ], [src('s1', 'ev1'), src('s2', 'ev2'), src('s4', 'ev4')]);
  const evidence = [
    { id: 'ev1', title: 'Ray-Ban Meta', excerpt: 'Ray-Ban Meta (Gen 3) is available starting at $449 USD.' },
    { id: 'ev2', title: 'Meta store', excerpt: 'Ray-Ban Meta (Gen 3) Starting at ₹44,300 Shop all styles.' },
    { id: 'ev4', title: 'ECB reference rate 16 Oct 2026: USD to INR', excerpt: '{"amount":1.0,"base":"USD","date":"2026-10-16","rates":{"INR":94.96}}' },
  ];
  const p = proofOf(pkg, evidence).c4;
  assert.equal(p.status, 'quoted', JSON.stringify(p));
  assert.deepEqual(p.elsewhere, [{ text: '₹44,300', sourceId: 's2' }]);
  assert.deepEqual(p.worked.map((w) => w.text), ['₹42,637', '₹1,700']);
  // Without the exchange-rate page the rate is not shown right, so nothing is worked out from it.
  const noRate = proofOf({ ...pkg, sources: pkg.sources.filter((s) => s.id !== 's4') }, evidence.filter((e) => e.id !== 'ev4')).c4;
  assert.ok(noRate.unchecked.some((u) => u.text === '₹42,637'), JSON.stringify(noRate));
});

test('claimProof: a stated rate counts only when its own figure is shown right in the claim that states it', () => {
  const pkg = pkgOf([
    ['c1', 'Delhi mein ek dose ₹94.96 ki hai.', ['s1']],
    ['c2', 'US price $1,199; ECB rate ($1 = ₹94.96) pe lagbhag ₹1,13,857.', ['s2']],
  ], [src('s1', 'ev1'), src('s2', 'ev2')]);
  const evidence = [
    { id: 'ev1', title: 'Clinic prices', excerpt: 'A dose costs ₹94.96 in Delhi.' },
    { id: 'ev2', title: 'Apple US store', excerpt: 'iPhone 18 Pro from $1,199.' },
  ];
  const c2 = proofOf(pkg, evidence).c2;
  assert.deepEqual(c2.worked, [], 'the same ₹94.96 in another claim does not make the rate shown');
  assert.deepEqual(c2.missing, ['₹94.96', '₹1,13,857']);
});

test('claimProof: a page the app could not read whole makes a fact unchecked, never missing', () => {
  const pkg = pkgOf([
    ['c1', 'Image generation latency Images 2.0 ke mukable "up to 50%" kam.', ['s1']],
    ['c2', 'Specs page pe video playback up to 34 ghante, Pro Max up to 43 ghante.', ['s2']],
    ['c3', 'Benchmarks table mein Argon 51.3% pe hai.', ['s3']],
  ], [src('s1', 'ev1'), src('s2', 'ev2'), src('s3', 'ev3')]);
  const evidence = [
    { id: 'ev1', title: 'Introducing ChatGPT Images 2.5', excerpt: null, check_note: 'Blocked automated re-check — verify manually' },
    { id: 'ev2', title: 'iPhone 18 Pro - Technical Specifications', excerpt: `Video playback: Up to 36 hours ${'x'.repeat(5970)}`.slice(0, 6000) },
    { id: 'ev3', title: 'Gemini', excerpt: `Benchmarks ${'y '.repeat(PAGE_TEXT_MAX)}`.slice(0, PAGE_TEXT_MAX) },
  ];
  assert.equal(textState(evidence[1]), 'cut', 'a text cut at the old 6,000 may go on');
  assert.equal(textState(evidence[2]), 'cut');
  assert.equal(textState({ excerpt: 'Up to 34 hours' }), 'full');
  const proof = proofOf(pkg, evidence);
  assert.deepEqual(proof.c1.unchecked.map((u) => [u.text, u.why]), [['2.0', 'the site blocks automated reading'], ['50%', 'the site blocks automated reading']]);
  assert.deepEqual(proof.c2.missing, []);
  assert.equal(proof.c2.status, 'unchecked');
  assert.equal(proof.c3.unchecked[0].why, 'only the first part of its page is saved');
  // QC: listed with the pages a person confirms anyway, not asked twice.
  const all = new Set(['s1', 's2', 's3']);
  const quoted = proofChecks(pkg, evidence, check, { handChecked: all }).find((c) => c.id === 'claims.quoted');
  assert.equal(quoted.status, 'pass');
  assert.match(quoted.detail, /listed under "Sources confirmed by a person"/);
  assert.deepEqual(factsToLookFor(pkg, evidence).s1, { facts: ['2.0', '50%'], why: 'the site blocks automated reading' });
  // With no such check (every source already confirmed), the facts are this check's to ask.
  const alone = proofChecks(pkg, evidence, check).find((c) => c.id === 'claims.quoted');
  assert.equal(alone.status, 'manual');
  assert.match(alone.detail, /c1: check 2\.0, 50% on s1 \(the site blocks automated reading\)/);
});

test('dateConflicts: a page\'s date for another thing is no conflict (a launch\'s ship date against an exchange-rate date)', () => {
  const pkg = pkgOf([['c4', 'US price "starting at $449 USD" (sales tax alag); ECB rate (16 Oct 2026, $1 = ₹94.96) pe lagbhag ₹42,637.', ['s1', 's4']]], [src('s1', 'ev1'), src('s4', 'ev4')]);
  const evidence = [
    { id: 'ev1', title: 'Meta Newsroom', excerpt: 'You can pre-order a pair today starting at $349 USD and they ship October 13.' },
    { id: 'ev4', title: 'ECB reference rate 16 Oct 2026: USD to INR', excerpt: '{"rates":{"INR":94.96}}' },
  ];
  assert.deepEqual(dateConflicts(pkg, Object.fromEntries(evidence.map((e) => [e.id, e]))), []);
});

// Security review, 18 Oct 2026: page text a hostile site controls must never stall a QC run.
test('a page of 20,000 clock times or 7,000 dates near the claim\'s date is checked fast (they took 4 s and 53 s)', () => {
  let started = performance.now();
  assert.deepEqual(figuresIn('1:00 '.repeat(20_000)), []);
  assert.ok(performance.now() - started < 2000, `times took ${Math.round(performance.now() - started)} ms`);
  const near = [];
  for (const day of [5, 6, 7, 9, 10, 11]) for (const form of [`${day}`, `${day}th`]) for (const month of ['Oct', 'oct', 'October', 'Oct.']) for (let k = 0; k < 150; k += 1) near.push(`${form} ${month}`);
  const pkg = pkgOf([['c1', 'It launched on 8 October.', ['s1']]], [src('s1', 'ev1')]);
  const evidence = { ev1: { id: 'ev1', title: 'Dates', excerpt: near.join(' xq ').slice(0, PAGE_TEXT_MAX - 1) } };
  started = performance.now();
  assert.deepEqual(dateConflicts(pkg, evidence), [], 'no shared words: another event');
  claimProof(pkg, evidence);
  assert.ok(performance.now() - started < 3000, `dates took ${Math.round(performance.now() - started)} ms`);
});

test('claimProof: a figure missing from a page read in full is missing; a date is found on the day the story ran', () => {
  const pkg = pkgOf([
    ['c1', 'Specs page pe iPhone 18 Pro up to 34 ghante; 36 ghante wale eSIM models ke hain.', ['s1']],
    ['c2', 'OpenAI launched Dots on 29 September 2026.', ['s2']],
  ], [src('s1', 'ev1'), src('s2', 'ev2')]);
  const evidence = [
    { id: 'ev1', title: 'iPhone 18 Pro specs', excerpt: 'Video playback: Up to 34 hours. Pay ₹4,580/mo. for 36 months.' },
    { id: 'ev2', title: 'OpenAI launches Dots', excerpt: 'OpenAI on Monday launched Dots, its bubbly agentic avatar.', published_at: '2026-09-30T02:00:00.000Z' },
  ];
  const proof = proofOf(pkg, evidence);
  assert.deepEqual(proof.c1.missing, ['36'], '36 months on the page is not 36 hours');
  assert.equal(proof.c2.status, 'quoted', 'published 29 Sep in the US');
  const quoted = proofChecks(pkg, evidence, check).find((c) => c.id === 'claims.quoted');
  assert.equal(quoted.status, 'warn');
  assert.match(quoted.detail, /c1: 36 not in the text of s1 \(read in full\)/);
});

// A4f (20 Dec 2026): a single digit with a magnitude word is a figure ("5 million" is as specific as "15 million"); a bare single digit still is not.
test('a single digit with a magnitude word or an x multiplier is a figure, a bare one is not', () => {
  assert.deepEqual(numbersIn('5 million users').map((n) => n.value), [5_000_000]);
  assert.deepEqual(numbersIn('8 billion visits').map((n) => n.value), [8e9]);
  assert.deepEqual(numbersIn('1 billion').map((n) => n.value), [1e9]);
  assert.deepEqual(numbersIn('$5M raised, 3 crore users, 2 lakh people').map((n) => n.value), [5e6, 3e7, 2e5]);
  assert.deepEqual(numbersIn('2x faster').map((n) => [n.value, n.unit]), [[2, 'x']]);
  assert.deepEqual(numbersIn('15 million users').map((n) => n.value), [15_000_000]);
  assert.deepEqual(numbersIn('5 users, 2 tips, 3 times, 4 mm thin').map((n) => n.value), [], 'a bare single digit stays open');
});

// A4f2 (20 Dec 2026): a single digit is dropped only when it is bare; a price, a percent or a multiplier is a figure.
test('a single digit with a currency sign or a percent is a figure, a bare one is not', () => {
  assert.deepEqual(numbersIn('costs $3 per million input tokens').map((n) => [n.value, n.unit]), [[3, '$']]);
  assert.deepEqual(numbersIn('a plan for ₹9, €5 and £7').map((n) => [n.value, n.unit]), [[9, '₹'], [5, '€'], [7, '£']]);
  assert.deepEqual(numbersIn('up 5% and 6 % and 7 percent').map((n) => [n.value, n.unit]), [[5, '%'], [6, '%'], [7, '%']]);
  assert.deepEqual(numbersIn('7 hours, 3 times, 2 tips and 4 users').map((n) => n.value), [], 'a bare single digit stays open');
});
test('the base of a stated exchange rate is no price', () => {
  assert.deepEqual(numbersIn('ECB rate ($1 = ₹94.96) and a $3 plan').map((n) => n.text), ['₹94.96', '$3']);
});

// A4f review H3: a one-digit fact is found only on a figure the page marks (a price, a percent, a size, an x) or with the same unit, never on a bare digit.
test('claimProof: a one-digit fact is not found on a bare digit of the page', () => {
  const run = (claim, page) => proofOf(pkgOf([['c1', claim, ['s1']]], [src('s1', 'ev1')]), [{ id: 'ev1', title: 'Page', excerpt: page }]).c1;
  const price = run('ChatGPT Plus now costs $5 a month.', 'OpenAI released GPT-5 today. ChatGPT Plus still costs $20 a month.');
  assert.equal(price.status, 'partial');
  assert.deepEqual(price.missing, ['$5']);
  const percent = run('ChatGPT Plus accuracy is up 5% this year.', 'See table 5. ChatGPT Plus accuracy is up 9% this year.');
  assert.equal(percent.status, 'partial');
  assert.deepEqual(percent.missing, ['5%']);
  const times = run('ChatGPT Plus is 2x faster now.', 'Version 2 shipped. ChatGPT Plus is 3x faster now.');
  assert.equal(times.status, 'partial');
  assert.deepEqual(times.missing, ['2x']);
});
test('claimProof: a one-digit fact is still found on its marked or same-unit figure', () => {
  const run = (claim, page) => proofOf(pkgOf([['c1', claim, ['s1']]], [src('s1', 'ev1')]), [{ id: 'ev1', title: 'Page', excerpt: page }]).c1;
  assert.deepEqual(run('ChatGPT Plus now costs $5 a month.', 'ChatGPT Plus now costs $5 a month.').missing, []);
  assert.deepEqual(run('ChatGPT Plus now costs $5 a month.', 'ChatGPT Plus now costs 5 dollars a month.').missing, []);
  assert.deepEqual(run('ChatGPT Plus accuracy is up 5% this year.', 'ChatGPT Plus accuracy is up 5 percent this year.').missing, []);
  assert.deepEqual(run('ChatGPT Plus is 2x faster now.', 'ChatGPT Plus is 2 times faster now.').missing, []);
  assert.deepEqual(run('ChatGPT Plus has 5,000,000 users now.', 'ChatGPT Plus has 5,000,000 users now.').missing, []);
});

// A4f review: only the base 1 of a stated rate is skipped, with any spaces and Rs on the right.
test('the base 1 of a stated rate is skipped in every spelling, any other digit is a price', () => {
  assert.deepEqual(numbersIn('rate ($1  =  ₹94.96) today').map((n) => n.value), [94.96]);
  assert.deepEqual(numbersIn('rate ($1 = Rs 94.96) today').map((n) => n.value), [94.96]);
  assert.deepEqual(numbersIn('rate ($1 = Rs. 94.96) today').map((n) => n.value), [94.96]);
  assert.deepEqual(numbersIn('Claude Pro costs $3 ~ ₹250 per month').map((n) => n.value), [3, 250]);
});

// A4f re-review: "per cent" (Indian news style) is a percent; "percentage points" is a unit of its own.
test('"per cent" is read as a percent, "percentage" is not', () => {
  assert.deepEqual(numbersIn('up 5 per cent and 6 percent and 7 % and $1%').map((n) => [n.value, n.unit]), [[5, '%'], [6, '%'], [7, '%'], [1, '$']]);
  assert.deepEqual(figuresIn('Usage rose 15 percentage points').map((f) => [f.value, f.unit]), [[15, 'pt']]);
});
test('claimProof: "5%" is found on "5 per cent", never on a bare 5', () => {
  const run = (claim, page) => proofOf(pkgOf([['c1', claim, ['s1']]], [src('s1', 'ev1')]), [{ id: 'ev1', title: 'Page', excerpt: page }]).c1;
  const found = run('Accuracy rose 5% this year.', 'Accuracy rose 5 per cent this year.');
  assert.equal(found.status, 'quoted');
  assert.deepEqual(found.missing, []);
  const bare = run('Accuracy rose 5% this year.', 'See table 5. Accuracy rose 9 per cent this year.');
  assert.equal(bare.status, 'partial');
  assert.deepEqual(bare.missing, ['5%']);
});

// A4g (20 Dec 2026): a year is only a bare four-digit number; commas group digits only in real groups; sized figures are not "small".
test('a four-digit number is a year only when it is bare: a comma, a sign, a size or a unit make it a figure', () => {
  assert.deepEqual(numbersIn('₹1,999 and $2,000 and 2,000 engineers and 2000K and 2024 hours').map((n) => n.value), [1999, 2000, 2000, 2_000_000, 2024]);
  assert.deepEqual(numbersIn('in 2025, 1999 and 2,025').map((n) => n.value), [2025]);
});
test('commas group digits only in Western (1,234,567) or Indian (12,34,567) groups; any other comma ends the figure', () => {
  assert.deepEqual(numbersIn('1,00,000 and 1,234,567 and 12,34,567 and 1,499.50').map((n) => n.value), [100000, 1234567, 1234567, 1499.5]);
  assert.deepEqual(numbersIn('10,20 and 1,2,3 and 1,2345 and 12,3456').map((n) => n.value), [10, 20, 2345, 12, 3456]);
});
test('small() is true only for a whole number below 10 with no size word', () => {
  assert.deepEqual(['5', '5.0', '0', '9'].map((d) => small({ digits: d, size: 1 })), [true, true, true, true]);
  assert.deepEqual(['0.5', '2.5', '10', '99'].map((d) => small({ digits: d, size: 1 })), [false, false, false, false]);
  assert.deepEqual(numbersIn('5 million, 4K, $2 billion, 5 lakh, $3, 5%, 2x').map((n) => small(n)), [false, false, false, false, true, true, true]);
});
test('equal infinite figures are the same figure', () => {
  assert.ok(sameFigure({ value: Infinity, unit: '' }, { value: Infinity, unit: '' }));
  assert.ok(!sameFigure({ value: Infinity, unit: '' }, { value: 5, unit: '' }));
});
test('one definition of a stated rate: "$1 = Rs 94.96" is a rate and its base, "Rsomething" is no currency', () => {
  assert.deepEqual(ratesIn('rate ($1 = Rs 94.96) and ($1  =  Rs. 95)').map((r) => [r.from, r.to, r.value]), [['$', '₹', 94.96], ['$', '₹', 95]]);
  assert.deepEqual(ratesIn('rate ($1 = Rsomething 94.96)'), []);
  assert.deepEqual(numbersIn('rate ($1 = Rsomething 94.96)').map((n) => n.value), [1, 94.96]);
});

// A4g round 2: a figure backs another only when both count the same thing.
test('backs(): a size word and full digits agree only with the same unit or the same counted word', () => {
  const [full] = numbersIn('Netflix streams 4,000 titles.');
  const [k] = numbersIn('Netflix streams 4K titles.');
  const [kBare] = numbersIn('in 4K.');
  const [kMovies] = numbersIn('Netflix streams 4K movies.');
  assert.ok(backs(full, k) && backs(k, full), 'the same counted word');
  assert.ok(!backs(full, kBare), '4K with nothing after it backs no full-digit figure');
  assert.ok(!backs(full, kMovies), 'another counted word');
  const [usd] = numbersIn('It raised $2,000,000,000.');
  const [bn] = numbersIn('It raised $2 billion.');
  assert.ok(backs(usd, bn), 'the same currency');
  const [users] = numbersIn('5,000,000 users');
  const [fund] = numbersIn('a $5M fund');
  assert.ok(!backs(users, fund) && !backs(fund, users), 'a one-sided unit never counts');
});
test('backs(): a small figure needs the same unit on both sides', () => {
  const one = (t) => figuresIn(t)[0];
  assert.ok(backs(one('5.0%'), one('5%')));
  assert.ok(!backs(one('2.0 update'), one('2x faster')));
  assert.ok(!backs(one('3 users'), one('$3 plan')));
  assert.ok(backs(one('3 users'), one('3 users')));
});
test('numbersIn(text, { counted }) also reads a bare digit that counts a word ("3 users"), not "step 3 of" or "3rd"', () => {
  assert.deepEqual(numbersIn('3 users and 2 takes', { counted: true }).map((f) => f.value), [3, 2]);
  assert.deepEqual(numbersIn('3 users and 2 takes').map((f) => f.value), []);
  assert.deepEqual(numbersIn('step 3 of 5, the 3rd, at 3 pm', { counted: true }).map((f) => f.value), []);
});
test('spelledIn() gives the English number words with the word they count', () => {
  assert.deepEqual(spelledIn('It has three users and twenty-five tips.').map((w) => ({ value: w.value, next: w.next })), [{ value: 3, next: 'user' }, { value: 25, next: 'tip' }]);
});

// A4g round 3 (G7, G9): a bare 4-digit number is a year only after a date word or beside a month, or when it counts nothing.
test('a bare 4-digit number that counts a word ("2000 users") is a figure; after a date word or beside a month it stays a year', () => {
  assert.deepEqual(numbersIn('Acme has 2000 users and 1999 engineers.').map((n) => n.value), [2000, 1999]);
  assert.deepEqual(numbersIn('In 2024 users grew. Since 2020 it rose. By 2030, from 2019, until 2025, of 2020.').map((n) => n.value), []);
  assert.deepEqual(numbersIn('Acme launched in October 2025 and sold 2000 units. It was 2026.').map((n) => n.value), [2000]);
});
test('"Rs" or "Rs." before a figure is the rupee unit; "Rsomething" is not', () => {
  assert.deepEqual(figuresIn('Rs 9,000 and Rs. 8K and ₹7 and Rsomething 6').map((f) => [f.value, f.unit]), [[9000, '₹'], [8000, '₹'], [7, '₹'], [6, '']]);
  assert.ok(backs(figuresIn('Rs 9,000')[0], figuresIn('Rs 9K')[0]));
});
test('"499 rupaye" is a price like "499 rupees" and "₹499"', () => {
  assert.deepEqual(figuresIn('499 rupaye, 499 rupees and ₹499').map((f) => f.unit), ['₹', '₹', '₹']);
  assert.ok(!sameFigure(fig('499 rupaye'), fig('499 hours')));
});
