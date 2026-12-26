// "AI muqabla" on one scene (Studio → Script tab → "AI muqabla…" beside "Rewrite with AI…"): his rewrite instruction
// goes through the real scene-rewrite prompt to Gemini and OpenRouter, the blind results carry JSON / time / the app's
// own line checks, and his pick becomes a new version exactly as a rewrite's result does. fetch is a fake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { pickCompare, runCompareJob, startCompare, comparePlanFor } from '../src/jobs/compare-job.js';
import { runView, scoreboard } from '../src/ai/compare-store.js';
import { scriptCandidate, scriptCompareInputs } from '../src/scripting/compare-script.js';
import { regenerateScene } from '../src/scripting/variants.js';
import { resetAllCircuits } from '../src/ai/circuit-breaker.js';
import { clearProviderHealth } from '../src/ai/provider-health.js';
import { json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const SCRIPT = JSON.parse(readFileSync(new URL('./fixtures/php2shell-script.json', import.meta.url), 'utf8'));
const ASK = 'Ek college assignment ka example do';
const SCENE_A = { narration: 'PHP ne khud do critical chhed maane hain, aur inse bina login ke server pe code chal sakta hai.', visual: { type: 'title', headline: 'Do critical chhed' }, claimIds: ['c1'], why: 'Example jaisa seedha kiya' };
const SCENE_B = { narration: 'Socho aapka college assignment portal PHP pe hai, toh do chhed usko bhi khol sakte hain.', visual: { type: 'bullets', heading: 'Kya hua', items: ['Do critical chhed', 'Bina login'] }, claimIds: ['c1', 'c9'], why: 'Assignment ka example' };
const keep = (list) => list;
const reply = (model, data, fenced = false) => () => json(200, {
  model, choices: [{ message: { content: fenced ? `\`\`\`json\n${JSON.stringify(data)}\n\`\`\`` : JSON.stringify(data) } }], usage: { prompt_tokens: 40, completion_tokens: 40 },
});
const web = (a = SCENE_A, b = SCENE_B) => routedFetch([
  ['generativelanguage.googleapis.com', reply('gemini-3.8-flash', a)],
  ['openrouter.ai', reply('nvidia/nemotron-3-ultra-550b-a55b:free', b, true)],
]);
const userOf = (r) => r.body.messages.find((m) => m.role === 'user').content;

async function setup(patch = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false }, audience: { language: 'hinglish' }, ...patch });
  const secrets = fakeSecrets(['gemini_api_key', 'openrouter_api_key']);
  const item = createContentItem(db, { title: 'PHP ke do chhed', series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const inputs = await scriptCompareInputs({ db, secrets, settings, contentId: item.id });
  const { output } = scriptCandidate({ db, settings, inputs, data: SCRIPT, provider: 'gemini', model: 'gemini-3.8-flash' });
  const version = addVersion(db, item.id, output.payload, { createdBy: 'test', actor: 'owner' });
  return { db, settings, secrets, item, version };
}

const versions = (db, id) => db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n;

test.beforeEach(() => { resetAllCircuits(); clearProviderHealth(); });

test('a scene compare: his instruction through the real rewrite prompt to both AIs (private), blind results, no new version yet', async (t) => {
  const { db, settings, secrets, item } = await setup();
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { runId, job, plan } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK });
  assert.equal(plan.calls, 2);
  assert.equal(plan.privacyClass, 'private');
  assert.equal(job.payload.contentId, item.id, 'the Studio shows the compare as working on this video');
  assert.equal(fetch.requests.length, 0, 'no AI call before the job runs');

  await runCompareJob({ db, secrets, settings, runId, order: keep });
  assert.deepEqual(fetch.requests.map((r) => r.host).sort(), ['generativelanguage.googleapis.com', 'openrouter.ai']);
  for (const r of fetch.requests) {
    assert.match(userOf(r), new RegExp(`EDITOR REQUEST \\(from the channel owner\\): ${ASK}`));
    assert.match(userOf(r), /SCENE TO REWRITE \(role context\)/);
  }
  const v = runView(db, runId);
  assert.equal(v.status, 'ready');
  assert.deepEqual(v.entries.map((e) => [e.label, e.outcome, e.jsonStatus]), [['A', 'ok', 'clean'], ['B', 'ok', 'repaired']]);
  assert.equal(v.entries[0].preview.narration, SCENE_A.narration);
  assert.equal(v.entries[1].preview.visualType, 'bullets');
  assert.equal(typeof v.entries[0].findings, 'number');
  assert.equal(v.subject.sceneNo, 2, 'the window says which scene');
  assert.equal(JSON.stringify(v).includes('gemini'), false, 'blind until his pick');
  assert.equal(versions(db, item.id), 1);
});

