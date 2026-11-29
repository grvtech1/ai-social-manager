// P4: Daily top-10 list (C6).
// pickDaily: best first, no off lane, 2 per publisher, 1 per story, tech cap floor(n*0.25).
// whyLine: deterministic plain-English "why" for each pick.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickDaily, whyLine } from '../src/research/daily.js';

const NOW = new Date('2026-11-29T10:00:00Z');
const H1_AGO = new Date(NOW.getTime() - 1 * 3600_000).toISOString();
const H6_AGO = new Date(NOW.getTime() - 6 * 3600_000).toISOString();
const H18_AGO = new Date(NOW.getTime() - 18 * 3600_000).toISOString();

function topic({ title, publisher, lane, score, outlets = 1, storyKey = null, kind = 'time_sensitive', newestAt = H6_AGO, demand = {} }) {
  return {
    id: `top-${Math.random().toString(36).slice(2)}`,
    title,
    score,
    kind,
    status: 'candidate',
    demand: {
      fit: { lane, fit: lane.startsWith('ai') ? 0.8 : 0.5, why: [] },
      cluster: { publishers: Array.from({ length: outlets }, (_, i) => `pub${i}${publisher}`) },
      story: storyKey ? { key: storyKey } : null,
      ...demand,
    },
    evidence: [{ publisher, trust_tier: 'reputable', published_at: newestAt }],
  };
}

// ── Build a 15-topic fixture ──────────────────────────────────────────────────

const AI_TOPICS = [
  topic({ title: 'Claude Duet Now Available in India', publisher: 'Gadgets 360', lane: 'ai_use', score: 0.78, outlets: 1, newestAt: H1_AGO }),
  topic({ title: 'Android Auto: Tell Gemini Live to stop agreeing', publisher: 'Android Police', lane: 'ai_trick', score: 0.69, outlets: 2 }),
  topic({ title: 'Anthropic denies Claude trained to sabotage work', publisher: 'TechCrunch', lane: 'ai_safety', score: 0.68, storyKey: 'claude safety' }),
  topic({ title: 'OpenAI heavy ChatGPT users hit limits sooner', publisher: 'TechCrunch', lane: 'ai_impact', score: 0.67, outlets: 2, storyKey: 'chatgpt limits' }),
  topic({ title: 'Best AI Meeting Note Apps for Hindi and English', publisher: 'Gadgets 360', lane: 'ai_use', score: 0.66 }),
  topic({ title: 'Samsung may charge for Pixel AI features', publisher: 'Android Police', lane: 'ai_use', score: 0.62 }),
  topic({ title: 'Tech outages and AI: a new normal?', publisher: 'The Economic Times', lane: 'ai_news', score: 0.59, outlets: 2 }),
  topic({ title: 'Microsoft AI challenge: Windows 12 delays', publisher: 'Mint', lane: 'ai_launch', score: 0.59 }),
  topic({ title: 'OpenAI countersues Apple over trade secrets', publisher: 'The Indian Express', lane: 'ai_industry', score: 0.53 }),
  topic({ title: 'Gemini Notebook made a site for my home', publisher: 'XDA Developers', lane: 'ai_news', score: 0.52, storyKey: 'gemini tasks' }),
];

const TECH_TOPICS = [
  topic({ title: 'WhatsApp schedule messages: how to use', publisher: 'The Indian Express', lane: 'tech_fix', score: 0.64 }),
  topic({ title: 'pCloud password manager hack confirmed', publisher: 'BleepingComputer', lane: 'tech_security', score: 0.63, outlets: 2 }),
  topic({ title: 'Telegram security warning for iPhone iOS', publisher: '9to5Mac', lane: 'tech', score: 0.62 }),
  topic({ title: 'Galaxy S27 Ultra may lose laser autofocus', publisher: 'MakeUseOf', lane: 'tech', score: 0.60 }),
  topic({ title: 'Free offline recorder vs Google Recorder', publisher: 'Android Police', lane: 'tech', score: 0.57 }),
];

const OFF_TOPICS = [
  topic({ title: 'How to remove stubborn shower glass stains', publisher: 'MakeUseOf', lane: 'off', score: 0.63 }),
  topic({ title: 'Samsung Galaxy Watch 9 Amazon gift card Black Friday', publisher: '9to5Google', lane: 'off', score: 0.95 }),
];

