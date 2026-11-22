// news-radar: a news script may state only fact-pack facts (confirmed by two independent sources), never a number the
// sources disagree on, and must follow his script rules: his own situation + problem in line 1, the payoff within
// ~5 s, a visible chapter thread, lines ending on a verb, varied line length, "aap", none of the set formulas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildFactPack } from '../src/research/fact-pack.js';
import { checkScriptFacts, compactPack, factPackPrompt } from '../src/scripting/fact-script.js';
import { scriptRules } from '../src/qc/script-rules.js';
import { ALL_EVIDENCE, PHP2SHELL_TOPIC, recordedFetch } from './php2shell-fixture.js';

const SCRIPT = JSON.parse(readFileSync(new URL('./fixtures/php2shell-script.json', import.meta.url), 'utf8'));
const pkgOf = (data) => ({ language: 'hinglish', hooks: data.hooks, scenes: data.scenes, claims: data.claims, cover: data.cover });
const withScene = (data, id, patch) => ({ ...data, scenes: data.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)) });

let packPromise;
const php2shellPack = () => (packPromise ??= buildFactPack(PHP2SHELL_TOPIC, ALL_EVIDENCE, { fetchPage: recordedFetch() }));

test('the PHP2Shell script states only confirmed facts, and every fact has its source card (name + date)', async () => {
  const pack = await php2shellPack();
  const res = checkScriptFacts(pkgOf(SCRIPT), pack);
  assert.deepEqual(res.problems, []);
  assert.equal(res.ok, true);
  assert.equal(res.cards.length, 4);
  for (const c of res.cards) {
    assert.ok(c.factId && c.source && c.date, JSON.stringify(c));
    assert.match(c.label, /^.+ · \d{1,2} [A-Z][a-z]{2} 2026$/);
  }
  assert.deepEqual(res.cards.map((c) => c.sceneId), ['s1', 's2', 's2', 's3']);
});

test('a disputed number in the script is refused, with the wording to say instead', async () => {
  const pack = await php2shellPack();
  for (const line of ['Iska CVSS score 9.2 hai.', 'Lagbhag 70 percent websites PHP pe chalti hain.', 'Ye chhed 70% websites mein hai.']) {
    const res = checkScriptFacts(pkgOf(withScene(SCRIPT, 's2', { narration: line })), pack);
    assert.equal(res.ok, false, line);
    assert.match(res.problems.map((p) => p.text).join(' | '), /disagree|disputed/i, line);
    assert.match(res.problems.map((p) => p.text).join(' | '), /critical|most|zyaadatar/i, line);
  }
});

test('a number, identifier or date from no confirmed fact is refused', async () => {
  const pack = await php2shellPack();
  for (const [line, what] of [
    ['Censys ke mutabik 2.58 million servers pe PHP hai.', /2\.58/],
    ['Iska number CVE-2026-999999 hai.', /CVE-2026-999999/i],
    ['Patch 17 October ko aaya tha.', /17 October/i],
  ]) {
    const res = checkScriptFacts(pkgOf(withScene(SCRIPT, 's1', { narration: line })), pack);
    assert.equal(res.ok, false, line);
    assert.match(res.problems.map((p) => p.text).join(' | '), what);
  }
  const onScreen = checkScriptFacts(pkgOf(withScene(SCRIPT, 's2', { visual: { type: 'title', kicker: '2. Kitna bada', headline: '2.58 million servers' } })), pack);
  assert.equal(onScreen.ok, false, 'on-screen text is checked too');
});

test('a claim that is not a confirmed fact-pack quote is refused (paraphrase, one source only)', async () => {
  const pack = await php2shellPack();
  const single = pack.facts.find((f) => f.singleSource);
  const claims = [...SCRIPT.claims.slice(0, 3), { id: 'c4', text: single.quote, type: 'confirmed_fact', sourceIds: [] }, { id: 'c5', text: 'PHP2Shell hit 9 out of 10 websites worldwide.', type: 'confirmed_fact', sourceIds: [] }];
  const data = { ...withScene(SCRIPT, 's2', { claimIds: ['c2', 'c4', 'c5'] }), claims };
  const res = checkScriptFacts(pkgOf(data), pack);
  const text = res.problems.map((p) => p.text).join(' | ');
  assert.match(text, /c4.*one source/i);
  assert.match(text, /c5.*not a fact-pack quote/i);
  const advice = { ...withScene(SCRIPT, 's3', { claimIds: ['c3', 'c9'] }), claims: [...SCRIPT.claims, { id: 'c9', text: 'Update your PHP today.', type: 'advice', sourceIds: [] }] };
  assert.equal(checkScriptFacts(pkgOf(advice), pack).ok, true, 'advice needs no source');
});

test('his rules: the old delayed-payoff script is flagged independently of fact checks', () => {
  assert.deepEqual(scriptRules(pkgOf(SCRIPT)).map((f) => f.rule), ['payoff']);
});

