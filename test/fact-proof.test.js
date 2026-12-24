// A script's facts against its sources' own words (AI Edit plan, stage 1): figures and dates must
// be in the saved source text; dates that sources give differently are flagged for him to choose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claimProof, dateConflicts, datesIn, numbersIn, proofChecks } from '../src/scripting/fact-proof.js';

const REPORT = 'On July 18, during an automated test, Claude submitted a tip to a police website. Anthropic learned of it on 28 September and told police on October 8. More than 23,000 merchants use the tool.';
const POLICE = 'Police said they were told on 7 October 2026, more than two months later.';
const PKG = {
  sources: [{ id: 's1', publisher: 'Anthropic report', evidenceId: 'ev1' }, { id: 's2', publisher: 'Philadelphia police', evidenceId: 'ev2' }, { id: 's3', publisher: 'Blog', evidenceId: null }],
  claims: [
    { id: 'c1', text: 'On 18 July Claude submitted a fake tip', type: 'fact', sourceIds: ['s1'] },
    { id: 'c2', text: 'Anthropic told police on 8 October', type: 'fact', sourceIds: ['s1', 's2'] },
    { id: 'c3', text: '23000 merchants use it, up 40%', type: 'fact', sourceIds: ['s1'] },
    { id: 'c4', text: 'Tell an agent what it must not do', type: 'advice', sourceIds: [] },
    { id: 'c5', text: 'It costs ₹1,499 a month', type: 'fact', sourceIds: ['s3'] },
    { id: 'c6', text: 'AI agents can submit forms', type: 'fact', sourceIds: ['s1'] },
  ],
};
const EVIDENCE = { ev1: { excerpt: REPORT }, ev2: { excerpt: POLICE } };

test('datesIn and numbersIn: either order, ordinals, years; dates are not figures and lone years are not either', () => {
  assert.deepEqual(datesIn('On July 18th, then 28 Sep 2026, and Oct. 7').map((d) => [d.day, d.month, d.year]), [[28, 8, 2026], [18, 6, null], [7, 9, null]]);
  assert.deepEqual(numbersIn('On 18 July, 23,000 merchants (40%) paid ₹1,499 in 2026 for 2 tips').map((n) => n.digits), ['23000', '40', '1499']);
});

test('claimProof: figures and dates found in the source text are quoted; a missing one is named; advice is skipped', () => {
  const proof = Object.fromEntries(claimProof(PKG, EVIDENCE).map((p) => [p.claimId, p]));
  assert.equal(proof.c1.status, 'quoted');
  assert.match(proof.c1.quote, /On July 18, during an automated test/);
  assert.equal(proof.c1.sourceId, 's1');
  assert.equal(proof.c2.status, 'quoted', '8 October is in the report');
  assert.equal(proof.c3.status, 'partial');
  assert.deepEqual(proof.c3.missing, ['40%']);
  assert.equal(proof.c4, undefined, 'advice has no facts to prove');
  assert.equal(proof.c5.status, 'unchecked', 'no saved text for its source');
  assert.equal(proof.c6.status, 'nothing_to_check');
});

test('dateConflicts: a source that gives a nearby other day is named, so he can choose', () => {
  const conflicts = dateConflicts(PKG, EVIDENCE);
  assert.deepEqual(conflicts, [{ claimId: 'c2', said: '8 October', sources: [{ sourceId: 's2', publisher: 'Philadelphia police', date: '7 October 2026' }] }]);
});

test('proofChecks: a warning names the figure not in its source; a pass when all are', () => {
  const check = (id, group, label, status, detail) => ({ id, group, label, status, detail });
  const checks = Object.fromEntries(proofChecks(PKG, [{ id: 'ev1', excerpt: REPORT }, { id: 'ev2', excerpt: POLICE }], check).map((c) => [c.id, c]));
  assert.equal(checks['claims.quoted'].status, 'warn');
  assert.match(checks['claims.quoted'].detail, /c3: 40% not in the text of s1 \(read in full\)/);
  assert.match(checks['claims.quoted'].detail, /c5: check ₹1,499 on s3 \(no captured page\)/, 'a fact with no page to check is named too');
  assert.equal(checks['claims.dates'].status, 'warn');
  assert.match(checks['claims.dates'].detail, /c2 says 8 October; Philadelphia police: 7 October 2026/);
  const clean = { ...PKG, claims: PKG.claims.filter((c) => ['c1', 'c6'].includes(c.id)) };
  const ok = Object.fromEntries(proofChecks(clean, [{ id: 'ev1', excerpt: REPORT }], check).map((c) => [c.id, c]));
  assert.deepEqual([ok['claims.quoted'].status, ok['claims.dates'].status], ['pass', 'pass']);
});

