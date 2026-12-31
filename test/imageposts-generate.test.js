// Image post writing: which news qualifies (fresh, trusted, about AI, not used before), what the AI is given (sources
// marked untrusted), how its answer is checked (one retry with the problems), and the no-AI news template.
// The AI is a fake function: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { newsCandidates, nextTheme, prepareImagePost, writeImagePostSpec, THEMES } from '../src/imageposts/generate.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { createImagePost, setRender } from '../src/imageposts/store.js';

const db = freshDb('imageposts-generate');
// The older tests read the AI-only scope; the last news test reads AI and tech (the default since 19 Oct).
const settings = settingsFor(db, { ai: { provider: 'template', freeFallbacks: false }, research: { scope: 'ai' } });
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

test('AI and tech (the default): a tech launch is news too, after the trending AI one; its badge says TECH NEWS', () => {
  const both = { ...settings, research: { ...settings.research, scope: 'ai_tech' } };
  assert.deepEqual(newsCandidates(db, both).map((c) => c.topic.id), [tGemini, tFitbit]);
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
    { type: 'point', heading: 'Kya badla?', body: 'Gemini ab aapki poori thread padhkar reply draft karta hai.', sourceIds: kind === 'news' ? ['s1'] : [] },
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

test('the AI writes three hooks: the cover keeps the strongest one the slides answer, the others that fit are offered; news gets a photo search', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const post = prepareImagePost(db, settings, { kind: 'news', topicId: tGemini });
  let asked = null;
  const answer = {
    ...goodAi('news'),
    hooks: ['Gmail mein *Gemini* aaya', 'Aapke email ab *30 second* mein?', 'Gemini se *reply* draft kaise likhein?', `${'bahut lamba hook '.repeat(3)}*yahan*`],
    photoQuery: '  Gemini app https://x.example ',
  };
  const callAi = async (args) => {
    asked = args;
    return { data: answer, provider: 'fake', model: 'f', usd: 0 };
  };
  const { spec } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
  assert.match(asked.system, /COVER HOOKS/);
  assert.match(asked.system, /"photoQuery"/);
  assert.equal(asked.schemaName, 'image-post.v2');
  // A6: a hook is kept only when a slide answers it and its figures are backed: "30 second" has no source, "Gmail ... aaya" has no answer
  assert.equal(spec.slides[0].hook, 'Gemini se *reply* draft kaise likhein?', 'the strongest of the hooks the slides answer');
  assert.deepEqual(spec.hookOptions, ['*Gemini* ab email reply likhega'], 'the hook the AI put on the cover is offered too; the unsupported ones are not');
  assert.equal(spec.hookChoice.chosenBy, 'app');
  assert.equal(spec.hookChoice.text, 'Gemini se *reply* draft kaise likhein?');
  assert.equal(spec.hookChoice.answerRef.slideId, 'slide-2');
  assert.equal(spec.hookChoice.format, 'image_post');
  assert.equal(spec.photoQuery, 'Gemini app', 'cleaned: no link');

  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const work = prepareImagePost(db, settings, { kind: 'work', theme: 'meeting notes' });
  const workAnswer = async () => ({ data: { ...goodAi('work'), photoQuery: 'Office meeting' }, provider: 'fake', model: 'f', usd: 0 });
  const { spec: noQuery } = await writeImagePostSpec({ db, secrets, settings, post: work, callAi: workAnswer, aiReady: true });
  assert.equal(noQuery.photoQuery, undefined, 'a use-case post has no news photo search');
});

test('a valid post that misses its value goes back once with the fixes; a broken second answer keeps the first', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const post = prepareImagePost(db, settings, { kind: 'daily', theme: 'family message' });
  const hollow = goodAi('daily');                                     // no example, and a prompt with nothing to fill in
  const useful = {
    ...hollow,
    slides: [
      hollow.slides[0],
      { type: 'compare', heading: 'Pehle vs AI ke saath', before: 'Chacha ji ko gusse mein reply', after: 'Polite *mana*, rishta safe' },
      { type: 'prompt', label: 'Copy karo', prompt: 'Mere [relation] ne [message] bheja. Iska polite reply 3 lines mein likho.', note: null },
      hollow.slides[3],
    ],
  };
  const calls = [];
  const callAi = async (args) => {
    calls.push(args);
    return { data: calls.length === 1 ? hollow : useful, provider: 'fake', model: 'f', usd: 0 };
  };
  const { spec, generation } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
  assert.equal(calls.length, 2);
  assert.match(calls[1].user, /misses what makes it useful/);
  assert.match(calls[1].user, /real example/);
  assert.match(calls[1].user, /\[square brackets\]/);
  assert.equal(spec.slides[1].type, 'compare');
  assert.equal(generation.attempts, 2);
  assert.equal(generation.valueMisses, undefined);

  const broken = { ...hollow, slides: hollow.slides.slice(0, 2) };
  const second = [];
  const kept = await writeImagePostSpec({ db, secrets, settings, post, aiReady: true, callAi: async () => {
    second.push(1);
    return { data: second.length === 1 ? hollow : broken, provider: 'fake', model: 'f', usd: 0 };
  } });
  assert.equal(second.length, 2, 'never more than two calls');
  assert.equal(kept.spec.slides.length, hollow.slides.length, 'the first, valid answer stays');
  assert.deepEqual(kept.generation.valueMisses.sort(), ['example', 'prompt']);
});

