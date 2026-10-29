// News radar, 29 Oct 2026: Genie 4 (27 Oct) and Gemini 4 Carbon (28 Oct) were collected but never reached him.
// The live evidence (fixtures/model-launches-oct29.json) showed why:
//   - generic words became story keys ("Now Google says…" → "now", "Google System Updates" → "system"), and a known key
//     matched any lower-case "now"/"system", so one topic swallowed 24 unrelated articles and outranked everything;
//   - the official "Genie 4: A new generation…" post named no product (a first word followed by a version number), so
//     Genie 4 was split in two;
//   - the badi-khabar lane only knew personal-AI-agent launches, and the false "system" story raised the only alert;
//   - week-old news kept its score (freshness weighs 0.12), deals posts ranked like news.
// After the fix: both launches are one story each, in the big-story lane, on top; junk topics are repaired.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { mergeStoryFamilies, repairStoryMembers, rescoreTopic, upsertTopicsFromEvidence } from '../src/research/collector.js';
import { isStoryKey, productOf, storyOf } from '../src/research/story.js';
import { scoreTopic } from '../src/research/score.js';
import { bigStoryText } from '../src/notify/big-story.js';
import { bigStoryLane } from '../public/js/picks.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/model-launches-oct29.json', import.meta.url), 'utf8'));
const NOW = new Date(FIX.now);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const tag = (r) => `${r.title}|${r.publisher}`;

/** The fixture's articles as evidence rows; returns a map "title|publisher" → evidence row. */
function insertAll(db) {
  const byTag = new Map();
  for (const r of FIX.evidence) {
    const record = { source_id: null, url: `https://${slug(r.publisher)}.example/${slug(r.title)}`, publisher: r.publisher, title: r.title, summary: r.summary ?? '', published_at: r.published_at, retrieved_at: nowIso(), trust_tier: r.trust_tier, is_vendor: Boolean(r.is_vendor) };
    byTag.set(tag(r), insertEvidence(db, record, heuristicExtract(record)));
  }
  return byTag;
}

const candidates = (db) => db.all("SELECT * FROM topics WHERE status = 'candidate'")
  .map((t) => ({ ...t, demand: parseJson(t.demand_json, {}), evidenceIds: parseJson(t.evidence_ids_json, []) }))
  .sort((a, b) => b.score - a.score);
const storyTopics = (topics, key) => topics.filter((t) => t.demand.story?.key === key);
const titlesOf = (db, t) => t.evidenceIds.map((id) => db.get('SELECT title FROM evidence WHERE id = ?', id)?.title);

function rescoreAll(db, settings) {
  for (const t of candidates(db)) rescoreTopic(db, t.id, settings, { now: NOW });
  return candidates(db);
}

