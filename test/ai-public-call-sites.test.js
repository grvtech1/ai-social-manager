// The call sites he named as public work say so (privacyClass 'public'), so AgentRouter may get them; their private
// variants (his request, viewers' comments) still never reach it. fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { aiExtract } from '../src/research/extract.js';
import { refillIdeas } from '../src/research/idea-refill.js';
import { scriptContent } from '../src/scripting/generate.js';
import { createContentItem } from '../src/content/store.js';
import { prepareImagePost, writeImagePostSpec } from '../src/imageposts/generate.js';
import { json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const notJson = () => json(200, { model: 'x', choices: [{ message: { content: 'not json' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
const askedAgentRouter = (fetch) => fetch.requests.some((r) => r.host === 'agentrouter.org');
const MAIN = { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9973/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false };

test('research extraction (a news source summary) is public: it may go to AgentRouter', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, fallbackChain: ['agentrouter'] } });
  const fetch = routedFetch([['agentrouter.org', notJson]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const item = { publisher: 'OpenAI', is_vendor: 1, trust_tier: 'primary', published_at: nowIso(), url: 'https://openai.com/x', title: 'X', summary: 's', excerpt: 'e' };
  await assert.rejects(aiExtract({ db, secrets: fakeSecrets(['agentrouter_api_key']), settings, item, jobId: null }), (err) => err.code === 'ai_bad_output');
  assert.equal(askedAgentRouter(fetch), true);
});

function seedEvidence(db) {
  db.run("INSERT INTO evidence (id, url, publisher, title, summary, retrieved_at, status, trust_tier, claims_json) VALUES (?, 'https://openai.com/a', 'OpenAI', 'A launch', 'summary', ?, 'active', 'primary', '[]')", newId('ev'), nowIso());
}

test('idea drafts from public evidence are public', async (t) => {
  const db = freshDb();
  seedEvidence(db);
  const settings = settingsFor(db, { ai: { ...MAIN, taskProviders: { ideas: 'agentrouter' } } });
  const fetch = routedFetch([['agentrouter.org', notJson]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(refillIdeas({ db, secrets: fakeSecrets(['agentrouter_api_key']), settings, force: true }));
  assert.equal(askedAgentRouter(fetch), true);
});

test('idea drafts that quote viewers\' comments are private: never AgentRouter', async (t) => {
  const db = freshDb();
  seedEvidence(db);
  db.run(`INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source, draft_reply)
    VALUES (?, 'youtube', 'p1', 'rc1', 'viewer', 'agents kaise kaam karte hain?', ?, ?, 'question', 'new', 'api', NULL)`, newId('cm'), nowIso(), nowIso());
  const settings = settingsFor(db, { ai: { ...MAIN, taskProviders: { ideas: 'agentrouter' } } });
  const fetch = routedFetch([['agentrouter.org', notJson]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(refillIdeas({ db, secrets: fakeSecrets(['agentrouter_api_key']), settings, force: true }), (err) => err.code === 'egress_blocked');
  assert.equal(askedAgentRouter(fetch), false);
});

test('a script draft from public facts is public; with his own request it is private', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'agentrouter' } } });
  const secrets = fakeSecrets(['gemini_api_key', 'agentrouter_api_key']);
  const fetch = routedFetch([['agentrouter.org', notJson], ['generativelanguage.googleapis.com', notJson]]);
  t.mock.method(globalThis, 'fetch', fetch);

  const item = createContentItem(db, { title: 'What is RAG', series: 'ai-in-30', pillar: 'tutorial' });
  await assert.rejects(scriptContent({ db, secrets, settings, contentId: item.id }));
  assert.equal(askedAgentRouter(fetch), true, 'the plain script draft went to AgentRouter');

  fetch.requests.length = 0;
  const mine = createContentItem(db, { title: 'What is RAG 2', series: 'ai-in-30', pillar: 'tutorial' });
  await assert.rejects(scriptContent({ db, secrets, settings, contentId: mine.id, instructions: 'mention my course' }));
  assert.equal(askedAgentRouter(fetch), false, 'his request keeps it away from AgentRouter');
  assert.equal(fetch.requests.some((r) => r.host === 'generativelanguage.googleapis.com'), true, 'Gemini got it instead');
});

const workAnswer = {
  title: 'Meeting notes in 2 minute',
  slides: [
    { type: 'cover', badge: 'OFFICE HACK', hook: '*AI* se meeting notes', sub: 'Do minute ka kaam' },
    { type: 'point', heading: 'Kya karein?', body: 'Recording ka transcript AI ko do aur summary maango.', sourceIds: [] },
    { type: 'prompt', label: 'Copy karo', prompt: 'Is transcript ke 5 action items likho.', note: null },
    { type: 'cta', headline: 'Save karo', sub: 'Follow karo' },
  ],
  caption: 'Meeting notes ab AI se. Aap try karoge?',
  hashtags: ['#AI'],
};

test('image posts are public unless he typed a request', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { research: { scope: 'ai' } });
  const calls = [];
  const callAi = async (args) => { calls.push(args); return { data: workAnswer, provider: 'fake', model: 'f', usd: 0 }; };
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'meeting notes' });
  await writeImagePostSpec({ db, secrets: fakeSecrets([]), settings, post, callAi, aiReady: true });
  assert.equal(calls[0].privacyClass, 'public');
  assert.equal(calls[0].task, 'imagepost');
});
