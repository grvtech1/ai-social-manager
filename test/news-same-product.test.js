// News radar, 1 Jan 2027: one product is not one piece of news. The live Ideas page showed a story of three articles, "Key findings from
// study", "LiteLLM Master Key" and "Key Specifications", joined because each title has "Key". Of 169 live pairs joined by a name alone, 121
// were different news, and wrong joins had raised "big story" alerts for "RAM" and "Hackers". The name alone joins while it is new in the
// news (the days of a launch); a name the news knew before also needs a headline that is a little alike.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

/** Old headlines: a name the news has known for weeks. One alone would be a leak before a launch. */
const known = (db, ...titles) => titles.forEach((t, i) => article(db, t, daysAgo(60 - i * 7)));
const OLD_KEYS = ['Budget 2026: Key Takeaways for phone buyers', 'Five Key Features of the new Pixel', 'Key Dates for the spring sale', 'The Key Changes in Windows this month'];

const KEY_WORD = ['What happens when you challenge AI chatbots’ medical advice? Key findings from study',
  'React2Shell Attacker Steals LiteLLM Master Key, Creates Virtual Key With $1 Million Budget',
  'Vivo T6 Lite 5G India Launch Date Announced; Key Specifications, Colour Options Revealed'];

test('a word the news has always used joins nothing: the three "Key" headlines of the live page are three stories', () => {
  const { db, settings } = setup();
  known(db, ...OLD_KEYS);
  run(db, settings, daysAgo(2), KEY_WORD[0]);
  run(db, settings, daysAgo(1), KEY_WORD[1]);
  run(db, settings, NOW, KEY_WORD[2]);
  assert.deepEqual(stories(db), KEY_WORD.map((t) => [t]));
});

