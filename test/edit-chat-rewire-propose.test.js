// R5 P4: with settings.aiEdit.proposals ON, a request the rules cannot understand becomes a PROPOSAL (the P3b job): the chat answers in
// plain English that suggestions are being prepared and where they appear, and changes nothing. Baked reels and the billed route are
// refused with the P3 reasons. His request still reaches the learning ledger as chat feedback. Fresh database, fake AI.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-chat-rewire-propose.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { billedWithSuggestions, settingsFor } from './helpers.js';
import { sameProject } from '../src/content/edit-project.js';
import { acceptProposal, proposalView } from '../src/content/edit-propose/accept.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { syncLedger, feedbackFor } from '../src/learning/ledger.js';
import { claimNext, complete } from '../src/jobs/queue.js';
import { createRouter } from '../src/web/http.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { GOOD, answer, callRoute, jobFixture, mockAi, runArgs } from './edit-propose-job-helpers.js';
import { draftOf, say, storyboardVideo, tally } from './edit-chat-rewire-helpers.js';

const WHERE = 'Suggestions will appear in the editor under Changes.';
const jobsOf = (db) => db.all("SELECT * FROM jobs WHERE type = 'content.edit_propose' ORDER BY created_at, rowid");

const NO_TAKES = '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945'; // sha256 of []

test('a request the rules cannot read: a proposal job with his request, the plain reply, and NOTHING changes (no version, render, draft revision or AI call)', async () => {
  const f = storyboardVideo();
  const before = { draft: draftOf(f), tally: tally(f.db, f.contentId) };
  const r = await say(f, 'make it feel more exciting');
  assert.deepEqual([r.by, r.changed, r.errors], ['ai', [], []]);
  assert.equal(r.reply, `Preparing suggestions. ${WHERE} Nothing changes until you tick the ones you want.`);
  assert.deepEqual([r.proposal.status, r.proposal.alreadyRunning], ['queued', false]);
  const jobs = jobsOf(f.db);
  assert.equal(jobs.length, 1);
  const draft = draftOf(f);
  assert.deepEqual(JSON.parse(jobs[0].payload_json), { contentId: f.contentId, request: 'make it feel more exciting', attempt: 1, about: { baseVersionId: draft.baseVersionId, draftRev: draft.rev, reader: 'google', files: [], takes: NO_TAKES, told: false } });
  assert.equal(r.proposal.jobId, jobs[0].id);
  assert.deepEqual([draft.rev, draft.history.length], [before.draft.rev, 0]);
  assert.ok(sameProject(draft.project, before.draft.project));
  assert.deepEqual({ ...tally(f.db, f.contentId), proposeJobs: 0 }, { ...before.tally, proposeJobs: 0 });
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0);
});

test('the same request twice does not queue a second job: the running one is handed back and said so, and the request is kept as a decision once', async () => {
  const f = storyboardVideo();
  const first = await say(f, 'make it feel more exciting');
  const second = await say(f, 'make it feel more exciting');
  assert.equal(jobsOf(f.db).length, 1);
  assert.deepEqual([second.proposal.jobId, second.proposal.alreadyRunning], [first.proposal.jobId, true]);
  assert.equal(second.reply, `Suggestions are already being prepared. ${WHERE}`);
  assert.deepEqual(f.db.all("SELECT detail_json FROM edit_decisions WHERE kind = 'chat'").map((r) => JSON.parse(r.detail_json)), [{ text: 'make it feel more exciting', by: 'ai', ops: [], changed: 0, errors: 0, proposed: true }]);
});

test('markup in a request that becomes a proposal never comes back in the reply (the request itself is stored as text for the editor to escape)', async () => {
  const f = storyboardVideo();
  const request = '<img src=x onerror=alert(1)> make it feel more exciting';
  const r = await say(f, request);
  assert.doesNotMatch(r.reply, /[<>]|onerror|alert/);
  assert.equal(JSON.parse(jobsOf(f.db)[0].payload_json).request, request);
});

test('a request that is too short or too long is asked again before anything else, as before', async () => {
  const f = storyboardVideo();
  await assert.rejects(say(f, 'x'), /3–400 letters/);
  await assert.rejects(say(f, 'a'.repeat(401)), /3–400 letters/);
  assert.equal(jobsOf(f.db).length, 0);
});

