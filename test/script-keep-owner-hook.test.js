// A6 D-A6-2: a full rewrite of a script keeps the hook the owner chose. Through the real generation path: the AI is a stand-in
// served through a mocked fetch (no network). The hook he picked comes back as scene 1 and as the record; the payoff flag is
// worked out against the new scenes; the AI's own pick is not filed for Undo when his stands.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/script-keep-owner-hook.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, currentVersion } from '../src/content/store.js';
import { chooseHookVersion } from '../src/content/hook-apply.js';
import { keepOwnerHook } from '../src/content/hook-choice.js';
import { scriptContent } from '../src/scripting/generate.js';
import { listPicks } from '../src/ai-picks/store.js';
import { aiAnswer } from './p1b-ai-answer.js';
import { ensureLiveExperiments } from '../src/learning/experiments-live.js';

const secrets = { has: (name) => name === 'openai_api_key', async get(name) { return name === 'openai_api_key' ? 'sk-test' : null; } };
const aiSettings = (db) => settingsFor(db, { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'test', baseUrl: 'http://127.0.0.1:9977/v1', model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false } });
const noExperiments = (db) => { ensureLiveExperiments(db); db.run("UPDATE experiments SET status = 'done'"); };
const quiet = { info() {}, warn() {}, error() {} };

// hinglish-ok: Hinglish test fixtures (spoken lines)
const OWNER_HOOK = 'Ye prompt jawab do guna behtar karta hai.';
const withScene = (data, i, narration) => ({ ...data, scenes: data.scenes.map((s, at) => (at === i ? { ...s, narration } : s)) });
const ANSWERED = withScene(aiAnswer(), 2, 'Prompt se jawab guna behtar banta hai, isliye context likho.');
const REWRITE = (over = {}) => ({
  ...aiAnswer({ hooks: [
    { text: 'Aap ChatGPT galat use kar rahe ho.', angle: 'mistake', rationale: 'Correction opener.', template: 'you-are-wrong' },
    { text: 'Teen AI ko ek hi kaam diya.', angle: 'contrast', rationale: 'Comparison.', template: 'comparison' },
    { text: 'Ye AI tool aapka kaam aadha karta hai.', angle: 'outcome', rationale: 'Result.', template: 'list' },
  ], recommendedHook: 0 }),
  scenes: aiAnswer().scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Aap ChatGPT galat use kar rahe ho. Teen galtiyan, teesri sabse common hai.' } : s)),
  ...over,
});

/** A video whose script was written by the AI and whose hook 3 he then chose; returns what a rewrite needs. */
async function ownerChose(t, name, first = ANSWERED) {
  const db = freshDb(name);
  const settings = aiSettings(db);
  noExperiments(db);
  const item = createContentItem(db, { title: 'ChatGPT prompt galti', series: 'ai-in-30', pillar: 'tutorial' }); // hinglish-ok: test fixture
  let answer = first;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ model: 'test-model', choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  await scriptContent({ db, secrets, settings, contentId: item.id });
  chooseHookVersion({ db, settings, log: quiet }, item.id, 2);
  const chosen = currentVersion(db, item.id);
  const rewrite = async (data, instructions = 'Write it again') => { answer = data; await scriptContent({ db, secrets, settings, contentId: item.id, instructions }); return currentVersion(db, item.id); };
  return { db, item, chosen, rewrite };
}

test('D-A6-2 a rewrite puts his hook back as the hook in use, as scene 1 and as the record, with its original revision', async (t) => {
  const { db, item, chosen, rewrite } = await ownerChose(t, 'keep-owner-hook');
  assert.equal(chosen.package.hookChoice.chosenBy, 'owner');
  assert.equal(chosen.package.hooks[2].text, OWNER_HOOK);
  const next = await rewrite(REWRITE());
  const { package: pkg } = next;
  assert.ok(next.version_no > chosen.version_no);
  assert.equal(pkg.hookChoice.chosenBy, 'owner');
  assert.equal(pkg.hookChoice.text, OWNER_HOOK);
  assert.equal(pkg.hookChoice.contentRevision, chosen.package.hookChoice.contentRevision, 'the revision he chose on');
  assert.equal(pkg.hooks[pkg.recommendedHook].text, OWNER_HOOK, 'the hook in use is his');
  assert.ok(pkg.scenes[0].narration.startsWith(OWNER_HOOK), 'scene 1 says it');
  assert.equal(pkg.hooks.length, 3);
  assert.equal(pkg.hooks[pkg.recommendedHook].offerId, pkg.hookChoice.offerId);
  assert.ok(listPicks(db, item.id).every((p) => p.versionId !== next.id), 'the AI did not pick over him: no Undo note for this version');
});