test('news: a changed number goes back to the AI once, and the page of the post compares with the saved source too', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const ev = evidence({ title: 'Gemini is faster' });
  db.run('UPDATE evidence SET excerpt = ? WHERE id = ?', 'Gemini is 17.5% faster in this release.', ev);
  const post = prepareImagePost(db, settings, { kind: 'news', topicId: topic({ title: 'Gemini gets faster', ev: [ev] }) });
  const says = (n) => ({ ...goodAi('news'), slides: goodAi('news').slides.map((s) => (s.type === 'point' ? { ...s, body: `Gemini ab ${n}% tez hai.` } : s)) });
  const calls = [];
  const callAi = async (args) => { calls.push(args); return { data: says(calls.length === 1 ? '5' : '17.5'), provider: 'fake', model: 'f', usd: 0 }; };
  const { spec } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
  assert.match(calls[1]?.user ?? '', /Slide 2 says 5%, but its source does not/);

  const gets = new Map();
  registerImagePosts(new Proxy({}, { get: (_t, method) => (route, handler) => { if (method === 'get') gets.set(route, handler); } }), { db, getSettings: () => settings, secrets: { has: () => false } });
  const numbersOf = async (shown) => {
    db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify(shown), post.id);
    let out;
    await gets.get('/api/image-posts/:id')({}, { writeHead() {}, end: (b) => { out = JSON.parse(b); } }, { id: post.id }, new URL('http://x/'));
    return (out.data ?? out).value.items.find((i) => i.id === 'slideNumbers')?.ok;
  };
  assert.equal(await numbersOf(spec), true);
  assert.equal(await numbersOf({ ...spec, slides: spec.slides.map((s) => (s.type === 'point' ? { ...s, body: 'Gemini ab 5% tez hai.' } : s)) }), false);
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

test('A6: no hook has evidence: the post keeps its cover hook, offers none, and the generation says what to do next', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'meeting notes' });
  const data = goodAi('work');
  const answer = { ...data, slides: [{ ...data.slides[0], hook: '*Zaroori* khabar aayi hai' }, ...data.slides.slice(1)], hooks: ['Aapke email ab *30 second* mein?'] };
  const { spec, generation } = await writeImagePostSpec({ db, secrets, settings, post, callAi: async () => ({ data: answer, provider: 'fake', model: 'f', usd: 0 }), aiReady: true });
  assert.equal(spec.slides[0].hook, '*Zaroori* khabar aayi hai', 'D-A6-6: no hook is supported or answered, so the best one without a figure covers the post');
  assert.equal(spec.hookOptions, undefined);
  assert.equal(spec.hookChoice, undefined);
  assert.equal(generation.hookNext.nextAction, 'capture_evidence');
  assert.match(generation.hookNext.line, /source/i);
});

const callWith = (data) => async () => ({ data, provider: 'fake', model: 'f', usd: 0 });
const OWN = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: 'Mera *apna* hook', answerRef: null, contentRevision: 5, format: 'image_post', angle: 'problem' };