test('baked reels (import, reels.render, or a render marked imported) are refused with the P3 plain reason, for rules and AI requests alike', async () => {
  const BAKED = 'Made in Stage/3D: change it there and import again';
  for (const createdBy of ['import', 'reels.render']) {
    const f = storyboardVideo({ createdBy });
    for (const text of ['point 2 full screen', 'make it feel more exciting']) await assert.rejects(say(f, text), (e) => e.code === 'suggest_refused' && e.status === 409 && e.message === BAKED, `${createdBy}: ${text}`);
    assert.deepEqual([f.db.get('SELECT COUNT(*) AS n FROM edit_drafts').n, jobsOf(f.db).length], [0, 0]);
  }
  const marked = storyboardVideo({ createdBy: 'owner' });
  marked.db.run("INSERT INTO renders (id, content_id, version_id, status, timings_json, created_at) VALUES ('rnd_i', ?, ?, 'succeeded', '{\"imported\":true}', '2026-11-01T00:00:00Z')", marked.contentId, marked.version.id);
  await assert.rejects(say(marked, 'point 2 full screen'), (e) => e.message === BAKED);
});

test('the billed route (aiEdit.ai "main") refuses only what would ask the AI: a request the rules read still goes into the draft, a proposal is refused with the P3 reason', async () => {
  const PAID = 'Suggestions use only free AI. Switch AI Edit to Free in Settings.';
  const video = storyboardVideo();
  const paid = { ...video, settings: billedWithSuggestions(video.settings) }; // the settings no longer save this pair; the refusal still stands behind them
  const rules = await say(paid, 'point 2 full screen');
  assert.deepEqual([rules.by, rules.changed], ['rules', [2]]);
  assert.equal(draftOf(paid).history[0].by, 'rules');
  const rev = draftOf(paid).rev;
  await assert.rejects(say(paid, 'make it feel more exciting'), (e) => e.code === 'suggest_refused' && e.status === 409 && e.message === PAID);
  assert.deepEqual([jobsOf(paid.db).length, draftOf(paid).rev, tally(paid.db, paid.contentId).versions], [0, rev, 1]);
});

test('the chat route still queues the same content.edit_chat job for the same request, switch on or off; his request still reaches the ledger as chat feedback', async () => {
  const rows = [];
  for (const proposals of [false, true]) {
    const f = storyboardVideo({ proposals });
    const router = createRouter();
    registerStoryboard(router, { db: f.db, secrets: { has: () => false }, getSettings: () => settingsFor(f.db) });
    const posted = await callRoute(router, 'POST', `/api/content/${f.contentId}/chat`, { text: 'point 2 full screen karo' });
    assert.equal(posted.status, 202);
    const job = f.db.get("SELECT type, payload_json, idempotency_key FROM jobs WHERE type = 'content.edit_chat'");
    const payload = JSON.parse(job.payload_json);
    rows.push({ type: job.type, payload: { ...payload, contentId: payload.contentId === f.contentId ? 'same' : 'other', asked: { ...payload.asked, versionId: payload.asked.versionId === f.db.get('SELECT current_version_id AS id FROM content_items WHERE id = ?', f.contentId).id ? 'the one he saw' : 'other' } }, key: job.idempotency_key.replace(f.contentId, '<id>') });
    assert.ok(syncLedger(f.db) >= 1);
    assert.deepEqual(feedbackFor(f.db, f.contentId).filter((x) => x.source === 'chat').map((x) => x.text), ['point 2 full screen karo']);
  }
  assert.deepEqual(rows[1], rows[0], 'the same job row, whatever the switch says');
  assert.deepEqual(rows[0], { type: 'content.edit_chat', payload: { contentId: 'same', asked: { versionId: 'the one he saw', reader: 'google', files: [], takes: NO_TAKES, draftRev: 0 }, text: 'point 2 full screen karo' }, key: 'chat:<id>' });
});

test('end to end with a fake free AI: chat asks, the job runs, he ticks one item, it lands as ONE step by the AI; still 0 versions and 0 render jobs', async () => {
  const f = jobFixture();
  const r = await say(f, 'cut the slips in point 2 and fix caption spelling');
  assert.equal(r.proposal.status, 'queued');
  const job = claimNext(f.db, 'test-worker', 60_000);
  const ai = mockAi(answer(GOOD.cut, GOOD.pace));
  complete(f.db, job.id, await proposeEdits(runArgs(f, ai, { jobId: job.id, ...job.payload })));
  assert.equal(proposalView(f.db, f.contentId).state, 'ready');
  const base = draftOf(f);
  acceptProposal({ db: f.db, settings: settingsFor(f.db), contentId: f.contentId, proposalId: job.id, pick: [0] });
  const draft = draftOf(f);
  assert.deepEqual([draft.history.length, draft.history[0].by, draft.history[0].commandKinds], [1, 'ai', ['words.cut']]);
  assert.equal(draft.rev, base.rev + 1);
  assert.equal(tally(f.db, f.contentId).versions, 1);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type IN ('content.render', 'content.preview', 'takes.join')").n, 0);
});
