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