/** What both scenarios must end with. */
function assertFixed(db, topics, label) {
  const genie = storyTopics(topics, 'genie');
  assert.equal(genie.length, 1, `${label}: Genie 4 is one story, got ${genie.length}`);
  assert.equal(genie[0].evidenceIds.length, 5, `${label}: all five Genie 4 articles, the official post too`);
  assert.ok(titlesOf(db, genie[0]).includes('Genie 4: A new generation of world simulation'), `${label}: the DeepMind post joined its story`);
  const carbon = storyTopics(topics, 'carbon');
  assert.equal(carbon.length, 1, `${label}: Gemini 4 Carbon is one story`);
  assert.equal(carbon[0].evidenceIds.length, 4, `${label}: its four articles`);
  for (const [name, t] of [['Genie 4', genie[0]], ['Carbon', carbon[0]]]) {
    assert.equal(t.demand.bigStory?.lane, 'AI models', `${label}: ${name} is in the badi-khabar lane`);
    assert.ok(t.demand.bigStory.outlets >= 3, `${label}: ${name} outlets ${t.demand.bigStory.outlets}`);
  }
  // The Ideas page shows the badi-khabar lane above the picks: exactly these two launches, each scoring at least 0.85.
  assert.deepEqual(bigStoryLane(topics).map((t) => t.demand.story?.key).sort(), ['carbon', 'genie'], `${label}: lane = ${bigStoryLane(topics).map((t) => t.title).join(' / ')}`);
  for (const t of [genie[0], carbon[0]]) assert.ok(t.score >= 0.85, `${label}: ${t.title} ${t.score}`);
  // No generic word is a story, and the System Updates article raises no alert.
  for (const t of topics) assert.ok(!['now', 'system', 'systems', 'deals'].includes(t.demand.story?.key), `${label}: "${t.demand.story?.key}" is not a story (${t.title})`);
  const sys = topics.filter((t) => titlesOf(db, t).some((x) => /Google System Updates/.test(x)));
  for (const t of sys) assert.equal(t.demand.bigStory ?? null, null, `${label}: System Updates is not a big story`);
  // The Gmail-ads story keeps only its own articles.
  const gmail = topics.find((t) => /Gmail and Google Photos data/.test(t.title));
  assert.ok(gmail, `${label}: the Gmail-ads story is still there`);
  assert.ok(gmail.evidenceIds.length <= 4, `${label}: Gmail story has ${gmail.evidenceIds.length} articles: ${titlesOf(db, gmail).join(' | ')}`);
  for (const x of titlesOf(db, gmail)) assert.match(x, /gmail|ads|personal intelligence/i, `${label}: "${x}" belongs to the Gmail story`);
  // Week-old how-tos and deals sink under fresh news.
  const deals = topics.find((t) => /^Deals: Pixel Watch 5/.test(t.title));
  if (deals) assert.ok(deals.score < 0.6, `${label}: deals post ${deals.score}`);
  const copilot = topics.find((t) => /continue a GitHub Copilot app session/.test(t.title));
  if (copilot) assert.ok(copilot.score < genie[0].score && copilot.score < 0.6, `${label}: 10-day-old how-to ${copilot.score}`);
}

test('fresh run: the 20–29 Oct articles become clean stories, both Google launches on top in the badi-khabar lane', () => {
  const db = freshDb('model-launches-fresh');
  try {
    const settings = settingsFor(db);
    upsertTopicsFromEvidence(db, [...insertAll(db).values()], settings, NOW);
    mergeStoryFamilies(db, NOW);
    assertFixed(db, rescoreAll(db, settings), 'fresh');
  } finally {
    db.close();
  }
});

test('repair: the live topics as they stood on 29 Oct (one with 24 unrelated articles) are split back into their stories', () => {
  const db = freshDb('model-launches-repair');
  try {
    const settings = settingsFor(db);
    const byTag = insertAll(db);
    for (const t of FIX.topics) {
      const ids = t.evidence.map((x) => byTag.get(x)?.id).filter(Boolean);
      db.run(
        `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
         VALUES (?, ?, 'news', 'ai-news', 'students', 'What changed?', 'time_sensitive', ?, ?, ?, 'research', ?, ?, ?)`,
        newId('top'), t.title, t.status, JSON.stringify(ids), `ev:${ids[0]}`, '2026-11-06T00:00:00.000Z', t.created_at, t.created_at,
      );
    }
    // Two articles the junk topic swallowed had topics of their own once: one merged into it, one he dismissed.
    const tesla = byTag.get('Tesla gave up the EV crown. Now it wants to win the autonomy race.|Ars Technica');
    const kindle = [...byTag.entries()].find(([k]) => k.startsWith('I made my jailbroken Kindle'))[1];
    const old = (ev, status) => db.run(
      `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
       VALUES (?, ?, 'news', 'ai-news', 'students', 'What changed?', 'time_sensitive', ?, ?, ?, 'research', '2026-11-06T00:00:00.000Z', '2026-10-26T20:00:00.000Z', '2026-10-26T20:00:00.000Z')`,
      newId('top'), ev.title, status, JSON.stringify([ev.id]), `ev:${ev.id}`,
    );
    old(tesla, 'merged');
    old(kindle, 'dismissed');
    const repaired = repairStoryMembers(db, settings, NOW);
    assert.ok(repaired.moved >= 20, `articles moved out of the wrong topics: ${repaired.moved}`);
    // The merged one is a candidate again with its article; the dismissed one stays dismissed and is not made twice.
    const teslaTopics = db.all('SELECT status, evidence_ids_json FROM topics WHERE cluster_key = ?', `ev:${tesla.id}`);
    assert.deepEqual(teslaTopics.map((t) => [t.status, parseJson(t.evidence_ids_json, [])]), [['candidate', [tesla.id]]]);
    const kindleTopics = db.all('SELECT status FROM topics WHERE cluster_key = ?', `ev:${kindle.id}`);
    assert.deepEqual(kindleTopics.map((t) => t.status), ['dismissed'], 'a dismissed topic is never brought back');
    mergeStoryFamilies(db, NOW);
    assertFixed(db, rescoreAll(db, settings), 'repair');
    // Repair is idempotent: a second pass moves nothing.
    assert.equal(repairStoryMembers(db, settings, NOW).moved, 0, 'second repair pass moves nothing');
  } finally {
    db.close();
  }
});

