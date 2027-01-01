// News radar, 1 Jan 2027: one product is not one piece of news. The live Ideas page showed a story of three articles, "Key findings from
// study", "LiteLLM Master Key" and "Key Specifications", joined because each title has "Key". Of 169 live pairs joined by a name alone, 121
// were different news, and wrong joins had raised "big story" alerts for "RAM" and "Hackers". The name alone joins while it is new in the
// news (the days of a launch); a name the news knew before also needs a headline that is a little alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { mergeStoryFamilies, repairStoryMembers, upsertTopicsFromEvidence } from '../src/research/collector.js';
import { storyOf } from '../src/research/story.js';
import { parseJson } from '../src/core/util.js';

const DAY = 86_400_000;
const NOW = new Date();
const daysAgo = (n) => new Date(NOW.getTime() - n * DAY);

const article = (db, title, at, publisher = 'The Verge') => {
  const record = { source_id: null, url: `https://news.example/${encodeURIComponent(`${publisher} ${title}`)}`, publisher, title, summary: '', published_at: at.toISOString(),
    retrieved_at: at.toISOString(), trust_tier: 'reputable', is_vendor: false };
  return insertEvidence(db, record, heuristicExtract(record));
};
/** One research run: the articles of one moment are stored, put into topics, and the topics are repaired and merged, as the collector does. */
const run = (db, settings, at, ...titles) => {
  const rows = titles.map((t) => article(db, ...(Array.isArray(t) ? [t[0], at, t[1]] : [t, at])));
  upsertTopicsFromEvidence(db, rows, settings, at);
  repairStoryMembers(db, settings, at);
  mergeStoryFamilies(db, at);
  return rows;
};
/** The open topics as lists of titles, the first article first. */
const stories = (db) => db.all("SELECT evidence_ids_json FROM topics WHERE status = 'candidate' ORDER BY rowid")
  .map((t) => parseJson(t.evidence_ids_json, []).map((id) => db.get('SELECT title FROM evidence WHERE id = ?', id).title));
const setup = () => { const db = freshDb('same-product'); return { db, settings: settingsFor(db) }; };

const KEY_WORD = ['What happens when you challenge AI chatbots’ medical advice? Key findings from study',
  'React2Shell Attacker Steals LiteLLM Master Key, Creates Virtual Key With $1 Million Budget',
  'Vivo T6 Lite 5G India Launch Date Announced; Key Specifications, Colour Options Revealed'];

test('a word the news has always used joins nothing: the three "Key" headlines of the live page are three stories', () => {
  const { db, settings } = setup();
  article(db, 'Budget 2026: Key Takeaways for phone buyers', daysAgo(40));
  run(db, settings, daysAgo(2), KEY_WORD[0]);
  run(db, settings, daysAgo(1), KEY_WORD[1]);
  run(db, settings, NOW, KEY_WORD[2]);
  assert.deepEqual(stories(db), KEY_WORD.map((t) => [t]));
});

test('a product known for weeks: the same news joins it, other news about it starts its own story', () => {
  const { db, settings } = setup();
  article(db, 'Docker Desktop gets a faster start on Windows', daysAgo(60));
  run(db, settings, daysAgo(2), 'Docker Hub outage breaks builds for hours');
  run(db, settings, daysAgo(1), ['Docker Hub outage is over, builds work again', 'The Register'], 'I replaced Docker with Podman on my home server');
  assert.deepEqual(stories(db), [
    ['Docker Hub outage breaks builds for hours', 'Docker Hub outage is over, builds work again'],
    ['I replaced Docker with Podman on my home server'],
  ]);
});

test('a new product: its articles are one story however they are worded, and stay one on every later run', () => {
  const { db, settings } = setup();
  article(db, 'Meta opens a new data center in Texas', daysAgo(50));
  const first = 'Meta’s cute, creepy Zumo AI agent is here';
  run(db, settings, daysAgo(12), first);
  run(db, settings, daysAgo(11), ['Zumo crosses 10 million downloads in a day', 'TechCrunch']);
  run(db, settings, daysAgo(3), ['Why I stopped letting Zumo read my inbox', 'Wired']);
  run(db, settings, NOW, 'An unrelated story about solar panels');
  assert.deepEqual(stories(db)[0], [first, 'Zumo crosses 10 million downloads in a day', 'Why I stopped letting Zumo read my inbox']);
  assert.equal(stories(db).length, 2);
});

test('a word written small in old headlines is no old name: the product that takes it is new', () => {
  const { db, settings } = setup();
  article(db, 'How to draw a comet with plain pencils', daysAgo(40));
  run(db, settings, daysAgo(2), 'OpenAI launches Comet, a browser that works for you');
  run(db, settings, daysAgo(1), ['Hands-on: a week with Comet instead of Chrome', 'Wired']);
  assert.equal(stories(db).length, 1);
});

