// P1B B2: scriptContent records the AI's hook swap (and only a swap) after the version is stored, and a failure to record never
// stops the script. The AI is a stand-in served through a mocked fetch: no network.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/ai-picks-script-record.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, currentVersion } from '../src/content/store.js';
import { scriptContent } from '../src/scripting/generate.js';
import { listPicks } from '../src/ai-picks/store.js';
import { aiAnswer } from './p1b-ai-answer.js';
import { ensureLiveExperiments } from '../src/learning/experiments-live.js';

const secrets = { has: (name) => name === 'openai_api_key', async get(name) { return name === 'openai_api_key' ? 'sk-test' : null; } };
const aiSettings = (db) => settingsFor(db, { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'test', baseUrl: 'http://127.0.0.1:9977/v1', model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false } });
// A running hook-style experiment keeps the writer's own hook (no swap): end the live ones so this video joins none.
const noExperiments = (db) => { ensureLiveExperiments(db); db.run("UPDATE experiments SET status = 'done'"); };
const answering = (t, data) => t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ model: 'test-model', choices: [{ message: { content: JSON.stringify(data) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

test('a script whose AI answer got a hook swap stores one hook pick pointing at that version', async (t) => {
  const db = freshDb('script-record');
  const settings = aiSettings(db);
  noExperiments(db);
  const item = createContentItem(db, { title: 'ChatGPT prompt galti', series: 'ai-in-30', pillar: 'tutorial' }); // hinglish-ok: test fixture
  answering(t, aiAnswer());
  const out = await scriptContent({ db, secrets, settings, contentId: item.id });
  const version = currentVersion(db, item.id);
  assert.equal(version.id, out.versionId);
  assert.equal(version.package.recommendedHook, 1, 'the swap is in the stored script');
  const picks = listPicks(db, item.id);
  assert.equal(picks.length, 1);
  assert.deepEqual([picks[0].kind, picks[0].versionId, picks[0].before.index, picks[0].after.index], ['hook', version.id, 0, 1]);
});

test('an answer whose own first hook stands writes no pick', async (t) => {
  const db = freshDb('script-record');
  const settings = aiSettings(db);
  noExperiments(db);
  const item = createContentItem(db, { title: 'ChatGPT prompt galti', series: 'ai-in-30', pillar: 'tutorial' }); // hinglish-ok: test fixture
  answering(t, aiAnswer({ recommendedHook: 1, scenes: aiAnswer().scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Aap ChatGPT galat use kar rahe ho. Teen galtiyan, teesri sabse common hai.' } : s)) })); // hinglish-ok: test fixture
  await scriptContent({ db, secrets, settings, contentId: item.id });
  assert.equal(currentVersion(db, item.id).package.recommendedHook, 1);
  assert.equal(listPicks(db, item.id).length, 0);
});

test('when recording fails the script is still stored and the warning is logged', async (t) => {
  const db = freshDb('script-record');
  const settings = aiSettings(db);
  noExperiments(db);
  const item = createContentItem(db, { title: 'ChatGPT prompt galti', series: 'ai-in-30', pillar: 'tutorial' }); // hinglish-ok: test fixture
  answering(t, aiAnswer());
  db.exec('DROP TABLE ai_picks');
  const logged = [];
  const out = await scriptContent({ db, secrets, settings, contentId: item.id, log: (...args) => logged.push(args) });
  assert.ok(out.versionId);
  assert.ok(currentVersion(db, item.id));
  assert.ok(logged.some((l) => /not recorded/.test(l[0]) && l[2] === 'warn'), JSON.stringify(logged));
});
