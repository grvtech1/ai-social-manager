// R5 P3b: the four HTTP routes, called the way the server calls them, on a fresh database. The queue is real; the AI is a fake.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-routes.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { billedWithSuggestions, settingsFor } from './helpers.js';
import { createRouter } from '../src/web/http.js';
import { registerEditorPropose } from '../src/web/api-editor-propose.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { sameProject } from '../src/content/edit-project.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { TAKE_ID } from './edit-propose-fixture.js';
import { claimNext, complete, getJob } from '../src/jobs/queue.js';
import { GOOD, answer, applyByHand, callRoute, counts, jobFixture, mockAi, noGeminiKey, runArgs, shown } from './edit-propose-job-helpers.js';

const PAID = 'Suggestions use only free AI. Switch AI Edit to Free in Settings.';
const REQUEST = 'cut the slips in point 2 and fix caption spelling';

function setup(options) {
  const f = jobFixture(options);
  const router = createRouter();
  registerEditorPropose(router, { db: f.db, secrets: f.secrets, getSettings: () => (options?.billed ? billedWithSuggestions(settingsFor(f.db)) : settingsFor(f.db)) });
  const base = `/api/content/${f.contentId}/editor`;
  // "Ask" says what the page shows (the draft, who reads his words, of which takes), as both pages do.
  const call = (method, suffix, body) => callRoute(router, method, `${base}${suffix}`, suffix === '/propose' && body && typeof body === 'object' ? { ...shown(f), ...body } : body);
  const jobs = () => f.db.all("SELECT * FROM jobs WHERE type = 'content.edit_propose' ORDER BY created_at, rowid");
  return { f, router, call, jobs };
}