const ALL_TOPICS = [...AI_TOPICS, ...TECH_TOPICS, ...OFF_TOPICS];

// ── Tests ─────────────────────────────────────────────────────────────────────

test('pickDaily: returns at most n topics', () => {
  const picks = pickDaily(ALL_TOPICS, { n: 10, now: NOW });
  assert.ok(picks.length <= 10, `expected ≤ 10 picks, got ${picks.length}`);
});

test('pickDaily: never includes off-lane topics', () => {
  const picks = pickDaily(ALL_TOPICS, { n: 10, now: NOW });
  for (const p of picks) {
    const lane = p.demand?.fit?.lane ?? 'unknown';
    assert.notEqual(lane, 'off', `off-lane topic must not appear in daily list: "${p.title}"`);
  }
});

test('pickDaily: at most 2 topics per publisher', () => {
  const picks = pickDaily(ALL_TOPICS, { n: 10, now: NOW });
  const counts = new Map();
  for (const p of picks) {
    const pub = p.evidence?.[0]?.publisher ?? 'unknown';
    counts.set(pub, (counts.get(pub) ?? 0) + 1);
  }
  for (const [pub, n] of counts) {
    assert.ok(n <= 2, `publisher "${pub}" appears ${n} times (max 2)`);
  }
});

test('pickDaily: at most floor(n * techShare) tech-lane topics', () => {
  const n = 10;
  const techShare = 0.25;
  const techCap = Math.max(1, Math.floor(n * techShare)); // = 2
  const picks = pickDaily(ALL_TOPICS, { n, techShare, now: NOW });
  const techLanes = new Set(['tech', 'tech_security', 'tech_fix']);
  const techCount = picks.filter((p) => techLanes.has(p.demand?.fit?.lane)).length;
  assert.ok(techCount <= techCap,
    `at most ${techCap} tech topics expected, got ${techCount}`);
});

test('pickDaily: no two picks tell the same story', () => {
  // Both TechCrunch topics are under different story keys; Gadgets 360 appears twice as ai_use
  // but only the first two should appear. Android Police × 3 → only 2 allowed.
  const picks = pickDaily(ALL_TOPICS, { n: 10, now: NOW });
  const storyKeys = picks.map((p) => p.demand?.story?.key).filter(Boolean);
  const unique = new Set(storyKeys);
  assert.equal(storyKeys.length, unique.size, `story keys must be unique: ${storyKeys.join(', ')}`);
});

test('pickDaily: returns fewer than n when not enough fit topics', () => {
  // Only 3 AI topics, 1 tech — should return exactly 4, not pad with junk.
  const small = [
    topic({ title: 'Gemini trick #1', publisher: 'TechCrunch', lane: 'ai_trick', score: 0.9 }),
    topic({ title: 'Claude safety concern', publisher: 'The Verge', lane: 'ai_safety', score: 0.8 }),
    topic({ title: 'WhatsApp scheduling feature', publisher: 'HTG', lane: 'tech_fix', score: 0.7 }),
    topic({ title: 'Off topic shower glass stains', publisher: 'HTG', lane: 'off', score: 0.95 }),
  ];
  const picks = pickDaily(small, { n: 10, now: NOW });
  assert.equal(picks.length, 3, `expected 3 non-off picks, got ${picks.length}`);
});

test('pickDaily: sorts picks by score descending', () => {
  const picks = pickDaily(ALL_TOPICS, { n: 10, now: NOW });
  for (let i = 1; i < picks.length; i++) {
    assert.ok(picks[i - 1].score >= picks[i].score,
      `picks should be sorted by score: ${picks[i-1].score} >= ${picks[i].score}`);
  }
});

// ── whyLine tests ─────────────────────────────────────────────────────────────

test('whyLine: returns a non-empty string for every lane', () => {
  const lanes = ['ai_trick', 'ai_use', 'ai_impact', 'ai_safety', 'ai_launch', 'ai_news', 'ai_industry', 'tech_security', 'tech_fix', 'tech'];
  for (const lane of lanes) {
    const t = topic({ title: 'Test topic', publisher: 'TechCrunch', lane, score: 0.7 });
    const line = whyLine(t, NOW);
    assert.ok(typeof line === 'string' && line.length > 0, `whyLine must return string for lane ${lane}`);
  }
});

