// A4: a claim against the words of its source. The shared cases (test/fixtures/a4-claims.v1.json, one byte-identical
// copy in each of the four repos) say what each wording must be called; only an exact match earns proof credit.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { matchClaim } from '../src/scripting/claim-match.js';

const FIXTURE = new URL('./fixtures/a4-claims.v1.json', import.meta.url);
const FIXTURE_SHA256 = '6c97c245a1afd9c1d528d2b17fda1ac116b54f857de1b23d84aee8ffbaa5fd79';
// line ends normalised: git may check the file out with CRLF
const text = fs.readFileSync(FIXTURE, 'utf8').replace(/\r\n/g, '\n');

test('the shared fixture is the frozen one', () => {
  assert.equal(crypto.createHash('sha256').update(text).digest('hex'), FIXTURE_SHA256);
});

for (const c of JSON.parse(text).cases.filter((x) => x.appliesTo.includes('app'))) {
  test(`case ${c.id}: ${c.expected.match}`, () => {
    const r = matchClaim({ claim: c.claim, excerpt: c.excerpt });
    assert.equal(r.match, c.expected.match, r.why);
    assert.equal(r.human, c.expected.human);
    assert.equal(r.match === 'exact', c.expected.credit, 'only exact earns credit');
    assert.equal(typeof r.why, 'string');
  });
}

test('the best sentence of a longer excerpt is the one that is compared', () => {
  const excerpt = 'Acme is based in Pune. Last week Anthropic reported 12 bugs in Claude Code. It rained.';
  assert.equal(matchClaim({ claim: 'Anthropic fixed 12 bugs in Claude Code.', excerpt }).match, 'different_action');
});

test('an excerpt about something else is unsupported, never exact', () => {
  assert.equal(matchClaim({ claim: 'Anthropic fixed 12 bugs in Claude Code.', excerpt: 'The weather in Pune is warm today.' }).match, 'unsupported');
});

test('an un- verb is a negation: "unfixed" is not "fixed"', () => {
  assert.equal(matchClaim({ claim: 'Anthropic fixed 12 bugs.', excerpt: 'Anthropic left 12 bugs unfixed.' }).match, 'negated');
});

test('a Hinglish negator counts: nahi', () => {
  assert.equal(matchClaim({ claim: 'Anthropic fixed 12 bugs.', excerpt: 'Anthropic ne 12 bugs fixed nahi kiye.' }).match, 'negated');
});

test('lang en does not read spoken Hinglish numbers', () => {
  const r = matchClaim({ claim: '100 merchants use the tool.', excerpt: 'Sau merchants use the tool.', lang: 'en' });
  assert.notEqual(r.match, 'exact');
  assert.notEqual(r.match, 'translated');
});

test('a claim is never changed by the check (new objects, no mutation)', () => {
  const input = Object.freeze({ claim: 'Anthropic fixed 12 bugs.', excerpt: 'Anthropic fixed 12 bugs.' });
  assert.equal(matchClaim(input).match, 'exact');
});

// A4 lead decisions (D-A4-2): a translation never masks another mismatch; a year is a date too.
test('a spoken figure with another action is different_action, not translated', () => {
  assert.equal(matchClaim({ claim: 'Sau flaws fixed.', excerpt: '100 flaws reported.' }).match, 'different_action');
});

test('a spoken figure with another year is date, not translated', () => {
  assert.equal(matchClaim({ claim: 'Sau flaws reported in 2025.', excerpt: '100 flaws reported in 2026.' }).match, 'date');
});

test('a spoken figure and the same words is translated', () => {
  assert.equal(matchClaim({ claim: 'Sau flaws reported in 2026.', excerpt: '100 flaws reported in 2026.' }).match, 'translated');
});

// A4 review pass (20 Dec 2026): order, sentence-start names, Hinglish verbs, scope tied to its figure.
test('a spoken figure never hides a scope or figure mismatch (translated is decided last)', () => {
  assert.equal(matchClaim({ claim: 'Sau users all got the fix.', excerpt: '100 users got the fix.' }).match, 'scope');
  assert.equal(matchClaim({ claim: 'Sau users got the fix, 50 bugs.', excerpt: '100 users got the fix, 70 bugs.' }).match, 'contradiction');
});

