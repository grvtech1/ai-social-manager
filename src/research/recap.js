// Monthly recap topic: in the last three days of each month, the month's three strongest news
// topics (different publishers where possible, active sources only) become one recap topic.
import { addDaysToDateStr, localDate, newId, nowIso, parseJson } from '../core/util.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function isRecapWindow(date) {
  const next = addDaysToDateStr(date, 3);
  return next.slice(0, 7) !== date.slice(0, 7);
}

export function createMonthlyRecap(db, settings, { now = new Date(), force = false } = {}) {
  const date = localDate(now, settings.publishing.timezone);
  if (!force && !isRecapWindow(date)) return { skipped: 'Recaps are made in the last three days of the month.' };
  const month = date.slice(0, 7);
  const key = `recap:${month}`;
  if (db.get('SELECT id FROM topics WHERE cluster_key = ?', key)) return { skipped: `The ${month} recap already exists.` };
  const topics = db.all(
    "SELECT id, title, evidence_ids_json, score FROM topics WHERE kind = 'time_sensitive' AND origin = 'research' AND substr(created_at, 1, 7) = ? ORDER BY score DESC LIMIT 30",
    month
  );
  const picked = [];
  const publishers = new Set();
  for (const t of topics) {
    const ev = parseJson(t.evidence_ids_json, []).map((id) => db.get("SELECT id, publisher, status, trust_tier FROM evidence WHERE id = ? AND status = 'active'", id)).find((e) => e && e.trust_tier !== 'community');
    if (!ev || publishers.has(ev.publisher)) continue;
    picked.push(ev.id);
    publishers.add(ev.publisher);
    if (picked.length === 3) break;
  }
  if (picked.length < 3) return { skipped: `Only ${picked.length} strong, distinct stories this month — no recap.` };
  const label = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
  const id = newId('top');
  db.run(
    `INSERT INTO topics (id, title, pillar, series, problem, angle, kind, status, score, score_breakdown_json, label, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
     VALUES (?, ?, 'news', 'ai-news', 'Too much AI news to follow', 'Three verified changes, each attributed', 'time_sensitive', 'candidate', 0.7, '{}', 'editorial_recommendation', ?, ?, 'recap', ?, ?, ?)`,
    id, `AI this month: 3 changes that mattered (${label})`, JSON.stringify(picked), key, new Date(now.getTime() + 10 * 86_400_000).toISOString(), nowIso(), nowIso()
  );
  return { topicId: id, stories: picked.length };
}
