// P1: Channel-fit lane classification, pillar mapping, C4 demand.fit storage.
// RED: all tests fail until fit.js + score.js + collector.js changes are in place.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { channelFit, laneToPillar } from '../src/research/fit.js';
import { freshDb, settingsFor } from './helpers.js';
import { rescoreTopic, upsertTopicsFromEvidence } from '../src/research/collector.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { parseJson, nowIso } from '../src/core/util.js';

// ── lane classification table ────────────────────────────────────────────────
const LANE_CASES = [
  // AI trick lane: how-to + AI term
  { title: '4 legit ways to use paid AI models for free right now', lane: 'ai_trick' },
  { title: 'How to get ChatGPT to summarise a 50-page PDF in 30 seconds', lane: 'ai_trick' },
  // AI use-case lane: availability / use case
  { title: 'Claude Duet AI Assistant Now Available in India in Research Preview', lane: 'ai_use' },
  { title: 'Best AI Meeting Note-Taking Apps for Hindi and English Transcription', lane: 'ai_use' },
  // AI impact: limits, pricing, India
  { title: 'OpenAI says heavy ChatGPT users may hit limits sooner as it merges Chat and Work', lane: 'ai_impact' },
  { title: 'Google AI Pro subscription launches in India at ₹1,999 per month', lane: 'ai_impact' },
  // AI safety
  { title: 'Anthropic denies that Claude is trained to sabotage work', lane: 'ai_safety' },
  // AI launch
  { title: 'Introducing GPT-6.2 Astra and Sol', lane: 'ai_launch' },
  // AI industry (legal, enterprise)
  { title: 'OpenAI countersues Apple, accuses iPhone maker of stealing trade secrets', lane: 'ai_industry' },
  // Tech security (consumer)
  { title: 'pCloud confirms password manager hack after suspicious login alerts', lane: 'tech_security' },
  // Tech fix
  { title: "WhatsApp rolls out long-awaited 'schedule messages' feature: Here's how to use it", lane: 'tech_fix' },
  // Tech
  { title: 'Telegram issues security warning to iPhone users running older iOS versions', lane: 'tech' },
  // Brand-only test (my addition): nvidia without a real AI term is tech, NOT ai_news
  { title: 'NVIDIA RTX Spark Compact Desktops Out Now', lane: 'tech' },
  // Off-channel
  { title: "How to remove stubborn shower glass stains that won't scrub off", lane: 'off' },
  { title: 'The Amazfit Active Max hits its lowest price ever at $118.99 today', lane: 'off' },
  { title: 'Tilapia are multi-jawed monsters', lane: 'off' },
  { title: 'Computer Disease (2020)', lane: 'off' },
  { title: 'The original Harry Potter movies are leaving streaming', lane: 'off' },
  { title: 'M 5.0 earthquake - 5 km SW of Manhattan Beach, CA', lane: 'off' },
  { title: 'Lua as a Query Language', lane: 'off' },
];

for (const { title, lane, publisher = '' } of LANE_CASES) {
  test(`channelFit lane: "${title.slice(0, 65)}" → ${lane}`, () => {
    const result = channelFit({ title, publisher });
    assert.equal(
      result.lane,
      lane,
      `expected ${lane}, got ${result.lane} (why: ${result.why?.join(', ') || 'none'})`
    );
  });
}

// AI only in summary → tech, not AI lane
test('channelFit: AI only in summary → tech lane, not AI lane', () => {
  const result = channelFit({
    title: 'HMD Rise launched in India',
    summary: 'The phone uses AI features for photography.',
    publisher: '',
  });
  assert.equal(result.lane, 'tech', `AI-in-summary-only should be tech, got ${result.lane}`);
});

// A device's new price in India is buying news for his viewers (tech lane), not a shopping deal; US store deals stay off.
test('channelFit: an India price change of a device is tech; a US store deal is still off', () => {
  assert.equal(channelFit({ title: 'Apple iPhone 17 Pro price cut in India: new price and offers', publisher: 'Mint' }).lane, 'tech');
  assert.equal(channelFit({ title: 'The Amazfit Active Max hits its lowest price ever at $118.99 on Amazon' }).lane, 'off');
  assert.equal(channelFit({ title: "Save 15% on DJI's Osmo Pocket 3 Creator Combo and film steadier videos" }).lane, 'off');
});

