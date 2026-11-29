// P3: Signals from his history (C5).
// loadSignals(db, now) returns pubPrior, likeDismissed, coveredBy, interest helpers.
// Tests verify: dismissed-publisher prior, like-dismissed penalty, covered-topic suppression,
// interest bonus, and that the net effect moves the score in the right direction.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { loadSignals } from '../src/research/signals.js';
import { scoreTopic } from '../src/research/score.js';
import { newId, nowIso } from '../src/core/util.js';

const NOW = new Date('2026-11-29T10:00:00Z');

// ── seed helpers ──────────────────────────────────────────────────────────────

function seedTopic(db, { title, publisher, status, kind = 'time_sensitive', coveredAt = null }) {
  const id = newId('top');
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json,
      cluster_key, origin, expires_at, created_at, updated_at)
     VALUES (?, ?, 'news', ?, ?, 0.5, '[]', ?, 'research', ?, ?, ?)`,
    id, title, kind, status,
    `title:${title.slice(0, 40)}`, '2026-12-06T00:00:00Z', nowIso(), nowIso()
  );
  if (coveredAt) {
    // Insert into topic_history to simulate a produced/covered video.
    db.run(
      `INSERT INTO topic_history (id, topic_id, title, keywords_json, covered_at)
       VALUES (?, ?, ?, '[]', ?)`,
      newId('th'), id, title, coveredAt
    );
  }
  // Attach a minimal evidence row so publisher can be queried.
  const evId = newId('ev');
  db.run(
    `INSERT INTO evidence (id, source_id, url, publisher, title, summary,
      published_at, retrieved_at, trust_tier, is_vendor, claims_json, status)
     VALUES (?, NULL, ?, ?, ?, '', ?, ?, 'reputable', 0, '[]', 'active')`,
    evId, `https://example.com/${id}`, publisher, title, nowIso(), nowIso()
  );
  db.run(
    `UPDATE topics SET evidence_ids_json = ? WHERE id = ?`,
    JSON.stringify([evId]), id
  );
  return id;
}

// ── C5.1: publisher prior ─────────────────────────────────────────────────────

test('signals: a publisher with more dismissals than selections scores lower than untouched', (t) => {
  const db = freshDb('signals-prior');
  try {
    // 3 dismissed, 1 selected MakeUseOf → prior = 0.8 + 0.4 * (1+1)/(1+3+2) = 0.8 + 0.4*(2/6) = 0.933
    // A publisher never touched → prior = 1.0 (neutral)
    for (let i = 0; i < 3; i++) {
      seedTopic(db, { title: `MakeUseOf dismissed ${i}`, publisher: 'MakeUseOf', status: 'dismissed' });
    }
    seedTopic(db, { title: 'MakeUseOf selected one', publisher: 'MakeUseOf', status: 'selected' });

    const signals = loadSignals(db, NOW);
    const makeuseofPrior = signals.pubPrior('MakeUseOf');
    const freshPrior = signals.pubPrior('Some New Publisher');

    assert.ok(makeuseofPrior < freshPrior,
      `MakeUseOf (prior=${makeuseofPrior}) should be below fresh publisher (prior=${freshPrior})`);
    // prior is capped to [0.8, 1.2]
    assert.ok(makeuseofPrior >= 0.8, `pubPrior must be >= 0.8, got ${makeuseofPrior}`);
    assert.ok(freshPrior <= 1.2, `pubPrior must be <= 1.2, got ${freshPrior}`);
  } finally {
    db.close();
  }
});

test('signals: a publisher with only selections gets a boost above 1.0', (t) => {
  const db = freshDb('signals-prior-boost');
  try {
    for (let i = 0; i < 3; i++) {
      seedTopic(db, { title: `TechCrunch selected ${i}`, publisher: 'TechCrunch', status: 'selected' });
    }
    const signals = loadSignals(db, NOW);
    const prior = signals.pubPrior('TechCrunch');
    assert.ok(prior > 1.0, `well-selected publisher should boost above 1.0, got ${prior}`);
    assert.ok(prior <= 1.2, `pubPrior must not exceed 1.2, got ${prior}`);
  } finally {
    db.close();
  }
});

// ── C5.2: like-dismissed ──────────────────────────────────────────────────────

test('signals: a topic similar to a dismissed title is penalised (likeDismissed x0.8)', (t) => {
  const db = freshDb('signals-like');
  try {
    seedTopic(db, { title: 'How to use Gemini for free on Android step by step', publisher: 'HTG', status: 'dismissed' });
    const signals = loadSignals(db, NOW);

    // High jaccard similarity → penalised
    const similar = signals.likeDismissed('How to use Gemini for free on Android');
    assert.ok(similar, 'similar-to-dismissed title should be flagged');

    // Unrelated title → not penalised
    const unrelated = signals.likeDismissed('Apple Vision Pro review: too expensive');
    assert.ok(!unrelated, 'unrelated title should not be flagged');
  } finally {
    db.close();
  }
});