test('a product known for weeks: the same news joins it, other news about it starts its own story', () => {
  const { db, settings } = setup();
  known(db, 'Docker Desktop gets a faster start on Windows', 'Docker raises the price of its team plan', 'How I back up my Docker volumes', 'Docker and Podman compared');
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
  known(db, ...OLD_KEYS);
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
  known(db, 'DoorDash adds a tip reminder', 'DoorDash tests drones in Ohio', 'DoorDash raises its delivery fee', 'DoorDash opens in Austria');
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
  known(db, 'Google brings Nano Banana 2 to Search', 'Nano Banana 2 comes to Photos', 'Ten tricks for Nano Banana 2', 'Nano Banana 2 is free for students');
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

test('a leak weeks before does not make a launch old news: the real launches of October stay one big story each', () => {
  const at = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
  const rows = [...at('agent-launches').evidence ?? at('agent-launches'), ...at('model-launches-oct29').evidence].filter((r) => r.published_at);
  const last = Math.max(...rows.map((r) => Date.parse(r.published_at)));
  const { db, settings } = setup();
  const put = (r) => {
    const record = { source_id: null, url: `https://news.example/${encodeURIComponent(`${r.publisher} ${r.title}`)}`, publisher: r.publisher, title: r.title, summary: r.summary ?? '',
      published_at: r.published_at, retrieved_at: r.published_at, trust_tier: r.trust_tier ?? 'reputable', is_vendor: Boolean(r.is_vendor) };
    return insertEvidence(db, record, heuristicExtract(record));
  };
  const before = (title, days) => put({ title, publisher: 'The Information', published_at: new Date(last - days * DAY).toISOString() });
  before('Leak: OpenAI is building Dots, a small helper for your day', 32);
  before('Google is said to test Gemini 4 Carbon in secret', 32);
  const stored = [...new Map(rows.map((r) => [`${r.publisher}|${r.title}`, r])).values()].map(put).sort((a, b) => a.published_at.localeCompare(b.published_at));
  for (const e of stored) upsertTopicsFromEvidence(db, [e], settings, new Date(e.published_at));
  repairStoryMembers(db, settings, new Date(last));
  mergeStoryFamilies(db, new Date(last));
  const big = db.all("SELECT evidence_ids_json FROM topics WHERE status = 'candidate'")
    .map((t) => storyOf(parseJson(t.evidence_ids_json, []).map((id) => db.get('SELECT * FROM evidence WHERE id = ?', id)))).filter((x) => x.bigStory).map((x) => x.key);
  assert.ok(big.includes('dots'), `Dots is a big story: ${big}`);
  assert.ok(big.includes('carbon'), `Carbon is a big story: ${big}`);
});

test('a product written without a capital ("o5") is a name too', () => {
  const { db, settings } = setup();
  run(db, settings, daysAgo(2), 'OpenAI launches o5, its smartest reasoning model yet');
  run(db, settings, daysAgo(1), ['Why o5 is the first AI model that checks its own homework', 'Wired']);
  run(db, settings, NOW, ['Hands-on with o5: slower, but right more often', 'TechCrunch']);
  assert.deepEqual(stories(db).map((s) => s.length), [3]);
});

test('in a headline with a capital on every word, the words after the name are not part of it', () => {
  const { db, settings } = setup();
  for (const n of ['WordPress Plugin Hit By Flaw', 'WordPress Adds A New Editor', 'WordPress Turns Twenty Two']) article(db, n, daysAgo(60));
  run(db, settings, daysAgo(2), 'WordPress Gets AI Site Builder For Small Shops');
  run(db, settings, daysAgo(1), 'WordPress Gets Emergency Patch After Attacks');
  assert.deepEqual(stories(db).map((s) => s.length), [1, 1]);
});

test('a launch whose first headline leaves out the version is still one story', () => {
  const { db, settings } = setup();
  article(db, 'Google brings Zumo Banana 2 to Search', daysAgo(60));
  run(db, settings, daysAgo(2), 'Google’s Zumo Banana just got a lot better at text');
  run(db, settings, daysAgo(1), ['Google’s Zumo Banana 3 is better at text in pictures', 'Wired']);
  run(db, settings, NOW, ['Hands-on: Zumo Banana 3 edits my holiday photos', 'CNET'], ['Zumo Banana 3 arrives for everyone', 'The Hindu']);
  assert.deepEqual(stories(db).map((s) => s.length), [4]);
});

test('repair: the story ends with its own newest article, and an article past its days opens no new topic', () => {
  const { db, settings } = setup();
  for (let i = 0; i < 3; i += 1) article(db, `Docker tip number ${i} for a faster start`, daysAgo(60 + i));
  const max = settings.research.newsMaxAgeDays;
  const rows = [article(db, 'I replaced Docker with Podman on my home server', daysAgo(max - 1)), article(db, 'Docker Hub outage breaks builds for hours', daysAgo(max + 2)),
    article(db, 'Docker adds a dark theme to its desktop app', daysAgo(1))];
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at) VALUES ('top_d', ?, 'news', 'ai-news', 'time_sensitive', 'candidate', ?, ?, 'research', ?, ?, ?)`,
    rows[0].title, JSON.stringify(rows.map((r) => r.id)), `ev:${rows[0].id}`, new Date(NOW.getTime() + (max - 1) * DAY).toISOString(), daysAgo(max - 1).toISOString(), daysAgo(1).toISOString());
  assert.deepEqual(repairStoryMembers(db, settings, NOW), { moved: 2, topics: 1 });
  assert.deepEqual(stories(db), [[rows[0].title], [rows[2].title]], 'the old outage is in no open topic');
  assert.equal(db.get("SELECT expires_at FROM topics WHERE id = 'top_d'").expires_at.slice(0, 16), new Date(NOW.getTime() + DAY).toISOString().slice(0, 16));
});

test('repair leaves the monthly recap alone: its sources are different news on purpose', () => {
  const { db, settings } = setup();
  const rows = ['Google opens an office in Pune', 'A new law for delivery riders', 'Solar panels get cheaper'].map((t) => article(db, t, daysAgo(2)));
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, evidence_ids_json, cluster_key, origin, created_at, updated_at) VALUES ('top_recap', '3 changes that mattered', 'news', 'ai-news', 'time_sensitive', 'candidate', ?, 'recap:2026-12', 'recap', ?, ?)`,
    JSON.stringify(rows.map((r) => r.id)), daysAgo(1).toISOString(), daysAgo(1).toISOString());
  assert.deepEqual(repairStoryMembers(db, settings, NOW), { moved: 0, topics: 0 });
  assert.equal(stories(db)[0].length, 3);
});

