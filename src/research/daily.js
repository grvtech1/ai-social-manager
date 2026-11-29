// C6: Daily top-10 list with deterministic "why" line.
// Pure: same inputs → same outputs. No DB reads.
import { words, sameStory } from '../../public/js/picks.js';

const TECH_LANES = new Set(['tech', 'tech_security', 'tech_fix']);

/** Lane → short label for the why line. */
const LANE_WHY = {
  ai_trick:    'AI trick viewers can use today',
  ai_use:      'AI use case people can try',
  ai_impact:   'AI change that hits the viewer',
  ai_safety:   'AI trust/safety news',
  ai_launch:   'AI launch: what changed for the viewer',
  ai_news:     'AI news',
  ai_industry: 'AI industry news',
  tech_security: 'Scam / security alert',
  tech_fix:    'Phone/app fix',
  tech:        'Tech news',
};

/**
 * Pick at most n topics for today's daily list.
 * Rules:
 *   – skip off lane
 *   – at most 2 per publisher
 *   – one per story (via sameStory on title words)
 *   – tech lanes at most max(1, floor(n * techShare))
 *   – best score first
 *
 * @param {Array}  topics   Topic objects with .score, .demand.fit.lane, .evidence[]
 * @param {{ n?: number, techShare?: number, now?: Date }} opts
 * @returns {Array}
 */
export function pickDaily(topics, { n = 10, techShare = 0.25, now = new Date(), maxAgeDays = 7 } = {}) {
  const techCap = Math.max(1, Math.floor(n * techShare));
  // News older than research.newsMaxAgeDays is not a pick for today, whatever its stored score; evergreen ideas are.
  const oldestMs = (now instanceof Date ? now.getTime() : Date.parse(now)) - maxAgeDays * 86_400_000;
  const tooOld = (t) => {
    if (t.kind === 'evergreen') return false;
    const at = Date.parse(t.evidence?.[0]?.published_at ?? t.created_at ?? '');
    return Number.isFinite(at) && at < oldestMs;
  };

  // Sort by score descending; filter out off-lane and stale news.
  const eligible = [...topics]
    .filter((t) => {
      const lane = t.demand?.fit?.lane;
      return lane && lane !== 'off' && !tooOld(t);
    })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  const picks = [];
  const pubCounts = new Map(); // publisher → count
  const pickedWords = [];      // Set[] of title words for sameStory
  let techCount = 0;

  for (const t of eligible) {
    if (picks.length >= n) break;

    const lane = t.demand?.fit?.lane ?? 'tech';
    const publisher = t.evidence?.[0]?.publisher ?? '';

    // Tech cap
    if (TECH_LANES.has(lane) && techCount >= techCap) continue;

    // Publisher cap (at most 2 per publisher)
    if (publisher && (pubCounts.get(publisher) ?? 0) >= 2) continue;

    // Story dedup: skip if another pick already tells this story
    const tw = words(t.title);
    if (pickedWords.some((pw) => sameStory(pw, tw))) continue;

    picks.push(t);
    if (publisher) pubCounts.set(publisher, (pubCounts.get(publisher) ?? 0) + 1);
    pickedWords.push(tw);
    if (TECH_LANES.has(lane)) techCount += 1;
  }

  return picks;
}

/**
 * Deterministic "why this is for you" line for a daily pick.
 * Format: <lane label> [· you keep covering: <entity>] [· <N> outlets] [· <age>h old]
 *
 * @param {object} topic  Topic object with demand.fit.lane, demand.cluster, evidence[]
 * @param {Date|number} [now]
 * @returns {string}
 */
export function whyLine(topic, now = new Date()) {
  const lane = topic.demand?.fit?.lane ?? 'tech';
  const parts = [LANE_WHY[lane] ?? 'News'];

  // Interest: AI entities from signals (demand.insight?.interest, or demand.fit?.interestWord)
  const interestWord = topic.demand?.fit?.interestWord ?? topic.demand?.insight?.interestWord;
  if (interestWord) parts.push(`you keep covering: ${interestWord}`);

  // Outlet count
  const publishers = topic.demand?.cluster?.publishers ?? [];
  if (publishers.length >= 2) parts.push(`${publishers.length} outlets`);

  // Age of newest evidence
  const newestAt = topic.evidence?.[0]?.published_at;
  if (newestAt) {
    const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
    const ageH = Math.round((nowMs - new Date(newestAt).getTime()) / 3_600_000);
    if (ageH > 48) parts.push(`${Math.round(ageH / 24)} days old`);
    else if (ageH > 0) parts.push(`${ageH}h old`);
  }

  return parts.join(' · ');
}
