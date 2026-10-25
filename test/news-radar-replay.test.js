// Replay test: fixture feeds from Oct 20-23 must produce Ideas topics for PHP2Shell, NorForge,
// and Capcom. PHP2Shell with 3+ publishers must surface as a big story via detectBigStories.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshDb, settingsFor } from './helpers.js';
import { parseFeed } from '../src/research/feeds.js';
import { keepsItem } from '../src/research/collector.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { detectBigStories, populateClusterSignals } from '../src/research/radar.js';
import { jaccard, keywords, newId, nowIso } from '../src/core/util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, 'fixtures');

// Minimal topic upsert for replay tests (no scoring, no imports)
function upsertTopics(db, evidenceRows) {
  const recent = db.all(
    "SELECT id, title, evidence_ids_json FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate'"
  ).map((t) => ({ ...t, kw: keywords(t.title), ids: JSON.parse(t.evidence_ids_json || '[]') }));
  const CLUSTER_SIM = 0.3;
  for (const ev of evidenceRows) {
    const kw = keywords(ev.title);
    const match = recent.find((t) => jaccard(kw, t.kw) >= CLUSTER_SIM);
    if (match) {
      if (!match.ids.includes(ev.id)) {
        match.ids.push(ev.id);
        db.run('UPDATE topics SET evidence_ids_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(match.ids), nowIso(), match.id);
      }
    } else {
      const id = newId('top');
      db.run(
        `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, expires_at, created_at, updated_at)
         VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.5, ?, 'research', datetime('now', '+7 days'), ?, ?)`,
        id, ev.title, JSON.stringify([ev.id]), nowIso(), nowIso()
      );
      recent.push({ id, title: ev.title, kw, ids: [ev.id] });
    }
  }
}

// Parse a fixture RSS file, run scope filter, insert evidence rows
function ingestFixture(db, fixtureFile, publisher) {
  const xml = readFileSync(path.join(FIXTURES, fixtureFile), 'utf8');
  const items = parseFeed(xml);
  const source = { topics: ['security'], trust_tier: 'reputable', is_vendor: false };
  const fresh = [];
  for (const item of items) {
    if (!keepsItem(source, item, 'ai_tech')) continue;
    if (!item.publishedAt) continue;
    if (db.get('SELECT id FROM evidence WHERE url = ?', item.link)) continue;
    const record = { source_id: null, url: item.link, publisher, title: item.title, summary: item.summary ?? '', published_at: item.publishedAt, retrieved_at: nowIso(), trust_tier: 'reputable', is_vendor: false };
    fresh.push(insertEvidence(db, record, heuristicExtract(record)));
  }
  return fresh;
}

test('replay: PHP2Shell from Krebs fixture passes scope filter and creates a topic', () => {
  const db = freshDb();
  settingsFor(db);

  const ev = ingestFixture(db, 'krebs-php2shell.xml', 'Krebs on Security');
  assert.ok(ev.length > 0, 'Krebs fixture should produce ≥1 evidence item (PHP2Shell / NorForge)');

  upsertTopics(db, ev);

  const topics = db.all("SELECT title FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate'");
  const php = topics.find((t) => /PHP|CVE-2026/i.test(t.title));
  assert.ok(php, `PHP2Shell topic missing; candidates: ${topics.map((t) => t.title).join(' | ')}`);
});

test('replay: Capcom breach from BleepingComputer fixture creates a topic', () => {
  const db = freshDb();
  settingsFor(db);

  const ev = ingestFixture(db, 'bleeping-capcom.xml', 'BleepingComputer');
  assert.ok(ev.length > 0, 'Capcom fixture should produce ≥1 evidence item');

  upsertTopics(db, ev);

  const topics = db.all("SELECT title FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate'");
  const capcom = topics.find((t) => /Capcom|breach/i.test(t.title));
  assert.ok(capcom, `Capcom breach missing; candidates: ${topics.map((t) => t.title).join(' | ')}`);
});

test('replay: 3-publisher PHP2Shell → big story after populateClusterSignals', () => {
  const db = freshDb();
  settingsFor(db);

  const topId = `top_php_r_${Date.now()}`;
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, expires_at, created_at, updated_at)
     VALUES (?, 'Critical PHP vulnerability CVE-2026-109618 puts 70% of websites at risk', 'news', 'time_sensitive', 'candidate', 0.5, '[]', 'research', datetime('now', '+7 days'), datetime('now'), datetime('now'))`,
    topId
  );

  // Three publishers: Krebs, THN, BleepingComputer
  const pubs = ['Krebs on Security', 'The Hacker News', 'BleepingComputer'];
  for (let i = 0; i < pubs.length; i++) {
    const evId = `ev_replay_php_${i}`;
    db.run(
      `INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, trust_tier, is_vendor)
       VALUES (?, NULL, ?, ?, 'PHP CVE-2026-109618', '', datetime('now'), datetime('now'), 'reputable', 0)`,
      evId, `https://example.com/php2shell-r${i}`, pubs[i]
    );
    const row = db.get('SELECT evidence_ids_json FROM topics WHERE id = ?', topId);
    const ids = JSON.parse(row?.evidence_ids_json || '[]');
    db.run('UPDATE topics SET evidence_ids_json = ? WHERE id = ?', JSON.stringify([...ids, evId]), topId);
  }

  populateClusterSignals(db);

  const big = detectBigStories(db);
  const php = big.find((s) => /PHP/i.test(s.title));
  assert.ok(php, 'PHP2Shell should be detected as a big story after 3-publisher signal');
  assert.equal(php.publisherCount, 3);
  assert.ok(php.reason.includes('3 outlets'), `reason should show outlets: "${php.reason}"`);
});

test('replay: NorForge AI angle included in reason for big story', () => {
  const db = freshDb();
  settingsFor(db);

  const topId = `top_nf_r_${Date.now()}`;
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, expires_at, created_at, updated_at)
     VALUES (?, 'AI agents exploited zero-day in 100+ company websites (NorForge breach)', 'news', 'time_sensitive', 'candidate', 0.5, '[]', 'research', datetime('now', '+7 days'), datetime('now'), datetime('now'))`,
    topId
  );

  const pubs = ['Reuters', 'Ars Technica', 'The Hacker News'];
  for (let i = 0; i < pubs.length; i++) {
    const evId = `ev_replay_nf_${i}`;
    db.run(
      `INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, trust_tier, is_vendor)
       VALUES (?, NULL, ?, ?, 'NorForge AI breach', '', datetime('now'), datetime('now'), 'reputable', 0)`,
      evId, `https://example.com/norforge-r${i}`, pubs[i]
    );
    const row = db.get('SELECT evidence_ids_json FROM topics WHERE id = ?', topId);
    const ids = JSON.parse(row?.evidence_ids_json || '[]');
    db.run('UPDATE topics SET evidence_ids_json = ? WHERE id = ?', JSON.stringify([...ids, evId]), topId);
  }

  populateClusterSignals(db);

  const big = detectBigStories(db);
  const nf = big.find((s) => /NorForge|AI agent/i.test(s.title));
  assert.ok(nf, 'NorForge story should appear as big story');
  assert.ok(nf.reason.includes('AI'), `AI angle should be in reason: "${nf.reason}"`);
});
