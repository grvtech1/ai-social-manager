// D-B: score tests — vendor-only penalty, reputable→medium confidence, category freshness,
// dismiss-count penalty capped at half the score.
// P1 (29 Nov): weights sum to 1; off-lane cap; trick-recency floor; big-story guard.
// RED: confirm failures before implementation.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreTopic, WEIGHTS, trickRecency, BIG_STORY_SCORE } from '../src/research/score.js';
import { heuristicExtract } from '../src/research/extract.js';

const NOW = new Date('2026-10-24T10:00:00Z');

// ── shared evidence fixtures ────────────────────────────────────────────────────────────────
function ev(overrides = {}) {
  return {
    trust_tier: 'reputable',
    is_vendor: false,
    publisher: 'TechCrunch',
    status: 'active',
    published_at: NOW.toISOString(),
    claims: [],
    ...overrides,
  };
}

const VENDOR_ONLY = [ev({ trust_tier: 'primary', is_vendor: true, publisher: 'OpenAI' })];
const INDEPENDENT = [ev({ publisher: 'TechCrunch' })];
const TWO_SOURCES = [
  ev({ publisher: 'TechCrunch' }),
  ev({ publisher: 'The Verge' }),
];
const MIXED = [
  ev({ trust_tier: 'primary', is_vendor: true, publisher: 'OpenAI' }),
  ev({ publisher: 'TechCrunch' }),
];

const BASE_CTX = { now: NOW, history: [], excludeTopics: [] };
const AI_TOPIC = { title: 'ChatGPT now available for free in India', kind: 'time_sensitive' };

test('score: vendor-only evidence is penalised; evidenceStrength drops below 0.65', () => {
  // Before fix: vendor-only = 1.0 * 0.8 = 0.80 (no independent source penalty)
  // After fix: vendor-only = 0.80 - 0.25 penalty = 0.55
  const { breakdown } = scoreTopic(AI_TOPIC, VENDOR_ONLY, BASE_CTX);
  const es = breakdown.evidenceStrength.value;
  assert.ok(es < 0.65, `vendor-only evidenceStrength should be < 0.65, got ${es}`);
});

test('score: mixed evidence (vendor + independent) scores higher than vendor-only', () => {
  const { breakdown: vo } = scoreTopic(AI_TOPIC, VENDOR_ONLY, BASE_CTX);
  const { breakdown: mix } = scoreTopic(AI_TOPIC, MIXED, BASE_CTX);
  assert.ok(
    mix.evidenceStrength.value > vo.evidenceStrength.value,
    'mixed source evidence must outscore vendor-only'
  );
});

test('score: vendor-only reason mentions the absence of independent coverage', () => {
  const { breakdown } = scoreTopic(AI_TOPIC, VENDOR_ONLY, BASE_CTX);
  const reason = breakdown.evidenceStrength.reason ?? '';
  assert.ok(
    reason.toLowerCase().includes('vendor'),
    `reason should mention "vendor", got: "${reason}"`
  );
});

test('score: two independent sources mentioned in evidenceStrength reason', () => {
  const { breakdown } = scoreTopic(AI_TOPIC, TWO_SOURCES, BASE_CTX);
  const reason = breakdown.evidenceStrength.reason ?? '';
  // After fix: the breakdown lists publisher names or notes independent coverage
  assert.ok(
    reason.includes('2') || reason.includes('publisher'),
    `2-source reason should mention count or publishers, got: "${reason}"`
  );
});

test('extract: reputable press gets medium confidence by default, not low', () => {
  // Before fix: heuristicExtract returns 'low' for reputable tier.
  // After fix: 'medium' (still not 'high' — that needs two sources to agree).
  const item = {
    publisher: 'The Verge',
    title: 'Gemini can now edit photos in Google Photos',
    summary: 'Google has launched photo editing in Gemini, available in India today.',
    is_vendor: false,
    trust_tier: 'reputable',
  };
  const result = heuristicExtract(item);
  assert.equal(result.confidence, 'medium',
    'reputable press should get medium confidence, not low');
});

test('extract: primary vendor source keeps medium confidence', () => {
  const item = {
    publisher: 'OpenAI',
    title: 'We are launching ChatGPT-5',
    summary: 'Available today for all users.',
    is_vendor: true,
    trust_tier: 'primary',
  };
  const result = heuristicExtract(item);
  assert.equal(result.confidence, 'medium', 'primary vendor keeps medium confidence');
});

test('extract: heuristicExtract never returns high for one source', () => {
  for (const tier of ['primary', 'reputable', 'community']) {
    const item = {
      publisher: 'Some Publisher',
      title: 'Some AI news',
      summary: 'Details here.',
      is_vendor: tier === 'primary',
      trust_tier: tier,
    };
    const result = heuristicExtract(item);
    assert.notEqual(result.confidence, 'high',
      `single-source ${tier} must not return 'high' confidence`);
  }
});

