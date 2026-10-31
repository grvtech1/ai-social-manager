// The "AI muqabla" window and scoreboard (public/js/views/ai-compare.js): only the HTML they draw is checked, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// UI helpers only read the CSRF meta tag at import.
const oldDocument = globalThis.document;
globalThis.document = { querySelector: () => null };
const { planHtml, resultCardHtml, runHtml, scoreboardHtml } = await import('../public/js/views/ai-compare.js');
if (oldDocument === undefined) delete globalThis.document;
else globalThis.document = oldDocument;

const preview = { title: 'PHP ke do chhed', hook: 'Aapki site khatre mein?', hooks: ['Aapki site khatre mein?', 'Do chhed, ek update', 'PHP wale suno'], lines: ['Line one.', 'Line two.'], cover: 'PHP alert' };
const blind = {
  id: 'cmp_1', task: 'script', status: 'ready', verdict: null, pickedLabel: null, skipped: [],
  entries: [
    { label: 'A', outcome: 'ok', jsonStatus: 'clean', ms: 12_300, findings: 2, factProblems: 1, checks: ['x → y', 'p → q'], preview, error: null },
    { label: 'B', outcome: 'failed', jsonStatus: null, ms: 150_000, findings: null, factProblems: null, checks: [], preview: null, error: 'busy (HTTP 503)' },
  ],
};

test('blind results: letters only, the facts next to each (JSON, time, checks, fact pack), a pick button per usable result', () => {
  const out = String(runHtml(blind));
  assert.match(out, /Names are hidden/);
  assert.match(out, /JSON: first parse OK/);
  assert.match(out, /Time: 12 s/);
  assert.match(out, /Checks: 2 findings/);
  assert.match(out, /outside fact pack: 1/);
  assert.match(out, /Fail: busy \(HTTP 503\)/);
  assert.match(out, /data-pick="A"/);
  assert.doesNotMatch(out, /data-pick="B"/, 'a failed result cannot be picked');
  assert.match(out, /data-pick="none"/);
  assert.match(out, /None of these/);
  assert.doesNotMatch(out, /Gemini|OpenRouter/);
});

test('his pick is a click only: the window has no place to type', () => {
  const out = String(runHtml(blind));
  assert.doesNotMatch(out, /<textarea|<input/);
  const src = readFileSync(new URL('../public/js/views/ai-compare.js', import.meta.url), 'utf8');
  assert.match(src, /\{ label: b\.dataset\.pick \}/, 'the pick request carries the label only');
});