test('product names: a version number after the first word names it; generic words and lower-case words never do', () => {
  assert.equal(productOf('Genie 4: A new generation of world simulation', { publisher: 'Google DeepMind' })?.key, 'genie');
  const ars = productOf('DeepMind unveils Genie 4 world model promising more realistic physics and humans');
  assert.equal(ars?.key, 'genie');
  assert.equal(ars?.company, 'Google DeepMind');
  assert.equal(productOf('Gemini 4 Carbon: Our next frontier model', { publisher: 'Google DeepMind' })?.key, 'carbon');
  assert.notEqual(productOf('Now Google says it might use your Gmail and Google Photos data to target ads')?.key, 'now');
  assert.notEqual(productOf('iOS 27.2 now available: Here’s everything new for iPhone', { known: new Set(['now']) })?.key, 'now', 'lower-case "now" never joins a story');
  assert.notEqual(productOf('What’s new in Android’s October 2026 Google System Updates [U]')?.key, 'system');
  assert.notEqual(productOf('Get 22% off the LG S6FTR soundbar system and finally hear the dialogue', { known: new Set(['system']) })?.key, 'system');
  // A stored key must still name a product: not a generic word, a company, or a big brand alone.
  for (const bad of ['now', 'system', 'github', 'google', 'GitHub', 'gemini', 'code', 'work', 'home', 'oneplus', '', null]) assert.equal(isStoryKey(bad), false, String(bad));
  // "Apple @ Work", "Home Assistant" and "OnePlus" pulled in every article with those words (live, 29 Oct).
  assert.equal(productOf('Apple @ Work: The browser is the biggest gap in your AI governance strategy'), null);
  assert.notEqual(productOf('I hate smart home appliances, so I built these Home Assistant automations')?.key, 'home');
  assert.equal(productOf('Best smartphones under ₹45,000: Top picks from OnePlus, Vivo, Samsung, Motorola'), null);
  for (const good of ['genie', 'carbon', 'copilot fusion', 'claude duet', 'muse']) assert.equal(isStoryKey(good), true, good);
  // After a brand only a product word joins it, also in Title Case headlines (review, 29 Oct).
  assert.equal(productOf('ChatGPT Gets a New Feature for Students'), null);
  assert.notEqual(productOf('Gemini Now Available in India for Free')?.key, 'gemini now');
  assert.equal(productOf('Claude Code Gets a New Planning Mode')?.key, 'claude code');
  assert.equal(productOf('I tried 3 Claude Code mods, and now waiting for it to finish is fun')?.key, 'claude code');
  // The 25 Oct cases still hold.
  assert.equal(productOf('Anthropic unveils Claude Duet AI agent app')?.key, 'claude duet');
  assert.equal(productOf('Introducing dots', { publisher: 'OpenAI' })?.key, 'dots');
});