// Brand-only: vendor name without real AI term must NOT be in any AI lane
test('channelFit: nvidia alone must not trigger an AI lane', () => {
  const result = channelFit({ title: 'NVIDIA RTX Spark Compact Desktops Out Now' });
  const aiLanes = new Set(['ai_trick', 'ai_use', 'ai_impact', 'ai_safety', 'ai_launch', 'ai_news', 'ai_industry']);
  assert.ok(!aiLanes.has(result.lane), `nvidia alone should not put a topic in ${result.lane}`);
});

// ── laneToPillar mapping ─────────────────────────────────────────────────────
test('laneToPillar: ai_trick → tutorial / ai-in-30', () => {
  assert.deepEqual(laneToPillar('ai_trick'), { pillar: 'tutorial', series: 'ai-in-30' });
});
test('laneToPillar: ai_use → tutorial / one-tool-one-task', () => {
  assert.deepEqual(laneToPillar('ai_use'), { pillar: 'tutorial', series: 'one-tool-one-task' });
});
test('laneToPillar: tech_fix → tutorial / tech-fix', () => {
  assert.deepEqual(laneToPillar('tech_fix'), { pillar: 'tutorial', series: 'tech-fix' });
});
test('laneToPillar: ai_news → news / ai-news (default)', () => {
  assert.deepEqual(laneToPillar('ai_news'), { pillar: 'news', series: 'ai-news' });
});
test('laneToPillar: off → news / ai-news (default fallback)', () => {
  assert.deepEqual(laneToPillar('off'), { pillar: 'news', series: 'ai-news' });
});

// ── C4: rescoreTopic stores pillar and demand fields ─────────────────────────
const NOW = new Date('2026-11-29T10:00:00Z');

function insertAndGetTopic(db, settings, titleOverride) {
  const record = {
    source_id: null,
    url: `https://example.com/fit-${Math.random().toString(36).slice(2)}`,
    publisher: 'TechCrunch',
    title: titleOverride,
    summary: 'AI tips and tricks for everyday use.',
    published_at: NOW.toISOString(),
    retrieved_at: NOW.toISOString(),
    trust_tier: 'reputable',
    is_vendor: false,
  };
  const ev = insertEvidence(db, record, heuristicExtract(record));
  upsertTopicsFromEvidence(db, [ev], settings, NOW);
  return db.get("SELECT * FROM topics WHERE status = 'candidate' ORDER BY created_at DESC LIMIT 1");
}

test('rescoreTopic: ai_trick topic gets pillar=tutorial after rescore', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const topic = insertAndGetTopic(db, settings, '5 ways to use ChatGPT settings that most people miss');
  rescoreTopic(db, topic.id, settings, { now: NOW });
  const updated = db.get('SELECT * FROM topics WHERE id = ?', topic.id);
  assert.equal(updated.pillar, 'tutorial',
    `ai_trick topic should have pillar=tutorial after rescore, got ${updated.pillar}`);
});

test('rescoreTopic: selected topic pillar does not change on rescore', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const topic = insertAndGetTopic(db, settings, '5 ways to use ChatGPT settings that most people miss');
  db.run("UPDATE topics SET status = 'selected', pillar = 'my-custom-pillar' WHERE id = ?", topic.id);
  rescoreTopic(db, topic.id, settings, { now: NOW });
  const updated = db.get('SELECT * FROM topics WHERE id = ?', topic.id);
  assert.equal(updated.pillar, 'my-custom-pillar',
    'selected topic pillar must not change on rescore');
});

test('rescoreTopic: demand.fit is stored after rescore', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const topic = insertAndGetTopic(db, settings, 'ChatGPT can now analyze your documents in India for free');
  rescoreTopic(db, topic.id, settings, { now: NOW });
  const updated = db.get('SELECT * FROM topics WHERE id = ?', topic.id);
  const demand = parseJson(updated.demand_json, {});
  assert.ok(demand.fit, 'demand.fit should be stored after rescore');
  assert.ok(typeof demand.fit.lane === 'string', 'demand.fit.lane should be a string');
  assert.ok(typeof demand.fit.fit === 'number', 'demand.fit.fit should be a number');
});

test('rescoreTopic: demand.contentCategory is stored after rescore', () => {
  const db = freshDb();
  const settings = settingsFor(db);
  const topic = insertAndGetTopic(db, settings, 'How to use ChatGPT to organize your Gmail inbox automatically');
  rescoreTopic(db, topic.id, settings, { now: NOW });
  const updated = db.get('SELECT * FROM topics WHERE id = ?', topic.id);
  const demand = parseJson(updated.demand_json, {});
  assert.ok(typeof demand.contentCategory === 'string',
    `demand.contentCategory should be stored after rescore, got ${typeof demand.contentCategory}`);
});
