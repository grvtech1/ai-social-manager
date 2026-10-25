// news-radar: the Ideas card's "Fact pack" reads a topic's own evidence links, through the page reader the app uses
// for evidence (page text, not raw HTML), and refuses the made-up ones with their reasons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { topicFactPack, usableFacts } from '../src/research/fact-pack.js';
import { newId, nowIso } from '../src/core/util.js';
import { ALL_EVIDENCE, PHP2SHELL_TOPIC, recordedFetch } from './php2shell-fixture.js';

function php2shellTopic(db) {
  const ids = ALL_EVIDENCE.map((e) => insertEvidence(db, { ...e, summary: null }, heuristicExtract({ ...e, summary: '' })).id);
  const id = newId('top');
  db.run(
    `INSERT INTO topics (id, title, pillar, kind, status, score, evidence_ids_json, origin, created_at, updated_at)
     VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.8, ?, 'research', ?, ?)`,
    id, PHP2SHELL_TOPIC, JSON.stringify(ids), nowIso(), nowIso()
  );
  return id;
}

test('a topic\'s fact pack checks its evidence links: 3+ real sources, the made-up ones refused', async () => {
  const db = freshDb('factpack-topic');
  try {
    const id = php2shellTopic(db);
    const pack = await topicFactPack(db, id, { fetchPage: recordedFetch() });
    assert.ok(pack.independentSources >= 3);
    assert.equal(pack.doNotUse.length, 4);
    assert.ok(usableFacts(pack).length >= 3);
    assert.equal(pack.topic, PHP2SHELL_TOPIC);
  } finally {
    db.close();
  }
});

test('a retracted evidence row is not read; an unknown topic has no fact pack', async () => {
  const db = freshDb('factpack-topic-retracted');
  try {
    const id = php2shellTopic(db);
    db.run("UPDATE evidence SET status = 'retracted' WHERE url LIKE 'https://www.secucenter.org/%'");
    const read = [];
    const fetchPage = recordedFetch();
    const pack = await topicFactPack(db, id, { fetchPage: (url) => (read.push(url), fetchPage(url)) });
    assert.ok(!read.some((u) => u.includes('secucenter.org')));
    assert.equal(pack.doNotUse.length, 3);
    assert.equal(await topicFactPack(db, 'top_missing', { fetchPage }), null);
  } finally {
    db.close();
  }
});

test('the factpack route reads pages through topicFactPack, never raw HTML from safeFetch', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/web/api-content.js', import.meta.url), 'utf8');
  const route = src.slice(src.indexOf("'/api/topics/:id/factpack'"), src.indexOf("'/api/topics/:id/factpack'") + 600);
  assert.match(route, /topicFactPack\(db, id\)/);
  assert.doesNotMatch(route, /safeFetch/);
});