test('after the pick: each result shows its AI and model, the pick is marked, no more pick buttons', () => {
  const decided = { ...blind, status: 'decided', verdict: 'picked', pickedLabel: 'A', entries: [
    { ...blind.entries[0], provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', providerLabel: 'OpenRouter' },
    { ...blind.entries[1], provider: 'gemini', model: 'gemini-3.8-flash', providerLabel: 'Gemini' },
  ] };
  const out = String(runHtml(decided));
  assert.match(out, /= OpenRouter · <code>nvidia\/nemotron-3-ultra-550b-a55b:free<\/code>/);
  assert.match(out, /= Gemini · <code>gemini-3\.8-flash<\/code>/);
  assert.match(out, /your pick/);
  assert.doesNotMatch(out, /data-pick=/);
  assert.match(out, /data-again/);
});

test('a busy result says so and is not a failure', () => {
  const out = String(resultCardHtml({ label: 'B', outcome: 'busy', ms: 1, checks: [] }));
  assert.match(out, /busy \/ unavailable/);
  assert.doesNotMatch(out, /Fail:/);
});

test('the plan: who takes part, "key nahi hai" for a missing key, the call count and $0; a refused plan says why', () => {
  const plan = {
    canRun: false, calls: 1, why: 'Muqable ke liye kam se kam 2 free AI chahiye — OpenRouter: key nahi hai', summary: '1 muqabla = 1 AI calls (Gemini 1), sab free: $0.',
    providers: [{ id: 'gemini', name: 'Gemini', model: 'gemini-3.8-flash', eligible: true }, { id: 'openrouter', name: 'OpenRouter', model: 'x:free', eligible: false, why: 'key nahi hai' }],
  };
  const out = String(planHtml(plan));
  assert.match(out, /key nahi hai/);
  assert.match(out, /\$0/);
  assert.match(out, /kam se kam 2/);
});

test('the scoreboard: the recommendation and a row per AI', () => {
  const board = { minForAdvice: 3, tasks: [{ task: 'script', label: 'Script', compares: 3, recommendation: 'Script ke liye abhi OpenRouter 2/3 jeeta.', providers: [
    { provider: 'openrouter', label: 'OpenRouter', wins: 2, losses: 0, none: 1, busy: 0, failures: 1, failRate: 0.25, avgMs: 26_667, avgFindings: 0.7, compares: 3, dailyCalls: 1, dailyFailures: 1 },
  ] }, { task: 'ideas', label: 'Ideas', compares: 0, recommendation: 'Ideas: abhi data kam hai (0/3 muqable).', providers: [] }] };
  const out = String(scoreboardHtml(board));
  assert.match(out, /Script ke liye abhi OpenRouter 2\/3 jeeta\./);
  assert.match(out, /abhi data kam hai/);
  assert.match(out, /25% \(1\/4\)/);
  assert.match(out, /27 s/);
});

test('a failed run offers a new compare', () => {
  const out = String(runHtml({ id: 'cmp_2', status: 'failed', error: 'Interrupted mid-run', entries: [] }));
  assert.match(out, /Comparison failed: Interrupted mid-run/);
  assert.match(out, /data-again/);
});

// Scene and comment compares (Studio → Script tab, Community).
const sceneRun = {
  id: 'cmp_3', task: 'scene', status: 'ready', verdict: null, pickedLabel: null, skipped: [],
  subject: { kind: 'scene', sceneNo: 2, before: 'PHP ne khud do chhed maane hain.', ask: 'Ek college ka example do' },
  entries: [
    { label: 'A', outcome: 'ok', jsonStatus: 'clean', ms: 4_200, findings: 1, factProblems: null, checks: ['delve → look at'], preview: { narration: 'Socho aapka college portal PHP pe hai.', visualType: 'bullets', visualText: 'Kya hua', bullets: ['Do chhed', 'Bina login'] }, error: null },
    { label: 'B', outcome: 'ok', jsonStatus: 'repaired', ms: 9_000, findings: 0, factProblems: null, checks: [], preview: { narration: 'PHP ke do chhed, ek update.', visualType: 'title', visualText: 'Do chhed', bullets: [] }, error: null },
  ],
};
const commentRun = {
  id: 'cmp_4', task: 'comments', status: 'ready', verdict: null, pickedLabel: null, skipped: [],
  subject: { kind: 'comment', text: 'Kya yeh PHP 8.1 pe bhi lagta hai?', author: 'ravi' },
  entries: [
    { label: 'A', outcome: 'ok', jsonStatus: 'clean', ms: 2_000, findings: 0, factProblems: null, checks: [], preview: { reply: 'Haan, 8.1 bhi purana hai.' }, error: null },
    { label: 'B', outcome: 'ok', jsonStatus: 'repaired', ms: 3_000, findings: 1, factProblems: null, checks: ['Reply mein [check] hai'], preview: { reply: 'Accha sawaal! [check]' }, error: null },
  ],
};

test('a scene compare: which scene and his instruction on top, each card the new lines and what is on screen, blind', () => {
  const out = String(runHtml(sceneRun));
  assert.match(out, /Scene 2/);
  assert.match(out, /Ek college ka example do/);
  assert.match(out, /PHP ne khud do chhed maane hain\./);
  assert.match(out, /Socho aapka college portal PHP pe hai\./);
  assert.match(out, /Do chhed<\/li>/);
  assert.match(out, /JSON: repaired/);
  assert.match(out, /data-pick="A"/);
  assert.match(out, /data-pick="none"/);
  assert.doesNotMatch(out, /Gemini|OpenRouter|Teeno hooks/);
  assert.doesNotMatch(out, /<textarea|<input/);
});

test('a comment compare: the comment on top, both reply drafts blind, a pick per draft', () => {
  const out = String(runHtml(commentRun));
  assert.match(out, /Kya yeh PHP 8\.1 pe bhi lagta hai\?/);
  assert.match(out, /Haan, 8\.1 bhi purana hai\./);
  assert.match(out, /Accha sawaal! \[check\]/);
  assert.match(out, /data-pick="B"/);
  assert.doesNotMatch(out, /Gemini|OpenRouter|Teeno hooks/);
  assert.doesNotMatch(out, /<textarea|<input/);
});

test('the plan shows its third-party line when there is one', () => {
  const plan = { canRun: true, calls: 2, why: null, summary: '1 muqabla = 2 AI calls (Gemini 1 · OpenRouter 1), sab free: $0.', notice: 'OpenRouter ke free models third-party service hain.', providers: [] };
  assert.match(String(planHtml(plan)), /OpenRouter ke free models third-party service hain\./);
  assert.doesNotMatch(String(planHtml({ ...plan, notice: null })), /third-party/);
});

test('Studio and Community: "AI muqabla…" sits beside "Rewrite with AI…" and "Draft reply"; one instruction box for both scene windows', () => {
  const studio = readFileSync(new URL('../public/js/views/studio.js', import.meta.url), 'utf8');
  assert.match(studio, /data-rewrite="\$\{s\.id\}" type="button">Rewrite with AI…<\/button><button class="btn sm ghost" data-compare-scene="\$\{s\.id\}" type="button"[^>]*>\$\{STUDIO\.sceneCompareBtn\}<\/button>/);
  assert.match(studio, /openAiCompare\(\{ task: 'scene'/);
  assert.match(studio, /sceneAskField\(\)/, 'the rewrite window uses the shared instruction box');
  const compare = readFileSync(new URL('../public/js/views/ai-compare.js', import.meta.url), 'utf8');
  assert.match(compare, /export function sceneAskField/);
  const community = readFileSync(new URL('../public/js/views/community.js', import.meta.url), 'utf8');
  // Right after "Draft reply" (hidden once the reply went out: a pick could not change it any more).
  assert.match(community, /data-gen="\$\{c\.id\}">Draft reply<\/button>\$\{\['sending', 'sent'\]\.includes\(c\.status\) \? '' : html`<button class="btn sm" data-compare="\$\{c\.id\}"[^>]*>AI compare…<\/button>/);
  assert.match(community, /openAiCompare\(\{ task: 'comments'/);
});