test('repair: a topic that already holds other news gives it back, the merged topic stands again, and the next run changes nothing', () => {
  const { db, settings } = setup();
  article(db, 'Budget 2026: Key Takeaways for phone buyers', daysAgo(40));
  const rows = KEY_WORD.map((t, i) => article(db, t, daysAgo(3 - i)));
  // As it stood on the live page: the first topic holds all three articles, the second article's own topic was merged into it.
  upsertTopicsFromEvidence(db, [rows[0]], settings, daysAgo(3));
  const holder = db.get("SELECT id FROM topics WHERE cluster_key = ?", `ev:${rows[0].id}`).id;
  db.run('UPDATE topics SET evidence_ids_json = ?, demand_json = ? WHERE id = ?', JSON.stringify(rows.map((r) => r.id)), JSON.stringify({ story: { key: 'key', label: 'Vivo Key' } }), holder);
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, evidence_ids_json, cluster_key, demand_json, origin, created_at, updated_at)
    VALUES ('top_merged', ?, 'news', 'ai-news', 'time_sensitive', 'merged', ?, ?, ?, 'research', ?, ?)`,
  rows[1].title, JSON.stringify([rows[1].id]), `ev:${rows[1].id}`, JSON.stringify({ mergedInto: holder }), daysAgo(2).toISOString(), daysAgo(2).toISOString());

  assert.deepEqual(repairStoryMembers(db, settings, NOW), { moved: 2, topics: 1 });
  assert.equal(mergeStoryFamilies(db, NOW), 0, 'the same word does not merge them again');
  assert.deepEqual(stories(db).map((s) => s.length), [1, 1, 1]);
  assert.equal(db.get("SELECT status FROM topics WHERE id = 'top_merged'").status, 'candidate');
  assert.deepEqual(repairStoryMembers(db, settings, NOW), { moved: 0, topics: 0 });
});

test('merge: topics about a product known for weeks become one story only when their headlines are alike', () => {
  const { db, settings } = setup();
  article(db, 'DoorDash adds a tip reminder', daysAgo(45));
  const add = (id, title) => {
    const e = article(db, title, daysAgo(1));
    db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, evidence_ids_json, cluster_key, origin, created_at, updated_at) VALUES (?, ?, 'news', 'ai-news', 'time_sensitive', 'candidate', ?, ?, 'research', ?, ?)`,
      id, title, JSON.stringify([e.id]), `ev:${e.id}`, daysAgo(1).toISOString(), daysAgo(1).toISOString());
  };
  add('top_a', 'Hackers stole customer data from DoorDash systems');
  add('top_b', 'DoorDash says hackers stole the data of customers');
  add('top_c', 'Instinct and DoorDash team up for deliveries by agents');
  assert.equal(mergeStoryFamilies(db, NOW), 1);
  assert.deepEqual(db.all('SELECT id FROM topics WHERE status = ? ORDER BY id', 'candidate').map((t) => t.id), ['top_a', 'top_c']);
});

test('a new version of a known product is new: its launch is one story, and news about the old one stays outside', () => {
  const { db, settings } = setup();
  article(db, 'Google brings Nano Banana 2 to Search', daysAgo(60));
  run(db, settings, daysAgo(1), 'Introducing Nano Banana 3 and a fresh new image experience in Gemini');
  run(db, settings, NOW, ['Google’s Nano Banana 3 can now edit text inside your photos', 'Wired'], ['Ten prompts that still work with Nano Banana 2', 'CNET']);
  assert.deepEqual(stories(db).map((s) => s.length), [2, 1]);
});

test('an article with two product names joins the story whose news it is, not the one of the name it writes first', () => {
  const { db, settings } = setup();
  article(db, 'Google Search gets a dark theme', daysAgo(50));
  run(db, settings, daysAgo(2), 'Google Search now shows train times in five more cities', 'Introducing Zumo Banana, a new way to draw in Gemini');
  run(db, settings, daysAgo(1), 'Create and edit pictures in Search with Zumo Banana today');
  assert.deepEqual(stories(db).map((s) => s.length), [1, 2]);
});

test('a big lab’s image model is a model launch too: three outlets in 48 hours make it a big story', () => {
  const at = (h) => new Date(Date.parse('2026-12-09T00:00:00Z') + h * 3_600_000).toISOString();
  const told = (title, publisher, h) => ({ id: publisher, title, publisher, summary: '', trust_tier: 'reputable', is_vendor: 0, status: 'active', published_at: at(h) });
  const story = storyOf([
    told('Google unveils Nano Banana 3 image model supporting transparency and layers', 'Ars Technica', 1),
    told('Google’s Nano Banana 3 adds layers to take on pro image editing', 'TechCrunch', 3),
    told('Google rolling out Nano Banana 3 with precise control, new Gemini app image editor', '9to5Google', 9),
  ]);
  assert.equal(story.bigStory?.lane, 'AI models');
  assert.equal(story.bigStory.outlets, 3);
});

test('repair: a story still open after two weeks is cleaned too, as it is still on his page', () => {
  const { db, settings } = setup();
  article(db, 'Docker Desktop gets a faster start on Windows', daysAgo(60));
  const rows = [article(db, 'Docker Hub outage breaks builds for hours', daysAgo(20)), article(db, 'I replaced Docker with Podman on my home server', daysAgo(3))];
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, evidence_ids_json, cluster_key, origin, created_at, updated_at) VALUES ('top_old', ?, 'news', 'ai-news', 'time_sensitive', 'candidate', ?, ?, 'research', ?, ?)`,
    rows[0].title, JSON.stringify(rows.map((r) => r.id)), `ev:${rows[0].id}`, daysAgo(20).toISOString(), daysAgo(20).toISOString());
  assert.deepEqual(repairStoryMembers(db, settings, NOW), { moved: 1, topics: 1 });
  assert.deepEqual(stories(db), [[rows[0].title], [rows[1].title]]);
});
