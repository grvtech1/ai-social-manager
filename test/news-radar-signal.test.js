// news-radar: badi-khabar signal, HN discovery, missed-story detection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { detectBigStories, hnItemsToFeedItems, clusterLabel } from '../src/research/radar.js';
import { nowIso } from '../src/core/util.js';

// Helper: insert a topic with multiple evidence entries from different publishers
function insertTopicWithEvidence(db, { title, publishers = [], hnPoints = 0, hoursAgo = 2 }) {
  const id = `top_test_${Math.random().toString(36).slice(2)}`;
  const createdAt = new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
  // Build demand_json with HN points and cluster info
  const demand = { cluster: { publishers, hnPoints } };
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, demand_json, expires_at, created_at, updated_at)
     VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.5, '[]', 'research', ?, datetime('now', '+7 days'), ?, ?)`,
    id, title, JSON.stringify(demand), createdAt, createdAt
  );
  return id;
}

test('detectBigStories: returns topics with 3+ publishers as big stories', () => {
  const db = freshDb();
  settingsFor(db);

  // A PHP2Shell story covered by 4 publishers = big story
  insertTopicWithEvidence(db, {
    title: 'Critical PHP vulnerability puts 70% of websites at risk',
    publishers: ['Krebs on Security', 'The Hacker News', 'Bleeping Computer', 'Ars Technica'],
    hnPoints: 1200,
  });

  // A smaller single-publisher story = not big
  insertTopicWithEvidence(db, {
    title: 'New Python tutorial released on YouTube',
    publishers: ['HuggingFace Blog'],
    hnPoints: 10,
  });

  // A 2-publisher story = not big (needs 3+)
  insertTopicWithEvidence(db, {
    title: 'Some medium tech story',
    publishers: ['TechCrunch', 'The Verge'],
    hnPoints: 80,
  });

  // A story with 1 source but 500+ HN points = big (high community signal)
  insertTopicWithEvidence(db, {
    title: 'Capcom data breach: 11.77 million records exposed',
    publishers: ['Bleeping Computer'],
    hnPoints: 520,
  });

  const big = detectBigStories(db);
  assert.ok(big.length >= 2, `expected 2+ big stories, got ${big.length}`);
  const titles = big.map((s) => s.title);
  assert.ok(titles.some((t) => /PHP/i.test(t)), 'PHP2Shell is a big story (4 publishers)');
  assert.ok(titles.some((t) => /Capcom/i.test(t)), 'Capcom is a big story (500+ HN points)');
  assert.ok(!titles.some((t) => /Python tutorial/i.test(t)), 'Python tutorial is not a big story');
  assert.ok(!titles.some((t) => /medium tech/i.test(t)), '2-publisher story is not big enough');
});

test('detectBigStories: includes AI-angle in the reason when title mentions AI', () => {
  const db = freshDb();
  settingsFor(db);

  insertTopicWithEvidence(db, {
    title: 'AI agents exploited zero-day vulnerability in 100 company websites',
    publishers: ['Ars Technica', 'The Hacker News', 'Bleeping Computer', 'Reuters'],
    hnPoints: 900,
  });

  const big = detectBigStories(db);
  const norforge = big.find((s) => /AI agent/i.test(s.title));
  assert.ok(norforge, 'NorForge story found as big story');
  assert.ok(norforge.reason.includes('AI'), `reason should mention AI angle: "${norforge.reason}"`);
});

test('hnItemsToFeedItems: converts HN story objects to standard feed items', () => {
  const hnStories = [
    {
      id: 12345,
      title: 'PHP2Shell: AI finds two critical CVEs in PHP affecting 70% of websites',
      url: 'https://krebsonsecurity.com/2026/10/php2shell/',
      score: 1200,
      time: Math.floor(Date.now() / 1000) - 3600,
      by: 'tester',
    },
    {
      id: 12346,
      title: 'AI agents hacked 100+ company websites, says NorForge',
      url: 'https://arstechnica.com/security/2026/10/norforge/',
      score: 900,
      time: Math.floor(Date.now() / 1000) - 7200,
      by: 'secresearcher',
    },
    // A non-tech item should still come through (scope filter is applied later)
    {
      id: 12347,
      title: 'Show HN: My side project for tracking expenses',
      url: 'https://example.com/project',
      score: 5,
      time: Math.floor(Date.now() / 1000) - 100,
      by: 'hacker',
    },
  ];

  const items = hnItemsToFeedItems(hnStories);
  assert.ok(Array.isArray(items), 'returns an array');
  assert.equal(items.length, hnStories.length, 'all items converted');

  const php = items.find((i) => /PHP2Shell/i.test(i.title));
  assert.ok(php, 'PHP story converted');
  assert.ok(php.link.includes('krebsonsecurity'), 'link preserved');
  assert.ok(php.summary.includes('1200'), 'HN score in summary for ranking signal');
  assert.ok(php.publishedAt, 'publishedAt set');
});

test('clusterLabel: generates a short label for a publisher cluster', () => {
  assert.equal(clusterLabel(4, 1200), '4 outlets · HN 1,200 pts');
  assert.equal(clusterLabel(3, 0), '3 outlets');
  assert.equal(clusterLabel(1, 500), 'HN 500 pts');
  assert.equal(clusterLabel(2, 0), '2 outlets');
  assert.equal(clusterLabel(1, 0), '1 outlet');
});
