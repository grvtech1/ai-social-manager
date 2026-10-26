// "AI muqabla" API (src/web/api-ai-compare.js), on the fake-router pattern of hook-compare.test.js. fetch is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { importComments } from '../src/community/comments.js';
import { scriptCandidate, scriptCompareInputs } from '../src/scripting/compare-script.js';
import { runCompareJob } from '../src/jobs/compare-job.js';
import { registerAiCompare } from '../src/web/api-ai-compare.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const SCRIPT = JSON.parse(readFileSync(new URL('./fixtures/php2shell-script.json', import.meta.url), 'utf8'));
const reply = (model) => () => json(200, { model, choices: [{ message: { content: JSON.stringify(SCRIPT) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });

function makeRouter() {
  const routes = {};
  return { router: { get: (p, h) => { routes[`GET:${p}`] = h; }, post: (p, h) => { routes[`POST:${p}`] = h; } }, routes };
}
function fakeRes() {
  const out = { status: null, body: null };
  return { out, res: { writeHead: (s) => { out.status = s; }, setHeader: () => {}, end: (b) => { out.body = JSON.parse(String(b)); } } };
}
const bodyReq = (obj, { viaPhone = false } = {}) => Object.assign(Readable.from([Buffer.from(JSON.stringify(obj))]), { viaPhone, headers: { 'content-type': 'application/json' } });
const url = (path) => new URL(`http://127.0.0.1${path}`);

function setup(t) {
  resetAllCircuits();
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const secrets = fakeSecrets(['gemini_api_key', 'openrouter_api_key']);
  const item = createContentItem(db, { title: 'API muqabla', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const { router, routes } = makeRouter();
  registerAiCompare(router, { db, secrets, getSettings: () => settings, log: { info: () => {}, warn: () => {}, error: () => {} } });
  t.mock.method(globalThis, 'fetch', routedFetch([['generativelanguage.googleapis.com', reply('gemini-3.8-flash')], ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free')]]));
  return { db, settings, secrets, item, routes };
}

async function startAndRun(ctx) {
  const { db, settings, secrets, item, routes } = ctx;
  const r = fakeRes();
  await routes['POST:/api/ai/compare'](bodyReq({ task: 'script', contentId: item.id }), r.res, {});
  assert.equal(r.out.status, 202);
  await runCompareJob({ db, secrets, settings, runId: r.out.body.data.runId, order: (l) => l });
  return r.out.body.data.runId;
}

test('plan: which AIs, how many calls, $0; a missing key is "key nahi hai"', async (t) => {
  const { db, settings, item, routes } = setup(t);
  const r = fakeRes();
  await routes['GET:/api/ai/compare/plan']({}, r.res, {}, url(`/api/ai/compare/plan?task=script&contentId=${item.id}`));
  const plan = r.out.body.data;
  assert.equal(plan.canRun, true);
  assert.equal(plan.calls, 2);
  assert.equal(plan.usd, 0);
  assert.deepEqual(plan.providers.map((p) => p.id), ['gemini', 'openrouter']);

  const { router, routes: geminiOnly } = makeRouter();
  registerAiCompare(router, { db, secrets: fakeSecrets(['gemini_api_key']), getSettings: () => settings, log: { info: () => {}, warn: () => {}, error: () => {} } });
  const g = fakeRes();
  await geminiOnly['GET:/api/ai/compare/plan']({}, g.res, {}, url(`/api/ai/compare/plan?task=script&contentId=${item.id}`));
  assert.equal(g.out.body.data.canRun, false);
  assert.equal(g.out.body.data.providers.find((p) => p.id === 'openrouter').why, 'key nahi hai');
});

test('start → blind run → pick (a click: only the label is read) → revealed', async (t) => {
  const ctx = setup(t);
  const runId = await startAndRun(ctx);
  const g = fakeRes();
  await ctx.routes['GET:/api/ai/compare/:runId']({}, g.res, { runId });
  assert.equal(g.out.body.data.status, 'ready');
  assert.equal(JSON.stringify(g.out.body.data).includes('gemini'), false);

  const p = fakeRes();
  await ctx.routes['POST:/api/ai/compare/:runId/pick'](bodyReq({ label: 'A', note: 'B ka hook mujhe pasand nahi aaya' }), p.res, { runId });
  assert.equal(p.out.status, 200);
  assert.equal(p.out.body.data.view.entries[0].provider, 'gemini');
  assert.equal(p.out.body.data.versionNo, 1);
  // Any text sent with the pick is never stored (and never reaches an AI).
  const stored = JSON.stringify([
    ctx.db.all('SELECT * FROM ai_compare_runs'), ctx.db.all('SELECT * FROM ai_compare_entries'), ctx.db.all('SELECT * FROM audit_log'), ctx.db.all('SELECT * FROM job_events'),
  ]);
  assert.equal(stored.includes('pasand'), false);
});

test('a pick must be A, B, C or "none" as plain text; anything else is refused', async (t) => {
  const ctx = setup(t);
  const runId = await startAndRun(ctx);
  for (const body of [{ label: 'a' }, { label: 1 }, { label: ['A'] }, { label: 'none please' }, {}]) {
    await assert.rejects(ctx.routes['POST:/api/ai/compare/:runId/pick'](bodyReq(body), fakeRes().res, { runId }), (err) => err.status === 422, JSON.stringify(body));
  }
});

test('start and pick are laptop-only; the phone may look', async (t) => {
  const ctx = setup(t);
  await assert.rejects(ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'script', contentId: ctx.item.id }, { viaPhone: true }), fakeRes().res, {}), (err) => err.status === 403);
  const runId = await startAndRun(ctx);
  await assert.rejects(ctx.routes['POST:/api/ai/compare/:runId/pick'](bodyReq({ label: 'A' }, { viaPhone: true }), fakeRes().res, { runId }), (err) => err.status === 403);
});

test('an unknown task, or a compare without what it is about, is refused; a missing video is 404', async (t) => {
  const ctx = setup(t);
  await assert.rejects(ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'imagepost' }), fakeRes().res, {}), (err) => err.status === 422);
  await assert.rejects(ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'comments' }), fakeRes().res, {}), (err) => err.status === 422);
  await assert.rejects(ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'scene', contentId: ctx.item.id, instructions: 'chhota karo' }), fakeRes().res, {}), (err) => err.status === 422);
  await assert.rejects(ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'script', contentId: 'cnt_nope' }), fakeRes().res, {}), (err) => err.status === 404);
});