test('the compare sends exactly the prompt the normal "Rewrite with AI" sends (one prompt, not a copy)', async (t) => {
  const { db, settings, secrets, item } = await setup({ ai: { provider: 'gemini', cacheResponses: false } });
  const normal = routedFetch([['generativelanguage.googleapis.com', reply('gemini-3.8-flash', SCENE_A)]]);
  t.mock.method(globalThis, 'fetch', normal);
  const base = currentVersion(db, item.id);
  await regenerateScene({ db, secrets, settings, contentId: item.id, sceneId: 's2', instructions: ASK });
  // Back to the version the compare starts from, so both prompts see the same script.
  addVersion(db, item.id, base.package, { createdBy: 'test', actor: 'owner' });
  t.mock.restoreAll();
  const fetch = web();
  t.mock.method(globalThis, 'fetch', fetch);
  const { runId } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's2', instructions: ASK });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const gemini = fetch.requests.find((r) => r.host === 'generativelanguage.googleapis.com');
  assert.deepEqual(gemini.body.messages, normal.requests[0].body.messages);
});

test('his pick: the chosen scene becomes a new version (as a rewrite\'s result), render queued; claims not in the video are dropped', async (t) => {
  const { db, settings, secrets, item, version } = await setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const out = pickCompare({ db, settings, runId, label: 'B' });
  assert.equal(out.versionNo, version.version_no + 1);
  const now = currentVersion(db, item.id);
  const before = version.package.scenes;
  const after = now.package.scenes;
  assert.equal(after[1].narration, SCENE_B.narration);
  assert.equal(after[1].visual.type, 'bullets');
  assert.deepEqual(after[1].claimIds, ['c1'], 'c9 is not one of the video\'s claims');
  assert.deepEqual(after.filter((_, i) => i !== 1).map((s) => s.narration), before.filter((_, i) => i !== 1).map((s) => s.narration), 'only that scene changed');
  assert.match(now.created_by, /^ai-scene:/);
  assert.match(now.change_note, /Scene 2 rewritten/);
  assert.match(now.change_note, /AI compare: B picked without seeing the names, not A/);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 1);
  assert.equal(out.view.status, 'decided');
  assert.deepEqual(out.view.entries.map((e) => e.provider), ['gemini', 'openrouter']);
});

test('"koi achha nahi": no version, no render', async (t) => {
  const { db, settings, secrets, item } = await setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  pickCompare({ db, settings, runId, label: 'none' });
  assert.equal(versions(db, item.id), 1);
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n, 0);
});

test('refused before a run is made: no instruction, the hook or CTA, an unknown scene, no video', async () => {
  const { db, settings, secrets, item } = await setup();
  const start = (patch) => () => startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK, ...patch });
  assert.throws(start({ instructions: ' x ' }), (err) => err.status === 422);
  assert.throws(start({ instructions: undefined }), (err) => err.status === 422);
  assert.throws(start({ target: 'hook' }), (err) => err.status === 422);
  assert.throws(start({ target: 'cta' }), (err) => err.status === 422);
  assert.throws(start({ target: 's99' }), (err) => err.status === 422);
  assert.throws(start({ target: null }), (err) => err.status === 422);
  assert.throws(start({ contentId: null }), (err) => err.status === 422);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ai_compare_runs').n, 0);
});

