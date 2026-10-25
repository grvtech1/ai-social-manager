// "AI muqabla" on one idea draft (Ideas → Idea inbox): the same evidence to 2–3 free AIs, each draft checked the way the
// inbox checks drafts (quotes against stored evidence and the live page), and his pick lands in the inbox as a draft.
// fetch and the page fetcher are fakes: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { comparePlanFor, pickCompare, runCompareJob, startCompare } from '../src/jobs/compare-job.js';
import { runView } from '../src/ai/compare-store.js';
import { listDrafts } from '../src/research/idea-refill.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const ALL = ['gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key'];
const keep = (list) => list;
const EXCERPT = 'Google says the new Gemini app can now summarise a long PDF in under a minute for free users in India starting this week.';

function seed(db, { question = false } = {}) {
  const id = newId('ev');
  db.run("INSERT INTO evidence (id, url, publisher, title, summary, excerpt, retrieved_at, status, trust_tier, claims_json) VALUES (?, 'https://blog.google/a', 'Google', 'Gemini PDF summaries', 'summary', ?, ?, 'active', 'primary', '[]')", id, EXCERPT, nowIso());
  if (question) db.run("INSERT INTO comments (id, platform, remote_comment_id, text, category, fetched_at, source) VALUES (?, 'youtube', 'r1', 'PDF ka summary kaise banta hai?', 'question', ?, 'api')", newId('cm'), nowIso());
  return id;
}

function idea(evidenceId, title, quote = EXCERPT.slice(0, 90)) {
  return {
    title, series: 'ai-in-30', pillar: 'tutorial', audience: 'students in India', problem: 'Long PDFs take too long to read',
    question: 'Can Gemini summarise a PDF for free?', takeaway: 'Upload the PDF and ask for 5 points', durationSeconds: 30,
    viewerAction: 'save', demoRequired: false, demoInstructions: [], cover: 'PDF in 1 minute',
    hooks: [{ text: 'PDF padhne mein ghante?', angle: 'question', rationale: 'common pain' }, { text: 'Ek minute mein PDF summary', angle: 'outcome', rationale: 'result' }, { text: 'Poori PDF mat padho', angle: 'mistake', rationale: 'contrast' }],
    recommendedHook: 0,
    scenes: [
      { role: 'context', narration: 'Lambi PDF padhna boring lagta hai, hai na?', visual: { type: 'title', headline: 'Lambi PDF?' }, claims: [] },
      { role: 'explanation', narration: 'Google kehta hai Gemini app ab PDF ka summary deta hai.', visual: { type: 'bullets', heading: 'Kaise', items: ['PDF upload karo', '5 points maango'] }, claims: ['c1'] },
      { role: 'takeaway', narration: 'Agli baar PDF upload karke 5 points maango.', visual: { type: 'title', headline: '5 points maango' }, claims: [] },
    ],
    claims: [{ id: 'c1', text: 'Gemini app summarises PDFs for free users in India', type: 'confirmed_fact', evidenceId, supportingQuote: quote }],
    cta: { text: 'Save karo', action: 'save' }, tags: ['gemini', 'pdf'], hashtags: ['#AI'],
  };
}

const reply = (model, body) => () => json(200, { model, choices: [{ message: { content: JSON.stringify(body) } }], usage: { prompt_tokens: 9, completion_tokens: 9 } });
const livePage = async () => ({ ok: true, title: 'Gemini PDF summaries', description: '', excerpt: EXCERPT });

test.beforeEach(() => resetAllCircuits());

test('one idea draft from each AI, checked like the inbox checks drafts; the picked draft lands in the Idea inbox', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const ev = seed(db);
  const fetch = routedFetch([
    ['generativelanguage.googleapis.com', reply('gemini-3.8-flash', { ideas: [idea(ev, 'Gemini se PDF summary')] })],
    ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free', { ideas: [idea(ev, 'PDF ko 1 minute mein samjho', 'this quote is not in the evidence at all, made up here')] })],
    ['agentrouter.org', reply('gpt-6.1-sol', { ideas: [idea(ev, 'Free AI se PDF notes')] })],
  ]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(ALL);
  const plan = comparePlanFor({ db, secrets, settings, task: 'ideas' });
  assert.equal(plan.privacyClass, 'public');
  assert.equal(plan.calls, 3);
  const { runId } = startCompare({ db, secrets, settings, task: 'ideas' });
  await runCompareJob({ db, secrets, settings, runId, order: keep, fetcher: livePage });
  const prompts = new Set(fetch.requests.map((r) => r.body.messages.at(-1).content));
  assert.equal(prompts.size, 1);
  assert.match([...prompts][0], /Draft 1 new idea\./);
  const v = runView(db, runId);
  assert.deepEqual(v.entries.map((e) => e.outcome), ['ok', 'ok', 'ok']);
  assert.equal(v.entries[0].findings, 0, 'quote found on the stored text and the live page');
  assert.ok(v.entries[1].findings >= 1, 'a made-up quote is a finding');
  assert.ok(v.entries[1].checks.some((c) => /quote/.test(c)));
  assert.equal(v.entries[0].preview.title, 'Gemini se PDF summary');
  assert.equal(listDrafts(db).length, 0, 'nothing in the inbox before his pick');

  const out = pickCompare({ db, settings, runId, label: 'A' });
  const drafts = listDrafts(db);
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].id, out.draftId);
  assert.equal(drafts[0].idea.title, 'Gemini se PDF summary');
  assert.equal(drafts[0].status, 'pending');
  assert.equal(drafts[0].verification.model, 'gemini-3.8-flash');
  assert.equal(out.view.entries[0].provider, 'gemini');
});

test('an ideas prompt that quotes viewers\' questions is private: AgentRouter is left out of the plan and the run', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const ev = seed(db, { question: true });
  const fetch = routedFetch([
    ['generativelanguage.googleapis.com', reply('gemini-3.8-flash', { ideas: [idea(ev, 'A')] })],
    ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free', { ideas: [idea(ev, 'B')] })],
    ['agentrouter.org', reply('gpt-6.1-sol', { ideas: [idea(ev, 'C')] })],
  ]);
  t.mock.method(globalThis, 'fetch', fetch);
  const secrets = fakeSecrets(ALL);
  const plan = comparePlanFor({ db, secrets, settings, task: 'ideas' });
  assert.equal(plan.privacyClass, 'private');
  assert.equal(plan.providers.find((p) => p.id === 'agentrouter').whyCode, 'private');
  const { runId } = startCompare({ db, secrets, settings, task: 'ideas' });
  await runCompareJob({ db, secrets, settings, runId, order: keep, fetcher: livePage });
  assert.equal(fetch.requests.some((r) => r.host === 'agentrouter.org'), false);
  assert.equal(runView(db, runId).entries.length, 2);
});

test('no stored evidence: the ideas compare is refused with what to do', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  assert.throws(() => startCompare({ db, secrets: fakeSecrets(ALL), settings, task: 'ideas' }), (err) => err.status === 409 && /Research/.test(err.message));
});