test('the AI-models lane needs a big lab, a model, and 3+ outlets in 48 h; a phone launch or a small lab is not in it', () => {
  const at = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
  const row = (title, publisher, h, extra = {}) => ({ id: newId('ev'), title, publisher, trust_tier: 'reputable', is_vendor: false, status: 'active', published_at: at(h), summary: '', ...extra });
  const model = storyOf([
    row('OpenAI launches GPT-7 Nova, its new frontier model', 'The Verge', 30),
    row('GPT-7 Nova is OpenAI’s smartest model yet', 'TechCrunch', 28),
    row('OpenAI unveils GPT-7 Nova model for ChatGPT users', 'Mint', 20),
  ]);
  assert.equal(model.bigStory?.lane, 'AI models', JSON.stringify(model));
  // The lab's own post counts as one of the three.
  const official = storyOf([
    row('Introducing Kimi K4', 'Moonshot AI', 10, { trust_tier: 'primary', is_vendor: true }),
    row('Moonshot releases Kimi K4, an open-weights model', 'TechCrunch', 8),
    row('Kimi K4 model tops open-weights benchmarks', 'The Decoder', 6),
  ]);
  assert.equal(official.bigStory?.lane, 'AI models', JSON.stringify(official));
  const phone = storyOf([
    row('Samsung launches Galaxy S27 Ultra with a new camera', 'The Verge', 30),
    row('Galaxy S27 Ultra launched in India', 'Mint', 20),
    row('Samsung Galaxy S27 Ultra first look', 'Gadgets 360', 10),
  ]);
  assert.equal(phone.bigStory, null, 'a phone launch is not an AI-models story');
  const spread = storyOf([
    row('OpenAI launches GPT-7 Nova, its new frontier model', 'The Verge', 120),
    row('GPT-7 Nova is OpenAI’s smartest model yet', 'TechCrunch', 60),
    row('OpenAI unveils GPT-7 Nova model for ChatGPT users', 'Mint', 5),
  ]);
  assert.equal(spread.bigStory, null, 'three outlets over five days is not a 48-hour big story');
  // A wave of follow-ups about a model already out is not a launch (review, 29 Oct).
  const wave = storyOf([
    row('OpenAI’s GPT-7 Nova frontier model tops coding benchmarks', 'The Verge', 30),
    row('GPT-7 Nova model beats rivals on math tests', 'TechCrunch', 28),
    row('Is GPT-7 Nova the smartest model for coders?', 'Mint', 20),
  ]);
  assert.equal(wave.bigStory, null, `benchmark follow-ups: ${JSON.stringify(wave.events)}`);
});

test('a Title Case follow-up joins its known story (live Claude Duet titles), and a stale stored story is dropped', () => {
  const at = (iso) => ({ trust_tier: 'reputable', is_vendor: false, status: 'active', summary: '', published_at: iso });
  const duet = [
    { id: 'e1', title: 'Anthropic unveils Claude Duet AI agent app', publisher: 'The Economic Times', ...at('2026-10-22T14:11:00Z') },
    { id: 'e2', title: 'Claude Duet app is Anthropic’s bet on agents', publisher: 'TechCrunch', ...at('2026-10-22T13:53:00Z') },
    { id: 'e3', title: 'Claude Duet Explained: Features, Availability and How Anthropic’s Proactive AI Agent Works', publisher: 'Gadgets 360', ...at('2026-10-24T02:30:00Z') },
    { id: 'e4', title: 'What is Claude Duet, Anthropic’s personal AI agent for the small business owner?', publisher: 'The Indian Express', ...at('2026-10-26T16:57:00Z') },
  ];
  assert.equal(productOf(duet[2].title, { known: new Set(['claude duet']) })?.key, 'claude duet');
  assert.notEqual(productOf(duet[2].title)?.key, 'claude explained', 'without the story known, no made-up name');
  const story = storyOf(duet);
  assert.equal(story.bigStory?.lane, 'personal AI agents');
  assert.equal(story.bigStory.outlets, 3, 'ET, TechCrunch and Gadgets 360 within 48 h');

  const db = freshDb('model-launches-stale');
  try {
    const settings = settingsFor(db);
    const byTag = insertAll(db);
    const ev = byTag.get('How to continue a GitHub Copilot app session in VS Code|GitHub');
    const id = newId('top');
    db.run(
      `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, evidence_ids_json, demand_json, cluster_key, origin, expires_at, created_at, updated_at)
       VALUES (?, ?, 'news', 'ai-news', 'students', 'What changed?', 'time_sensitive', 'candidate', ?, ?, ?, 'research', '2026-11-06T00:00:00.000Z', '2026-10-20T00:00:00.000Z', '2026-10-20T00:00:00.000Z')`,
      id, ev.title, JSON.stringify([ev.id]), JSON.stringify({ story: { key: 'github', label: 'GitHub' } }), `ev:${ev.id}`,
    );
    rescoreTopic(db, id, settings, { now: NOW });
    assert.equal(parseJson(db.get('SELECT demand_json FROM topics WHERE id = ?', id).demand_json, {}).story, undefined, 'the stale "github" story is gone');
  } finally {
    db.close();
  }
});

