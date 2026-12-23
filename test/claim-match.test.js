// A4: a claim against the words of its source. The shared cases (test/fixtures/a4-claims.v1.json, one byte-identical
// copy in each of the four repos) say what each wording must be called; only an exact match earns proof credit.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { matchClaim, spokenFigures } from '../src/scripting/claim-match.js';
import { numbersIn } from '../src/research/figures.js';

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

test('a longer English number is one figure, as before (exact against digits); a lone two..nine that counts a word is a figure too (A4g round 3)', () => {
  assert.equal(matchClaim({ claim: 'Twenty five bugs fixed in Claude', excerpt: 'Claude had 25 bugs fixed.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Five bugs fixed in Claude', excerpt: 'Claude had 20 bugs fixed.' }).match, 'contradiction');
  assert.equal(matchClaim({ claim: 'Five bugs fixed in Claude', excerpt: 'Claude had 5 bugs fixed.' }).match, 'exact');
});

// Compound spoken numbers (A4b, 20 Dec 2026): a run of number words and scale words is ONE figure.
test('spokenFigures reads a compound spoken run as one value', () => {
  const value = (text, opts) => spokenFigures(text, opts).map((f) => f.value);
  assert.deepEqual(value('3 hazaar users'), [3000]);
  assert.deepEqual(value('teen hazaar users'), [3000]);
  assert.deepEqual(value('do hazaar pacchees users'), [2025]);
  assert.deepEqual(value('paanch sau users'), [500]);
  assert.deepEqual(value('2.5 lakh users'), [250000]);
  assert.deepEqual(value('1.5 crore users'), [15000000]);
  assert.deepEqual(value('do sau crore users'), [2000000000]);
  assert.deepEqual(value('twenty five users', { english: true }), [25]);
  assert.deepEqual(value('twenty-five users', { english: true }), [25]);
  assert.deepEqual(value('3 hazaar users', { hinglish: false }), []);
});

test('everyday words and loose number words stay unread', () => {
  const value = (text, opts) => spokenFigures(text, opts).map((f) => f.value);
  for (const text of ['do baar', 'ek din', 'teen', 'teen log', 'teen chaar log', 'one of them', '2025 mein', 'do 50 log']) {
    assert.deepEqual(value(text, { english: true }), [], text);
  }
  assert.deepEqual(value('sau users'), [100], 'a lone sau is still read');
});

test('the Indian digit grouping 2,00,000 is 200000', () => {
  assert.equal(numbersIn('2,00,000 users')[0].value, 200000);
  assert.equal(matchClaim({ claim: 'Acme has 2,00,000 users.', excerpt: 'Acme has 200,000 users.' }).match, 'exact');
});

