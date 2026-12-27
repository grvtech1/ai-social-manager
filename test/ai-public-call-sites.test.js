// The call sites he named as public work say so (privacyClass 'public'), and their private variants (his request,
// viewers' comments) resolve as private from the prompt they really send. No leg the app calls today is public-only
// (AgentRouter is off: src/ai/provider-registry.js), so the class is checked directly; a future public-only leg relies on
// it. fetch is mocked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { refillIdeas } from '../src/research/idea-refill.js';
import { scriptContent } from '../src/scripting/generate.js';
import { createContentItem } from '../src/content/store.js';
import { prepareImagePost, writeImagePostSpec } from '../src/imageposts/generate.js';
import { resolvePrivacyClass } from '../src/ai/egress-guard.js';
import { json, routedFetch, fakeSecrets } from './ai-leg-helpers.js';

const notJson = () => json(200, { model: 'x', choices: [{ message: { content: 'not json' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
// A paid main AI, as in the old tests: refillIdeas needs a main AI to start; the default Gemini pick answers instead.
const MAIN = { provider: 'openai_compatible', openaiCompatible: { label: 't', baseUrl: 'http://127.0.0.1:9973/v1', model: 'm', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false };
const source = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
/** The class the app gives the prompt it really sent (Gemini's request body), for a call site that says 'public'. */
const sentClass = (fetch, task) => {
  const body = fetch.requests.at(-1).body;
  return resolvePrivacyClass({ task, privacyClass: 'public', system: body.messages[0].content, user: body.messages[1].content });
};

test('the four public call sites declare privacyClass "public" (research summary, idea drafts, script, image post)', () => {
  for (const [file, task] of [['research/extract.js', 'extract'], ['research/idea-refill.js', 'ideas'], ['scripting/generate.js', 'script'], ['imageposts/generate.js', 'imagepost']]) {
    const call = source(file).split('\n').find((line) => line.includes(`task: '${task}'`) && !line.includes('aiConfigured('));
    assert.ok(call, `${file}: the ${task} call`);
    assert.match(call, /privacyClass: 'public'/, file);
  }
});

function seedEvidence(db) {
  db.run("INSERT INTO evidence (id, url, publisher, title, summary, retrieved_at, status, trust_tier, claims_json) VALUES (?, 'https://openai.com/a', 'OpenAI', 'A launch', 'summary', ?, 'active', 'primary', '[]')", newId('ev'), nowIso());
}

test('idea drafts from public evidence are public; with viewers\' comments in the prompt they are private', async (t) => {
  const db = freshDb();
  seedEvidence(db);
  const settings = settingsFor(db, { ai: MAIN });
  const fetch = routedFetch([['generativelanguage.googleapis.com', notJson]]);
  t.mock.method(globalThis, 'fetch', fetch);
  await assert.rejects(refillIdeas({ db, secrets: fakeSecrets(['gemini_api_key']), settings, force: true }));
  assert.equal(sentClass(fetch, 'ideas'), 'public');

  db.run(`INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source, draft_reply)
    VALUES (?, 'youtube', 'p1', 'rc1', 'viewer', 'agents kaise kaam karte hain?', ?, ?, 'question', 'new', 'api', NULL)`, newId('cm'), nowIso(), nowIso());
  await assert.rejects(refillIdeas({ db, secrets: fakeSecrets(['gemini_api_key']), settings, force: true }));
  assert.equal(sentClass(fetch, 'ideas'), 'private');
});

test('a script draft from public facts is public; with his own request it is private', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false } });
  const secrets = fakeSecrets(['gemini_api_key']);
  const fetch = routedFetch([['generativelanguage.googleapis.com', notJson]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const item = createContentItem(db, { title: 'What is RAG', series: 'ai-in-30', pillar: 'tutorial' });
  await assert.rejects(scriptContent({ db, secrets, settings, contentId: item.id }));
  assert.equal(sentClass(fetch, 'script'), 'public');
  const mine = createContentItem(db, { title: 'What is RAG 2', series: 'ai-in-30', pillar: 'tutorial' });
  await assert.rejects(scriptContent({ db, secrets, settings, contentId: mine.id, instructions: 'mention my course' }));
  assert.equal(sentClass(fetch, 'script'), 'private');
});

test('Groq as the only AI writes a script from public facts; his own request never goes there', async (t) => {
  const db = freshDb();
  const settings = settingsFor(db, { ai: { cacheResponses: false, taskProviders: { script: 'groq' } } });
  const secrets = fakeSecrets(['groq_api_key']);
  const fetch = routedFetch([['api.groq.com', notJson]]);
  t.mock.method(globalThis, 'fetch', fetch);
  const script = (title, instructions) => scriptContent({ db, secrets, settings, contentId: createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' }).id, instructions }).catch(() => {});
  await script('What is RAG', null);
  const asked = fetch.requests.length;
  assert.ok(asked > 0, 'the settings page says Groq writes his scripts');
  await script('What is RAG 2', 'mention my course');
  assert.equal(fetch.requests.length, asked);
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
