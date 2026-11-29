// C5: Learn from his selection/dismissal history.
// loadSignals(db, now) → { pubPrior, likeDismissed, coveredBy, interest }
// Pure helpers: same inputs → same outputs. All DB reads happen once at load time.
import { jaccard, keywords, clamp } from '../core/util.js';

/** AI entity names that may recur across covered videos. */
const AI_ENTITIES = /\b(gemini|chatgpt|copilot|claude|openai|anthropic|perplexity|mistral|llama|grok|sora|dall-?e|midjourney|notion\s+ai|gamma|runway|elevenlabs|whisper|deepseek|kimi|ollama|muse|dots)\b/i;

/** Hinglish and generic words stripped before covered-by comparison. */
const GENERIC_WORDS = new Set([
  'aaj', 'kal', 'kaise', 'use', 'karein', 'karo', 'mein', 'hai', 'ab', 'bhi', // hinglish-ok: stopword list for title dedup, not UI text
  'sabse', 'free', 'india', 'indian', 'users', 'update', 'new', 'now', 'launches',
  'available', 'gets', 'adds', 'review', 'best', 'top', 'how', 'what',
]);

/** Words in a title minus generic/stopwords, used for overlap checks. */
function titleWords(title) {
  return new Set(
    keywords(title).filter((w) => !GENERIC_WORDS.has(w))
  );
}

/**
 * Load all signals from the DB once per research run.
 *
 * @param {object} db
 * @param {Date} now
 * @returns {{ pubPrior, likeDismissed, coveredBy, interest }}
 */
export function loadSignals(db, now) {
  const cutoff14 = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  const cutoff30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();

  // ── Publisher priors ──────────────────────────────────────────────────────
  // Count selected and dismissed topics per publisher via their evidence rows.
  const pubStats = new Map(); // publisher → { sel, dis }
  const rows = db.all(
    `SELECT e.publisher, t.status
       FROM topics t
       JOIN json_each(t.evidence_ids_json) j ON 1=1
       JOIN evidence e ON e.id = j.value
      WHERE t.status IN ('selected', 'dismissed')`
  );
  for (const { publisher, status } of rows) {
    if (!publisher) continue;
    const s = pubStats.get(publisher) ?? { sel: 0, dis: 0 };
    if (status === 'selected') s.sel += 1;
    else s.dis += 1;
    pubStats.set(publisher, s);
  }

  // ── Dismissed titles (for like-dismissed check) ───────────────────────────
  const dismissedKw = db.all(
    `SELECT title FROM topics WHERE status = 'dismissed'`
  ).map((r) => keywords(r.title));

  // ── Recent covered titles (topic_history within 14 days) ──────────────────
  const recentCovered = db.all(
    `SELECT title FROM topic_history WHERE covered_at >= ?`,
    cutoff14
  ).map((r) => ({ words: titleWords(r.title), title: r.title }));

  // Also add recently selected topics (not yet produced). Produced ones are already
  // in topic_history with their actual covered_at date, so only 'selected' here.
  const recentSelected = db.all(
    `SELECT title FROM topics WHERE status = 'selected' AND updated_at >= ?`,
    cutoff14
  ).map((r) => ({ words: titleWords(r.title), title: r.title }));

  const covered14 = [...recentCovered, ...recentSelected];

  // ── Interest entities (AI names that appear 2+ times in covered videos/30d) ─
  const covered30Titles = db.all(
    `SELECT title FROM topic_history WHERE covered_at >= ?`,
    cutoff30
  ).map((r) => r.title.toLowerCase());

  const entityCounts = new Map();
  for (const t of covered30Titles) {
    const matches = t.match(new RegExp(AI_ENTITIES.source, 'gi')) ?? [];
    for (const m of matches) {
      const key = m.toLowerCase().replace(/\s+/g, ' ');
      entityCounts.set(key, (entityCounts.get(key) ?? 0) + 1);
    }
  }
  const interestEntities = new Set([...entityCounts.entries()].filter(([, n]) => n >= 2).map(([k]) => k));

  // ── Returned helpers ──────────────────────────────────────────────────────

  /**
   * Prior for a publisher based on his selection/dismissal history.
   * Formula: 0.8 + 0.4 × (sel+1)/(sel+dis+2). Capped to [0.8, 1.2].
   * A publisher never touched → 1.0 (neutral: (0+1)/(0+0+2) = 0.5 → 0.8+0.2=1.0).
   */
  function pubPrior(publisher) {
    const s = pubStats.get(publisher) ?? { sel: 0, dis: 0 };
    return clamp(0.8 + 0.4 * (s.sel + 1) / (s.sel + s.dis + 2), 0.8, 1.2);
  }

  /**
   * Returns true when jaccard similarity between this title's keywords and any
   * dismissed title's keywords is >= 0.25.
   */
  function likeDismissed(title) {
    const kw = keywords(title);
    return dismissedKw.some((dk) => jaccard(kw, dk) >= 0.25);
  }

  /**
   * Returns true when a recent covered title shares 2+ distinct words that make
   * up 40%+ of the shorter title's word set.
   */
  function coveredBy(title) {
    const tw = titleWords(title);
    if (tw.size === 0) return false;
    for (const { words: cw } of covered14) {
      if (cw.size === 0) continue;
      let shared = 0;
      for (const w of tw) if (cw.has(w)) shared += 1;
      if (shared < 2) continue;
      const shorter = Math.min(tw.size, cw.size);
      if (shared / shorter >= 0.4) return true;
    }
    return false;
  }

  /**
   * Returns 0.03 when the title mentions an AI entity that appeared in 2+ covered
   * videos in the last 30 days. Returns 0 otherwise (or if the topic is covered).
   */
  function interest(title) {
    if (coveredBy(title)) return 0; // already covered = no bonus
    const tl = title.toLowerCase();
    for (const entity of interestEntities) {
      // Simple substring check (entity is already lowercased)
      if (tl.includes(entity)) return 0.03;
    }
    return 0;
  }

  return { pubPrior, likeDismissed, coveredBy, interest };
}