test('whyLine: includes lane label for ai_trick lane', () => {
  const t = topic({ title: '4 ways to use Gemini for free', publisher: 'Android Police', lane: 'ai_trick', score: 0.9 });
  const line = whyLine(t, NOW);
  // Should mention "trick" or "AI trick" in some form
  assert.ok(line.toLowerCase().includes('trick'), `whyLine for ai_trick should mention "trick": "${line}"`);
});

test('whyLine: mentions outlet count when >= 2', () => {
  const t = topic({ title: 'Gemini update hits India', publisher: 'TechCrunch', lane: 'ai_use', score: 0.8, outlets: 3 });
  const line = whyLine(t, NOW);
  assert.ok(line.includes('3') || line.includes('outlets'), `whyLine should mention outlet count: "${line}"`);
});

test('whyLine: includes interest word when demand.fit.interestWord is set', () => {
  const t = topic({ title: 'Gemini trick for free', publisher: 'TechCrunch', lane: 'ai_trick', score: 0.9 });
  t.demand.fit.interestWord = 'gemini';
  const line = whyLine(t, NOW);
  assert.ok(line.includes('gemini'), `whyLine should include interest word: "${line}"`);
  assert.ok(line.includes('you keep covering'), `whyLine should include "you keep covering": "${line}"`);
});

test('whyLine: handles missing evidence (no published_at)', () => {
  const t = topic({ title: 'AI trick no date', publisher: 'TechCrunch', lane: 'ai_trick', score: 0.8 });
  t.evidence = []; // no evidence → no published_at
  const line = whyLine(t, NOW);
  assert.ok(typeof line === 'string' && line.length > 0, `whyLine should still work without evidence: "${line}"`);
  assert.ok(!line.includes('h old'), 'no age when no evidence');
});

test('pickDaily: exactly n stops accepting more (break path)', () => {
  // 12 valid ai topics → returns exactly n=5
  const many = Array.from({ length: 12 }, (_, i) =>
    topic({ title: `AI topic ${i}a ${i}b ${i}c`, publisher: `P${i}`, lane: 'ai_use', score: 0.9 - i / 100 })
  );
  const picks = pickDaily(many, { n: 5, now: NOW });
  assert.equal(picks.length, 5, 'stops at n when enough topics are available');
});

test('pickDaily: third tech topic is dropped by tech cap', () => {
  const techTopics = [
    topic({ title: 'WhatsApp scheduling feature how to', publisher: 'HTG', lane: 'tech_fix', score: 0.9 }),
    topic({ title: 'pCloud password manager hacked', publisher: 'BleepingComputer', lane: 'tech_security', score: 0.8 }),
    topic({ title: 'Telegram warning iPhone users', publisher: '9to5Mac', lane: 'tech', score: 0.7 }),
    topic({ title: 'Gemini best trick today', publisher: 'TechCrunch', lane: 'ai_trick', score: 0.6 }),
  ];
  const picks = pickDaily(techTopics, { n: 10, techShare: 0.25, now: NOW });
  const techLanes = new Set(['tech', 'tech_security', 'tech_fix']);
  const techCount = picks.filter((p) => techLanes.has(p.demand?.fit?.lane)).length;
  assert.ok(techCount <= 2, `max 2 of 10 tech topics (techShare=0.25), got ${techCount}`);
  // The AI trick must still appear
  assert.ok(picks.some((p) => p.demand?.fit?.lane === 'ai_trick'), 'AI topic passes after tech cap');
});

test('pickDaily: topic with empty publisher does not break publisher cap', () => {
  const noPublisher = { ...topic({ title: 'AI anon topic', publisher: '', lane: 'ai_use', score: 0.9 }), evidence: [] };
  const picks = pickDaily([noPublisher], { n: 5, now: NOW });
  assert.equal(picks.length, 1, 'topic with empty publisher should still be picked');
});

