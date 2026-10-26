// "AI muqabla" on a comment's reply (Community → "AI muqabla…" beside "Draft reply"): the normal reply prompt to Gemini
// and OpenRouter, both drafts blind, and his pick goes into that comment's draft_reply exactly as "Draft reply" does.
// Nothing is ever posted or sent by itself. fetch is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { draftReply, importComments } from '../src/community/comments.js';
import { pickCompare, runCompareJob, startCompare, comparePlanFor } from '../src/jobs/compare-job.js';
import { runView, scoreboard } from '../src/ai/compare-store.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const COMMENT = 'Kya yeh PHP 8.1 wali site pe bhi lagta hai?';
const REPLY_A = { reply: 'Haan, 8.1 bhi purana hai: hosting wale se update karwa lo.', needsHumanFacts: false };
const REPLY_B = { reply: 'Accha sawaal! 8.1 ke liye [check] dekh kar bataunga.', needsHumanFacts: true };
const keep = (list) => list;
const reply = (model, data, fenced = false) => () => json(200, {
  model, choices: [{ message: { content: fenced ? `\`\`\`json\n${JSON.stringify(data)}\n\`\`\`` : JSON.stringify(data) } }], usage: { prompt_tokens: 20, completion_tokens: 20 },
});
const web = () => routedFetch([
  ['generativelanguage.googleapis.com', reply('gemini-3.8-flash', REPLY_A)],
  ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free', REPLY_B, true)],
]);

function setup(patch = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false }, ...patch });
  const secrets = fakeSecrets(['gemini_api_key', 'openrouter_api_key']);
  importComments(db, { platform: 'youtube', text: `ravi: ${COMMENT}` });
  const comment = db.get('SELECT * FROM comments');
  return { db, settings, secrets, comment };
}
const commentRow = (db, id) => db.get('SELECT * FROM comments WHERE id = ?', id);

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('a comment compare: the viewer\'s comment (wrapped as untrusted) to both AIs, private, both drafts blind', async (t) => {
  const { db, settings, secrets, comment } = setup();
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { runId, plan } = startCompare({ db, secrets, settings, task: 'comments', target: comment.id });
  assert.equal(plan.calls, 2);
  assert.equal(plan.privacyClass, 'private');
  assert.match(plan.notice, /OpenRouter.*third-party/);
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  assert.equal(fetch.requests.length, 2);
  for (const r of fetch.requests) {
    const user = r.body.messages.find((m) => m.role === 'user').content;
    assert.match(user, /<untrusted_comment [^>]*>\n.*PHP 8\.1/s);
  }
  const v = runView(db, runId);
  assert.equal(v.status, 'ready');
  assert.deepEqual(v.entries.map((e) => [e.label, e.outcome, e.jsonStatus]), [['A', 'ok', 'clean'], ['B', 'ok', 'repaired']]);
  assert.equal(v.entries[0].preview.reply, REPLY_A.reply);
  assert.equal(v.entries[1].preview.reply, REPLY_B.reply);
  assert.equal(v.subject.text, COMMENT, 'the window shows which comment');
  assert.equal(JSON.stringify(v).includes('openrouter'), false, 'blind until his pick');
  assert.equal(commentRow(db, comment.id).draft_reply, null, 'nothing in the draft until he picks');
});