const SPOKEN_CASES = [
  ['Acme has 3 hazaar users.', 'Acme has 5,000 users.', 'contradiction'],
  ['Acme has 3 hazaar users.', 'Acme has 3,000 users.', 'translated'],
  ['Acme has teen hazaar users.', 'Acme has 3,000 users.', 'translated'],
  ['Acme has teen hazaar users.', 'Acme has 5,000 users.', 'contradiction'],
  ['Acme has do hazaar pacchees users.', 'Acme has 2,025 users.', 'translated'],
  ['Acme has 2.5 lakh users.', 'Acme has 250,000 users.', 'translated'],
  ['Acme has 2.5 lakh users.', 'Acme has 2,00,000 users.', 'contradiction'],
  ['Acme has 1.5 crore users.', 'Acme has 1,50,00,000 users.', 'translated'],
  ['Acme has paanch sau users.', 'Acme has 500 users.', 'translated'],
  ['Acme has paanch sau users.', 'Acme has 700 users.', 'contradiction'],
  ['Acme has 3 hazaar users.', 'Acme has teen hazaar users.', 'exact'],
  ['Acme has 2.5 lakh users.', 'Acme has 2.5 lakh users.', 'exact'],
];
for (const [claim, excerpt, expected] of SPOKEN_CASES) {
  test(`compound spoken figure: "${claim}" vs "${excerpt}" is ${expected}`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}

test('twenty five against 25 is exact (an English number word); a Hinglish run is left alone in lang en', () => {
  assert.equal(matchClaim({ claim: 'Twenty five bugs fixed in Claude', excerpt: 'Claude had 25 bugs fixed.', lang: 'en' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Twenty five bugs fixed in Claude', excerpt: 'Claude had 26 bugs fixed.', lang: 'en' }).match, 'contradiction');
  assert.notEqual(matchClaim({ claim: 'Acme has paanch sau users.', excerpt: 'Acme has 500 users.', lang: 'en' }).match, 'translated');
});

test('a year in a compound run does not break date handling', () => {
  assert.equal(matchClaim({ claim: 'Acme ne 2025 mein editor launch kiya.', excerpt: 'Acme launched the editor in 2026.' }).match, 'date');
  assert.equal(matchClaim({ claim: 'Acme ne 2025 mein editor launch kiya.', excerpt: 'Acme launched the editor in 2025.' }).match, 'exact');
});

// Hindi-only verbs need an ending: the bare word is another word ("theek" = okay, "jaari hai" = ongoing).
const HINDI_VERB_CASES = [
  ['Bug ko theek kiya.', 'The bug was reported.', 'different_action'],
  ['Acme ne bug theek kar diya.', 'Acme reported the bug.', 'different_action'],
  ['Acme ne editor jaari kiya.', 'Acme announced the editor.', 'different_action'],
  ['Acme ne editor jaari kiya.', 'Acme released the editor.', 'exact'],
  ['Acme ka editor jaari hua.', 'Acme announced the editor.', 'different_action'],
  ['Acme ne editor ka elaan kiya.', 'Acme launched the editor.', 'different_action'],
  ['Acme ne editor ki ghoshna ki.', 'Acme launched the editor.', 'different_action'],
  ['Acme ne editor ki ghoshna ki.', 'Acme announced the editor.', 'exact'],
  ['Google ne 12 bugs pakde.', 'Google fixed 12 bugs.', 'different_action'],
  ['Google ne 12 bugs pakde.', 'Google found 12 bugs.', 'exact'],
  ['Google ke 12 bugs pakde gaye.', 'Google fixed 12 bugs.', 'different_action'],
];
for (const [claim, excerpt, expected] of HINDI_VERB_CASES) {
  test(`Hindi verb: "${claim}" vs "${excerpt}" is ${expected}`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}

test('Hindi words without an ending read no action', () => {
  for (const claim of ['Acme ka editor theek hai.', 'Acme ka editor jaari hai.', 'Acme ka editor theek chal raha hai.', 'Acme ka editor haath pakde hue hai.']) {
    assert.notEqual(matchClaim({ claim, excerpt: 'Acme reported the editor.' }).match, 'different_action', claim);
    assert.notEqual(matchClaim({ claim, excerpt: 'Acme fixed the editor.' }).match, 'different_action', claim);
    assert.notEqual(matchClaim({ claim, excerpt: 'Acme announced the editor.' }).match, 'different_action', claim);
  }
});

// A4b fix pass (20 Dec 2026), after the independent review.
// 1. A digit before a scale word is ONE value with it: "20 hazaar" is 20000, never the figure 20.
const DIGIT_SCALE_CASES = [
  ['OpenAI fixed 20 hazaar bugs.', 'OpenAI fixed 20,000 bugs.', 'translated'],
  ['OpenAI fixed 50 hazaar bugs.', 'OpenAI fixed 50,000 bugs.', 'translated'],
  ['OpenAI fixed 20 hazaar bugs.', 'OpenAI fixed 30,000 bugs.', 'contradiction'],
  ['OpenAI fixed 20,000 bugs.', 'OpenAI fixed 20 hazaar bugs.', 'translated'],
  ['OpenAI fixed 20 hazaar bugs.', 'OpenAI fixed 20 hazaar bugs.', 'exact'],
  ['OpenAI fixed ₹2.5 lakh bugs.', 'OpenAI fixed ₹250,000 bugs.', 'translated'],
];
for (const [claim, excerpt, expected] of DIGIT_SCALE_CASES) {
  test(`digit before a scale word: "${claim}" vs "${excerpt}" is ${expected}`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}

// 2. A modal or future form ("kiya ja sakta hai", "kiya jayega") is not "done": a person checks it.
const MODAL_CASES = [
  ['Acme ka bug theek kiya ja sakta hai.', 'Acme fixed the bug.'],
  ['Acme ka bug theek kar diya jayega.', 'Acme fixed the bug.'],
  ['Acme ka editor jaari kiya jayega.', 'Acme released the editor.'],
  ['Acme ka bug fix kiya jayega.', 'Acme fixed the bug.'],
  ['Acme ka editor launch kiya jaa sakta hai.', 'Acme launched the editor.'],
  ['Acme ka editor elaan kiya jayega.', 'Acme announced the editor.'],
  ['Acme ka bug theek kiya hoga.', 'Acme fixed the bug.'],
];
for (const [claim, excerpt] of MODAL_CASES) {
  test(`modal or future form is a review, never exact: "${claim}"`, () => {
    const r = matchClaim({ claim, excerpt });
    assert.equal(r.match, 'review');
    assert.equal(r.human, 'needed');
  });
}

test('modal on both sides is the same sentence; a plain past form and "theek nahi kiya" keep their answers', () => {
  assert.equal(matchClaim({ claim: 'Acme ka bug theek kiya jayega.', excerpt: 'Acme ka bug fix kiya jayega.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Acme ka bug theek kiya gaya.', excerpt: 'Acme fixed the bug.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Acme ne bug theek nahi kiya.', excerpt: 'Acme fixed the bug.' }).match, 'negated');
  assert.equal(matchClaim({ claim: 'Acme ka bug theek kiya jayega.', excerpt: 'Acme reported the bug.' }).match, 'review');
});

// 3. A trailing "do" (give) or "ek" (a) after a scale word is not part of the number.
test('a trailing do or ek after a scale word is not added', () => {
  const value = (text) => spokenFigures(text).map((f) => f.value);
  assert.deepEqual(value('teen hazaar do'), [3000]);
  assert.deepEqual(value('paanch sau do'), [500]);
  assert.deepEqual(value('sau do'), [100]);
  assert.deepEqual(value('paanch sau ek'), [500]);
  assert.deepEqual(value('do hazaar pacchees'), [2025]);
  assert.deepEqual(value('teen hazaar paanch'), [3005]);
  assert.equal(matchClaim({ claim: 'Acme has teen hazaar do users.', excerpt: 'Acme has 3,000 users.' }).match, 'translated');
});

// 5. Clock times and ISO dates are not figures (the Stage port must agree).
test('a clock time is not a printed figure: das against "10:10" is not backed', () => {
  assert.equal(matchClaim({ claim: 'OpenAI fixed das bugs.', excerpt: 'Posted 10:10 OpenAI fixed bugs.' }).match, 'unsupported');
});

// 6. The run builder is linear: ten thousand number words are read at once.
test('ten thousand number words are read in under a second', () => {
  const started = performance.now();
  assert.deepEqual(spokenFigures('teen '.repeat(10000)), []);
  assert.equal(spokenFigures('do hazaar '.repeat(5000)).length, 1);
  assert.equal(spokenFigures('twenty five '.repeat(5000), { english: true }).length, 0);
  assert.equal(spokenFigures('paanch sau, '.repeat(5000)).length, 0, 'a comma list is skipped, as before');
  assert.ok(performance.now() - started < 1000, `took ${performance.now() - started} ms`);
});

// 7. LEAD RULING: English number words against the same digits are exact; Hindi number words and units stay translated.
test('an English compound number against its digits is exact; a different value is a contradiction', () => {
  assert.equal(matchClaim({ claim: 'Twenty five bugs fixed in Claude', excerpt: 'Claude had 25 bugs fixed.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Twenty five bugs fixed in Claude', excerpt: 'Claude had 25 bugs fixed.', lang: 'en' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Acme has two million users.', excerpt: 'Acme has 2 million users.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Acme has twelve million users.', excerpt: 'Acme has 13 million users.' }).match, 'contradiction');
  assert.equal(matchClaim({ claim: 'Acme has 3 thousand users.', excerpt: 'Acme has 3,000 users.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Acme has 3 hazaar users.', excerpt: 'Acme has 3,000 users.' }).match, 'translated');
});

// A4b fix pass 2 (20 Dec 2026).
// 1. The English-number ruling holds both ways: a digit in the claim against an English compound in the source is exact.
const SYMMETRY_CASES = [
  ['Acme fixed 25 bugs.', 'Acme fixed twenty five bugs.', 'exact'],
  ['Acme fixed 25 bugs.', 'Acme fixed twenty-five bugs.', 'exact'],
  ['Acme has 500 users.', 'Acme has five hundred users.', 'exact'],
  ['Acme has 100 users.', 'Acme has one hundred users.', 'exact'],
  ['Acme fixed 26 bugs.', 'Acme fixed twenty five bugs.', 'contradiction'],
  ['Acme has 100 users.', 'Acme has sau users.', 'translated'],
];
for (const [claim, excerpt, expected] of SYMMETRY_CASES) {
  test(`English compound in the source: "${claim}" vs "${excerpt}" is ${expected}`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}

// 2. More modal and future forms; a marker anywhere makes the sentence modal, even with no verb phrase.
const MORE_MODAL = [
  'Acme ka bug theek kiya jayenge.', 'Acme ka bug theek kiya jaenge.', 'Acme ka bug theek kiya jaayenge.', 'Acme ka bug theek kiya jayengi.',
  'Acme ka bug theek kiya jaayegi.', 'Acme ka bug theek kiya jaegi.', 'Acme ka bug theek kiya jana hai.', 'Acme ka bug theek kiya jaana hai.',
  'Acme ka bug theek kiya jaane chahiye.', 'Acme ka bug theek kiya jaana chahiye.', 'Acme ka bug theek kiya chahiye.',
  'Acme ka bug theek ho jayega.', 'Acme ka bug theek ho jayegi.', 'Acme ka bug theek ho jayenge.', 'Acme ka bug jald theek hoga.',
];
for (const claim of MORE_MODAL) {
  test(`modal or future marker is a review, never exact: "${claim}"`, () => {
    assert.equal(matchClaim({ claim, excerpt: 'Acme fixed the bug.' }).match, 'review');
  });
}
test('a plain past form is not modal: "jaari kar diya gaya" is released, "jaari hai" reads no action', () => {
  assert.equal(matchClaim({ claim: 'Acme ka editor jaari kar diya gaya.', excerpt: 'Acme released the editor.' }).match, 'exact');
  assert.notEqual(matchClaim({ claim: 'Acme ka editor jaari hai.', excerpt: 'Acme announced the editor.' }).match, 'different_action');
});

// 3. A scale run that ends in a lone "do" / "ek" or a digit carries two values; the claim matches when either is printed.
test('an ambiguous tail gives two values: the number without it and with it', () => {
  const values = (text) => spokenFigures(text).map((f) => f.values);
  assert.deepEqual(values('paanch sau do users'), [[500, 502]]);
  assert.deepEqual(values('do sau do users'), [[200, 202]]);
  assert.deepEqual(values('teen hazaar do users'), [[3000, 3002]]);
  assert.deepEqual(values('ek sau ek users'), [[100, 101]]);
  assert.deepEqual(values('20 hazaar 5 users'), [[20000, 20005]]);
  assert.deepEqual(values('sau 50 users'), [[100, 150]]);
  assert.deepEqual(values('do hazaar pacchees'), [[2025]]);
  assert.deepEqual(values('teen hazaar paanch'), [[3005]]);
  assert.deepEqual(values('do 50 log'), []);
});
const TAIL_CASES = [
  ['Acme has do sau do users.', 'Acme has 202 users.', 'translated'],
  ['Acme has do sau do users.', 'Acme has 200 users.', 'translated'],
  ['Acme has ek sau ek users.', 'Acme has 101 users.', 'translated'],
  ['Acme has paanch sau do users.', 'Acme has 500 users.', 'translated'],
  ['Acme has paanch sau do users.', 'Acme has 502 users.', 'translated'],
  ['Acme has paanch sau do users.', 'Acme has 700 users.', 'contradiction'],
  ['Acme has 20 hazaar 5 users.', 'Acme has 20,005 users.', 'translated'],
  ['Acme has 20 hazaar 5 users.', 'Acme has 20,000 users.', 'translated'],
  ['Acme has 20 hazaar 5 users.', 'Acme has 30,000 users.', 'contradiction'],
  ['Acme has 500 users.', 'Acme has paanch sau do users.', 'translated'],
  ['Acme has paanch sau do users.', 'Acme has paanch sau do users.', 'exact'],
];
for (const [claim, excerpt, expected] of TAIL_CASES) {
  test(`ambiguous tail: "${claim}" vs "${excerpt}" is ${expected}`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}

// A4c (20 Dec 2026): the claim and its source must agree on tense. A "done" claim is never credited by a "will do" source, and the reverse.
// Tense is read from the action verb phrase (done | future | modal), not from any word of the sentence. The Stage port answers the same.
const TENSE_REVIEW_CASES = [
  ['Google ne ye model launch kiya.', 'Google will launch the model next month.', 'done', 'future'],
  ['Google ne ye model launch kar diya.', 'Google plans to launch the model.', 'done', 'future'],
  ['OpenAI ne 12 bugs fix kiye.', 'OpenAI is going to fix 12 bugs.', 'done', 'future'],
  ['OpenAI fixed 12 bugs.', 'OpenAI will fix 12 bugs.', 'done', 'future'],
  ['OpenAI fixed 12 bugs.', 'OpenAI could fix 12 bugs.', 'done', 'modal'],
  ['OpenAI fixed 12 bugs.', 'OpenAI is set to fix 12 bugs.', 'done', 'future'],
  ['OpenAI fixed 12 bugs.', 'OpenAI is about to fix 12 bugs.', 'done', 'future'],
  ['OpenAI fixed 12 bugs.', 'OpenAI may fix 12 bugs.', 'done', 'modal'],
  ['OpenAI fixed 12 bugs.', 'OpenAI might fix 12 bugs.', 'done', 'modal'],
  ['OpenAI fixed 12 bugs.', 'OpenAI can fix 12 bugs.', 'done', 'modal'],
  ['OpenAI fixed 12 bugs.', 'OpenAI will also fix 12 bugs.', 'done', 'future'],
  ['Google launched the model.', 'Google will be launching the model, it will launch the model.', 'done', 'future'],
  ['OpenAI ye 12 bugs fix karega.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix karegi.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix karenge.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix karunga.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix karoge.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix karne wala hai.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix karne wali hai.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix karne wale hain.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI ye 12 bugs fix hone wala hai.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['Google ye model launch karega.', 'Google launched the model.', 'future', 'done'],
  ['Google ye model release karne wala hai.', 'Google launched the model.', 'future', 'done'],
  ['OpenAI will fix 12 bugs.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI will fix 12 bugs.', 'OpenAI could fix 12 bugs.', 'future', 'modal'],
  ['OpenAI ye 12 bugs fix karega.', 'OpenAI can fix 12 bugs.', 'future', 'modal'],
  ['OpenAI could fix 12 bugs.', 'OpenAI fixed 12 bugs.', 'modal', 'done'],
];
for (const [claim, excerpt, a, b] of TENSE_REVIEW_CASES) {
  test(`tense differs, never exact: "${claim}" vs "${excerpt}"`, () => {
    const r = matchClaim({ claim, excerpt });
    assert.equal(r.match, 'review');
    assert.equal(r.human, 'needed');
    assert.ok(r.why.includes(`"${a}"`) && r.why.includes(`"${b}"`), r.why);
  });
}

const TENSE_SAME_CASES = [
  ['OpenAI will fix 12 bugs.', 'OpenAI is going to fix 12 bugs.', 'exact'],
  ['OpenAI ye 12 bugs fix karega.', 'OpenAI will fix 12 bugs.', 'exact'],
  ['OpenAI ye 12 bugs fix karne wala hai.', 'OpenAI plans to fix 12 bugs.', 'exact'],
  ['OpenAI will fix 12 bugs.', 'OpenAI is expected to fix 12 bugs.', 'exact'],
  ['OpenAI fixed 12 bugs.', 'OpenAI is expected to fix 12 bugs.', 'review'],
  ['OpenAI fixed 12 bugs.', 'OpenAI has fixed 12 bugs.', 'exact'],
  ['OpenAI ne 12 bugs fix kiye.', 'OpenAI fixed 12 bugs.', 'exact'],
  ['OpenAI could fix 12 bugs.', 'OpenAI may fix 12 bugs.', 'exact'],
  ['OpenAI ne 12 bugs fix kiye.', 'OpenAI fixed 12 bugs, and more fixes will follow.', 'exact'],
  ['OpenAI ne 12 bugs fix kiye.', 'OpenAI fixed 12 bugs and will fix more next week.', 'exact'],
  ['Is model mein aapko 1M context milega.', 'The model has a 1M context window.', 'exact'],
  ['Aap isse code likh sakte hain.', 'You can write code with it.', 'unsupported'],
  ['Ye free mein milega.', 'It is free.', 'unsupported'],
];
for (const [claim, excerpt, expected] of TENSE_SAME_CASES) {
  test(`same tense or no action tense keeps its answer: "${claim}" vs "${excerpt}" is ${expected}`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}

test('the tense of an unrelated verb does not count against the claim', () => {
  assert.equal(matchClaim({ claim: 'OpenAI fixed 12 bugs.', excerpt: 'OpenAI will launch the editor and fixed 12 bugs.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'OpenAI fixed 12 bugs.', excerpt: 'OpenAI will launch the editor and will fix 12 bugs.' }).match, 'review');
});

test('a Hinglish modal against a past source stays a review', () => {
  assert.equal(matchClaim({ claim: 'OpenAI ye 12 bugs fix kar sakta hai.', excerpt: 'OpenAI fixed 12 bugs.' }).match, 'review');
});

// A4c fix pass (20 Dec 2026): more future and intent forms, -ing forms, would/should/must, curly apostrophes, negated tenses.
const PAST = 'Google launched the model.';
const TENSE_REVIEW_MORE = [
  // Hindi future and intent
  ['Google ye model launch karengi.', PAST, 'future', 'done'],
  ['Google ye model launch karungi.', PAST, 'future', 'done'],
  ['Google ye model launch kar dega.', PAST, 'future', 'done'],
  ['Google ye model launch kar degi.', PAST, 'future', 'done'],
  ['Google ye model launch karne ja raha hai.', PAST, 'future', 'done'],
  ['Google ye model launch karne ja rahi hai.', PAST, 'future', 'done'],
  ['Google ye model launch hone ja rahe hain.', PAST, 'future', 'done'],
  ['Google ye model launch karna chahta hai.', PAST, 'future', 'done'],
  ['Google ye model launch karna chahti hai.', PAST, 'future', 'done'],
  ['Google ye model launch karna chahte hain.', PAST, 'future', 'done'],
  // English future and intent
  ['Google is launching the model.', PAST, 'future', 'done'],
  ['Google will be launching the model.', PAST, 'future', 'done'],
  ['OpenAI are fixing 12 bugs.', 'OpenAI fixed 12 bugs.', 'future', 'done'],
  ['OpenAI is releasing the model.', 'OpenAI released the model.', 'future', 'done'],
  ['OpenAI is shipping the model.', 'OpenAI shipped the model.', 'future', 'done'],
  ['OpenAI is rolling out the model.', 'OpenAI rolled out the model.', 'future', 'done'],
  [PAST, 'Google is launching the model.', 'done', 'future'],
  ['Google plans on launching the model.', PAST, 'future', 'done'],
  ['Google is preparing to launch the model.', PAST, 'future', 'done'],
  ['Google aims to launch the model.', PAST, 'future', 'done'],
  ['Google wants to launch the model.', PAST, 'future', 'done'],
  ['Google intends to launch the model.', PAST, 'future', 'done'],
  ['Google to launch the model.', PAST, 'future', 'done'],
  ['Google has yet to launch the model.', PAST, 'future', 'done'],
  [PAST, 'Google has yet to launch the model.', 'done', 'future'],
  // would, should, must
  [PAST, 'Google would launch the model.', 'done', 'modal'],
  [PAST, 'Google should launch the model.', 'done', 'modal'],
  [PAST, 'Google must launch the model.', 'done', 'modal'],
  // curly apostrophes read like straight ones
  ['Google’ll launch the model.', PAST, 'future', 'done'],
  ['Google won’t launch the model.', 'Google didn’t launch the model.', 'future', 'done'],
  // negated done against negated future or modal
  ['Google did not launch the model.', 'Google will not launch the model.', 'done', 'future'],
  ["Google didn't launch the model.", "Google won't launch the model.", 'done', 'future'],
  ['OpenAI did not fix 12 bugs.', "OpenAI can't fix 12 bugs.", 'done', 'modal'],
  ['Google ye model launch nahi kiya.', 'Google ye model launch nahi karega.', 'done', 'future'],
  ['Google ye model launch nahin kiya.', 'Google ye model launch nahin karega.', 'done', 'future'],
];
for (const [claim, excerpt, a, b] of TENSE_REVIEW_MORE) {
  test(`tense differs (fix pass): "${claim}" vs "${excerpt}"`, () => {
    const r = matchClaim({ claim, excerpt });
    assert.equal(r.match, 'review');
    assert.equal(r.human, 'needed');
    assert.ok(r.why.includes(`"${a}"`) && r.why.includes(`"${b}"`), r.why);
  });
}

const TENSE_EXACT_MORE = [
  ['Google did not launch the model.', 'Google has not launched the model.'],
  ['Google will not launch the model.', "Google won't launch the model."],
  ['Google won’t launch the model.', 'Google will not launch the model.'],
  ['Google didn’t launch the model.', 'Google did not launch the model.'],
  ['Google ye model launch nahi kiya.', 'Google did not launch the model.'],
  ['Google ye model launch karega.', 'Google is launching the model.'],
  ['Google to launch the model.', 'Google will launch the model.'],
  ['Google has launched the model.', PAST],
  ['The model was launched by Google.', PAST],
  ['Google ne ye model launch kiya gaya.', PAST],
  ['Google launched the model and will expand.', PAST],
  ['Google rolled out the model.', 'Google rolled out the model.'],
  ['Google launched the model, which users can try.', PAST],
  ['OpenAI fixed 12 bugs while launching the editor.', 'OpenAI fixed 12 bugs.'],
];
for (const [claim, excerpt] of TENSE_EXACT_MORE) {
  test(`same tense stays exact (fix pass): "${claim}" vs "${excerpt}"`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, 'exact');
  });
}

// "denge" is one of the old modal words, so the old modal check already answers review (with its own reason)
test('"kar denge" against a past source is a review', () => {
  assert.equal(matchClaim({ claim: 'Google ye model launch kar denge.', excerpt: PAST }).match, 'review');
});

// A4c fix pass 2 (20 Dec 2026): a possessive 's or a quote mark round a word is not part of the word, so a sentence is exact against itself.
const SELF_CASES = [
  'OpenAI’s GPT-5 launched.',
  'Google launched Gemini’s update.',
  'Google launched ‘Gemini’.',
  '‘Google’ launched the model.',
  'Google launched the ‘Pro’ plan at ₹1,499.',
  'Google’s model launched.',
  'Anthropic’s Claude launched a fix.',
];
for (const curly of SELF_CASES) {
  for (const sentence of [curly, curly.replace(/[\u2018\u2019]/g, "'")]) {
    test(`a sentence is exact against itself: ${sentence}`, () => {
      assert.equal(matchClaim({ claim: sentence, excerpt: sentence }).match, 'exact');
    });
  }
}
test('curly and straight apostrophes are the same sentence', () => {
  assert.equal(matchClaim({ claim: 'OpenAI’s GPT-5 launched.', excerpt: "OpenAI's GPT-5 launched." }).match, 'exact');
  assert.equal(matchClaim({ claim: "OpenAI's GPT-5 launched.", excerpt: 'OpenAI’s GPT-5 launched.' }).match, 'exact');
});

// "was/were" + -ing is a past progressive: it has no tense of its own.
test('"was testing" and "were fixing" carry no tense', () => {
  assert.equal(matchClaim({ claim: 'Google tested the model.', excerpt: 'Google was testing the model.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'OpenAI were fixing 12 bugs.', excerpt: 'OpenAI fixed 12 bugs.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Google tested the model.', excerpt: 'Google is testing the model.' }).match, 'review');
});

// The headline rule needs a name before "to": a capitalised verb form ("Ships to") is not one.
test('a capitalised verb before "to" is no headline subject', () => {
  assert.notEqual(matchClaim({ claim: 'Google Ships to release notes.', excerpt: 'Google released notes.' }).match, 'review');
  assert.equal(matchClaim({ claim: 'OpenAI to launch GPT-6.', excerpt: 'OpenAI launched GPT-6.' }).match, 'review');
});

// A4d (20 Dec 2026): a model version is part of the name. "GPT-5" is not "GPT-4"; a version digit is never a figure.
const VERSION_DIFFERENT = [
  ['OpenAI launched GPT-5.', 'OpenAI launched GPT-4.', 'GPT-5', 'GPT-4'],
  ['OpenAI launched GPT-4o.', 'OpenAI launched GPT-4.', 'GPT-4o', 'GPT-4'],
  ['OpenAI launched GPT-4.1.', 'OpenAI launched GPT-4.5.', 'GPT-4.1', 'GPT-4.5'],
  ['OpenAI launched o3.', 'OpenAI launched o4-mini.', 'o3', 'o4-mini'],
  ['Apple launched iOS 18.', 'Apple launched iOS 17.', 'iOS 18', 'iOS 17'],
  ['Acme launched on Windows 11.', 'Acme launched on Windows 10.', 'Windows 11', 'Windows 10'],
  ['Google launched Gemini 2.5.', 'Google launched Gemini 3.', 'Gemini 2.5', 'Gemini 3'],
  ['Meta launched Llama 3.1 70B.', 'Meta launched Llama 3.1 8B.', 'Llama 3.1 70B', 'Llama 3.1 8B'],
  ['OpenAI launched GPT-5.', 'OpenAI launched GPT-4 and GPT-3.', 'GPT-5', 'GPT-4'],
];
for (const [claim, excerpt, a, b] of VERSION_DIFFERENT) {
  test(`a different version is a different entity: "${claim}" vs "${excerpt}"`, () => {
    const r = matchClaim({ claim, excerpt });
    assert.equal(r.match, 'different_entity');
    assert.ok(r.why.includes(a) && r.why.includes(b), r.why);
  });
}
test('the same version with another tier is a different entity', () => {
  assert.equal(matchClaim({ claim: 'Google launched Gemini 2.5 Pro.', excerpt: 'Google launched Gemini 2.5 Flash.' }).match, 'different_entity');
});

const VERSION_REVIEW = [
  ['OpenAI launched GPT-5.', 'OpenAI launched GPT.'],
  ['Apple launched iOS 18.', 'Apple launched iOS.'],
  ['Google launched Gemini 2.5 Pro.', 'Google launched Gemini 2.5.'],
];
for (const [claim, excerpt] of VERSION_REVIEW) {
  test(`the source does not say which version: "${claim}" vs "${excerpt}"`, () => {
    const r = matchClaim({ claim, excerpt });
    assert.equal(r.match, 'review');
    assert.equal(r.human, 'needed');
    assert.match(r.why, /does not say which/);
  });
}

const VERSION_EXACT = [
  ['Anthropic launched Claude Opus 4.5.', 'Anthropic launched Claude Opus 4.5.'],
  ['Meta launched Llama 3.1 70B.', 'Meta launched Llama-3.1-70B.'],
  ['Meta launched Llama-3.1-70B.', 'Meta launched Llama 3.1 70B.'],
  ['OpenAI launched GPT 5.', 'OpenAI launched GPT-5.'],
  ['OpenAI launched GPT-4.', 'OpenAI launched GPT-4 and GPT-5.'],
  ['OpenAI launched GPT.', 'OpenAI launched GPT-5.'],
  ['OpenAI launched o3.', 'OpenAI launched o3-mini.'],
  ['Anthropic launched Claude 4.5.', 'Anthropic launched Claude Opus 4.5.'],
  ['Google launched Gemini 2.5.', 'Google launched Gemini 2.5 Pro.'],
  ['GPT-5 costs $20.', 'GPT-5 costs $20.'],
];
for (const [claim, excerpt] of VERSION_EXACT) {
  test(`same version stays exact: "${claim}" vs "${excerpt}"`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, 'exact');
  });
}

// a version digit is no figure, and the figure verdicts do not move
test('a figure next to a version is still compared', () => {
  assert.equal(matchClaim({ claim: 'GPT-5 costs $20.', excerpt: 'GPT-5 costs $25.' }).match, 'contradiction');
  assert.equal(matchClaim({ claim: 'iOS 18 fixed 12 bugs.', excerpt: 'iOS 18 fixed 14 bugs.' }).match, 'contradiction');
  assert.equal(matchClaim({ claim: 'Llama 3.1 70B fixed 12 bugs.', excerpt: 'Llama-3.1-70B fixed 12 bugs.' }).match, 'exact');
});
test('a version digit is not read as a figure', () => {
  assert.equal(matchClaim({ claim: 'iOS 18 fixed 12 bugs.', excerpt: 'iOS fixed 12 bugs.' }).match, 'review');
});

// words that are not model names keep their old answers
const VERSION_GUARDS = [
  ['Acme shipped on March 12.', 'Acme shipped on March 13.', 'date'],
  ['Acme shipped on Oct 5.', 'Acme shipped on Oct 6.', 'date'],
  ['Acme costs USD 20 a month.', 'Acme costs USD 25 a month.', 'contradiction'],
  ['Cost 20 dollars.', 'Cost 25 dollars.', 'contradiction'],
  ['Acme fixed 12 bugs.', 'Acme fixed 14 bugs.', 'contradiction'],
  ['Acme fixed 12 bugs in Claude Code.', 'Acme fixed 12 bugs in Claude Code.', 'exact'],
];
for (const [claim, excerpt, expected] of VERSION_GUARDS) {
  test(`not a version: "${claim}" vs "${excerpt}" is ${expected}`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}

// A4c/A4d speed: the tense and version readers look at a few words around each verb, so a long excerpt stays linear.
// 40,000 words: linear is ~0.5-1.5 s even under suite load, quadratic was ~16 s, so 5 s keeps a wide margin both ways.
test('a 40,000-word excerpt is matched in under 5 seconds', () => {
  const words = 'Google ne ye model launch kiya aur users ke liye 20 hazaar log GPT-5 use karte hain plans to fix bugs ';
  const excerpt = words.repeat(2000);
  const started = performance.now();
  matchClaim({ claim: 'Google ne model launch kiya.', excerpt });
  assert.ok(performance.now() - started < 5000, `took ${performance.now() - started} ms`);
});

// A4d review fixes (20 Dec 2026). Each pair below is answered as A4c (4e99cb58) answered it: a version token is read only when it
// is a whole version, and a version digit leaves the figures only when the other side names the same model.
const VERSION_UNCHANGED = [
  // a number cut short is no version: "4090" is not "409"
  ['Google launched RTX 4090.', 'Google launched RTX 4091.', 'contradiction'],
  ['Acme fixed Bug 1000.', 'Acme fixed Bug 1001.', 'contradiction'],
  ['Acme fixed Ticket 1234.', 'Acme fixed Ticket 1235.', 'contradiction'],
  // a thousands separator is no version point
  ['Google added Gemini 2,500 users.', 'Google added Gemini 2,700 users.', 'contradiction'],
  ['Google added Gemini 20,000 users.', 'Google added Gemini 20,500 users.', 'contradiction'],
  ['Google ne Gemini 2,500 users jode.', 'Google ne Gemini 2,700 users jode.', 'contradiction'],
  // a version the source never names earns nothing
  ['Google launched Gemini 2.5 Pro.', 'Google launched a model.', 'unsupported'],
  ['Google launched Gemini 2.5 Pro.', 'Google launched it.', 'unsupported'],
  ['Google launched Gemini 2.5 Pro.', 'Google launched 25 models.', 'contradiction'],
  ['Anthropic launched Claude 3.5 Sonnet.', 'Anthropic launched a model.', 'unsupported'],
  ['Apple launched iPhone 15 Pro.', 'Apple launched a phone.', 'unsupported'],
  ['Meta launched Llama 3.1 70B.', 'Meta launched a model.', 'unsupported'],
  // a count after a name is a count, not a version
  ['OpenAI reported ChatGPT 800 million users.', 'OpenAI reported ChatGPT 900 million users.', 'contradiction'],
  ['OpenAI reported ChatGPT 50 million users.', 'OpenAI reported ChatGPT 50 billion users.', 'contradiction'],
  ['Anthropic reported Claude 20% faster.', 'Anthropic reported Claude 30% faster.', 'contradiction'],
  ['Anthropic reported Claude 20 percent faster.', 'Anthropic reported Claude 30 percent faster.', 'contradiction'],
  ['Anthropic reported Claude 20x faster.', 'Anthropic reported Claude 30x faster.', 'contradiction'],
  ['Google ne Gemini 2 lakh developers jode.', 'Google ne Gemini 3 lakh developers jode.', 'contradiction'],
  ['Google ne Gemini 20 crore users jode.', 'Google ne Gemini 30 crore users jode.', 'contradiction'],
  // the reverse of the known limit: the claim has no version token, so nothing is dropped
  ['Google added Gemini and 100 users.', 'Google added Gemini 100 users.', 'exact'],
  ['Google added Gemini and 100 users.', 'Google added Gemini 200 users.', 'contradiction'],
  // known limit, kept: a person decides
  ['Google added Gemini 100 users.', 'Google added Gemini and 100 users.', 'review'],
];
for (const [claim, excerpt, expected] of VERSION_UNCHANGED) {
  test(`A4d keeps the A4c answer ${expected}: "${claim}" vs "${excerpt}"`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}
test('a count with a magnitude word is never exact against another count', () => {
  assert.notEqual(matchClaim({ claim: 'ChatGPT 50 million users', excerpt: 'ChatGPT 50 billion users' }).match, 'exact');
});
test('a real model version is still a different entity', () => {
  assert.equal(matchClaim({ claim: 'OpenAI launched GPT-5.', excerpt: 'OpenAI launched GPT-4.' }).match, 'different_entity');
  assert.equal(matchClaim({ claim: 'Meta launched Llama 3.1 70B.', excerpt: 'Meta launched Llama 3.1 8B.' }).match, 'different_entity');
});
test('the same model on both sides is still exact, another tier is not', () => {
  assert.equal(matchClaim({ claim: 'Google launched Gemini 2.5 Pro.', excerpt: 'Google launched Gemini 2.5 Pro.' }).match, 'exact');
  assert.equal(matchClaim({ claim: 'Google launched Gemini 2.5 Pro.', excerpt: 'Google launched Gemini 2.5 Flash.' }).match, 'different_entity');
});

// A4d rule R2: a "does not say which version" review never hides a stronger mismatch (a figure, an action or a date that differs).
const VERSION_REVIEW_HELD = [
  ['OpenAI launched GPT-5 for 800 million users.', 'OpenAI launched GPT for 900 million users.', 'contradiction'],
  ['OpenAI launched GPT-5 for 800 million users.', 'OpenAI launched GPT 900 million users.', 'contradiction'],
  ['Microsoft ne Phi-3.5 20 log ke saath launch kiya.', 'Microsoft launched Phi and 100 users.', 'contradiction'],
  ['OpenAI fixed GPT-5.', 'OpenAI reported GPT.', 'different_action'],
  ['OpenAI launched GPT-5.', 'OpenAI launched GPT.', 'review'],
  ['Google launched Gemini 2.5 Pro.', 'Google launched Gemini 2.5.', 'review'],
  ['OpenAI launched GPT-5 for 800 million users.', 'OpenAI launched GPT for 800 million users.', 'review'],
];
for (const [claim, excerpt, expected] of VERSION_REVIEW_HELD) {
  test(`a version review waits for the stronger checks (${expected}): "${claim}" vs "${excerpt}"`, () => {
    assert.equal(matchClaim({ claim, excerpt }).match, expected);
  });
}
test('a different version is still returned first', () => {
  assert.equal(matchClaim({ claim: 'OpenAI launched GPT-5 for 800 million users.', excerpt: 'OpenAI launched GPT-4 for 900 million users.' }).match, 'different_entity');
});

// A4d-A4f shared cases (test/fixtures/a4-claims.v2.json, one byte-identical copy in the app and in the Stage; v1 stays frozen).
const FIXTURE_V2 = new URL('./fixtures/a4-claims.v2.json', import.meta.url);
const FIXTURE_V2_SHA256 = 'e096bd3880431a7a5e5fbf965f30267493ad5f035d3806271416340c685a46eb';
const textV2 = fs.readFileSync(FIXTURE_V2, 'utf8').replace(/\r\n/g, '\n'); // line ends normalised: git may check the file out with CRLF

test('the A4d-A4f fixture is the frozen one', () => {
  assert.equal(crypto.createHash('sha256').update(textV2).digest('hex'), FIXTURE_V2_SHA256);
});

for (const c of JSON.parse(textV2).cases.filter((x) => x.appliesTo.includes('app'))) {
  test(`v2 case ${c.id}: ${c.expected.match}`, () => {
    const r = matchClaim({ claim: c.claim, excerpt: c.excerpt });
    assert.equal(r.match, c.expected.match, r.why);
    assert.equal(r.human, c.expected.human);
    assert.equal(r.match === 'exact', c.expected.credit, 'only exact earns credit');
  });
}

// Claim-checker leftovers (Dec 2026): each was reported exact, or cut a price off its sentence.
const verdictOf = (claim, excerpt) => matchClaim({ claim, excerpt, lang: 'en' }).match;

test('a claim year is not exact against a source that only prints another year-like number', () => {
  const claim = 'The company launched in 2025.';
  for (const excerpt of ['The company launched 2026 products.', 'The company launched 2000 products.', 'The company launched products for ₹1999.']) {
    assert.equal(verdictOf(claim, excerpt), 'date', excerpt);
  }
  assert.equal(verdictOf(claim, 'The company launched 2025 products.'), 'exact', 'the number is printed');
  assert.equal(verdictOf(claim, 'The company launched products.'), 'exact', 'a source with no year is no mismatch');
});

test('"N of M" is compared as a pair', () => {
  const page = 'sets up the billing page.';
  assert.equal(verdictOf(`Step 3 of 5 ${page}`, `Step 4 of 5 ${page}`), 'contradiction');
  assert.equal(verdictOf('This is billing step 3 of 5.', 'This is billing step 3 of 6.'), 'contradiction');
  assert.equal(verdictOf('3 of 5 users saw the billing page.', '4 of 5 users saw the billing page.'), 'contradiction');
  assert.equal(verdictOf('3 of the plans include billing support.', '4 of the plans include billing support.'), 'contradiction');
  assert.equal(verdictOf(`Step 3 of 5 ${page}`, `This step ${page}`), 'unsupported');
  for (const excerpt of [`Step 3 of 5 ${page}`, `Step three of five ${page}`]) assert.equal(verdictOf(`Step 3 of 5 ${page}`, excerpt), 'exact', excerpt);
  assert.equal(verdictOf('3 of the plans include billing support.', '3 of 5 plans include billing support.'), 'exact', 'the claim says less than the source');
});

test('"Rs." before a figure does not end the source sentence', () => {
  const claim = 'The yearly plan costs Rs. 1,999.';
  assert.equal(verdictOf(claim, 'The yearly plan costs Rs. 1,999.'), 'exact');
  assert.equal(verdictOf(claim, 'The yearly plan costs ₹1,999.'), 'exact');
  assert.equal(verdictOf(claim, 'The yearly plan costs Rs. 2,999.'), 'contradiction');
});

test('a digit list is compared whole', () => {
  const claim = 'The update adds levels 1,2,3 to the game.';
  assert.equal(verdictOf(claim, 'The update adds levels 1,2,3 to the game.'), 'exact');
  assert.equal(verdictOf(claim, 'The update adds levels 1, 2, 3 to the game.'), 'exact');
  assert.equal(verdictOf(claim, 'The update adds levels 4,5,6 to the game.'), 'contradiction');
  assert.equal(verdictOf(claim, 'The update adds levels 1,2,4 to the game.'), 'contradiction');
  assert.equal(verdictOf(claim, 'The update adds levels to the game.'), 'unsupported');
});

test('a grouped number and a date are no digit list', () => {
  assert.equal(verdictOf('The update adds 12,34,567 levels to the game.', 'The update adds 1234567 levels to the game.'), 'exact');
  assert.equal(verdictOf('The update arrived on Jan 5,2026 for the game.', 'The update arrived on 5 January 2026 for the game.'), 'exact');
});

test('a longer source sentence lends no figure of another kind: a price is not a count', () => {
  for (const price of ['Rs. ', '₹']) {
    assert.equal(verdictOf('The Pro plan costs ₹500.', `The Pro plan costs ${price}999 and has 500 users.`), 'contradiction', price);
    assert.equal(verdictOf('Acme has 999 users.', `Acme has 500 users and the Pro plan costs ${price}999 now.`), 'contradiction', price);
  }
  assert.equal(verdictOf('Acme has 500 users.', 'Acme has 500 users and the Pro plan costs Rs. 999 now.'), 'exact');
  assert.equal(verdictOf('The Pro plan costs ₹500.', 'The Pro plan costs 500 rupees.'), 'exact');
  assert.equal(verdictOf('The plan price rose to ₹999.', 'The plan price rose: Rs. 500 to 999.'), 'exact', 'a bare figure that counts nothing');
});

test('"Rs." after a number ends the sentence: the next count is no price', () => {
  assert.equal(verdictOf('Basic plan costs Rs 2,999', 'The basic plan costs 499 Rs. 2,999 users bought the pro plan.'), 'contradiction');
  assert.equal(matchClaim({ claim: 'Jio ka naya plan Rs 3,999 ka hai', excerpt: 'Jio ka naya plan sirf 349 rs. 3,999 logon ne pehle din recharge kiya.' }).match, 'contradiction');
});

test('"out of" is "of", a source may say the number in words, and a list may end in "and"', () => {
  assert.equal(verdictOf('This is 1 of the best billing tools.', 'This is one of the best billing tools.'), 'exact');
  assert.equal(verdictOf('3 of the plans include billing support.', 'Three of the plans include billing support.'), 'exact');
  assert.equal(verdictOf('3 of 5 users saw the billing page.', '3 out of 5 users saw the billing page.'), 'exact');
  assert.equal(verdictOf('3 out of 5 users saw the billing page.', '2 out of 5 users saw the billing page.'), 'contradiction');
  assert.equal(verdictOf('Steps 1, 2, 3 set up the billing page.', 'Steps 1, 2 and 3 set up the billing page.'), 'exact');
  assert.equal(verdictOf('Steps 1, 2 and 3 set up the billing page.', 'Steps 4, 5 and 6 set up the billing page.'), 'contradiction');
  assert.equal(verdictOf('The plan costs ₹1,999 and 5 users join.', 'The plan costs 1999 rupees and 5 users join.'), 'exact', 'a grouped number before "and" is no list');
});

test('a count of another word does not stand for a word the sentence counts itself', () => {
  const page = 'Acme has 500 users and sells a plan at Rs. 99 to 20 shops.';
  assert.equal(verdictOf('Acme has 20 users.', page), 'contradiction');
  assert.equal(verdictOf('Acme has 500 users.', page), 'exact');
  assert.equal(verdictOf('Acme sells a plan to 20 shops.', page), 'exact');
});

test('"Rs." after a price written "499/-" ends the sentence too', () => {
  assert.equal(verdictOf('The plan costs Rs 2,999', 'The plan costs 499/- Rs. 2,999 users bought the plan.'), 'unsupported');
});

test('a count after "Rs." is no price unless a lead-in to a price stands before "Rs."', () => {
  const cases = [
    ['300', 'Pro plan ki price 12 lakh Rs. 300 students ne di.'],
    ['300', 'Pro plan ki price 12 lakh rupees Rs. 300 students ne di.'],
    ['250', 'Pro plan ki price 1.5 crore Rs. 250 logon ne di.'],
    ['2,999', 'Pro plan ki price 5 lakh Rs. 2,999 users ne di.'],
    ['2,999', 'Pro plan ki price 499  Rs. 2,999 users ne di.'],
    ['3,999', 'Pro plan ki price 349 rs. 3,999 logon ne di.'],
    ['3,999', 'The Pro plan price is listed in Rs. 3,999 people bought the Pro plan.'],
  ];
  for (const [n, excerpt] of cases) assert.notEqual(matchClaim({ claim: `Pro plan ki price Rs ${n} hai`, excerpt }).match, 'exact', excerpt);
  assert.equal(matchClaim({ claim: 'Pro plan ki price Rs 2,999 hai', excerpt: 'Pro plan ki price Rs. 2,999 hai.' }).match, 'exact');
});

test('a long run of capitalised words is read in linear time', () => {
  const started = performance.now();
  matchClaim({ claim: 'Acme fixed the billing bugs.', excerpt: 'Alpha '.repeat(150000) });
  matchClaim({ claim: 'Alpha. '.repeat(20000), excerpt: 'x' });
  assert.ok(performance.now() - started < 5000, `took ${Math.round(performance.now() - started)} ms`);
});

test('a count is not backed by a number that may be a year and counts another word', () => {
  assert.notEqual(verdictOf('The firm hired 2,026 workers this year.', 'The 2026 report says the firm hired workers.'), 'exact');
  assert.equal(verdictOf('The firm hired 2,000 workers.', 'The firm hired 2000 workers.'), 'exact', 'the same count written without a comma');
});
