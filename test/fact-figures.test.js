// Figures as values with units, figures worked out from others, and pages the app could not read whole (18 Oct 2026:
// six videos warned "not in its source" for "$0.60" on a page saying "$0.6", for ₹ prices worked out at a stated rate,
// and for figures on pages read only 6,000 characters deep or not at all).
import test from 'node:test';
import assert from 'node:assert/strict';
import { figuresIn, numbersIn, ratesIn, sameFigure, workedOut } from '../src/research/figures.js';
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