test('no free keys: the key reason (409) comes first, even before a missing instruction', async () => {
  const { db, settings, item } = await setup();
  const none = fakeSecrets([]);
  const start = (instructions) => () => startCompare({ db, secrets: none, settings, task: 'scene', contentId: item.id, target: 's1', instructions });
  assert.throws(start(undefined), (err) => err.status === 409);
  assert.throws(start(ASK), (err) => err.status === 409);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ai_compare_runs').n, 0);
});

test('a pick after the script changed is refused (nothing applied); "koi achha nahi" still closes it', async (t) => {
  const { db, settings, secrets, item, version } = await setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  addVersion(db, item.id, version.package, { createdBy: 'manual', actor: 'owner' });
  assert.throws(() => pickCompare({ db, settings, runId, label: 'A' }), (err) => err.status === 409 && /script changed/.test(err.message));
  assert.equal(versions(db, item.id), 2);
  assert.equal(runView(db, runId).status, 'ready');
  pickCompare({ db, settings, runId, label: 'none' });
});

test('what an answer changed in figures, names and "nahi" comes first in its checks, and is counted', async (t) => {
  const { db, settings, secrets, item, version } = await setup();
  const own = 'Kal PHP ne 5,000 rupaye ka inaam diya, par yeh sab ke liye nahi hai.';
  addVersion(db, item.id, { ...version.package, scenes: version.package.scenes.map((s, i) => (i === 1 ? { ...s, narration: own } : s)) }, { createdBy: 'manual', actor: 'owner' });
  const loose = { ...SCENE_A, narration: 'Yeh ek game changer hai: kal PHP ne 50,000 rupaye ka inaam diya, aur yeh sab ke liye hai.' };
  const true_ = { ...SCENE_B, narration: 'PHP ka kal ka inaam paanch hazaar rupaye ka tha, lekin yeh sabko nahi milega.' };
  t.mock.method(globalThis, 'fetch', web(loose, true_));
  const { runId } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const [a, b] = runView(db, runId).entries;
  assert.deepEqual(a.checks.slice(0, 2), ['Your line says “5,000 rupaye”. These words say “50,000 rupaye”.', 'Your line says “nahi”. These words do not: check that they still mean the same.']);
  assert.equal(a.factProblems, 2);
  assert.ok(a.findings > 2, 'the app\'s own line checks come after them');
  assert.equal(b.factProblems, 0, 'the same figure in words, the same "nahi"');
});

test('scene findings: the app\'s own line checks on the new narration (AI-sounding words count)', async (t) => {
  const { db, settings, secrets, item } = await setup();
  const tell = { ...SCENE_A, narration: 'Yeh ek game changer hai, chaliye delve karte hain is chhed mein.' };
  t.mock.method(globalThis, 'fetch', web(tell, SCENE_A));
  const { runId } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  const [a, b] = runView(db, runId).entries;
  assert.ok(a.findings >= 2, `found ${a.findings}`);
  assert.ok(a.checks.some((c) => /delve/i.test(c)));
  assert.ok(b.findings < a.findings);
});

test('the plan says it before running: calls, $0, Gemini quota, and that OpenRouter free models are a third-party service', async () => {
  const { db, settings, secrets, item } = await setup();
  const plan = comparePlanFor({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1' });
  assert.equal(plan.canRun, true);
  assert.match(plan.summary, /2 AI calls/);
  assert.match(plan.summary, /\$0/);
  assert.match(plan.summary, /1 call from Gemini's free daily quota/);
  assert.match(plan.notice, /OpenRouter/);
  assert.match(plan.notice, /third-party/);
});

test('the scoreboard gets a "Scene rewrite" row from a decided scene compare (no extra wiring)', async (t) => {
  const { db, settings, secrets, item } = await setup();
  t.mock.method(globalThis, 'fetch', web());
  const { runId } = startCompare({ db, secrets, settings, task: 'scene', contentId: item.id, target: 's1', instructions: ASK });
  await runCompareJob({ db, secrets, settings, runId, order: keep });
  pickCompare({ db, settings, runId, label: 'A' });
  const row = scoreboard(db).tasks.find((x) => x.task === 'scene');
  assert.equal(row.label, 'Scene rewrite');
  assert.equal(row.compares, 1);
  assert.equal(row.providers.find((p) => p.provider === 'gemini').wins, 1);
});
