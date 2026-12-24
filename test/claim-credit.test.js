// A figure of a claim is proof only in a passage that says the same thing: the same number of the same thing, and the same action (25 Dec 2026).
// "They fixed more than 100 flaws" was shown as quoted, backed by "a perfect 100% score" on a page that says they were reported.
// Every page here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claimProof, proofChecks } from '../src/scripting/fact-proof.js';

const pkgOf = (text, language) => ({ language, sources: [{ id: 's1', publisher: 'Acme', evidenceId: 'ev1' }], claims: [{ id: 'c1', text, type: 'fact', sourceIds: ['s1'] }] });
const proof = (text, excerpt, language = 'hi') => claimProof(pkgOf(text, language), { ev1: { excerpt } })[0];
const statusOf = (...args) => proof(...args).status;

const PAGE = [
  'Acme Scanner',
  'What began as a routine session resulted in them discovering and reporting more than 100 zero-days on critical systems with Scanner.',
  'Scanner reaches 63.5% on the new benchmark, and a perfect 100% score on the older one.',
  'It found cross-component flaws that earlier tools missed, including 140 previously unknown vulnerabilities.',
  'The tool was shared for 48 hours with five research groups.',
].join('\n');

const each = (name, cases, expected) => {
  for (const [claim, page, language] of cases) {
    test(`${name}: "${claim}"`, () => {
      const p = proof(claim, page, language);
      assert.equal(p.status, expected, JSON.stringify(p));
    });
  }
};

test('the reported fault: "fixed" is not backed by "reporting", nor by the 100 of another sentence', () => {
  for (const language of ['en', 'hi']) {
    const p = proof('They fixed more than 100 zero-days on critical systems with Scanner', PAGE, language);
    assert.equal(p.status, 'review');
    assert.equal(p.quote, null, 'no sentence is shown as the proof');
    assert.deepEqual(p.found, []);
    assert.match(p.review[0].quote, /discovering and reporting more than 100/, 'he is shown the sentence that is about it');
    assert.match(p.review[0].why, /"fixed"/);
  }
});

each('another action is not proven', [
  ['Scanner fixed more than 100 zero-days', PAGE],
  ['They fixed 100 zero-days', 'They were reporting 100 zero-days.'],
  ['They fixed 100 zero-days', 'The team keeps finding zero-days: 100 zero-days so far.'],
  ['Acme fixed 140 vulnerabilities', PAGE],
  ['Scanner ne 140 kamiyan theek kar di', PAGE],
  ['Scanner ne 140 kamiyan theek ki', PAGE],
  ['Scanner ne 100 zero-days dhoondhe aur fix kiye', PAGE],
  ['Acme eliminated 100 zero-days', 'Acme is reporting 100 zero-days.'],
  ['Acme released 25 models', 'Acme is testing 25 models.'],
  ['They patched 100 zero-days', 'They hope to fix 100 zero-days.'],
  ['They patched 100 zero-days', 'All 100 zero-days will be fixed.'],
], 'review');

each('the reverse, the page says fixed and the claim says reported', [
  ['Acme reported 100 zero-days', 'Acme is fixing 100 zero-days.'],
  ['Acme reported 100 zero-days', 'After a long week the staff fixed 100 zero-days.'],
], 'review');

each('an action nobody on the page names is not proven', [
  ['Acme fixed 100 zero-days', 'Acme has a list of 100 zero-days.'],
  ['Acme fixed 100 zero-days', 'Zero-days: 100'],
  ['Acme tested 250 tools', '250 tools by Acme'],
], 'review');

each('the action belongs to the figure, not to another part of the sentence', [
  ['Acme fixed 100 zero-days', 'Acme fixed 12 servers and reported 100 zero-days.'],
  ['Acme fixed 100 zero-days', 'Acme fixed 12 servers, and 100 zero-days remain.'],
], 'review');
each('one action over a list, and two joined actions, still back the claim', [
  ['Acme fixed 400 flaws', 'Acme fixed 12 bugs and 400 flaws.'],
  ['Acme found 100 bugs', 'Acme found and fixed 100 bugs.'],
  ['Acme fixed 100 bugs', 'Acme found and fixed 100 bugs.'],
  ['Acme fixed 100 bugs', 'The update fixes 100 bugs.'],
], 'quoted');

test('the same number twice on one page: only the passage that counts the same thing is the proof', () => {
  const page = 'Acme gave the tool to 100 engineers. The engineers found 100 zero-days in a week.';
  const right = proof('Acme ke tool ne 100 zero-days dhoondhe', page);
  assert.equal(right.status, 'quoted', JSON.stringify(right));
  assert.match(right.quote, /found 100 zero-days/);
  const people = proof('Acme gave the tool to 100 engineers', page);
  assert.match(people.quote, /to 100 engineers/);
  assert.equal(statusOf('Acme gave the tool to 100 students', page), 'review', 'nobody counts students');
  assert.equal(statusOf('Acme found 100 critical flaws', 'Acme found flaws on 100 critical servers.'), 'review', 'a shared adjective is not the same thing');
});

