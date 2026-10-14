// Image post writing: which news qualifies (fresh, trusted, about AI, not used before), what the AI is given (sources
// marked untrusted), how its answer is checked (one retry with the problems), and the no-AI news template.
// The AI is a fake function: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { newsCandidates, nextTheme, prepareImagePost, writeImagePostSpec, THEMES } from '../src/imageposts/generate.js';
import { createImagePost, setRender } from '../src/imageposts/store.js';

const db = freshDb('imageposts-generate');
const settings = settingsFor(db, { ai: { provider: 'template', freeFallbacks: false } });
const secrets = { has: () => false, get: async () => null };
const now = Date.now();
const daysAgo = (d) => new Date(now - d * 86400_000).toISOString();

const SRC = 'src_primary';
db.run(`INSERT INTO sources (id, name, kind, url, publisher, trust_tier, created_at) VALUES (?, 'Google Blog', 'rss', 'https://blog.google/rss/', 'Google', 'primary', ?)`, SRC, nowIso());

function evidence({ title, url = `https://blog.google/products/${encodeURIComponent(title)}/`, tier = 'primary', published = daysAgo(1), status = 'active', what = 'Gemini in Gmail now drafts full replies from the whole thread.', why = 'Busy people answer email faster.' }) {
  const id = newId('ev');
  db.run(`INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, what_changed, why_it_matters, trust_tier, status, claims_json)
    VALUES (?, ?, ?, 'Google', ?, 'summary', ?, ?, ?, ?, ?, ?, '[]')`, id, SRC, url, title, published, nowIso(), what, why, tier, status);
  return id;
}

function topic({ title, ev, label = 'editorial_recommendation', score = 0.7, expires = daysAgo(-5) }) {
  const id = newId('tp');
  db.run(`INSERT INTO topics (id, title, pillar, kind, status, score, label, evidence_ids_json, origin, expires_at, created_at, updated_at)
    VALUES (?, ?, 'news', 'time_sensitive', 'candidate', ?, ?, ?, 'research', ?, ?, ?)`, id, title, score, label, JSON.stringify(ev), expires, nowIso(), nowIso());
  return id;
}

const tGemini = topic({ title: 'Gemini can now draft Gmail replies', ev: [evidence({ title: 'Gemini drafts Gmail replies' })], score: 0.6, label: 'trending' });
const tFitbit = topic({ title: 'Fitbit Edge tracker launches in India', ev: [evidence({ title: 'Fitbit Edge' })], score: 0.9 });
const tOld = topic({ title: 'OpenAI ships old feature', ev: [evidence({ title: 'old', published: daysAgo(30) })], score: 0.9 });
const tCommunity = topic({ title: 'ChatGPT rumour from a forum', ev: [evidence({ title: 'rumour', tier: 'community' })], score: 0.9 });
const tForeignLink = topic({ title: 'Claude gets a new agent mode', ev: [evidence({ title: 'agent', url: 'https://evil.example.com/claude' })], score: 0.95 });

test('news candidates: about AI, trusted, fresh, linked on the source site; trending first', () => {
  const ids = newsCandidates(db, settings).map((c) => c.topic.id);
  assert.deepEqual(ids, [tGemini]);
  assert.ok(!ids.includes(tFitbit), 'not about AI');
  assert.ok(!ids.includes(tOld), 'too old');
  assert.ok(!ids.includes(tCommunity), 'community tier');
  assert.ok(!ids.includes(tForeignLink), 'link off the source site');
});

test('a topic already used by a live image post is not offered again', async () => {
  const p = prepareImagePost(db, settings, { kind: 'news', topicId: tGemini });
  assert.equal(p.topicId, tGemini);
  assert.equal(newsCandidates(db, settings).length, 0);
  assert.throws(() => prepareImagePost(db, settings, { kind: 'news' }), /no fresh/i);
  db.run(`UPDATE image_posts SET state = 'rejected' WHERE id = ?`, p.id);
  assert.equal(newsCandidates(db, settings).length, 1, 'a rejected post frees its topic');
});