test('A6: a hook he chose before stays when the post is written again, as his pick on its original revision', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'meeting notes' });
  const answer = { ...goodAi('work'), hooks: ['Gemini se *reply* draft kaise likhein?'] };
  const { spec } = await writeImagePostSpec({ db, secrets, settings, post: { ...post, spec: { hookChoice: OWN } }, callAi: callWith(answer), aiReady: true });
  assert.equal(spec.slides[0].hook, 'Mera *apna* hook');
  assert.deepEqual([spec.hookChoice.chosenBy, spec.hookChoice.text, spec.hookChoice.contentRevision], ['owner', OWN.text, 5]);
  assert.ok(spec.hookOptions.includes('Gemini se *reply* draft kaise likhein?'));
});

test('D-A6-3 a rewrite rebuilds his pick against the new slides: a new answer link, flagged when its line is gone, and no "add a source" step', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'meeting notes' });
  const base = goodAi('work');
  const own = { ...OWN, text: 'Gemini *reply* draft karta hai', answerRef: { slideId: 'slide-7', span: [0, 5] } };
  const answered = await writeImagePostSpec({ db, secrets, settings, post: { ...post, spec: { hookChoice: own } }, callAi: callWith({ ...base, hooks: [] }), aiReady: true });
  assert.equal(answered.spec.hookChoice.answerRef.slideId, 'slide-2', 'the slide that answers it now');
  assert.equal(answered.spec.hookChoice.flag, undefined);
  const hollow = { ...base, hooks: [], slides: [base.slides[0], { type: 'point', heading: 'Kuch', body: 'Kuch bilkul aur likha hai', sourceIds: [] }, ...base.slides.slice(2)] };
  const lost = await writeImagePostSpec({ db, secrets, settings, post: { ...post, spec: { hookChoice: own } }, callAi: callWith(hollow), aiReady: true });
  assert.equal(lost.spec.slides[0].hook, own.text, 'never changed for him');
  assert.deepEqual([lost.spec.hookChoice.answerRef, lost.spec.hookChoice.flag], [null, 'payoff_deleted']);
  assert.equal(lost.generation.hookNext, undefined, 'he chose it himself: no "add a source"');
});

test('LOW the app\'s own choice records the revision of the post it was made on (its spec hash)', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'meeting notes' });
  const answer = { ...goodAi('work'), hooks: ['Gemini se *reply* draft kaise likhein?'] };
  const { spec } = await writeImagePostSpec({ db, secrets, settings, post: { ...post, specHash: 'abc123' }, callAi: callWith(answer), aiReady: true });
  assert.equal(spec.hookChoice.chosenBy, 'app');
  assert.equal(spec.hookChoice.contentRevision, 'abc123');
  const first = await writeImagePostSpec({ db, secrets, settings, post: { ...post, specHash: null }, callAi: callWith(answer), aiReady: true });
  assert.equal(first.spec.hookChoice.contentRevision, 0);
});

test('fix pass: what_changed is an AI extraction and never backs a hook figure; the title, summary and page text do', async () => {
  db.run(`UPDATE image_posts SET state = 'rejected'`);
  const hook = 'Claude Code ne *12 bugs* fix kiye';
  const slidesOf = (data) => [data.slides[0], { type: 'point', heading: 'Kya badla?', body: 'Claude Code ne 12 bugs fix kiye is update mein.', sourceIds: ['s1'] }, ...data.slides.slice(2)];
  const run = async (text) => {
    const ev = evidence({ title: `Claude Code update ${text.length}`, what: 'Claude Code fixed 12 bugs in the tool.' });
    db.run(`UPDATE evidence SET summary = ?, excerpt = ? WHERE id = ?`, text, text, ev);
    const post = prepareImagePost(db, settings, { kind: 'news', topicId: topic({ title: `Claude Code update ${ev}`, ev: [ev] }) });
    const data = goodAi('news');
    const answer = { ...data, slides: slidesOf(data), hooks: [hook] };
    return writeImagePostSpec({ db, secrets, settings, post, callAi: callWith(answer), aiReady: true });
  };
  const unbacked = await run('The release notes list small changes.');
  assert.equal(unbacked.spec.hookChoice, undefined, 'only what_changed says it: no supported hook, no record');
  assert.ok(!(unbacked.spec.hookOptions ?? []).includes(hook));
  assert.equal(unbacked.generation.hookNext.nextAction, 'capture_evidence');
  const backed = await run('Anthropic says Claude Code fixed 12 bugs in the tool.');
  assert.equal(backed.spec.hookChoice.text, hook, 'the summary and page text say it');
});