test('quote cards: word for word in the source passes, a changed word fails QC, no saved text is a manual check', () => {
  const check = (id, group, label, status, detail) => ({ id, group, label, status, detail });
  const card = (id, text, sourceId) => ({ id, role: 'explanation', narration: 'x', claimIds: [], broll: { kind: 'motion', motion: { type: 'quote', text, sourceId } } });
  const ev = [{ id: 'ev1', title: 'Report', summary: null, excerpt: REPORT }, { id: 'ev2', excerpt: POLICE }];
  const quoted = { ...PKG, claims: [], scenes: [card('a', '"Police said they were told on 7 October 2026"', 's2')] };
  assert.equal(proofChecks(quoted, ev, check).find((c) => c.id === 'motion.quotes').status, 'pass');
  const changed = { ...quoted, scenes: [card('a', 'Police said they were told on 8 October 2026', 's2')] };
  const bad = proofChecks(changed, ev, check).find((c) => c.id === 'motion.quotes');
  assert.equal(bad.status, 'fail');
  assert.match(bad.detail, /point 1: it is not in the source word for word \(Philadelphia police\)/);
  const unsaved = { ...quoted, scenes: [card('a', 'It costs a lot', 's3')] };
  assert.equal(proofChecks(unsaved, ev, check).find((c) => c.id === 'motion.quotes').status, 'manual');
  assert.equal(proofChecks({ ...quoted, scenes: [] }, ev, check).find((c) => c.id === 'motion.quotes'), undefined, 'no quote cards, no check');
});

// A4 (20 Dec 2026): a figure in the page is not proof when its sentence says something else.
const REVIEW_PKG = (text) => ({ sources: [{ id: 's1', publisher: 'Report', evidenceId: 'ev1' }], claims: [{ id: 'k1', text, type: 'fact', sourceIds: ['s1'] }] });
const page = (excerpt) => ({ ev1: { excerpt } });

test('claimProof: a figure found under another action is a review flag, not proof', () => {
  const [p] = claimProof(REVIEW_PKG('Anthropic fixed 12 bugs in Claude Code'), page('Anthropic reported 12 bugs in Claude Code.'));
  assert.equal(p.status, 'review');
  assert.deepEqual(p.found, []);
  assert.equal(p.quote, null, 'a flagged sentence is not shown as the proof');
  assert.deepEqual(p.review.map((r) => [r.text, r.sourceId, r.quote]), [['12', 's1', 'Anthropic reported 12 bugs in Claude Code.']]);
  assert.match(p.review[0].why, /says "fixed", the source says "reported"/);
});

test('claimProof: another entity or a negation moves the figure to review too; a correct sentence stays quoted', () => {
  const status = (claim, excerpt) => claimProof(REVIEW_PKG(claim), page(excerpt))[0].status;
  assert.equal(status('OpenAI fixed 12 bugs in Claude Code', 'Anthropic fixed 12 bugs in Claude Code.'), 'review');
  assert.equal(status('Anthropic fixed 12 bugs in Claude Code', 'Anthropic has not fixed 12 bugs in Claude Code.'), 'review');
  assert.equal(status('Anthropic fixed 12 bugs in Claude Code', 'Last week Anthropic fixed 12 bugs in Claude Code.'), 'quoted');
});

test('claimProof: a second sentence that backs the claim wins over a first that does not', () => {
  const [p] = claimProof(REVIEW_PKG('Anthropic fixed 12 bugs in Claude Code'), page('Anthropic reported 12 bugs in Claude Code. A week later Anthropic fixed 12 bugs in Claude Code.'));
  assert.equal(p.status, 'quoted');
  assert.match(p.quote, /A week later Anthropic fixed/);
});