test('a word that only starts the sentence is not a name', () => {
  const r = matchClaim({ claim: 'Pricing starts at $5 a month.', excerpt: 'Cost starts at $5 a month.' });
  assert.notEqual(r.match, 'different_entity');
  assert.equal(r.match, 'review');
  assert.notEqual(matchClaim({ claim: 'Some 100 users got the fix.', excerpt: 'Over 100 users got the fix.' }).match, 'different_entity');
  assert.equal(matchClaim({ claim: 'OpenAI fixed 12 bugs in Claude Code.', excerpt: 'Anthropic fixed 12 bugs in Claude Code.' }).match, 'different_entity');
});

const HINGLISH_VERBS = [
  ['Google ne 12 bugs fix kiye.', 'Google reported 12 bugs.'],
  ['Google ne 12 bugs report kiye.', 'Google fixed 12 bugs.'],
  ['Acme ne editor launch kiya.', 'Acme announced the editor.'],
  ['Acme ne editor announce kiya.', 'Acme launched the editor.'],
  ['Acme ne editor test kiya.', 'Acme rolled out the editor.'],
  ['Acme ne editor roll out kiya.', 'Acme tested the editor.'],
  ['Google ne 12 bugs patch kar diye.', 'Google found 12 bugs.'],
  ['Acme ka editor release hua.', 'Acme previewed the editor.'],
];
for (const [claim, excerpt] of HINGLISH_VERBS) {
  test(`Hinglish verb: "${claim}" vs "${excerpt}" is different_action`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, 'different_action');
  });
}
test('Hinglish verb: the same action is exact', () => {
  assert.equal(matchClaim({ claim: 'Google ne 12 bugs fix kar diye.', excerpt: 'Google fixed 12 bugs.' }).match, 'exact');
});

test('"only" belongs to the nearest figure: another figure of the claim does not change the first', () => {
  // the claim's other figure (20) is not in the source: unsupported, but its "only" is not a scope mismatch of the 100
  assert.equal(matchClaim({ claim: 'It supports over 100 languages, but only 20 are fully tested.', excerpt: 'It supports over 100 languages.' }).match, 'unsupported');
  assert.equal(matchClaim({ claim: 'It supports only 100 languages.', excerpt: 'It supports 100 languages.' }).match, 'scope');
});

// Fix pass (20 Dec 2026): English number words (eleven..ninety) are figures too, in every lang; one..ten stay open.
test('an English number word is a figure: "Twelve bugs" is not "20 bugs"', () => {
  assert.notEqual(matchClaim({ claim: 'Twelve bugs fixed in Claude', excerpt: 'Claude had 20 bugs fixed.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Twelve bugs fixed in Claude', excerpt: 'Claude had 20 bugs fixed.' }).match, 'contradiction');
  assert.equal(matchClaim({ claim: 'Twelve bugs fixed in Claude', excerpt: 'Claude had 20 bugs fixed.', lang: 'en' }).match, 'contradiction');
});

test('an English number word against the same digits is translated, like sau and 100', () => {
  assert.equal(matchClaim({ claim: 'Twelve bugs fixed in Claude', excerpt: 'Claude had 12 bugs fixed.' }).match, 'translated');
  assert.equal(matchClaim({ claim: 'Twelve bugs fixed in Claude', excerpt: 'Claude had 12 bugs fixed.', lang: 'en' }).match, 'translated');
  assert.equal(matchClaim({ claim: 'Sau bugs fixed in Claude', excerpt: 'Claude had 100 bugs fixed.' }).match, 'translated');
});

test('a spoken figure that the source gives as another number is a contradiction (Hinglish too)', () => {
  assert.equal(matchClaim({ claim: 'Sau bugs fixed in Claude', excerpt: 'Claude had 50 bugs fixed.' }).match, 'contradiction');
  assert.equal(matchClaim({ claim: 'Twelve bugs fixed in Claude', excerpt: 'Claude had twenty bugs fixed.' }).match, 'contradiction');
});

test('a piece of a longer English number is not a figure of its own; one..ten stay unread', () => {
  assert.equal(matchClaim({ claim: 'Twenty five bugs fixed in Claude', excerpt: 'Claude had 25 bugs fixed.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Five bugs fixed in Claude', excerpt: 'Claude had 20 bugs fixed.' }).match, 'exact');
});