test('the compare sends exactly the prompt "Draft reply" sends', async (t) => {
  const { db, settings, secrets, comment } = setup({ ai: { provider: 'gemini', cacheResponses: false } });
  const normal = routedFetch([['generativelanguage.googleapis.com', reply('gemini-3.8-flash', REPLY_A)]]);
  t.mock.method(globalThis, 'fetch', normal);
  await draftReply({ db, secrets, settings, commentId: comment.id });
  t.mock.restoreAll();
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { runId } = startCompare({ db, secrets, settings, task: 'comments', target: comment.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const gemini = fetch.requests.find((r) => r.host === 'generativelanguage.googleapis.com');
  assert.deepEqual(gemini.body.messages, normal.requests[0].body.messages);
});

test('his pick goes into the comment\'s reply draft (as "Draft reply" does); nothing is approved, queued or sent', async (t) => {
  const { db, settings, secrets, comment } = setup();
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { runId } = startCompare({ db, secrets, settings, task: 'comments', target: comment.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const calls = fetch.requests.length;
  const out = pickCompare({ db, settings, runId, label: 'B' });
  const row = commentRow(db, comment.id);
  assert.equal(row.draft_reply, REPLY_B.reply);
  assert.equal(row.status, 'drafted');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'community.send_reply'").n, 0);
  assert.equal(fetch.requests.length, calls, 'no request of any kind after his pick');
  assert.equal(out.view.status, 'decided');
  assert.equal(out.view.entries[1].provider, 'openrouter');
});

test('"koi achha nahi" leaves the comment as it was', async (t) => {
  const { db, settings, secrets, comment } = setup();
  t.mock.method(globalThis, 'fetch', web());
  db.run("UPDATE comments SET draft_reply = 'meri apni line', status = 'drafted' WHERE id = ?", comment.id);
  const { runId } = startCompare({ db, secrets, settings, task: 'comments', target: comment.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  pickCompare({ db, settings, runId, label: 'none' });
  assert.equal(commentRow(db, comment.id).draft_reply, 'meri apni line');
});

test('refused before a run: no comment, an unknown one, a flagged one, one sending, one already sent', () => {
  const { db, settings, secrets, comment } = setup();
  const start = (target) => () => startCompare({ db, secrets, settings, task: 'comments', target });
  assert.throws(start(null), (err) => err.status === 422);
  assert.throws(start('cmt_nope'), (err) => err.status === 404);
  importComments(db, { platform: 'youtube', text: 'check my channel www.spam.example' });
  const spam = db.get("SELECT id FROM comments WHERE category = 'spam'");
  assert.throws(start(spam.id), (err) => err.status === 409);
  db.run("UPDATE comments SET status = 'sending', draft_reply = 'ja raha hai' WHERE id = ?", comment.id);
  assert.throws(start(comment.id), (err) => err.status === 409);
  db.run("UPDATE comments SET status = 'sent', draft_reply = 'ja chuka' WHERE id = ?", comment.id);
  assert.throws(start(comment.id), (err) => err.status === 409);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ai_compare_runs').n, 0);
});

test('a reply that went out meanwhile is never overwritten by a late pick', async (t) => {
  const { db, settings, secrets, comment } = setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'comments', target: comment.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  db.run("UPDATE comments SET status = 'sent', draft_reply = 'ja chuka' WHERE id = ?", comment.id);
  assert.throws(() => pickCompare({ db, settings, runId, label: 'A' }), (err) => err.status === 409);
  assert.equal(commentRow(db, comment.id).draft_reply, 'ja chuka');
});

test('a draft that needs his facts says so next to it (the reply\'s own needsHumanFacts)', async (t) => {
  const { db, settings, secrets, comment } = setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'comments', target: comment.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const [a, b] = runView(db, runId).entries;
  assert.equal(a.findings, 0);
  assert.equal(b.findings, 1);
  assert.match(b.checks[0], /\[check\]/);
});

test('the plan for a comment: 2 calls, $0, the scoreboard row "Comment replies" after a decided compare', async (t) => {
  const { db, settings, secrets, comment } = setup();
  const plan = comparePlanFor({ db, secrets, settings, task: 'comments', target: comment.id });
  assert.equal(plan.canRun, true);
  assert.equal(plan.usd, 0);
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'comments', target: comment.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  pickCompare({ db, settings, runId, label: 'B' });
  const row = scoreboard(db).tasks.find((x) => x.task === 'comments');
  assert.equal(row.label, 'Comment replies');
  assert.equal(row.providers.find((p) => p.provider === 'openrouter').wins, 1);
});