test('proofChecks: a review flag is a warning that names the figure and why', () => {
  const check = (id, group, label, status, detail) => ({ id, group, label, status, detail });
  const checks = proofChecks(REVIEW_PKG('Anthropic fixed 12 bugs in Claude Code'), [{ id: 'ev1', excerpt: 'Anthropic reported 12 bugs in Claude Code.' }], check);
  const quoted = checks.find((c) => c.id === 'claims.quoted');
  assert.equal(quoted.status, 'warn');
  assert.match(quoted.detail, /k1: 12 is in s1 but its sentence says something different/);
});

// A4 lead decisions (20 Dec 2026): on a located figure only `exact` keeps credit (D-A4-1); a translation is a note (D-A4-2).
const one = (claim, excerpt) => claimProof(REVIEW_PKG(claim), page(excerpt))[0];

test('claimProof: a located figure whose sentence has another date or another figure is a review flag', () => {
  const day = one('Anthropic fixed 12 bugs on 8 October', 'Anthropic fixed 12 bugs on 7 October.');
  assert.deepEqual(day.review.map((r) => r.text), ['12']);
  assert.match(day.review[0].why, /different date/);
  const year = one('Anthropic fixed 12 bugs in 2025', 'Anthropic fixed 12 bugs in 2026.');
  assert.equal(year.status, 'review');
  const figure = one('Anthropic fixed 12 bugs and 400 flaws', 'Anthropic fixed 12 bugs and 15 flaws.');
  assert.deepEqual(figure.review.map((r) => r.text), ['12']);
  assert.match(figure.review[0].why, /different figure/);
});

test('claimProof: a spoken figure ("sau") found as digits stays found and adds a translated note', () => {
  const p = one('Sau flaws reported in the audit', '100 flaws reported in the audit.');
  assert.equal(p.status, 'quoted');
  assert.deepEqual(p.found, ['sau']);
  assert.deepEqual(p.review, []);
  assert.deepEqual(p.notes, [{ text: 'sau', why: 'translated', human: 'needed' }]);
});

test('claimProof: a translation never hides another mismatch (action, year)', () => {
  assert.equal(one('Sau flaws fixed in the audit', '100 flaws reported in the audit.').status, 'review');
  assert.equal(one('Sau flaws reported in 2025', '100 flaws reported in 2026.').status, 'review');
});

test('claimProof: a table row has no action to compare, so its figure stays found (D-A4-1)', () => {
  const p = one('100 flaws reported', 'Flaws: 100');
  assert.equal(p.status, 'quoted');
  assert.deepEqual(p.review, []);
  assert.deepEqual(p.notes, []);
});

// A4 review pass (20 Dec 2026): spoken figures that are pieces of a bigger number, English words, other sources, notes.
const zeroFigures = (claim) => one(claim, 'Nothing about it here.').status;

// A4b (20 Dec 2026): a run of number words is ONE figure, so it is checked once, never piece by piece.
test('claimProof: a bigger spoken number is one figure of its own, never its pieces', () => {
  const runs = [['Model ko do hazaar pacchees tak train kiya gaya', 'do hazaar pacchees'], ['Company ki value paanch sau pachaas arab dollar hai', 'paanch sau pachaas arab'], ['Ye das lakh tokens handle karta hai', 'das lakh'],
    ['Teen sau users aaye', 'teen sau'], ['Ye do hazaar solah mein aaya', 'do hazaar solah']];
  for (const [claim, said] of runs) {
    const p = one(claim, 'Nothing about it here.');
    assert.deepEqual(p.missing, [said], claim);
  }
});

test('claimProof: a spoken number with a piece the app cannot read is left unchecked, as before', () => {
  assert.equal(zeroFigures('Ye ek lakh aththaais hazaar users ke liye hai'), 'nothing_to_check');
});

test('claimProof: a standalone spoken figure is matched with its digits and noted', () => {
  const cases = [['Chauranave percent log khush hain', '94% of people are happy.'], ['Das guna tez hai', 'It is 10x faster.'], ['Sau rupaye ka plan hai', 'The plan costs Rs 100.']];
  for (const [claim, excerpt] of cases) {
    const p = one(claim, excerpt);
    assert.equal(p.status, 'quoted', claim);
    assert.equal(p.notes.length, 1, claim);
    assert.equal(p.notes[0].why, 'translated');
  }
});