// ── C5.3: covered-by ─────────────────────────────────────────────────────────

test('signals: a topic matching a topic_history row is flagged as covered', (t) => {
  const db = freshDb('signals-covered');
  try {
    // A video covered 8 days ago
    const coveredAt = new Date(NOW.getTime() - 8 * 86_400_000).toISOString();
    seedTopic(db, {
      title: 'Gemini Tasks ab India mein free: kaise use karein step-by-step guide',
      publisher: 'TechCrunch',
      status: 'produced',
      coveredAt,
    });

    const signals = loadSignals(db, NOW);

    // Matching title: enough shared words
    const covered = signals.coveredBy('Gemini Tasks is now free in India for all users');
    assert.ok(covered, 'title matching recent topic_history should be flagged as covered');

    // Non-matching: different entity
    const notCovered = signals.coveredBy('Gemini 4 Carbon is now available');
    assert.ok(!notCovered, '"Gemini 4 Carbon" should not match a Gemini Tasks video');
  } finally {
    db.close();
  }
});

test('signals: topic_history older than 14 days is not "covered"', (t) => {
  const db = freshDb('signals-covered-old');
  try {
    const coveredAt = new Date(NOW.getTime() - 20 * 86_400_000).toISOString(); // 20 days ago
    seedTopic(db, {
      title: 'Gemini Tasks ab India mein free: kaise use karein step-by-step guide',
      publisher: 'TechCrunch',
      status: 'produced',
      coveredAt,
    });
    const signals = loadSignals(db, NOW);
    const covered = signals.coveredBy('Gemini Tasks is now free in India for all users');
    assert.ok(!covered, 'topic_history older than 14 days should not suppress a new topic');
  } finally {
    db.close();
  }
});

// ── C5.4: interest ────────────────────────────────────────────────────────────

test('signals: recurring AI entity adds 0.03 interest bonus', (t) => {
  const db = freshDb('signals-interest');
  try {
    // Seed 2 topic_history rows mentioning "gemini" in the last 30 days
    const days10 = new Date(NOW.getTime() - 10 * 86_400_000).toISOString();
    const days20 = new Date(NOW.getTime() - 20 * 86_400_000).toISOString();
    seedTopic(db, { title: 'Gemini Tasks ab India mein free', publisher: 'The Verge', status: 'produced', coveredAt: days10 });
    seedTopic(db, { title: 'Gemini Live gets Hindi support', publisher: 'TechCrunch', status: 'produced', coveredAt: days20 });

    const signals = loadSignals(db, NOW);
    const bonus = signals.interest('Gemini 2.5 Flash update: what changes for Indian users');
    assert.ok(Math.abs(bonus - 0.03) < 1e-9, `interest bonus should be 0.03, got ${bonus}`);
  } finally {
    db.close();
  }
});

test('signals: interest bonus is 0 when entity appears only once in covered history', (t) => {
  const db = freshDb('signals-interest-once');
  try {
    const days5 = new Date(NOW.getTime() - 5 * 86_400_000).toISOString();
    seedTopic(db, { title: 'Gemini Tasks ab India mein free', publisher: 'The Verge', status: 'produced', coveredAt: days5 });
    const signals = loadSignals(db, NOW);
    const bonus = signals.interest('Gemini 2.5 Flash update');
    assert.equal(bonus, 0, 'single mention should not trigger interest bonus');
  } finally {
    db.close();
  }
});

// ── C5.5: net effect on scoreTopic ───────────────────────────────────────────

test('signals: a MakeUseOf topic scores lower than the same topic from TechCrunch', (t) => {
  const db = freshDb('signals-net');
  try {
    // Dismiss MakeUseOf 3 times, select TechCrunch 2 times
    for (let i = 0; i < 3; i++) {
      seedTopic(db, { title: `MakeUseOf dismissed ${i}`, publisher: 'MakeUseOf', status: 'dismissed' });
    }
    for (let i = 0; i < 2; i++) {
      seedTopic(db, { title: `TechCrunch selected ${i}`, publisher: 'TechCrunch', status: 'selected' });
    }
    const signals = loadSignals(db, NOW);

    const ev = (pub) => [{ trust_tier: 'reputable', is_vendor: false, publisher: pub, status: 'active', published_at: NOW.toISOString(), claims: [] }];
    const topic = { title: 'ChatGPT gets a smarter voice in 7 Indian languages', kind: 'time_sensitive' };
    const baseCtx = { now: NOW, history: [] };

    const { score: muoScore } = scoreTopic(topic, ev('MakeUseOf'), { ...baseCtx, signals, fit: null });
    const { score: tcScore } = scoreTopic(topic, ev('TechCrunch'), { ...baseCtx, signals, fit: null });

    assert.ok(tcScore > muoScore,
      `TechCrunch (${tcScore}) should outscore MakeUseOf (${muoScore}) after signals`);
  } finally {
    db.close();
  }
});
