// news-radar: stories, not single articles (25 Oct 2026). Meta Muse, OpenAI Dots and Claude Duet were collected but never
// surfaced: each article became its own topic (0.41–0.61) under a top-10 cutoff of 0.706, and they expired unseen.
// Now articles about one product join one story (with its sub-events), coverage by many trusted outlets raises the
// score, a personal-AI-agent launch covered by 3+ trusted outlets in 48 h gets the big-story lane and is not expired
// before he has seen it, and follow-ups attach to the story.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { expireTopics, markBigStoriesSeen, mergeStoryFamilies, rescoreTopic, upsertTopicsFromEvidence } from '../src/research/collector.js';
import { eventOf, productOf, storyOf } from '../src/research/story.js';
import { scoreTopic } from '../src/research/score.js';
import { bigStoryLane, whyUp } from '../public/js/picks.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/agent-launches.json', import.meta.url), 'utf8'));
const NOW = new Date(FIX.now);
const CUTOFF = FIX.liveTop10Cutoff;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

function insert(db, rows) {
  return rows.map((r) => {
    const record = { source_id: null, url: `https://${slug(r.publisher)}.example/${slug(r.title)}`, publisher: r.publisher, title: r.title, summary: '', published_at: r.published_at, retrieved_at: nowIso(), trust_tier: r.trust_tier, is_vendor: Boolean(r.is_vendor) };
    return insertEvidence(db, record, heuristicExtract(record));
  });
}

const candidates = (db) => db.all("SELECT * FROM topics WHERE status = 'candidate'").map((t) => ({ ...t, demand: parseJson(t.demand_json, {}), breakdown: parseJson(t.score_breakdown_json, {}), evidenceIds: parseJson(t.evidence_ids_json, []) }));

function research(db, settings, rows, now = NOW) {
  upsertTopicsFromEvidence(db, insert(db, rows), settings, now);
  mergeStoryFamilies(db, now);
  for (const t of candidates(db)) rescoreTopic(db, t.id, settings, { now });
  return candidates(db);
}

const storyTopic = (topics, key) => topics.filter((t) => t.demand.story?.key === key);

test('one product, one story: the live titles name Meta Muse, OpenAI Dots and Claude Duet', () => {
  const keys = {
    "All the latest news on Meta's cute, creepy Muse AI agent": 'muse',
    "Meta's Muse launches on iPad just a month after its mobile debut": 'muse',
    'Meta releases Muse Wonder AI models to challenge Anthropic and OpenAI': 'muse',
    'Welcome Muse Spark Open: open-weight frontier multimodal models': 'muse',
    'Meta pauses Muse sharing after researchers find AI chats on the web': 'muse',
    'OpenAI launches Dots that keep working without user prompts, plus other DevDay updates': 'dots',
    'Introducing dots': 'dots',
    'Anthropic unveils Claude Duet AI agent app': 'claude duet',
  };
  for (const [title, key] of Object.entries(keys)) assert.equal(productOf(title)?.key, key, title);
  assert.equal(productOf("Meta's Muse launches on iPad just a month after its mobile debut").company, 'Meta');
  assert.equal(productOf('Introducing dots', { publisher: 'OpenAI' }).company, 'OpenAI');
  assert.equal(productOf('Google launches Gemini Live in Hindi for Android users')?.key, 'gemini live', 'a brand with its product name is a story');
  // A big brand alone (ChatGPT, WhatsApp, Copilot) is not a story of its own: every week has ten of those.
  assert.equal(productOf('How to use ChatGPT voice mode on WhatsApp: a step-by-step guide'), null);
  assert.equal(productOf('ChatGPT gets a new memory feature'), null);
  assert.equal(productOf('Microsoft Copilot gets a free study mode for students in India'), null);
  assert.equal(productOf('Widespread PHP Flaw May Cause Many Site Outages Today')?.key ?? null, productOf('PHP issues emergency patches for two critical flaws')?.key ?? null, 'a Title Case headline keys on its real name, not its first word');
});

test('each article of a story is a sub-event: launch, model release, incident, milestone, availability', () => {
  assert.equal(eventOf('Meta launches Muse, a personal AI agent, on Android and iPhone'), 'launch');
  assert.equal(eventOf('Meta releases Muse Wonder AI models to challenge Anthropic and OpenAI'), 'model');
  assert.equal(eventOf('Meta pauses Muse sharing after researchers find AI chats on the web'), 'incident');
  assert.equal(eventOf("Meta's Muse crosses 10 million downloads in its first month"), 'milestone');
  assert.equal(eventOf("Meta's Muse isn't available in India yet, here's why"), 'availability');
});