test('claimProof: an English package has no spoken Hinglish figures ("Bees", "Das")', () => {
  const en = (claim, excerpt) => claimProof({ ...REVIEW_PKG(claim), language: 'en' }, page(excerpt))[0];
  assert.equal(en('Bees pollinate about 70% of crops', 'Bees pollinate roughly 70% of crops.').status, 'quoted');
  assert.equal(en('Das announced a 12% cut', 'Das announced a 12% cut.').status, 'quoted');
  assert.equal(en('Das announced a cut', 'Nothing.').status, 'nothing_to_check');
});

test('claimProof: a figure flagged in its own source is credited when another source of the video says it exactly', () => {
  const pkg = { sources: [{ id: 's1', publisher: 'A', evidenceId: 'ev1' }, { id: 's2', publisher: 'B', evidenceId: 'ev2' }], claims: [{ id: 'k1', text: 'Anthropic fixed 417 bugs in Claude Code', type: 'fact', sourceIds: ['s1'] }] };
  const [p] = claimProof(pkg, { ev1: { excerpt: 'Anthropic reported 417 bugs in Claude Code.' }, ev2: { excerpt: 'Anthropic fixed 417 bugs in Claude Code.' } });
  assert.equal(p.status, 'quoted');
  assert.deepEqual(p.elsewhere, [{ text: '417', sourceId: 's2' }]);
});

test('proofChecks: the advice for a review flag says that he may tick it when the source does say it', () => {
  const check = (id, group, label, status, detail, fix) => ({ id, status, fix });
  const q = proofChecks(REVIEW_PKG('Anthropic fixed 12 bugs in Claude Code'), [{ id: 'ev1', excerpt: 'Anthropic reported 12 bugs in Claude Code.' }], check).find((c) => c.id === 'claims.quoted');
  assert.equal(q.status, 'warn');
  assert.match(q.fix, /if it does say this[^;:]*, tick;/);
  assert.match(q.fix, /change the claim/);
});

test('proofChecks: the pass message counts the figures said in words', () => {
  const check = (id, group, label, status, detail) => ({ id, group, label, status, detail });
  const q = proofChecks(REVIEW_PKG('Sau flaws reported in the audit'), [{ id: 'ev1', excerpt: '100 flaws reported in the audit.' }], check).find((c) => c.id === 'claims.quoted');
  assert.equal(q.status, 'pass');
  assert.match(q.detail, /1 said in words \(check them by ear\)/);
});

test('claimProof: "only 20" of another clause does not change the claim\'s "100 languages"', () => {
  const p = one('It supports over 100 languages, but only 20 are fully tested', 'It supports over 100 languages.');
  assert.deepEqual(p.review, []);
  assert.deepEqual(p.found, ['100']);
});

test('claimProof: a figure with a digit and a scale word ("2.5 lakh") is one fact, not a digit fact and a spoken fact', () => {
  assert.deepEqual(one('Acme ke 2.5 lakh users hain', 'Acme has nothing.').missing, ['2.5 lakh']);
  assert.deepEqual(one('Acme ke 2.5 lakh users hain', 'Acme has 250,000 users.').found, ['2.5 lakh']);
  assert.deepEqual(one('Acme ke 3 hazaar users hain', 'Acme has 3,000 users.').found, ['3 hazaar']);
});

// A4b fix pass: a digit before a scale word is one figure with it; dedupe on value and span overlap.
test('claimProof: "20 hazaar" and "50 hazaar" are found as 20,000 and 50,000, never as the figure 20 or 50', () => {
  for (const [claim, excerpt, said] of [['Acme ke 20 hazaar users hain', 'Acme has 20,000 users.', '20 hazaar'], ['Acme ke 50 hazaar users hain', 'Acme has 50,000 users.', '50 hazaar']]) {
    const p = one(claim, excerpt);
    assert.equal(p.status, 'quoted', claim);
    assert.deepEqual(p.found, [said], claim);
    assert.deepEqual(p.missing, [], claim);
  }
  assert.deepEqual(one('Acme ke 20 hazaar users hain', 'Acme has nothing.').missing, ['20 hazaar']);
});