/** What a press keeps, written out here; the mark of the heard words is checked by its shape alone. */
const pressOf = (f) => ({ baseVersionId: f.db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', f.contentId).v, draftRev: 0, reader: 'google', files: [{ id: TAKE_ID, rev: 0 }], told: true });
function kept(job) {
  const { about: { takes, ...about }, ...rest } = JSON.parse(job.payload_json);
  assert.match(takes, /^[0-9a-f]{64}$/);
  return { ...rest, about };
}

/** What the worker does with the queued propose job: run it with the fake AI and store its result. */
async function runQueued(f, ai) {
  const job = claimNext(f.db, 'test-worker', 60_000);
  const result = await proposeEdits(runArgs(f, ai, { jobId: job.id, request: job.payload.request, attempt: job.payload.attempt }));
  complete(f.db, job.id, result);
  return { job, result };
}

test('the four routes exist and nothing else', () => {
  const { router, f } = setup();
  const base = `/api/content/${f.contentId}/editor`;
  for (const [method, suffix] of [['POST', '/propose'], ['GET', '/proposal'], ['POST', '/proposal/accept'], ['POST', '/proposal/skip']]) assert.ok(router.match(method, base + suffix), `${method} ${suffix}`);
  for (const [method, suffix] of [['GET', '/propose'], ['POST', '/proposal'], ['GET', '/proposal/accept'], ['DELETE', '/proposal'], ['POST', '/proposal/apply'], ['POST', '/proposal/publish']]) assert.equal(router.match(method, base + suffix), null, `${method} ${suffix}`);
});

test('with the switch off every route answers 404 "not enabled" and writes nothing, even for a garbage body', async () => {
  const { f, call } = setup({ proposals: false });
  const before = { jobs: f.db.get('SELECT COUNT(*) AS n FROM jobs').n, audit: f.db.get('SELECT COUNT(*) AS n FROM audit_log').n, counts: counts(f.db, f.contentId) };
  for (const [method, suffix, body] of [['POST', '/propose', { request: REQUEST }], ['POST', '/propose', '{not json'], ['GET', '/proposal'], ['POST', '/proposal/accept', { proposalId: 'x', pick: [0] }], ['POST', '/proposal/accept', 'garbage'], ['POST', '/proposal/skip', { proposalId: 'x' }]]) {
    const out = await call(method, suffix, body);
    assert.equal(out.status, 404, `${method} ${suffix}`);
    assert.equal(out.error.code, 'suggest_not_enabled');
    assert.match(out.error.message, /not switched on/);
  }
  assert.deepEqual({ jobs: f.db.get('SELECT COUNT(*) AS n FROM jobs').n, audit: f.db.get('SELECT COUNT(*) AS n FROM audit_log').n, counts: counts(f.db, f.contentId) }, before);
});

test('asking queues ONE job with only what the client may send; the AI is not called and nothing else changes', async () => {
  const { f, call, jobs } = setup();
  const before = counts(f.db, f.contentId);
  const out = await call('POST', '/propose', { request: REQUEST });
  assert.equal(out.status, 202);
  assert.deepEqual(Object.keys(out.data).sort(), ['alreadyRunning', 'jobId', 'status']);
  assert.equal(out.data.status, 'queued');
  assert.equal(out.data.alreadyRunning, false);
  const [job] = jobs();
  assert.equal(job.id, out.data.jobId);
  assert.deepEqual(kept(job), { contentId: f.contentId, request: REQUEST, attempt: 1, about: pressOf(f) });
  assert.equal(job.max_attempts, 1);
  assert.equal(job.idempotency_key, `edit-propose:${f.contentId}`);
  assert.deepEqual({ ...counts(f.db, f.contentId), otherJobs: 0 }, { ...before, otherJobs: 0 });
});

test('the client cannot send the context: extra fields are refused, nothing is queued', async () => {
  const { call, jobs } = setup();
  for (const extra of [{ createdBy: 'owner' }, { aiMode: 'free' }, { imported: false }, { pointOrderFixed: false }, { takes: {} }, { cues: [] }, { contentId: 'cnt_other' }, { settings: {} }]) {
    const out = await call('POST', '/propose', { request: REQUEST, ...extra });
    assert.equal(out.status, 422, JSON.stringify(extra));
  }
  assert.equal(jobs().length, 0);
});

test('request and attempt are checked at the boundary: 3-400 letters, attempt 1-20; whitespace is squeezed', async () => {
  const { f, call, jobs } = setup();
  for (const body of [{ request: 'ab' }, { request: '   a ' }, { request: 'x'.repeat(401) }, {}, { request: 5 }, { request: null }, { request: ['cut it'] }, [], 'null', { request: REQUEST, attempt: 0 }, { request: REQUEST, attempt: 21 }, { request: REQUEST, attempt: 1.5 }, { request: REQUEST, attempt: '2' }]) {
    const out = await call('POST', '/propose', body);
    assert.ok(out.status === 422 || out.status === 400, JSON.stringify(body));
    assert.notEqual(out.status, 500);
  }
  assert.equal((await call('POST', '/propose', '{not json')).status, 400);
  assert.equal(jobs().length, 0);
  const ok = await call('POST', '/propose', { request: '  cut   the\n slips ', attempt: 4 });
  assert.equal(ok.status, 202);
  assert.deepEqual(kept(jobs()[0]), { contentId: f.contentId, request: 'cut the slips', attempt: 4, about: pressOf(f) });
});

test('the billed "main" route and baked reels are refused before a job is queued, with their plain sentences', async () => {
  const main = setup({ billed: true });
  const a = await main.call('POST', '/propose', { request: REQUEST });
  assert.equal(a.status, 409);
  assert.equal(a.error.message, PAID);
  assert.equal(main.jobs().length, 0);
  for (const createdBy of ['import', 'reels.render']) {
    const baked = setup({ createdBy });
    const b = await baked.call('POST', '/propose', { request: REQUEST });
    assert.equal(b.status, 409);
    assert.match(b.error.message, /Made in Stage\/3D: change it there and import again/);
    assert.equal(baked.jobs().length, 0);
  }
});

test('a second ask while one is queued or running gives back the same job and queues no second', async () => {
  const { f, call, jobs } = setup();
  const first = await call('POST', '/propose', { request: REQUEST });
  const second = await call('POST', '/propose', { request: 'make it shorter' });
  assert.equal(second.status, 202);
  assert.equal(second.data.jobId, first.data.jobId);
  assert.equal(second.data.alreadyRunning, true);
  claimNext(f.db, 'w', 60_000);
  assert.equal((await call('POST', '/propose', { request: REQUEST })).data.alreadyRunning, true, 'still true while it runs');
  assert.equal(jobs().length, 1);
  complete(f.db, first.data.jobId, { items: [] });
  const third = await call('POST', '/propose', { request: REQUEST });
  assert.notEqual(third.data.jobId, first.data.jobId);
  assert.equal(third.data.alreadyRunning, false);
  assert.equal(jobs().length, 2);
});

test('the 21st request in an hour for one video is refused with 429; older ones and other videos do not count', async () => {
  const { f, call, jobs } = setup();
  for (let i = 1; i <= 20; i += 1) {
    const out = await call('POST', '/propose', { request: `${REQUEST} ${i}` });
    assert.equal(out.status, 202, `request ${i}`);
    f.db.run("UPDATE jobs SET status = 'failed' WHERE id = ?", out.data.jobId); // a failed job counts too
  }
  const refused = await call('POST', '/propose', { request: REQUEST });
  assert.equal(refused.status, 429);
  assert.equal(refused.error.code, 'suggest_rate_limited');
  assert.match(refused.error.message, /20 times in the last hour/);
  assert.ok(refused.error.hint);
  assert.equal(jobs().length, 20);
  const old = new Date(Date.now() - 2 * 3600_000).toISOString();
  f.db.run("UPDATE jobs SET created_at = ? WHERE type = 'content.edit_propose'", old);
  assert.equal((await call('POST', '/propose', { request: REQUEST })).status, 202, 'a day later (or just over an hour) it works again');
  const other = setup();
  assert.equal((await other.call('POST', '/propose', { request: REQUEST })).status, 202, 'another video has its own count');
});

test('a video without a saved script gets a plain refusal, not a crash', async () => {
  const { f } = setup();
  const { createContentItem } = await import('../src/content/store.js');
  const bare = createContentItem(f.db, { title: 'No script', series: 'ai-in-30', pillar: 'tutorial' });
  const router = createRouter();
  registerEditorPropose(router, { db: f.db, secrets: f.secrets, getSettings: () => settingsFor(f.db) });
  const out = await callRoute(router, 'POST', `/api/content/${bare.id}/editor/propose`, { request: REQUEST });
  assert.equal(out.status, 409);
  assert.match(out.error.message, /script/);
});

test('the whole flow: ask, the worker runs it, read it, tick two, use them, read it again; then Undo', async () => {
  const { f, call } = setup();
  const { takes, ...first } = (await call('GET', '/proposal')).data;
  assert.match(takes, /^[0-9a-f]{64}$/, 'the mark that an ask sends back');
  assert.deepEqual(first, { status: 'none', reader: 'google', files: [{ id: TAKE_ID, rev: 0 }], draft: { baseVersionId: pressOf(f).baseVersionId, draftRev: 0 }, canWrite: true });
  const asked = await call('POST', '/propose', { request: REQUEST });
  assert.equal((await call('GET', '/proposal')).data.status, 'queued');
  const base = getEditorDraft(f.db, f.contentId);
  const { result } = await runQueued(f, mockAi(answer(GOOD.cut, GOOD.pace, GOOD.caption)));
  const read = (await call('GET', '/proposal')).data;
  assert.equal(read.id, asked.data.jobId);
  assert.equal(read.state, 'ready');
  assert.equal(read.proposal.items.length, 3);
  const used = await call('POST', '/proposal/accept', { proposalId: read.id, pick: [0, 2] });
  assert.equal(used.status, 200);
  assert.deepEqual(used.data.proposal, { id: read.id, picked: [0, 2] });
  assert.equal(used.data.history.length, 1);
  assert.ok(sameProject(used.data.project, applyByHand(base.project, [result.items[0].command, result.items[2].command])));
  assert.equal((await call('GET', '/proposal')).data.state, 'accepted');
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?", f.contentId).n, 1, 'still the one saved version');
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type != 'content.edit_propose'").n, 0);
});

test('two accepts of the same proposal at the same moment make exactly one batch', async () => {
  const { f, call } = setup();
  await call('POST', '/propose', { request: REQUEST });
  const { job } = await runQueued(f, mockAi(answer(GOOD.cut, GOOD.pace)));
  const [a, b] = await Promise.all([call('POST', '/proposal/accept', { proposalId: job.id, pick: [0, 1] }), call('POST', '/proposal/accept', { proposalId: job.id, pick: [0, 1] })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(getEditorDraft(f.db, f.contentId).history.length, 1);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'editor.batch'").n, 1);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'editor.proposal.accept'").n, 1);
});

test('accept and skip take only {proposalId, pick} / {proposalId}: nothing else', async () => {
  const { f, call } = setup();
  await call('POST', '/propose', { request: REQUEST });
  const { job } = await runQueued(f, mockAi(answer(GOOD.pace)));
  for (const body of [{ proposalId: job.id, pick: [0], rev: 0 }, { proposalId: job.id, pick: [0], commands: [{ type: 'pace.set', speed: 1.05 }] }, { pick: [0] }, { proposalId: 5, pick: [0] }, { proposalId: job.id }, { proposalId: job.id, pick: 'all' }, 'null', []]) {
    const out = await call('POST', '/proposal/accept', body);
    assert.ok([400, 422].includes(out.status), JSON.stringify(body));
  }
  assert.equal((await call('POST', '/proposal/skip', { proposalId: job.id, pick: [0] })).status, 422);
  assert.equal((await call('POST', '/proposal/skip', {})).status, 422);
  assert.equal(getEditorDraft(f.db, f.contentId).history.length, 0);
  const skipped = await call('POST', '/proposal/skip', { proposalId: job.id });
  assert.deepEqual(skipped.data, { proposal: { id: job.id, state: 'skipped' } });
  assert.equal((await call('GET', '/proposal')).data.state, 'skipped');
});

test('the answer says who would read his words, or why nobody can', async () => {
  const of = async (options, patch = {}) => { const { call } = setup({ ...options, aiPatch: patch }); return (await call('GET', '/proposal')).data; };
  assert.equal((await of({}, { ai: 'local' })).reader, 'here');
  assert.equal((await of({ billed: true })).reader, 'main', 'the main AI may cost money: it is never asked');
  assert.equal((await of({ createdBy: 'import' })).reader, 'baked');
  assert.equal((await of({ createdBy: '' })).reader, 'unknown', 'not known how it was made: never said to be a 3D reel');
  const f = jobFixture();
  const router = createRouter();
  registerEditorPropose(router, { db: f.db, secrets: noGeminiKey, getSettings: () => settingsFor(f.db) });
  const read = async () => (await callRoute(router, 'GET', `/api/content/${f.contentId}/editor/proposal`)).data;
  assert.equal((await read()).reader, 'noKey');
  const billed = createRouter();
  const settings = settingsFor(f.db);
  registerEditorPropose(billed, { db: f.db, secrets: f.secrets, getSettings: () => ({ ...settings, ai: { ...settings.ai, gemini: { ...settings.ai.gemini, freeTier: false } } }) });
  assert.equal((await callRoute(billed, 'GET', `/api/content/${f.contentId}/editor/proposal`)).data.reader, 'billed');
});

test('a failed job is shown with its plain message and no proposal', async () => {
  const { f, call } = setup();
  const asked = await call('POST', '/propose', { request: REQUEST });
  f.db.run("UPDATE jobs SET status = 'failed', last_error = 'The free AI did not answer clearly. Try again. — Nothing was changed.' WHERE id = ?", asked.data.jobId);
  const read = (await call('GET', '/proposal')).data;
  assert.equal(read.status, 'failed');
  assert.match(read.error, /did not answer clearly/);
  assert.equal(read.proposal, undefined);
  assert.equal(getJob(f.db, asked.data.jobId).status, 'failed');
});