test('score: dismiss-count penalty is proportional and never exceeds halving', () => {
  // ctx.dismissCounts: { 'Publisher:category': count }
  // 0 dismissals → no penalty (baseline)
  const { score: baseline } = scoreTopic(AI_TOPIC, INDEPENDENT, { ...BASE_CTX });
  // 1 dismissal from TechCrunch in ai_tool category
  const { score: oneOff } = scoreTopic(AI_TOPIC, INDEPENDENT, {
    ...BASE_CTX,
    dismissCounts: { 'TechCrunch:ai_tool': 1 },
  });
  // 5+ dismissals should hit the floor of score/2
  const { score: maxOff } = scoreTopic(AI_TOPIC, INDEPENDENT, {
    ...BASE_CTX,
    dismissCounts: { 'TechCrunch:ai_tool': 5 },
  });

  assert.ok(oneOff < baseline, 'one dismissal reduces score');
  assert.ok(oneOff > baseline / 2, 'one dismissal does not halve score');
  // Scores are rounded to 3 decimal places; Math.round(total*0.5*1000)/1000 may differ from
  // Math.round(total*1000)/1000/2 by up to 0.001. Tolerance is 0.001, not 1e-9.
  assert.ok(maxOff >= baseline / 2 - 0.001, 'dismiss penalty floor is score/2');
  assert.ok(maxOff <= baseline / 2 + 0.001, '5 dismissals should reach the floor');
});

test('score: dismiss penalty does not apply when publisher does not match', () => {
  const { score: baseline } = scoreTopic(AI_TOPIC, INDEPENDENT, { ...BASE_CTX });
  const { score: unrelated } = scoreTopic(AI_TOPIC, INDEPENDENT, {
    ...BASE_CTX,
    // TechCrunch evidence but penalty key is for a different publisher
    dismissCounts: { 'The Verge:ai_tool': 5 },
  });
  assert.ok(Math.abs(unrelated - baseline) < 1e-9,
    'penalty for a different publisher must not affect this topic');
});

// ── P1: new score properties ─────────────────────────────────────────────────

test('score: WEIGHTS sum to 1.00', () => {
  const sum = Object.values(WEIGHTS).reduce((acc, w) => acc + w, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `WEIGHTS sum should be 1.00, got ${sum}`);
});

test('score: channelFit key present in WEIGHTS', () => {
  assert.ok('channelFit' in WEIGHTS, 'WEIGHTS must include channelFit');
  assert.ok(WEIGHTS.channelFit >= 0.25, `channelFit weight should be >= 0.25, got ${WEIGHTS.channelFit}`);
});

test('score: off-lane topic stays below 0.3 even with strong evidence', () => {
  const offFit = { lane: 'off', fit: 0, mult: 1, why: ['home how-to'], offReason: 'home how-to', hnDrop: false, laneLabel: 'Off-channel' };
  const { score } = scoreTopic(
    { title: "How to remove stubborn shower glass stains that won't scrub off", kind: 'time_sensitive' },
    TWO_SOURCES,
    { ...BASE_CTX, fit: offFit }
  );
  assert.ok(score <= 0.3, `off-lane topic should be <= 0.3, got ${score}`);
});

test('score: 6-day-old ai_trick keeps at least 0.6 recency (trickRecency)', () => {
  const ageH = 6 * 24; // 144 hours
  const r = trickRecency(ageH);
  assert.ok(r >= 0.6, `trickRecency(144h) should be >= 0.6, got ${r}`);
});

test('score: a topic with no bigStory context does not get the big-story floor', () => {
  // No bigStory in ctx → bigFresh is false → floor not applied.
  const { score } = scoreTopic(
    { title: "Samsung's Galaxy Watch 9 includes a free $50 Amazon gift card ahead of Black Friday", kind: 'time_sensitive' },
    INDEPENDENT,
    { ...BASE_CTX } // no bigStory
  );
  assert.ok(score < BIG_STORY_SCORE, `topic without bigStory context must not get floor (${BIG_STORY_SCORE}), got ${score}`);
});

test('score: off-lane topic with bigStory still gets the floor (deals clusters filtered out by story.js GENERIC)', () => {
  // The off-lane penalty (x0.25) reduces the weighted sum, but the bigStory floor wins via Math.max.
  // Story.js GENERIC prevents deals clusters from forming bigStory, so this only fires for real AI stories
  // that happen to have an ambiguous-looking topic title (e.g. "Introducing dots").
  const offFit = { lane: 'off', fit: 0, mult: 1, why: [], offReason: 'other', hnDrop: false, laneLabel: 'Off-channel' };
  const bigCtx = {
    ...BASE_CTX,
    fit: offFit,
    bigStory: { lane: 'personal AI agents', outlets: 5, from: NOW.toISOString(), to: NOW.toISOString() },
  };
  const { score } = scoreTopic(
    { title: 'Introducing dots', kind: 'time_sensitive' },
    INDEPENDENT,
    bigCtx
  );
  assert.ok(score >= BIG_STORY_SCORE, `bigStory floor must apply even when topic title looks off-channel, got ${score}`);
});