test('pickDaily: techCap floor is 1 even when n*techShare rounds to 0', () => {
  // n=4, techShare=0.1 → Math.floor(0.4) = 0 → Math.max(1, 0) = 1
  const techTopics = [
    topic({ title: 'WhatsApp scheduling how to use', publisher: 'HTG', lane: 'tech_fix', score: 0.7 }),
    topic({ title: 'pCloud hack confirmed', publisher: 'BleepingComputer', lane: 'tech_security', score: 0.6 }),
  ];
  const picks = pickDaily(techTopics, { n: 4, techShare: 0.1, now: NOW });
  const techLanes = new Set(['tech', 'tech_security', 'tech_fix']);
  const techCount = picks.filter((p) => techLanes.has(p.demand?.fit?.lane)).length;
  assert.equal(techCount, 1, 'techCap should be 1 (not 0) when techShare is small');
});

test('whyLine: accepts now as a timestamp number', () => {
  const t = topic({ title: 'AI trick today', publisher: 'TechCrunch', lane: 'ai_trick', score: 0.9 });
  // Pass now as a number instead of a Date
  const line = whyLine(t, NOW.getTime());
  assert.ok(typeof line === 'string' && line.length > 0, 'whyLine accepts numeric now');
});

test('pickDaily: topic with no demand.fit.lane is excluded (falsy lane path)', () => {
  // Topic without demand.fit → lane is undefined → filtered out
  const noLane = {
    id: 'no-lane', title: 'Some topic without lane data', score: 0.99,
    demand: {}, evidence: [{ publisher: 'TechCrunch', published_at: H6_AGO }],
  };
  const aiTopic = topic({ title: 'Claude trick India', publisher: 'The Verge', lane: 'ai_trick', score: 0.5 });
  const picks = pickDaily([noLane, aiTopic], { n: 5, now: NOW });
  // The no-lane topic must be excluded even with a higher score
  assert.ok(!picks.some((p) => p.id === 'no-lane'), 'topic without lane data must be excluded');
  assert.ok(picks.some((p) => p.id === aiTopic.id), 'lane-aware topic must be included');
});

test('pickDaily: topic with no score field still sorts (score ?? 0 fallback)', () => {
  // Topics without score get 0 as default → they go last
  const scoreless = { ...topic({ title: 'AI scoreless topic', publisher: 'HTG', lane: 'ai_news', score: 0.9 }) };
  delete scoreless.score; // remove score to trigger ?? 0
  const scored = topic({ title: 'Claude trick scored', publisher: 'TechCrunch', lane: 'ai_trick', score: 0.5 });
  const picks = pickDaily([scoreless, scored], { n: 5, now: NOW });
  // scored (0.5) should come before scoreless (0) after ?? 0 fallback
  assert.ok(picks.some((p) => p.title.includes('Claude trick')), 'scored topic included');
});

test('pickDaily: news older than maxAgeDays is not a pick for today (evergreen topics are)', () => {
  const D10_AGO = new Date(NOW.getTime() - 10 * 86_400_000).toISOString();
  const old = topic({ title: 'NVIDIA RTX Spark Compact Desktops Out Now', publisher: 'NVIDIA', lane: 'tech', score: 0.95, newestAt: D10_AGO });
  const fresh = topic({ title: 'Gemini gets a new memory trick today', publisher: 'Mint', lane: 'ai_trick', score: 0.5 });
  const evergreen = topic({ title: 'How to write better prompts for ChatGPT', publisher: 'Idea bank', lane: 'ai_trick', score: 0.4, kind: 'evergreen', newestAt: D10_AGO });
  const picks = pickDaily([old, fresh, evergreen], { n: 10, now: NOW, maxAgeDays: 7 });
  assert.deepEqual(picks.map((p) => p.title), [fresh.title, evergreen.title]);
});

test('whyLine: an age over two days is said in days', () => {
  const D3_AGO = new Date(NOW.getTime() - 3 * 86_400_000 - 3 * 3600_000).toISOString();
  const line = whyLine(topic({ title: 'Claude adds projects', publisher: 'TechCrunch', lane: 'ai_news', score: 0.6, newestAt: D3_AGO }), NOW);
  assert.match(line, /3 days old/);
  assert.ok(!/\d+h old/.test(line));
  assert.match(whyLine(topic({ title: 'Claude adds projects', publisher: 'TechCrunch', lane: 'ai_news', score: 0.6, newestAt: H18_AGO }), NOW), /18h old/);
});
