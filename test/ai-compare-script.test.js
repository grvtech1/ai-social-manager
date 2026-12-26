// "AI muqabla" on a video's script (Studio): the job writes 2–3 blind drafts with checks, his pick becomes the video's
// new version through addVersion (then the usual render), and "koi achha nahi" changes nothing. fetch is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, getVersion } from '../src/content/store.js';
import { pickCompare, runCompareJob, startCompare } from '../src/jobs/compare-job.js';
import { getRun, runView } from '../src/ai/compare-store.js';
import { scriptFindings } from '../src/scripting/compare-script.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const SCRIPT = JSON.parse(readFileSync(new URL('./fixtures/php2shell-script.json', import.meta.url), 'utf8'));
const ALL = ['gemini_api_key', 'openrouter_api_key', 'agentrouter_api_key'];
const keep = (list) => list;
const reply = (model, content) => () => json(200, { model, choices: [{ message: { content } }], usage: { prompt_tokens: 50, completion_tokens: 50 } });

function web() {
  return routedFetch([
    ['generativelanguage.googleapis.com', reply('gemini-3.8-flash', JSON.stringify(SCRIPT))],
    ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free', `\`\`\`json\n${JSON.stringify({ ...SCRIPT, youtube: { ...SCRIPT.youtube, title: 'PHP mein do bade chhed: abhi update karo' } })}\n\`\`\``)],
  ]);
}

function setup() {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false }, audience: { language: 'hinglish' } });
  const item = createContentItem(db, { title: 'PHP ke do chhed', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  return { db, settings, item, secrets: fakeSecrets(ALL) };
}

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('starting a script compare makes a queued run and one background job (laptop job, no AI call yet)', async (t) => {
  const { db, settings, item, secrets } = setup();
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { runId, job, plan } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  assert.equal(plan.calls, 2);
  assert.equal(job.type, 'ai.compare');
  assert.equal(job.payload.runId, runId);
  assert.equal(runView(db, runId).status, 'queued');
  assert.equal(fetch.requests.length, 0);
});

test('the compare job: blind drafts with JSON, time and script-check findings; no new version until he picks', async (t) => {
  const { db, settings, item, secrets } = setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const v = runView(db, runId);
  assert.equal(v.status, 'ready');
  assert.deepEqual(v.entries.map((e) => [e.label, e.outcome]), [['A', 'ok'], ['B', 'ok']]);
  assert.equal(v.entries[0].jsonStatus, 'clean');
  assert.equal(v.entries[1].jsonStatus, 'repaired');
  for (const e of v.entries.slice(0, 2)) {
    assert.equal(typeof e.findings, 'number', 'the app\'s own script checks (no new metric)');
    assert.ok(Array.isArray(e.checks));
    assert.ok(e.preview.title && e.preview.hook && e.preview.hooks.length === 3 && e.preview.lines.length >= 4);
  }
  assert.equal(v.entries[1].preview.title, 'PHP mein do bade chhed: abhi update karo', 'title / hooks are compared too');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n, 0);
});

test('his pick becomes the video\'s new version (addVersion), the render is queued, the others are kept; then the AIs are shown', async (t) => {
  const { db, settings, item, secrets } = setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const out = pickCompare({ db, settings, runId, label: 'B' });
  assert.equal(out.versionNo, 1);
  const version = getVersion(db, out.versionId);
  assert.equal(version.created_by, 'ai:openrouter/nvidia/nemotron-3-ultra-550b-a55b:free');
  assert.match(version.change_note, /^Picked script [ABC] without seeing the names/);
  assert.equal(version.package.platforms.youtube.title.startsWith('PHP mein do bade chhed'), true);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1);
  const shown = out.view;
  assert.equal(shown.status, 'decided');
  assert.deepEqual(shown.entries.map((e) => e.provider), ['gemini', 'openrouter']);
  assert.equal(shown.entries[1].model, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  // The drafts he did not pick stay for reference.
  assert.ok(getRun(db, runId).entries.find((e) => e.label === 'A').output.payload.scenes.length >= 4);
});

test('"koi achha nahi": no version, no render; the verdict is kept for the scoreboard', async (t) => {
  const { db, settings, item, secrets } = setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const out = pickCompare({ db, settings, runId, label: 'none' });
  assert.equal(out.versionId, null);
  assert.equal(out.view.verdict, 'none');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n, 0);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0);
});

test('a run that is not ready yet cannot be picked', () => {
  const { db, settings, item, secrets } = setup();
  const { runId } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  assert.throws(() => pickCompare({ db, settings, runId, label: 'A' }), (err) => err.status === 409);
});

test('a compare that cannot run (fewer than 2 free AIs) is refused before a run or job is made', () => {
  const { db, settings, item } = setup();
  assert.throws(() => startCompare({ db, secrets: fakeSecrets(['gemini_api_key']), settings, task: 'script', contentId: item.id }), (err) => err.status === 409 && /At least 2 free AIs/.test(err.message));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ai_compare_runs').n, 0);
});

test('every AI failing marks the run failed with each reason (nothing to pick)', async (t) => {
  const { db, settings, item, secrets } = setup();
  t.mock.method(globalThis, 'fetch', routedFetch([['googleapis.com', () => json(503, { error: { message: 'busy' } })], ['openrouter.ai', () => json(400, { error: { message: 'bad request' } })]]));
  const { runId } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const v = runView(db, runId);
  assert.equal(v.status, 'ready');
  assert.ok(v.entries.every((e) => e.outcome === 'failed'));
  assert.match(v.entries[0].error, /503/);
  assert.match(v.entries[1].error, /400/);
  assert.throws(() => pickCompare({ db, settings, runId, label: 'A' }), (err) => err.status === 422);
  pickCompare({ db, settings, runId, label: 'none' });
});

test('script findings reuse the app\'s checks; a news script also counts "facts not in the fact pack"', () => {
  const pkg = { language: 'hinglish', hooks: SCRIPT.hooks, scenes: SCRIPT.scenes, claims: SCRIPT.claims, cover: SCRIPT.cover };
  const plain = scriptFindings(pkg, { wordsPerSecond: 2.6 });
  assert.equal(plain.factProblems, null, 'not a news script: no fact-pack check');
  assert.equal(plain.findings, plain.checks.length);
  const news = scriptFindings({ ...pkg, factPack: { facts: [] }, factCheck: { problems: ['"$50,000" is not in the fact pack', '"3 din" is not in the fact pack'] } }, { wordsPerSecond: 2.6 });
  assert.equal(news.factProblems, 2);
  assert.ok(news.findings >= 2);
  assert.ok(news.checks.some((c) => /fact pack/.test(c)));
});

test('the compare job names its video, so the Studio shows it as working on that video', () => {
  const { db, settings, item, secrets } = setup();
  const { job } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  assert.equal(job.payload.contentId, item.id);
});

test('a compare whose job died (worker stopped, job failed) shows as failed, not "chal raha hai" for ever', () => {
  const { db, settings, item, secrets } = setup();
  const { runId, job } = startCompare({ db, secrets, settings, task: 'script', contentId: item.id });
  db.run("UPDATE jobs SET status = 'failed', last_error = 'Interrupted mid-run' WHERE id = ?", job.id);
  const v = runView(db, runId);
  assert.equal(v.status, 'failed');
  assert.match(v.error, /Interrupted/);
  assert.throws(() => pickCompare({ db, settings, runId, label: 'none' }), (err) => err.status === 409);
});