test('his rules: line 1 must name the viewer\'s own situation and problem', () => {
  const noAap = scriptRules(pkgOf(withScene(SCRIPT, 'hook', { narration: 'PHP mein ek khatarnaak chhed mila hai. Kya karna hai, wo end mein bataunga.' })));
  assert.ok(noAap.some((f) => f.rule === 'first-line' && /viewer|aap/i.test(f.detail)));
  const noProblem = scriptRules(pkgOf(withScene(SCRIPT, 'hook', { narration: 'Aapki website PHP pe chalti hai. Kya karna hai, wo end mein bataunga.' })));
  assert.ok(noProblem.some((f) => f.rule === 'first-line' && /problem/i.test(f.detail)));
});

test('his rules: the payoff comes within ~5 seconds', () => {
  const late = scriptRules(pkgOf(withScene(SCRIPT, 'hook', { narration: 'Aapki website PHP pe chalti hai, aur aaj subah se duniya bhar ki sarkari websites band hain, toh usmein ek khatarnaak chhed hai. Kya karna hai, wo end mein bataunga.' })));
  assert.ok(late.some((f) => f.rule === 'payoff'));
});

test('his rules: a visible chapter thread on screen', () => {
  const data = { ...SCRIPT, scenes: SCRIPT.scenes.map((s) => (s.visual.type === 'title' ? { ...s, visual: { type: 'title', headline: s.visual.headline } } : s.visual.type === 'bullets' ? { ...s, visual: { ...s.visual, heading: 'Kya karo' } } : s)) };
  assert.ok(scriptRules(pkgOf(data)).some((f) => f.rule === 'chapters'));
});

test('his rules: lines end on a verb, lengths vary, and he says "aap"', () => {
  const noun = scriptRules(pkgOf(withScene(SCRIPT, 's2', { narration: 'Ek setting, aur ye jhanjhat khatam.' })));
  assert.ok(noun.some((f) => f.rule === 'verb-endings'));
  const flat = Array.from({ length: 9 }, () => 'Aapko ye kaam aaj hi karna hai bhai.').join(' ');
  assert.ok(scriptRules(pkgOf(withScene(SCRIPT, 's3', { narration: flat }))).some((f) => f.rule === 'rhythm'));
  const tum = scriptRules(pkgOf(withScene(SCRIPT, 's3', { narration: 'Toh tum kya karo? Tumhari website hai toh aaj hi PHP update karo.' })));
  assert.ok(tum.some((f) => f.rule === 'aap'));
});

test('his rules: none of the set formulas', () => {
  for (const line of ['Ye bug nahi hai, ye seedha hamla hai.', 'Ye sirf PHP ka chhed nahi hai.', 'Par twist ye hai ki AI ne dhoondha.', 'Isko hacker log zero-day ko kehte hain.']) {
    const found = scriptRules(pkgOf(withScene(SCRIPT, 's2', { narration: `${line} Matlab khatra bada hai.` })));
    assert.ok(found.some((f) => f.rule === 'formulas'), line);
  }
});

test('the prompt gives the writer only confirmed facts, with source + date, the wording for disputed numbers, and no failed links', async () => {
  const pack = await php2shellPack();
  const { rules, facts } = factPackPrompt(pack);
  assert.match(rules, /only these facts/i);
  assert.match(rules, /word for word/i);
  for (const f of pack.facts.filter((x) => x.usable)) assert.ok(facts.includes(f.quote), f.quote);
  for (const f of pack.facts.filter((x) => x.singleSource)) assert.ok(!facts.includes(f.quote), `single-source left out: ${f.quote}`);
  assert.match(facts, /PHP · 21 Oct 2026/);
  assert.match(facts, /CVSS score.*"critical"/);
  assert.match(facts, /zyaadatar/);
  const at = facts.indexOf('DO NOT USE');
  assert.ok(at > 0, 'the refused links are listed, so the writer never cites them');
  for (const d of pack.doNotUse) {
    assert.ok(facts.slice(at).includes(d.url), d.url);
    assert.ok(!facts.slice(0, at).includes(d.url), `a refused link backs no fact: ${d.url}`);
  }
});

test('the package keeps a compact fact pack: confirmed facts with their cards, counts, disagreements and refused links', async () => {
  const pack = await php2shellPack();
  const kept = compactPack(pack);
  assert.equal(kept.facts.length, pack.facts.filter((f) => f.usable).length);
  assert.ok(kept.facts.every((f) => f.card && f.source && f.date && f.quote));
  assert.equal(kept.singleSource, pack.facts.filter((f) => f.singleSource).length);
  assert.equal(kept.doNotUse.length, 4);
  assert.ok(kept.numberDisagreements.some((d) => d.context === 'CVSS score'));
  assert.ok(JSON.stringify(kept).length < 20_000, 'small enough to keep in every version');
});