test('repair keeps an id whose article row is gone, and only moves the articles that do not belong', () => {
  const db = freshDb('model-launches-missing');
  try {
    const settings = settingsFor(db);
    const byTag = insertAll(db);
    const gmail = byTag.get('Now Google says it might use your Gmail and Google Photos data to target ads|The Verge');
    const tesla = byTag.get('Tesla gave up the EV crown. Now it wants to win the autonomy race.|Ars Technica');
    const id = newId('top');
    db.run(
      `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
       VALUES (?, ?, 'news', 'ai-news', 'students', 'What changed?', 'time_sensitive', 'candidate', ?, ?, 'research', '2026-11-06T00:00:00.000Z', '2026-10-24T00:00:00.000Z', '2026-10-24T00:00:00.000Z')`,
      id, gmail.title, JSON.stringify([gmail.id, 'ev_row_deleted_long_ago', tesla.id]), `ev:${gmail.id}`,
    );
    assert.equal(repairStoryMembers(db, settings, NOW).moved, 1);
    assert.deepEqual(parseJson(db.get('SELECT evidence_ids_json FROM topics WHERE id = ?', id).evidence_ids_json, []), [gmail.id, 'ev_row_deleted_long_ago']);
  } finally {
    db.close();
  }
});

test('news ages: older than a day counts less (the same story at 1 day vs 9 days); evergreen topics never age', () => {
  const ev = (h) => [{ publisher: 'TechCrunch', trust_tier: 'reputable', is_vendor: false, status: 'active', published_at: new Date(NOW.getTime() - h * 3_600_000).toISOString(), claims: [] }];
  const topic = { title: 'How to use the new Gemini Live in Hindi', kind: 'time_sensitive' };
  const day = scoreTopic(topic, ev(20), { now: NOW, history: [] });
  const old = scoreTopic(topic, ev(9 * 24), { now: NOW, history: [] });
  assert.ok(old.score <= day.score * 0.6, `${day.score} → ${old.score}`);
  assert.match(old.breakdown.recency.reason, /old/);
  assert.equal(day.breakdown.recency, undefined, 'fresh news: no recency line');
  const green = { title: 'How to write a good prompt', kind: 'evergreen' };
  assert.equal(scoreTopic(green, ev(9 * 24), { now: NOW, history: [] }).score, scoreTopic(green, ev(20), { now: NOW, history: [] }).score);
  // Deals are shopping, not news.
  const deal = scoreTopic({ title: 'Deals: Pixel Watch 5 up to $150 off, Pixel 11 Pro Fold $420 off', kind: 'time_sensitive' }, ev(20), { now: NOW, history: [] });
  const news = scoreTopic({ title: 'Google launches Pixel Watch 5 with a Gemini assistant', kind: 'time_sensitive' }, ev(20), { now: NOW, history: [] });
  assert.ok(deal.score < news.score - 0.05, `deal ${deal.score} vs news ${news.score}`);
});

test('the Telegram message names the AI-models lane in plain Hinglish', () => {
  const text = bigStoryText({ title: 'Gemini 4 Carbon: Our next frontier model', bigStory: { lane: 'AI models', outlets: 3 } });
  assert.match(text, /AI models/);
  assert.match(text, /3 trusted outlets/);
});