test('a recap takes no article and no story in, and no story takes the recap: the story grows, the recap stays as it is', () => {
  const { db, settings } = setup();
  const [zumo, ...others] = ['Meta’s cute, creepy Zumo AI agent is here', 'Google Maps learns to park', 'Samsung folds a phone twice'].map((t) => article(db, t, daysAgo(3)));
  upsertTopicsFromEvidence(db, [zumo], settings, daysAgo(3));
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, evidence_ids_json, cluster_key, origin, created_at, updated_at) VALUES ('top_recap', 'Meta’s Zumo AI agent and 2 more changes that mattered', 'news', 'ai-news', 'time_sensitive', 'candidate', ?, 'recap:2026-12', 'recap', ?, ?)`,
    JSON.stringify([zumo, ...others].map((r) => r.id)), daysAgo(2).toISOString(), daysAgo(2).toISOString());
  run(db, settings, daysAgo(1), ['Zumo crosses 10 million downloads in a day', 'TechCrunch']);
  run(db, settings, NOW, ['Why I stopped letting Zumo read my inbox', 'Wired']);
  assert.deepEqual(stories(db).map((t) => t.length), [3, 3]);
  assert.deepEqual(stories(db)[1], [zumo, ...others].map((r) => r.title), 'the recap has its own three sources');
});

test('repair: an old article that left the wrong topic joins its own story when that is open', () => {
  const { db, settings } = setup();
  known(db, 'Docker Desktop gets a faster start on Windows', 'Docker raises the price of its team plan', 'How I back up my Docker volumes', 'Docker and Podman compared');
  const max = settings.research.newsMaxAgeDays;
  const outage = article(db, 'Docker Hub outage breaks builds for hours', daysAgo(1));
  upsertTopicsFromEvidence(db, [outage], settings, daysAgo(1));
  const podman = article(db, 'I replaced Docker with Podman on my home server', daysAgo(2)), old = article(db, 'Docker Hub outage breaks builds again', daysAgo(max + 2), 'The Register');
  db.run(`INSERT INTO topics (id, title, pillar, series, kind, status, evidence_ids_json, cluster_key, origin, created_at, updated_at) VALUES ('top_p', ?, 'news', 'ai-news', 'time_sensitive', 'candidate', ?, ?, 'research', ?, ?)`,
    podman.title, JSON.stringify([podman.id, old.id]), `ev:${podman.id}`, daysAgo(2).toISOString(), daysAgo(1).toISOString());
  assert.deepEqual(repairStoryMembers(db, settings, NOW), { moved: 1, topics: 1 });
  assert.deepEqual(stories(db).map((t) => t.length).sort(), [1, 2]);
});

test('the known limit: a word with only one or two old headlines and three new ones in two days counts as a launch', () => {
  const { db, settings } = setup();
  known(db, 'Signal tests a backup option', 'How to move Signal to a new phone');
  run(db, settings, daysAgo(1), ['I moved my family chat to Signal and nobody left', 'XDA'], ['A fake Signal app steals photos, warns agency', 'BleepingComputer']);
  run(db, settings, NOW, ['Three hidden settings in Signal worth knowing', 'CNET']);
  assert.deepEqual(stories(db).map((t) => t.length), [3], 'three different stories stand in one: the price of finding a launch after a leak');
});