test('claimProof: a currency before a scale word ("₹2.5 lakh") is one fact and no spurious translated note', () => {
  const p = one('Acme ke ₹2.5 lakh users hain', 'Acme has ₹250,000 users.');
  assert.equal(p.found.length, 1);
  assert.deepEqual(p.notes, []);
  assert.equal(one('Acme ke ₹2.5 lakh users hain', 'Acme has nothing.').missing.length, 1);
});

// A4b fix pass 2: a figure with an ambiguous tail is matched by the value the page prints.
test('claimProof: "paanch sau do" is found as 500 or 502, and "20 hazaar 5" as 20,000 or 20,005', () => {
  for (const [claim, excerpt, said] of [['Acme ke paanch sau do users hain', 'Acme has 500 users.', 'paanch sau do'], ['Acme ke paanch sau do users hain', 'Acme has 502 users.', 'paanch sau do'],
    ['Acme ke 20 hazaar 5 users hain', 'Acme has 20,005 users.', '20 hazaar 5'], ['Acme ke 20 hazaar 5 users hain', 'Acme has 20,000 users.', '20 hazaar 5']]) {
    const p = one(claim, excerpt);
    assert.equal(p.status, 'quoted', `${claim} / ${excerpt}`);
    assert.deepEqual(p.found, [said], claim);
    assert.deepEqual(p.missing, [], claim);
  }
  assert.deepEqual(one('Acme ke paanch sau do users hain', 'Acme has 700 users.').missing, ['paanch sau do']);
});

// "Rs. 1,999" is one sentence: the claim, the page sentence checked and the quote are not cut at the dot.
const rsProof = (claim, page) => claimProof(
  { sources: [{ id: 's1', publisher: 'Acme', evidenceId: 'ev1' }], claims: [{ id: 'c1', text: claim, type: 'fact', sourceIds: ['s1'] }] },
  { ev1: { excerpt: page } },
)[0];

test('claimProof: the quote is the whole sentence round "Rs.", word for word from the page', () => {
  const sentence = 'The Pro plan costs Rs. 999 a month for one shop.';
  const proof = rsProof('The Pro plan costs Rs. 999 a month', `Acme sells two plans. ${sentence} Setup is free.`);
  assert.equal(proof.status, 'quoted');
  assert.equal(proof.quote, sentence);
});

test('claimProof: a "not" before "Rs." is read, so the cut end of a sentence earns no credit', () => {
  const proof = rsProof('Acme priced the Pro plan at Rs. 999 a month', 'Acme has not priced the Pro plan at Rs. 999 a month.');
  assert.equal(proof.status, 'review');
  assert.equal(proof.review[0].quote, 'Acme has not priced the Pro plan at Rs. 999 a month.');
});

test('claimProof: a whole sentence lends no count to a price', () => {
  assert.equal(rsProof('The Pro plan costs ₹500', 'The Pro plan costs Rs. 999 and has 500 users.').status, 'review');
  assert.equal(rsProof('Acme has 999 users', 'Acme has 500 users and the Pro plan costs Rs. 999 now.').status, 'review');
});

test('claimProof: a long sentence is quoted from its first word, so a far "not" is never cut off', () => {
  const filler = 'including its cloud unit, its devices arm and its advertising business, '.repeat(8);
  const sentence = `Acme has not, ${filler}added 2,999 new users in March.`;
  const proof = rsProof('Acme added 2,999 new users in March', `Acme sells plans. ${sentence} Next.`);
  assert.equal(proof.status, 'review', 'the sentence says it was not added, also when its "not" is far from the figure');
  assert.equal(proof.review[0].quote, sentence.slice(0, 300).trim());
});

test('claimProof: a long sentence with its figure early keeps its first words', () => {
  const page = `Acme has not priced the plan at Rs. 999 a month, ${'with many small extras for the shop, '.repeat(12)}and so on.`;
  const proof = rsProof('Acme priced the plan at Rs. 999 a month', page);
  assert.equal(proof.status, 'review');
  assert.match(proof.review[0].quote, /^Acme has not priced/);
});
