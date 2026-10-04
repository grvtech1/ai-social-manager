// Revisit suggestions, so good work compounds instead of being forgotten:
//  1. a published video whose source later changed, was disputed or retracted → an "Update"
//     topic carrying that evidence (check whether a correction is needed — see Corrections);
//  2. a published evergreen video that clearly beat your average, 45+ days later → a
//     "Part 2" topic (a proven question usually has a natural follow-up).
// Suggestions land in Research as topics; nothing is produced or published automatically.
import { evidenceByIds } from './evidence.js';
import { publishedPosts } from '../analytics/learning.js';
import { scorePosts } from '../analytics/learning-loop.js';
import { newId, nowIso, parseJson, truncate } from '../core/util.js';

const WINNER_SCORE = 0.75;
const WINNER_AGE_DAYS = 45;

function suggest(db, { key, title, pillar, series, problem, kind, evidenceIds = [] }) {
  const r = db.run(
    `INSERT OR IGNORE INTO topics (id, title, pillar, series, problem, angle, kind, status, score, score_breakdown_json, label, evidence_ids_json, cluster_key, origin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'candidate', 0.6, '{}', 'editorial_recommendation', ?, ?, 'revisit', ?, ?)`,
    newId('top'), truncate(title, 120), pillar, series, truncate(problem, 300), truncate(problem, 200), kind, JSON.stringify(evidenceIds), key, nowIso(), nowIso()
  );
  return Number(r.changes ?? 0) > 0;
}

export function findRevisits(db, settings) {
  const created = [];
  const published = db.all(
    `SELECT c.id, c.title, c.series, c.pillar, v.package_json FROM content_items c
     JOIN content_versions v ON v.id = COALESCE(c.approved_version_id, c.current_version_id) WHERE c.state = 'published'`
  );
  for (const item of published) {
    const pkg = parseJson(item.package_json, {});
    const ids = (pkg.sources ?? []).map((s) => s.evidenceId).filter(Boolean);
    const changed = evidenceByIds(db, ids).filter((e) => ['changed', 'disputed', 'retracted'].includes(e.status));
    if (!changed.length) continue;
    const title = `Update: ${item.title}`;
    if (suggest(db, { key: `revisit:update:${item.id}`, title, pillar: 'news', series: 'ai-news', kind: 'time_sensitive', evidenceIds: changed.map((e) => e.id), problem: `A source behind "${item.title}" is now ${[...new Set(changed.map((e) => e.status))].join('/')}. Check if the video needs a correction (Community → Corrections) or a short update.` })) created.push(title);
  }
  const cutoff = Date.now() - WINNER_AGE_DAYS * 86_400_000;
  const winners = scorePosts(publishedPosts(db, 72)).filter((p) => p.score >= WINNER_SCORE && new Date(p.publishedAt).getTime() <= cutoff && p.pillar !== 'news');
  for (const p of winners) {
    const series = settings.series.find((s) => s.name === p.series)?.id ?? null;
    const title = `Part 2: ${p.title}`;
    if (suggest(db, { key: `revisit:part2:${p.contentId}`, title, pillar: p.pillar, series, kind: 'evergreen', problem: `"${p.title}" beat your average on ${p.platform} (score ${p.score.toFixed(2)}). What is the natural next question a viewer has after it?` })) created.push(title);
  }
  return { suggested: created };
}