test('D-A6-2 when the new script offers the same hook, that one is used and no hook is lost', async (t) => {
  const { chosen, rewrite } = await ownerChose(t, 'keep-owner-hook');
  const data = REWRITE();
  const same = await rewrite({ ...data, hooks: [data.hooks[0], { ...data.hooks[1], text: OWNER_HOOK, angle: 'outcome' }, data.hooks[2]] });
  assert.equal(same.package.recommendedHook, 1);
  assert.deepEqual(same.package.hooks.map((h) => h.text), [data.hooks[0].text, OWNER_HOOK, data.hooks[2].text]);
  assert.equal(same.package.hookChoice.contentRevision, chosen.package.hookChoice.contentRevision);
});

test('D-A6-2 the payoff flag is worked out against the new scenes: kept when a line answers it, flagged when the line is gone', async (t) => {
  const { chosen, rewrite } = await ownerChose(t, 'keep-owner-hook');
  assert.ok(chosen.package.hookChoice.answerRef, 'the first script had a line that answers it');
  const gone = await rewrite(REWRITE());
  assert.deepEqual([gone.package.hookChoice.answerRef, gone.package.hookChoice.flag], [null, 'payoff_deleted']);
  assert.equal(gone.package.hookChoice.text, OWNER_HOOK, 'never changed for him');
  const back = await rewrite(withScene(REWRITE(), 2, 'Prompt se jawab guna behtar banta hai, isliye context likho.'), 'Once more');
  assert.equal(back.package.hookChoice.answerRef.sceneId, 's3');
  assert.ok(!back.package.hookChoice.flag, 'a line answers it again');
});

test('D-A6-2 an app pick is not kept: with no owner record the rewrite stands as the AI wrote it', async (t) => {
  const db = freshDb('keep-owner-hook');
  const settings = aiSettings(db);
  noExperiments(db);
  const item = createContentItem(db, { title: 'ChatGPT prompt galti', series: 'ai-in-30', pillar: 'tutorial' }); // hinglish-ok: test fixture
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ model: 'test-model', choices: [{ message: { content: JSON.stringify(REWRITE()) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  await scriptContent({ db, secrets, settings, contentId: item.id });
  const pkg = currentVersion(db, item.id).package;
  assert.equal(pkg.hookChoice, undefined);
  assert.equal(pkg.hooks[pkg.recommendedHook].text, REWRITE().hooks[0].text);
});

test('D-A6-2 keepOwnerHook: a new script whose scene 1 does not open with its own hook still gets his hook, and an app record is left alone', () => {
  const data = REWRITE();
  const pkg = { ...data, scenes: data.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Kuch aur pehle. Baaki baat yahan hai.' } : s)) };
  const hooks = [{ text: OWNER_HOOK, angle: 'outcome', rationale: 'r' }];
  const owner = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: OWNER_HOOK, answerRef: null, contentRevision: 4, format: 'video', angle: 'result' };
  const kept = keepOwnerHook(pkg, { hooks, hookChoice: owner });
  assert.ok(kept.scenes[0].narration.startsWith(OWNER_HOOK));
  assert.ok(kept.scenes[0].narration.endsWith('Baaki baat yahan hai.'));
  assert.equal(kept.hooks[kept.recommendedHook].text, OWNER_HOOK);
  assert.equal(kept.hookChoice.contentRevision, 4);
  assert.equal(pkg.hookChoice, undefined, 'the new script is not mutated');
  assert.equal(keepOwnerHook(pkg, { hooks, hookChoice: { ...owner, chosenBy: 'app' } }), pkg);
  assert.equal(keepOwnerHook(pkg, null), pkg);
});

test('D-A6-2 keepOwnerHook: when the new script already uses his hook, it stays in use and is recorded as his (no error)', () => {
  const data = REWRITE();
  const pkg = { ...data, hooks: data.hooks.map((h, i) => (i === 0 ? { ...h, text: OWNER_HOOK } : h)),
    scenes: data.scenes.map((s, i) => (i === 0 ? { ...s, narration: `${OWNER_HOOK} Baaki baat yahan hai.` } : s)) };
  const owner = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: OWNER_HOOK, answerRef: null, contentRevision: 4, format: 'video', angle: 'result' };
  const kept = keepOwnerHook(pkg, { hooks: [{ text: OWNER_HOOK, angle: 'outcome', rationale: 'r' }], hookChoice: owner });
  assert.equal(kept.recommendedHook, 0);
  assert.equal(kept.scenes[0].narration, pkg.scenes[0].narration, 'scene 1 already says it: unchanged');
  assert.deepEqual([kept.hookChoice.chosenBy, kept.hookChoice.text, kept.hookChoice.contentRevision], ['owner', OWNER_HOOK, 4]);
  assert.equal(kept.hooks.length, pkg.hooks.length, 'no hook added or lost');
});