test('Muse, Dots and Claude Duet each become ONE surfaced story above the live cutoff, all "personal AI agents"', () => {
  const db = freshDb('stories');
  try {
    const settings = settingsFor(db);
    const topics = research(db, settings, FIX.evidence);
    for (const [key, n] of [['muse', 10], ['dots', 5], ['claude duet', 3]]) {
      const found = storyTopic(topics, key);
      assert.equal(found.length, 1, `${key}: one story, got ${found.length}`);
      const t = found[0];
      assert.equal(t.evidenceIds.length, n, `${key}: every article joins it`);
      assert.equal(t.demand.story.theme, 'personal AI agents', key);
      assert.ok(t.score > CUTOFF, `${key}: ${t.score} > ${CUTOFF}`);
    }
    const muse = storyTopic(topics, 'muse')[0];
    for (const e of ['launch', 'model', 'incident', 'milestone', 'availability']) assert.ok(muse.demand.story.events[e]?.length, `Muse sub-event: ${e}`);
    assert.match(muse.demand.story.label, /Meta Muse/);
    // A story covered by many outlets never sits under a single article.
    const singles = topics.filter((t) => !t.demand.story?.key || !['muse', 'dots', 'claude duet'].includes(t.demand.story.key));
    assert.equal(singles.length, 3, 'the three unrelated articles stay apart');
    for (const s of singles) for (const key of ['muse', 'dots']) assert.ok(storyTopic(topics, key)[0].score > s.score, `${key} above "${s.title}" (${s.score})`);
  } finally {
    db.close();
  }
});

test('coverage drives importance: the same story with 8 trusted outlets outranks it with one', () => {
  const one = [{ publisher: 'TechCrunch', trust_tier: 'reputable', is_vendor: false, status: 'active', published_at: '2026-10-24T10:00:00Z', claims: [] }];
  const eight = ['TechCrunch', 'The Verge', 'Reuters', 'Wired', 'CNBC', 'Engadget', 'Mint', 'Gadgets 360'].map((publisher) => ({ ...one[0], publisher }));
  const topic = { title: 'Anthropic unveils Claude Duet AI agent app', kind: 'time_sensitive' };
  const a = scoreTopic(topic, one, { now: NOW, history: [] });
  const b = scoreTopic(topic, eight, { now: NOW, history: [] });
  assert.ok(b.score - a.score >= 0.2, `${a.score} → ${b.score}`);
  assert.match(b.breakdown.coverage.reason, /8 trusted outlets/);
  assert.equal(a.breakdown.coverage, undefined, 'one outlet: no coverage line');
});

test('the big-story lane: a personal-AI-agent launch covered by 3+ trusted outlets in 48 h is shown, and kept until he has seen it', () => {
  const db = freshDb('stories-lane');
  try {
    const settings = settingsFor(db);
    research(db, settings, FIX.evidence);
    const lane = bigStoryLane(candidates(db));
    assert.deepEqual(lane.map((t) => t.demand.story.key).sort(), ['claude duet', 'dots', 'muse']);
    const duet = lane.find((t) => t.demand.story.key === 'claude duet');
    assert.equal(duet.demand.bigStory.outlets, 3);
    assert.match(whyUp(duet, NOW.getTime()), /Claude Duet/);
    assert.match(whyUp(duet, NOW.getTime()), /Big story/i);

    // Past its expiry, unseen: kept. Once he has seen it: expired as usual.
    const later = new Date('2026-11-05T00:00:00Z');
    expireTopics(db, later);
    assert.ok(storyTopic(candidates(db), 'claude duet').length === 1, 'not expired before he saw it');
    markBigStoriesSeen(db, [duet.id], later);
    expireTopics(db, new Date('2026-11-05T00:01:00Z'));
    assert.equal(storyTopic(candidates(db), 'claude duet').length, 0, 'seen once: expires as usual');
  } finally {
    db.close();
  }
});

test('follow-ups attach to the story, days later, instead of becoming new low-scoring orphans', () => {
  const db = freshDb('stories-followup');
  try {
    const settings = settingsFor(db);
    research(db, settings, FIX.evidence);
    const before = storyTopic(candidates(db), 'muse')[0];
    const later = new Date('2026-10-29T12:00:00Z');
    const after = research(db, settings, [{ title: "Meta's Muse adds group chats in its first big update", publisher: 'The Verge', trust_tier: 'reputable', published_at: '2026-10-29T09:00:00Z' }], later);
    const muse = storyTopic(after, 'muse');
    assert.equal(muse.length, 1);
    assert.equal(muse[0].id, before.id);
    assert.equal(muse[0].evidenceIds.length, before.evidenceIds.length + 1);
    assert.ok(muse[0].expires_at > before.expires_at, 'the story lives on with its newest article');
  } finally {
    db.close();
  }
});

