// Freeze log, 14 Dec 2026: an offline research.run held the app for 12.9 s. On a copy of his data the rescore of 568 open topics took
// 7.8 s, 7.76 s of it in readDismissCounts: the same "Galat hai" counts read again for every topic (a scan of all topics each time).
// A run now reads them once and gives the same scores.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { rescoreTopic, runResearch, upsertTopicsFromEvidence } from '../src/research/collector.js';
import { insertEvidence } from '../src/research/evidence.js';
import { heuristicExtract } from '../src/research/extract.js';
import { loadSignals } from '../src/research/signals.js';

process.env.ASM_OFFLINE = '1'; // as on 14 Dec: every source fails, only the rescoring runs

const NOW = new Date();
const TITLES = [
  'OpenAI publishes research on new reasoning model',
  'Anthropic launches Claude browser extension for Chrome',
  'Google Gemini adds offline translation to Android phones',
  'Meta releases Llama speech model for Indian languages',
  'Nvidia unveils budget GPU for local AI image generation',
  'Mistral ships open coding assistant with VS Code plugin',
];

function seed(db, settings) {
  for (const [i, title] of TITLES.entries()) {
    const record = { source_id: null, url: `https://example.com/story-${i}`, publisher: 'TechCrunch', title, summary: 'A new AI model for reasoning.', published_at: NOW.toISOString(), retrieved_at: NOW.toISOString(), trust_tier: 'reputable', is_vendor: false };
    upsertTopicsFromEvidence(db, [insertEvidence(db, record, heuristicExtract(record))], settings, NOW);
  }
  // One of them dismissed with a reason ("Galat hai"): the others from the same publisher and kind score a little lower.
  const first = db.get("SELECT id FROM topics WHERE status = 'candidate' ORDER BY created_at LIMIT 1");
  db.run("UPDATE topics SET status = 'dismissed', demand_json = json_set(COALESCE(demand_json, '{}'), '$.dismissReason', 'Just PR'), updated_at = ? WHERE id = ?", NOW.toISOString(), first.id);
}

/** The db, counting the "Galat hai" count query (the only statement that reads dismissReason through a join). */
function counting(db) {
  const seen = { dismissQueries: 0, dismissRows: 0 };
  const proxy = new Proxy(db, {
    get(target, key) {
      if (key === 'all') {
        return (sql, ...args) => {
          const rows = target.all(sql, ...args);
          if (/dismissReason/.test(sql) && /JOIN evidence/.test(sql)) { seen.dismissQueries += 1; seen.dismissRows += rows.length; }
          return rows;
        };
      }
      const v = target[key];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { proxy, seen };
}

test('research run: the "Galat hai" counts are read once per run, not once per topic, and the scores are the same', async () => {
  const db = freshDb();
  const settings = settingsFor(db);
  seed(db, settings);
  const open = db.all("SELECT id FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate'");
  assert.ok(open.length >= 3, `several open topics (${open.length})`);

  const { proxy, seen } = counting(db);
  await runResearch({ db: proxy, settings, now: NOW });
  assert.equal(seen.dismissQueries, 1, 'one read for the whole run');
  assert.ok(seen.dismissRows >= 1, 'the dismissed topic is counted');

  // Each topic scored on its own (reading the counts itself) gets exactly the score the run gave it.
  const after = new Map(db.all('SELECT id, score FROM topics WHERE id IN (' + open.map(() => '?').join(',') + ')', ...open.map((t) => t.id)).map((r) => [r.id, r.score]));
  const signals = loadSignals(db, NOW);
  for (const { id } of open) assert.equal(rescoreTopic(db, id, settings, { now: NOW, signals }), after.get(id), id);
  // And the counts the run passed really lower a sibling of the dismissed topic (no counts = a higher score).
  const without = open.map(({ id }) => rescoreTopic(db, id, settings, { now: NOW, signals, dismissCounts: {} }));
  assert.ok(open.some(({ id }, i) => without[i] > after.get(id)), 'the "Galat hai" penalty applied to at least one topic');
});