test('the scoreboard and a video\'s recent runs', async (t) => {
  const ctx = setup(t);
  const runId = await startAndRun(ctx);
  const s = fakeRes();
  await ctx.routes['GET:/api/ai/compare/scoreboard']({}, s.res, {});
  assert.ok(Array.isArray(s.out.body.data.tasks));
  const r = fakeRes();
  await ctx.routes['GET:/api/ai/compare/runs']({}, r.res, {}, url(`/api/ai/compare/runs?task=script&contentId=${ctx.item.id}`));
  assert.deepEqual(r.out.body.data.map((x) => x.id), [runId]);
});

// Scene and comment compares (Studio → Script tab, Community): started with what they are about (`target`).
async function withScriptVersion(ctx) {
  const inputs = await scriptCompareInputs({ db: ctx.db, secrets: ctx.secrets, settings: ctx.settings, contentId: ctx.item.id });
  const { output } = scriptCandidate({ db: ctx.db, settings: ctx.settings, inputs, data: SCRIPT, provider: 'gemini', model: 'gemini-3.8-flash' });
  addVersion(ctx.db, ctx.item.id, output.payload, { createdBy: 'test', actor: 'owner' });
}
function aComment(db) {
  importComments(db, { platform: 'youtube', text: 'Kya yeh PHP 8.1 pe bhi lagta hai?' });
  return db.get('SELECT id FROM comments').id;
}

test('scene and comment compares: plan and start with their target, laptop only; the runs list is per scene / comment', async (t) => {
  const ctx = setup(t);
  await withScriptVersion(ctx);
  const commentId = aComment(ctx.db);
  const p = fakeRes();
  await ctx.routes['GET:/api/ai/compare/plan']({}, p.res, {}, url(`/api/ai/compare/plan?task=scene&contentId=${ctx.item.id}&target=s1`));
  assert.equal(p.out.body.data.canRun, true);
  assert.equal(p.out.body.data.privacyClass, 'private');

  const scene = { task: 'scene', contentId: ctx.item.id, target: 's1', instructions: 'Ek college ka example do' };
  await assert.rejects(ctx.routes['POST:/api/ai/compare'](bodyReq(scene, { viaPhone: true }), fakeRes().res, {}), (err) => err.status === 403);
  await assert.rejects(ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'comments', target: commentId }, { viaPhone: true }), fakeRes().res, {}), (err) => err.status === 403);
  const s = fakeRes();
  await ctx.routes['POST:/api/ai/compare'](bodyReq(scene), s.res, {});
  assert.equal(s.out.status, 202);
  const c = fakeRes();
  await ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'comments', target: commentId }), c.res, {});
  assert.equal(c.out.status, 202);

  const runs = async (q) => {
    const r = fakeRes();
    await ctx.routes['GET:/api/ai/compare/runs']({}, r.res, {}, url(`/api/ai/compare/runs?${q}`));
    return r.out.body.data.map((x) => x.id);
  };
  assert.deepEqual(await runs(`task=scene&contentId=${ctx.item.id}&target=s1`), [s.out.body.data.runId]);
  assert.deepEqual(await runs(`task=scene&contentId=${ctx.item.id}&target=s2`), [], 'another scene of the same video has its own runs');
  assert.deepEqual(await runs(`task=comments&target=${commentId}`), [c.out.body.data.runId]);
  assert.deepEqual(await runs('task=comments&target=cmt_other'), []);
});

test('the instruction box is read for a scene compare only: text sent with any other compare never reaches an AI', async (t) => {
  const ctx = setup(t);
  const fetch = routedFetch([['generativelanguage.googleapis.com', reply('gemini-3.8-flash')], ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free')]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const r = fakeRes();
  await ctx.routes['POST:/api/ai/compare'](bodyReq({ task: 'script', contentId: ctx.item.id, instructions: 'mera course mention karo' }), r.res, {});
  await runCompareJob({ db: ctx.db, secrets: ctx.secrets, settings: ctx.settings, runId: r.out.body.data.runId, order: (l) => l });
  assert.equal(fetch.requests.length, 2);
  assert.equal(JSON.stringify(fetch.requests.map((x) => x.body)).includes('course'), false);
  assert.equal(JSON.stringify(ctx.db.all('SELECT * FROM ai_compare_runs')).includes('course'), false);
});
