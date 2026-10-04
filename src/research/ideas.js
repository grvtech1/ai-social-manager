// Evergreen idea bank → topic candidates. The shipped bank lives in config/idea-bank.json;
// ideas you approve from the idea inbox (or add yourself) live in the ideas_custom table.
import { readJsonConfig } from '../config.js';
import { scoreTopic } from './score.js';
import { historyKeywords } from './collector.js';
import { newId, nowIso } from '../core/util.js';

let cache = null;
let custom = [];
export function loadIdeas() {
  if (!cache) cache = readJsonConfig('idea-bank.json').ideas;
  return custom.length ? [...cache, ...custom] : cache;
}

/** Refresh approved custom ideas from the database (start-up and after each approval). */
export function loadCustomIdeas(db) {
  const shipped = new Set((cache ?? loadIdeas()).map((i) => i.id));
  custom = db.all('SELECT idea_json FROM ideas_custom ORDER BY created_at').map((r) => JSON.parse(r.idea_json)).filter((i) => !shipped.has(i.id));
  return custom.length;
}

export function getIdea(id) {
  return loadIdeas().find((i) => i.id === id) ?? null;
}

/** Add any idea-bank entries that are not yet topics (safe to run on every start). */
export function seedIdeaTopics(db, settings) {
  loadCustomIdeas(db);
  let added = 0;
  const history = historyKeywords(db);
  for (const idea of loadIdeas()) {
    if (db.get('SELECT id FROM topics WHERE idea_id = ?', idea.id)) continue;
    const { score, breakdown } = scoreTopic(
      { title: `${idea.title} ${idea.question}`, kind: 'evergreen' },
      idea.sources.map((s) => ({ trust_tier: 'primary', is_vendor: true, publisher: s.publisher, status: 'active', claims: [] })),
      { history, excludeTopics: settings.research.excludeTopics, needsDemo: idea.demoRequired }
    );
    if (!idea.sources.length) {
      breakdown.evidenceStrength = { ...breakdown.evidenceStrength, reason: 'practical advice; no factual claims that need sources' };
    }
    db.run(
      `INSERT INTO topics (id, title, pillar, series, audience, problem, angle, kind, status, score, score_breakdown_json, label, idea_id, origin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?, ?, 'editorial_recommendation', ?, 'idea_bank', ?, ?)`,
      newId('top'), idea.title, idea.pillar, idea.series, idea.audience, idea.problem, idea.question, idea.kind === 'evergreen' ? 'evergreen' : 'time_sensitive',
      score, JSON.stringify(breakdown), idea.id, nowIso(), nowIso()
    );
    added += 1;
  }
  return added;
}