each('a percent is not a count, and a count is not a percent', [
  ['Acme has 100 customers', 'Acme got a 100% score.'],
  ['Sau customers Acme ke saath hain', 'Acme got a 100% score.'],
  ['Acme ke 100% customers khush hain', 'Acme has 100 customers.'],
  ['Acme ke 48 customers hain', 'Acme was open for 48 hours.'],
], 'review');

each('true claims in Hinglish or in other words stay quoted', [
  ['140 nayi kamiyan mili', PAGE],
  ['Scanner ko 140 nayi kamiyan mili', PAGE],
  ['100 se zyada zero-days mile', PAGE],
  ['100 se zyada zero-days report kiye gaye', PAGE],
  ['Scanner ne 140 bugs pakde', PAGE],
  ['Scanner found 140 new flaws', PAGE, 'en'],
  ['Scanner ko 48 ghante ke liye share kiya gaya', PAGE],
  ['Naye test mein 63.5% score aaya', PAGE],
  ['94% log khush hain', '94% of people are happy.'],
  ['Pro plan 499 rupaye ka hai', 'The Pro plan costs ₹499.'],
  ['10 lakh log Acme use karte hain', 'Acme has 1 million users.'],
  ['iPhone 18 ka launch date aa gaya', 'The new iPhone 18 is here.'],
], 'quoted');

each('a "not" on one side only is not proven, also when few words are shared', [
  ['Acme fixed 100 zero-days', 'They have not fixed 100 zero-days yet.'],
  ['100 kamiyan theek nahi ki', 'They fixed 100 flaws.'],
  ['Company ne 250 log nikale', 'Nobody was fired: 250 people were not asked to leave.'],
], 'review');

each('a flaw that is dealt with in any Hindi words is more than a flaw that is reported', [
  ['Scanner ne 100 zero-days band kar diye', PAGE],
  ['100 zero-days solve kar diye', PAGE],
  ['100 zero-days hata diye gaye', PAGE],
  ['140 kamiyon ko sudhar diya', PAGE],
  ['100 zero-days khatam', PAGE],
  ['100 zero-days ka fix aa gaya', PAGE],
], 'review');
each('"nobody knew of it" is "previously unknown", no "not" of the finding', [
  ['140 kamiyan jo pehle kisi ne nahi dekhi', PAGE],
  ['140 aisi vulnerabilities mili jo kisi ko pata nahi thi', PAGE],
  ['100 zero-days mil gaye', PAGE],
  ['100 zero-days saamne aaye', PAGE],
], 'quoted');

test('an English claim shares an ordinary word with its passage, not only a name', () => {
  assert.equal(statusOf('Scanner is 63.5% cheaper', PAGE, 'en'), 'review');
  assert.equal(statusOf('Scanner reaches a 63.5% score', PAGE, 'en'), 'quoted');
});

test('a number only in a heading or a table cell backs what the heading says, never an action it does not name', () => {
  const page = '100 zero-days\nA short report by Acme.\nPro plan\n₹1,499\nTeam plan\n₹4,999';
  assert.equal(statusOf('100 zero-days found', page), 'quoted');
  assert.equal(statusOf('Acme fixed 100 zero-days', page), 'review');
  assert.equal(statusOf('Pro plan ₹1,499 ka hai', page), 'quoted', 'a cell is read with the line above it');
});

test('a measured figure of something else on the page is not proven', () => {
  const page = 'Around 40% of the users are women. The revenue rose 12% this year.';
  assert.equal(statusOf('Revenue 40% badha', page), 'review');
  assert.equal(statusOf('Revenue 12% badha', page), 'quoted');
});

test('a sentence longer than the shown quote is read whole', () => {
  const lead = `Acme and ${'its many partners, '.repeat(25)}`;
  assert.equal(statusOf('Acme fixed 100 zero-days', `${lead}are now reporting 100 zero-days.`), 'review');
  assert.equal(statusOf('Acme fixed 100 zero-days', `${lead}have fixed 100 zero-days.`), 'quoted');
});

test('QC warns with the reason, so he sees it before he approves', () => {
  const check = (id, group, label, status, detail) => ({ id, group, label, status, detail });
  const q = proofChecks(pkgOf('They fixed more than 100 zero-days', 'en'), [{ id: 'ev1', excerpt: PAGE }], check).find((c) => c.id === 'claims.quoted');
  assert.equal(q.status, 'warn');
  assert.match(q.detail, /100 is in s1 but its sentence says something different/);
});

test('a page that repeats one number thousands of times is checked fast', () => {
  const started = performance.now();
  assert.equal(statusOf('Acme fixed 100 zero-days', 'Table row with 100 servers. '.repeat(6000)), 'review');
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
});