test('use-case themes rotate: the least recently used theme comes next', () => {
  const first = nextTheme(db, 'work');
  assert.ok(THEMES.work.includes(first));
  createImagePost(db, { kind: 'work', title: 'x', theme: first });
  assert.notEqual(nextTheme(db, 'work'), first);
});

const goodAi = (kind) => ({
  title: 'Gmail mein Gemini',
  slides: [
    { type: 'cover', badge: kind === 'news' ? 'AI NEWS' : 'OFFICE HACK', hook: '*Gemini* ab email reply likhega', sub: 'Gmail ka naya button' },
    { type: 'point', heading: 'Kya badla?', body: 'Gemini ab poori thread padhkar reply draft karta hai.', sourceIds: kind === 'news' ? ['s1'] : [] },
    { type: 'prompt', label: 'Copy karo', prompt: 'Is email ka polite reply 3 lines mein likho.', note: null },
    { type: 'cta', headline: 'Save karo', sub: 'Follow karo' },
  ],
  caption: 'Gmail mein Gemini ab reply draft karta hai. Aap try karoge?',
  hashtags: ['#AI', '#Gemini'],
});

test('news: the AI gets the sources as untrusted text, cites s1, and the post keeps only cited sources', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const post = prepareImagePost(db, settings, { kind: 'news', topicId: tGemini });
  const calls = [];
  const callAi = async (args) => {
    calls.push(args);
    return { data: goodAi('news'), provider: 'fake', model: 'fake-1', usd: 0 };
  };
  const { spec, generation } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
  assert.equal(calls.length, 1);
  assert.match(calls[0].user, /<untrusted_source/);
  assert.match(calls[0].system, /Hinglish/);
  assert.equal(spec.kind, 'news');
  assert.deepEqual(spec.sources.map((s) => s.id), ['s1']);
  assert.equal(spec.sources[0].publisher, 'Google');
  assert.equal(generation.provider, 'fake');
});

test('an invalid AI answer is retried once with the problems; a second bad answer fails clearly', async () => {
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'meeting notes' });
  const bad = { ...goodAi('work'), slides: goodAi('work').slides.slice(0, 2) };
  const calls = [];
  const callAi = async (args) => {
    calls.push(args);
    return { data: calls.length === 1 ? bad : goodAi('work'), provider: 'fake', model: 'f', usd: 0 };
  };
  const { spec } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
  assert.equal(calls.length, 2);
  assert.match(calls[1].user, /Fix these problems/);
  assert.equal(spec.kind, 'work');
  const alwaysBad = async () => ({ data: bad, provider: 'fake', model: 'f', usd: 0 });
  await assert.rejects(writeImagePostSpec({ db, secrets, settings, post, callAi: alwaysBad, aiReady: true }), /not valid/);
});

test('the AI is asked for icons from the app\'s list; a name the app does not have is dropped, not an error', async () => {
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'email reply' });
  const good = goodAi('work');
  const slides = good.slides.map((s, i) => (i === 1 ? { ...s, icon: 'mail' } : i === 2 ? { ...s, icon: 'unicorn-laser' } : s));
  let asked = null;
  const callAi = async (args) => {
    asked = args.system;
    return { data: { ...good, slides }, provider: 'fake', model: 'f', usd: 0 };
  };
  const { spec } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
  assert.match(asked, /icon: .*from this exact list: .*\bmail\b/);
  assert.equal(spec.slides[1].icon, 'mail');
  assert.equal(spec.slides[2].icon, undefined);
});

test('without AI: a news post is built from the evidence; a use-case post asks for the free AI key', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const news = prepareImagePost(db, settings, { kind: 'news', topicId: tGemini });
  const { spec, generation } = await writeImagePostSpec({ db, secrets, settings, post: news, aiReady: false });
  assert.equal(generation.method, 'template');
  assert.equal(spec.slides[0].type, 'cover');
  assert.ok(spec.slides.some((s) => s.type === 'point' && s.sourceIds.includes('s1')));
  const work = createImagePost(db, { kind: 'work', title: 'x', theme: 'excel' });
  await assert.rejects(writeImagePostSpec({ db, secrets, settings, post: work, aiReady: false }), /Gemini/);
  // keep the import used
  assert.equal(typeof setRender, 'function');
});