test('topics already split by title (as in the live database) are merged into one story', () => {
  const db = freshDb('stories-merge');
  try {
    const settings = settingsFor(db);
    const rows = insert(db, FIX.evidence.filter((e) => e.story === 'muse').slice(0, 4));
    for (const ev of rows) {
      db.run(`INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
              VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.5, ?, ?, 'research', ?, ?, ?)`, newId('top'), ev.title, JSON.stringify([ev.id]), `ev:${ev.id}`, '2026-10-30T00:00:00Z', nowIso(), nowIso());
    }
    mergeStoryFamilies(db, NOW);
    const open = candidates(db);
    assert.equal(open.length, 1);
    assert.equal(open[0].evidenceIds.length, 4);
    const merged = db.all("SELECT demand_json FROM topics WHERE status = 'merged'").map((t) => parseJson(t.demand_json, {}));
    assert.equal(merged.length, 3);
    assert.ok(merged.every((d) => d.mergedInto === open[0].id));
    for (const t of candidates(db)) rescoreTopic(db, t.id, settings, { now: NOW });
  } finally {
    db.close();
  }
});

test('storyOf: the story of a set of articles, with its label, sub-events, theme and trusted outlets', () => {
  const rows = FIX.evidence.filter((e) => e.story === 'duet').map((e) => ({ ...e, status: 'active' }));
  const s = storyOf(rows);
  assert.equal(s.key, 'claude duet');
  assert.equal(s.label, 'Claude Duet');
  assert.equal(s.theme, 'personal AI agents');
  assert.equal(s.trustedOutlets, 3);
  assert.equal(s.bigStory?.outlets, 3);
});

// P1 (C2): "black" is GENERIC — Black Friday titles must not share that story key,
// and a deals-only cluster must never become bigStory.
test('story key: black friday titles do not share the key "black"', () => {
  const key1 = productOf('Black Friday deals: Pixel 11 discounts up to 40%')?.key ?? null;
  const key2 = productOf('Walmart teams up with Meta to bring Black Friday deals to AI agent Muse')?.key ?? null;
  assert.ok(key1 !== 'black', '"black" must not be a story key (it is now GENERIC)');
  assert.ok(key2 !== 'black', '"black" must not be a story key for the Muse deal title');
  if (key1 !== null && key2 !== null) {
    assert.notEqual(key1, key2, 'different stories must not share a key');
  }
});

test('storyOf: a deals-only cluster is never bigStory', () => {
  const evidence = [
    { id: 'ev1', title: "Samsung's Galaxy Watch 9 includes a free $50 Amazon gift card ahead of Black Friday", publisher: 'TechCrunch', trust_tier: 'primary', is_vendor: false, published_at: '2026-11-29T00:00:00Z', status: 'active' },
    { id: 'ev2', title: 'Black Friday sale: Samsung Galaxy S27 hits lowest price', publisher: 'The Verge', trust_tier: 'primary', is_vendor: false, published_at: '2026-11-29T01:00:00Z', status: 'active' },
    { id: 'ev3', title: 'Best Black Friday deals this weekend', publisher: 'Engadget', trust_tier: 'reputable', is_vendor: false, published_at: '2026-11-29T02:00:00Z', status: 'active' },
  ];
  const story = storyOf(evidence);
  assert.equal(story.bigStory, null, 'a deals-only cluster should never be bigStory');
});

test('the Ideas page shows the big-story lane above the picks; a merged topic never raises a "missed story" alert', () => {
  const view = readFileSync(new URL('../public/js/views/research.js', import.meta.url), 'utf8');
  assert.ok(view.indexOf('bigStoryLane(') > 0 && view.indexOf('bigStoryLane(') < view.indexOf('pickWeeklyTopics(allTopics'), 'the lane is filled before the picks');
  const core = readFileSync(new URL('../src/web/api-core.js', import.meta.url), 'utf8');
  assert.match(core, /status NOT IN \('candidate', 'selected', 'merged'\)/);
  const api = readFileSync(new URL('../src/web/api-content.js', import.meta.url), 'utf8');
  assert.match(api, /markBigStoriesSeen\(db/);
});
