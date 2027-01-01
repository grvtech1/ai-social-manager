// Scheduled research run: feeds → evidence → topics (clustered) → demand → explainable score.
import { safeFetch } from './fetch.js';
import { parseFeed } from './feeds.js';
import { heuristicExtract } from './extract.js';
import { insertEvidence, evidenceByIds } from './evidence.js';
import { hnDemand } from './demand.js';
import { createYoutubePublic } from './youtube-public.js';
import { scoreTopic, demandLabel } from './score.js';
import { listSources } from './sources.js';
import { jaccard, keywords, newId, nowIso, parseJson } from '../core/util.js';
import { AppError, invalid } from '../core/errors.js';
import { inScope, BUSINESS, contentCategory, indiaSignal } from './scope.js';
import { fetchHnTopStories, hnItemsToFeedItems, populateClusterSignals } from './radar.js';
import { BIG_STORY_HOURS, BIG_STORY_OUTLETS, isStoryKey, productOf, sharedName, storyOf } from './story.js';
import { channelFit, laneToPillar } from './fit.js';
import { loadSignals } from './signals.js';
import { applyInsights } from './insight.js';

const CLUSTER_SIMILARITY = 0.3;
const DEMAND_LOOKUPS_PER_RUN = 12;
const YOUTUBE_LOOKUPS_PER_RUN = 5; // 1 search call + 1 unit each

/**
 * Whether a feed item is kept.
 * D-B fix: BUSINESS gate now applies to ALL feeds — funding, IPO, earnings items are never topics.
 * howto feeds (XDA, HTG…) always pass so Category 4 content reaches the pipeline.
 * General (newspaper) feeds require the full scope check.
 * Dedicated AI/developer feeds pass once they are not business items.
 */
export const keepsItem = (source, item, scope) => {
  const title = String(item.title ?? '');
  // Business/finance items are never topics regardless of which feed they come from.
  if (BUSINESS.test(title)) return false;
  // how-to feeds are always included; their items are tagged workaround by contentCategory.
  if (source.topics.includes('howto')) return true;
  // General (newspaper) feeds need full scope check.
  if (source.topics.includes('general')) return inScope(title, scope, item.summary);
  // Community (Hacker News) items: keep only AI-lane stories, plus consumer-security (fit >= 0.6).
  // Off-channel HN items (Lua tutorials, earthquakes, retro oddities) are dropped here so they
  // never reach the DB. This mirrors the hnDrop flag computed by channelFit.
  if (source.topics.includes('community')) {
    const fitResult = channelFit({ title, summary: String(item.summary ?? ''), publisher: 'Hacker News' });
    return !fitResult.hnDrop;
  }
  // Dedicated AI/developer/security feeds: item passed the BUSINESS gate above, so keep it.
  // Security-topic feeds (topics: ["security"]) always reach here — they are not "general"
  // (which requires inScope) and not "howto". Every non-business item from Krebs, THN,
  // BleepingComputer, Ars Security passes; the BUSINESS gate at line 28 is the only filter.
  return true;
};

/**
 * The 5 categorical dismiss reasons. Stored on dismissed topics; never passed to AI.
 * Free text from the user must not be accepted as a reason.
 */
export const DISMISS_REASONS = Object.freeze(['Off-topic', 'Old news', 'Just PR', 'Wrong facts', 'Not for India']);

/**
 * Mark a topic dismissed and store the reason chip in demand_json.
 * @param {object} db
 * @param {string} id  - topic id
 * @param {string|null} reason - one of DISMISS_REASONS or null
 */
export function dismissTopic(db, id, reason) {
  if (reason !== null && reason !== undefined && !DISMISS_REASONS.includes(reason)) {
    throw invalid(`A dismiss reason is one of: ${DISMISS_REASONS.join(', ')}`);
  }
  const row = db.get('SELECT demand_json FROM topics WHERE id = ?', id);
  if (!row) return; // topic not found; caller decides whether to surface an error
  const demand = parseJson(row.demand_json, {});
  const updated = { ...demand, dismissReason: reason ?? null };
  db.run(
    // Only a story still waiting can be removed: one that became a video stays 'selected', or a later press would make a second video.
    "UPDATE topics SET status = 'dismissed', demand_json = ?, updated_at = ? WHERE id = ? AND status = 'candidate'",
    JSON.stringify(updated), nowIso(), id
  );
}

export function historyKeywords(db) {
  return db.all('SELECT keywords_json FROM topic_history ORDER BY covered_at DESC LIMIT 300').map((r) => parseJson(r.keywords_json, []));
}

// A story (one product: Muse, Dots, Claude Duet) gathers its follow-ups for two weeks; a title match, for four days.
const STORY_DAYS = 14;
const TITLE_DAYS = 4;
const DAY_MS = 86_400_000;
// How alike two headlines about one product must be when its name is not new (see sameNewsTest); the name they share counts too. Measured on 207 marked
// live pairs: 0.2 keeps twice as many wrong ones. A wrong one puts other facts into his video, a missed one is only a second card.
const SAME_NAME_SIMILARITY = 0.25;
// An unseen big story is kept past its expiry, but not for ever.
const UNSEEN_BIG_STORY_DAYS = 30;

const expiryOf = (ev, settings, now) => new Date((ev.published_at ? new Date(ev.published_at) : now).getTime() + settings.research.newsMaxAgeDays * 86_400_000).toISOString();

/** A stored story key that still names a product ("now" and "system" were stored before 29 Oct and no longer do). */
const storedKey = (t) => {
  const key = parseJson(t.demand_json, {})?.story?.key ?? null;
  return isStoryKey(key) ? key : null;
};
/** The story key of an open topic: the one its rescoring stored, else its title's product. */
const topicKey = (t) => storedKey(t) ?? productOf(t.title)?.key ?? null;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameIn = (key) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRe(key)}(?:$|[^\\p{L}\\p{N}])`, 'giu');

/**
 * Whether an article that names a story's product is that story's news: ({ key, title, ids, other }) => boolean, where `title` is the story's
 * headline, `ids` its articles (the first one first) and `other` the article's headline. One product is not one piece of news (1 Jan 2027: "Key
 * findings", "Master Key" and "Key Specifications" stood in one story; of 169 live pairs joined by a name alone, 121 were different news). The
 * name alone joins while it is new in the news, as in the days of a launch ("Nano Banana 3" too, though "Nano" is old: the whole name both
 * headlines write counts); a name the news knew before ("Docker", "TV", "Hackers") needs a headline that is a little alike.
 * Reads the stored headlines once, when first asked: make one per run, after its articles are stored.
 */
function sameNewsTest(db) {
  let stored = null; // article id -> { title, small, at }
  const written = new Map(); // name -> when the headlines wrote it as a name (a capital or a number in it), in ms
  const timesOf = (name) => {
    if (!written.has(name)) {
      const re = nameIn(name);
      written.set(name, [...stored.values()].filter((e) => e.small.includes(name) && [...e.title.matchAll(re)].some(([w]) => w !== w.toLowerCase() || /\d/.test(w))).map((e) => e.at));
    }
    return written.get(name);
  };
  // New: not in the news two weeks before the story began, or only a leak or two and then a burst of headlines in the 48 hours around it.
  const isNew = (name, began) => {
    const times = timesOf(name);
    const before = times.filter((t) => t < began - STORY_DAYS * DAY_MS).length;
    const around = times.filter((t) => Math.abs(t - began) <= BIG_STORY_HOURS * 3_600_000).length;
    return before === 0 || (around >= BIG_STORY_OUTLETS && around > before);
  };
  return ({ key, title, ids, other }) => {
    if (jaccard(keywords(title), keywords(other)) >= SAME_NAME_SIMILARITY) return true;
    stored ??= new Map(db.all('SELECT id, title, retrieved_at FROM evidence').map((e) => [e.id, { title: String(e.title ?? ''), small: String(e.title ?? '').toLowerCase(), at: Date.parse(e.retrieved_at) }]));
    const began = stored.get(ids[0])?.at;
    if (!Number.isFinite(began)) return false;
    // Each headline of the story may write the name longer than the first one does ("Nano Banana", then "Nano Banana 3").
    return [...new Set(ids.map((id) => sharedName(key, stored.get(id)?.title ?? '', other)))].some((name) => isNew(name, began));
  };
}

/**
 * Put new evidence into topics. An article joins the open story about the same product (25 Oct 2026: Muse, Dots and
 * Claude Duet were one topic per article, worded too differently to match) when it is the same news (sameNewsTest), else a
 * topic whose title it matches, else it starts a topic. A follow-up keeps its story alive: the story expires with its newest article.
 * The monthly recap is no story: it holds different news on purpose, and nothing joins it.
 */
export function upsertTopicsFromEvidence(db, evidenceRows, settings, now, sameNews = sameNewsTest(db)) {
  const since = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const recentTopics = db
    .all("SELECT id, title, evidence_ids_json, demand_json, expires_at, created_at FROM topics WHERE kind = 'time_sensitive' AND status IN ('candidate', 'selected') AND origin IS NOT 'recap' AND created_at >= ?", since(STORY_DAYS))
    .map((t) => ({ ...t, kw: keywords(t.title), ids: parseJson(t.evidence_ids_json, []), key: topicKey(t) }));
  const titlesFrom = since(TITLE_DAYS);
  let created = 0;
  let updated = 0;
  const order = { primary: 0, reputable: 1, community: 2 };
  for (const ev of [...evidenceRows].sort((a, b) => order[a.trust_tier] - order[b.trust_tier])) {
    const kw = keywords(ev.title);
    const known = new Set(recentTopics.map((t) => t.key).filter(Boolean));
    const key = productOf(ev.title, { publisher: ev.publisher, known })?.key ?? null;
    // An article may name two products ("Create images in Search with Nano Banana 3"): every open story it names is asked.
    const small = String(ev.title ?? '').toLowerCase();
    const match = recentTopics.find((t) => t.key && small.includes(t.key) && productOf(ev.title, { publisher: ev.publisher, known: new Set([t.key]) })?.key === t.key
      && sameNews({ key: t.key, title: t.title, ids: t.ids, other: ev.title })) || recentTopics.find((t) => t.created_at >= titlesFrom && jaccard(kw, t.kw) >= CLUSTER_SIMILARITY);
    if (match) {
      if (!match.ids.includes(ev.id)) {
        match.ids = [...match.ids, ev.id];
        const expires = [match.expires_at, expiryOf(ev, settings, now)].filter(Boolean).sort().at(-1);
        match.expires_at = expires;
        db.run('UPDATE topics SET evidence_ids_json = ?, expires_at = ?, updated_at = ? WHERE id = ?', JSON.stringify(match.ids), expires, nowIso(), match.id);
        updated += 1;
      }
      if (!match.key && key) match.key = key;
      continue;
    }
    const expires = expiryOf(ev, settings, now);
    // An article put back by repairStoryMembers may have started a topic once. A topic merged into the wrong story comes
    // back as a candidate; one he dismissed, or that expired or was used, stays as it is (and is never made twice).
    const before = db.get('SELECT id, status, demand_json FROM topics WHERE cluster_key = ?', `ev:${ev.id}`);
    if (before) {
      if (before.status === 'merged' && expires >= now.toISOString()) {
        const { mergedInto: _gone, ...demand } = parseJson(before.demand_json, {});
        db.run("UPDATE topics SET status = 'candidate', evidence_ids_json = ?, demand_json = ?, expires_at = ?, updated_at = ? WHERE id = ?",
          JSON.stringify([ev.id]), JSON.stringify(demand), expires, nowIso(), before.id);
        recentTopics.push({ id: before.id, title: ev.title, kw, ids: [ev.id], key, expires_at: expires, created_at: nowIso() });
        updated += 1;
      }
      continue;
    }
    if (expires < now.toISOString()) continue; // past its days: it would only open a topic that ends at once
    const id = newId('top');
    db.run(
      `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
       VALUES (?, ?, 'news', 'ai-news', ?, ?, 'time_sensitive', 'candidate', ?, ?, 'research', ?, ?, ?)`,
      id, ev.title, settings.audience.segments.join(', '), 'What changed, and does it matter to me?', JSON.stringify([ev.id]), `ev:${ev.id}`, expires, nowIso(), nowIso()
    );
    recentTopics.push({ id, title: ev.title, kw, ids: [ev.id], key, expires_at: expires, created_at: nowIso() });
    created += 1;
  }
  return { created, updated };
}

/**
 * Give every open topic back only its own articles (29 Oct 2026: generic story keys, "now" and "system", had pulled 24
 * unrelated articles into one topic, which then outranked Genie 4 and Gemini 4 Carbon). An article belongs to a topic
 * when it started the topic, is the same news about the topic's product, or has a title like the topic's (the same tests
 * that let it join). The others leave and are put into topics again: their own story, a matching topic, or a new one
 * (an article past its days opens none). Candidates only: a topic picked for a video keeps its list. Returns { moved, topics }.
 */
export function repairStoryMembers(db, settings, now = new Date(), sameNews = sameNewsTest(db)) {
  // Only what research put together: the monthly recap holds different news on purpose.
  const open = db.all("SELECT * FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate' AND origin = 'research'");
  const loose = [];
  let topics = 0;
  for (const t of open) {
    const ids = parseJson(t.evidence_ids_json, []);
    if (ids.length < 2) continue;
    const founder = String(t.cluster_key ?? '').startsWith('ev:') ? t.cluster_key.slice(3) : ids[0];
    const keys = [...new Set([productOf(t.title)?.key, storedKey(t)].filter(Boolean))];
    const kw = keywords(t.title);
    const names = (e, k) => productOf(e.title, { publisher: e.publisher, known: new Set([k]) })?.key === k || String(e.title ?? '').search(nameIn(k)) >= 0;
    const evidence = evidenceByIds(db, ids);
    // From the first article on, as they joined: an article belongs when it is the same news as those that stay.
    const stay = new Set([founder]);
    const belongs = (e) => jaccard(keywords(e.title), kw) >= CLUSTER_SIMILARITY || keys.some((k) => names(e, k) && sameNews({ key: k, title: t.title, ids: [...stay], other: e.title }));
    for (let more = true; more;) {
      const joined = evidence.filter((e) => !stay.has(e.id) && belongs(e));
      joined.forEach((e) => stay.add(e.id));
      more = joined.length > 0;
    }
    const leave = evidence.filter((e) => !stay.has(e.id));
    // Nothing to move, or nothing would stay: leave it. An id whose article row is gone stays as it was.
    if (!leave.length || leave.length === evidence.length) continue;
    const gone = new Set(leave.map((e) => e.id));
    const expires = evidence.filter((e) => !gone.has(e.id)).map((e) => expiryOf(e, settings, now)).sort().at(-1); // the date an article gave that has left goes too
    db.run('UPDATE topics SET evidence_ids_json = ?, expires_at = ?, updated_at = ? WHERE id = ?', JSON.stringify(ids.filter((id) => !gone.has(id))), expires, nowIso(), t.id);
    loose.push(...leave);
    topics += 1;
  }
  if (loose.length) upsertTopicsFromEvidence(db, loose, settings, now, sameNews);
  return { moved: loose.length, topics };
}

/**
 * Merge open topics with the same news about one product into one story (the live database had ~25 Muse topics, one per article): the
 * topic already picked for a video, else the one with the most articles, keeps them all; the others become 'merged'
 * (demand_json.mergedInto). Returns how many were merged.
 */
export function mergeStoryFamilies(db, now = new Date(), sameNews = sameNewsTest(db)) {
  const open = db.all("SELECT * FROM topics WHERE kind = 'time_sensitive' AND status IN ('candidate', 'selected') AND origin IS NOT 'recap' AND created_at >= ?", new Date(now.getTime() - STORY_DAYS * 86_400_000).toISOString());
  const byKey = new Map();
  for (const t of open) {
    const ids = parseJson(t.evidence_ids_json, []);
    const evidence = evidenceByIds(db, ids);
    const key = storyOf(evidence.length ? evidence : [{ title: t.title }]).key;
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), { ...t, ids }]);
  }
  let merged = 0;
  for (const [key, group] of byKey) {
    if (group.length < 2) continue;
    const [keeper, ...rest] = [...group].sort((a, b) => (b.status === 'selected') - (a.status === 'selected') || b.ids.length - a.ids.length || a.created_at.localeCompare(b.created_at));
    const others = rest.filter((t) => t.status === 'candidate' && sameNews({ key, title: keeper.title, ids: keeper.ids, other: t.title }));
    if (!others.length) continue;
    const ids = [...new Set([...keeper.ids, ...others.flatMap((t) => t.ids)])];
    const expires = [keeper.expires_at, ...others.map((t) => t.expires_at)].filter(Boolean).sort().at(-1) ?? null;
    db.tx(() => {
      db.run('UPDATE topics SET evidence_ids_json = ?, expires_at = ?, updated_at = ? WHERE id = ?', JSON.stringify(ids), expires, nowIso(), keeper.id);
      for (const t of others) {
        db.run("UPDATE topics SET status = 'merged', demand_json = ?, updated_at = ? WHERE id = ?", JSON.stringify({ ...parseJson(t.demand_json, {}), mergedInto: keeper.id }), nowIso(), t.id);
      }
    });
    merged += others.length;
  }
  return merged;
}

/**
 * Expire time-sensitive topics past their date, except a big story he has not seen yet (kept up to 30 days more):
 * 25 Oct 2026, the Dots and Muse launches expired before he ever saw them.
 */
export function expireTopics(db, now = new Date()) {
  const demand = "CASE WHEN json_valid(demand_json) THEN demand_json END";
  const res = db.run(
    `UPDATE topics SET status = 'expired', updated_at = ? WHERE kind = 'time_sensitive' AND status = 'candidate' AND expires_at < ?
       AND NOT (json_extract(${demand}, '$.bigStory.lane') IS NOT NULL AND json_extract(${demand}, '$.bigStory.seenAt') IS NULL AND expires_at >= ?)`,
    nowIso(), now.toISOString(), new Date(now.getTime() - UNSEEN_BIG_STORY_DAYS * 86_400_000).toISOString()
  );
  return Number(res.changes ?? 0);
}

/** Note that he has seen these big stories (the Ideas page listed them): from now on they expire as usual. */
export function markBigStoriesSeen(db, ids, now = new Date()) {
  for (const id of ids) {
    const t = db.get('SELECT demand_json FROM topics WHERE id = ?', id);
    const d = parseJson(t?.demand_json, {}) ?? {};
    if (!d.bigStory || d.bigStory.seenAt) continue;
    db.run('UPDATE topics SET demand_json = ? WHERE id = ?', JSON.stringify({ ...d, bigStory: { ...d.bigStory, seenAt: now.toISOString() } }), id);
  }
}

/**
 * Read dismiss counts by publisher+category from explicitly-dismissed topics (last 90 days).
 * Returns { 'TechCrunch:ai_tech_news': 2, … } — the same key format scoreTopic expects.
 * Only topics dismissed with a labelled reason (not null) are counted. No migration needed;
 * the reason and evidence ids live in existing JSON columns.
 */
function readDismissCounts(db) {
  const cutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
  // One query: each labelled dismissal with its first evidence's publisher (the publisher scoreTopic keys on).
  const rows = db.all(
    `SELECT t.title, e.publisher FROM topics t JOIN evidence e ON e.id = json_extract(CASE WHEN json_valid(t.evidence_ids_json) THEN t.evidence_ids_json END, '$[0]')
     WHERE t.status = 'dismissed' AND t.updated_at >= ?
       AND json_extract(CASE WHEN json_valid(t.demand_json) THEN t.demand_json END, '$.dismissReason') IS NOT NULL`,
    cutoff
  );
  const counts = {};
  for (const row of rows) {
    if (!row.publisher) continue;
    const key = `${row.publisher}:${contentCategory(row.title)}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** dismissCounts: readDismissCounts(db), read once by a caller that rescores many topics (it scans every topic: 14 ms on 4,700). */
export function rescoreTopic(db, topicId, settings, { demand = null, now = new Date(), signals = null, dismissCounts = null } = {}) {
  const t = db.get('SELECT * FROM topics WHERE id = ?', topicId);
  if (!t) return null;
  const evidence = evidenceByIds(db, parseJson(t.evidence_ids_json, []));
  // India (from the evidence's regions and prices) travels with the topic for its badge: "India: ₹X", "not stated".
  // A demand lookup replaces the demand it had; what research keeps there (the outlets, when he saw a big story) stays.
  const stored = parseJson(t.demand_json, {}) ?? {};
  // The day's insight (src/research/insight.js) stays too: losing it would make the next run pay for a second AI call.
  const kept = demand ? {
    ...(stored.cluster && !demand.cluster ? { cluster: stored.cluster } : {}),
    ...(stored.insight && !demand.insight ? { insight: stored.insight } : {}),
  } : {};
  // The story it is part of, worked out again from its articles every time (see src/research/story.js).
  const story = t.kind === 'time_sensitive' ? storyOf(evidence) : null;
  // P1: compute fit from the topic title + first evidence's publisher and summary.
  // The fit result gates the score multiplier (off-lane x0.25) but NOT bigStory directly:
  // bigStory validity is controlled by story.js GENERIC (C2: "black" is GENERIC, so Black Friday
  // clusters never form a shared story key and can't become bigStory that way).
  const firstEv = evidence[0] ?? {};
  const fitResult = channelFit({ title: t.title, publisher: firstEv.publisher ?? '', summary: firstEv.summary ?? '' });
  const bigStory = story?.bigStory ? { ...story.bigStory, seenAt: stored.bigStory?.seenAt ?? null } : null;
  // The story is always the one worked out now: a stale one ("github", "work" before 29 Oct) never stays behind.
  const { bigStory: _was, story: _old, ...rest } = { ...(demand ?? stored), ...kept };
  // P1 (C4): store fit and contentCategory in demand_json so the UI card and brief can use them.
  const d = {
    ...rest,
    ...indiaSignal(evidence),
    fit: { lane: fitResult.lane, fit: fitResult.fit, why: fitResult.why },
    contentCategory: contentCategory(t.title, firstEv.summary ?? '', []),
    ...(story?.key ? { story: { key: story.key, label: story.label, company: story.company, events: story.events, theme: story.theme, trustedOutlets: story.trustedOutlets, articles: story.articles } } : {}),
    ...(bigStory ? { bigStory } : {}),
  };
  const questions = db.get("SELECT COUNT(*) AS n FROM comments WHERE category = 'question' AND status != 'ignored' AND text LIKE ?", `%${keywords(t.title)[0] ?? '~~'}%`).n;
  // (Audience questions join what is stored, so a live trend kept there still counts.)
  const demandCtx = d?.available ? d : questions ? { ...d, audienceQuestions: questions } : d;
  // His "Galat hai" chips (by publisher and category) lower similar topics a little: never more than half.
  const { score, breakdown } = scoreTopic(
    { title: t.title, kind: t.kind },
    evidence,
    { now, demand: demandCtx, history: historyKeywords(db), excludeTopics: settings.research.excludeTopics, needsDemo: false, dismissCounts: dismissCounts ?? readDismissCounts(db), bigStory, fit: fitResult, signals: signals ?? null }
  );
  // P1 (C4): update pillar and series from the lane, but only for candidate topics.
  // Selected/produced topics keep their pillar (the creator may have changed it).
  // Only topics research made get their pillar/series from the fit lane: a series the owner chose (a manual topic) feeds
  // the auto-publish allowlist (publishing.auto.allowedSeries) and must never be relabelled by title words.
  if (t.status === 'candidate' && t.origin === 'research') {
    const { pillar, series } = laneToPillar(fitResult.lane);
    db.run('UPDATE topics SET score = ?, score_breakdown_json = ?, demand_json = ?, label = ?, pillar = ?, series = ?, updated_at = ? WHERE id = ?',
      score, JSON.stringify(breakdown), JSON.stringify(d ?? {}), demandLabel(demandCtx, settings, now), pillar, series, nowIso(), topicId);
  } else {
    db.run('UPDATE topics SET score = ?, score_breakdown_json = ?, demand_json = ?, label = ?, updated_at = ? WHERE id = ?',
      score, JSON.stringify(breakdown), JSON.stringify(d ?? {}), demandLabel(demandCtx, settings, now), nowIso(), topicId);
  }
  return score;
}

/**
 * Mark research runs that are still 'running' and started more than 2 hours ago as 'failed'.
 * Safe to call on every startup: idempotent (already-failed rows have a non-'running' status).
 * Returns the number of rows changed.
 */
export function markStaleResearchRuns(db, { now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const result = db.run(
    "UPDATE research_runs SET status = 'failed', finished_at = ?, error = ? WHERE status = 'running' AND started_at < ?",
    now.toISOString(),
    'Marked failed at startup: run was still in running state after 2 hours',
    cutoff
  );
  return Number(result.changes ?? 0);
}

// This many addresses in a row that do not answer, with none before them: there is no connection. Each may take its whole time limit.
const NO_CONNECTION_AFTER = 5;

export async function runResearch({ db, secrets = null, settings, log = () => {}, now = new Date(), call = null }) {
  const runId = newId('run');
  db.run("INSERT INTO research_runs (id, started_at, status) VALUES (?, ?, 'running')", runId, nowIso());
  const stats = { sources: 0, fetchedSources: 0, failedSources: [], items: 0, newEvidence: 0, skippedOld: 0, skippedUndated: 0, skippedIrrelevant: 0, known: 0, topicsCreated: 0, topicsUpdated: 0, demandChecks: 0, expired: 0 };
  try {
    const cutoff = now.getTime() - settings.research.newsMaxAgeDays * 86_400_000;
    const fresh = [];
    const sources = listSources(db).filter((s) => s.enabled);
    stats.sources = sources.length;
    let answered = false; // did any address answer at all, if only with an error page

    for (const source of sources) {
      let items;
      try {
        const res = await safeFetch(source.url, { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' });
        answered = true;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        items = parseFeed(res.text);
        db.run('UPDATE sources SET last_fetched_at = ?, last_status = ? WHERE id = ?', nowIso(), `ok (${items.length} items)`, source.id);
        stats.fetchedSources += 1;
      } catch (err) {
        db.run('UPDATE sources SET last_fetched_at = ?, last_status = ? WHERE id = ?', nowIso(), `error: ${err.message}`.slice(0, 200), source.id);
        stats.failedSources.push({ name: source.name, error: err.message });
        log(`source failed: ${source.name}: ${err.message}`, null, 'warn');
        answered ||= !['fetch_failed', 'offline'].includes(err.code); // a page too large or a wrong redirect is an answer too
        if (!answered && stats.failedSources.length >= NO_CONNECTION_AFTER) break;
        continue;
      }
      const recent = items
        .filter((i) => {
          if (!i.publishedAt) {
            stats.skippedUndated += 1;
            return false;
          }
          if (Date.parse(i.publishedAt) < cutoff) {
            stats.skippedOld += 1;
            return false;
          }
          return true;
        })
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
        .slice(0, settings.research.maxItemsPerSource);
      for (const item of recent) {
        stats.items += 1;
        if (!keepsItem(source, item, settings.research.scope)) {
          stats.skippedIrrelevant += 1;
          continue;
        }
        if (db.get('SELECT id FROM evidence WHERE url = ?', item.link)) {
          stats.known += 1;
          continue;
        }
        const record = {
          source_id: source.id,
          url: item.link,
          publisher: source.publisher,
          title: item.title,
          summary: item.summary,
          published_at: item.publishedAt,
          retrieved_at: nowIso(),
          trust_tier: source.trust_tier,
          is_vendor: source.is_vendor,
        };
        fresh.push(insertEvidence(db, record, heuristicExtract(record)));
        stats.newEvidence += 1;
      }
    }

    // Not one source answered (the PC has just woken, no Wi-Fi yet): this research has not happened. The run is a failed one with this
    // reason, and the job waits and tries again (jobs/handlers.js deferResearch).
    if (stats.sources > 0 && stats.fetchedSources === 0) {
      throw new AppError('research_no_sources', `None of your ${stats.sources} sources could be read (check the internet connection)`);
    }

    // HN top stories: free discovery using the official Firebase API (no key required).
    // keepsItem(community) drops off-channel HN items (Lua tutorials, earthquakes, etc.);
    // only AI-lane and consumer-security (tech_security fit >= 0.6) stories enter the DB.
    try {
      const hnStories = await fetchHnTopStories(safeFetch, { count: 20 });
      const hnSource = { topics: ['community'], trust_tier: 'community', is_vendor: false };
      for (const item of hnItemsToFeedItems(hnStories)) {
        if (!keepsItem(hnSource, item, settings.research.scope)) continue;
        if (Date.parse(item.publishedAt) < cutoff) continue;
        if (db.get('SELECT id FROM evidence WHERE url = ?', item.link)) continue;
        const record = { source_id: null, url: item.link, publisher: 'Hacker News', title: item.title, summary: item.summary, published_at: item.publishedAt, retrieved_at: nowIso(), trust_tier: 'community', is_vendor: false };
        fresh.push(insertEvidence(db, record, heuristicExtract(record)));
        stats.newEvidence += 1;
      }
    } catch (err) {
      log(`HN top stories discovery failed: ${err.message}`, null, 'warn');
    }

    const sameNews = sameNewsTest(db); // the articles of this run are stored: the headlines are read once for the three steps
    const { created, updated } = upsertTopicsFromEvidence(db, fresh, settings, now, sameNews);
    stats.topicsCreated = created;
    stats.topicsUpdated = updated;
    // Articles that joined the wrong topic (a generic story key, before 29 Oct) go back to their own.
    stats.topicsRepaired = repairStoryMembers(db, settings, now, sameNews).moved;
    // Topics split by title before stories existed (or by two runs) join their story.
    stats.topicsMerged = mergeStoryFamilies(db, now, sameNews);

    // news-radar: populate demand_json.cluster.publishers from evidence for all candidate topics.
    populateClusterSignals(db);

    stats.expired = expireTopics(db, now);

    // Score everything once without demand, then spend the limited demand lookups on the best.
    // Load signals once per run: selection/dismissal history used by every rescore below.
    const signals = loadSignals(db, now);
    // His "Galat hai" counts too: read once here, not once per topic (14 Dec: 568 topics re-read them for 7.8 s and held the app).
    const dismissCounts = readDismissCounts(db);
    const open = db.all("SELECT id, title FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate'");
    for (const t of open) rescoreTopic(db, t.id, settings, { now, signals, dismissCounts });
    // YouTube search (when a key is set) is the closest signal to this audience; it goes first and
    // Hacker News fills in for the topics it did not cover.
    const ytChecked = new Set();
    if (settings.research.demandProviders.includes('youtube_search') && secrets?.has('youtube_api_key')) {
      const yt = createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone });
      const top = db.all("SELECT id, title FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate' ORDER BY score DESC LIMIT ?", YOUTUBE_LOOKUPS_PER_RUN);
      for (const t of top) {
        try {
          rescoreTopic(db, t.id, settings, { demand: await yt.searchDemand(t.title, { days: 7 }), now, signals, dismissCounts });
          ytChecked.add(t.id);
          stats.demandChecks += 1;
        } catch (err) {
          log(`YouTube demand lookup failed for "${t.title}": ${err.message}`, null, 'warn');
          if (/budget|quota/i.test(err.message)) break;
        }
      }
    }
    if (settings.research.demandProviders.includes('hn_algolia')) {
      const top = db.all("SELECT id, title FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate' ORDER BY score DESC LIMIT ?", DEMAND_LOOKUPS_PER_RUN).filter((t) => !ytChecked.has(t.id));
      for (const t of top) {
        try {
          const demand = await hnDemand(t.title, { now });
          rescoreTopic(db, t.id, settings, { demand, now, signals, dismissCounts });
          // news-radar: merge HN points into cluster so detectBigStories can find this topic.
          if (demand.available && (demand.points ?? 0) > 0) {
            const row = db.get('SELECT demand_json FROM topics WHERE id = ?', t.id);
            const d = parseJson(row?.demand_json, {});
            db.run('UPDATE topics SET demand_json = ? WHERE id = ?', JSON.stringify({ ...d, cluster: { ...(d.cluster ?? {}), hnPoints: demand.points } }), t.id);
          }
          stats.demandChecks += 1;
        } catch (err) {
          log(`demand lookup failed for "${t.title}": ${err.message}`, null, 'warn');
        }
      }
    }

    // C7: enrich daily top-10 with one-sentence insights (free providers only, once per day).
    try {
      const insightOpts = { now, log };
      if (call !== null) insightOpts.structuredCall = call;
      await applyInsights(db, settings, secrets, insightOpts);
    } catch (err) {
      log(`runResearch: applyInsights failed — ${err?.message ?? String(err)}`, null, 'warn');
    }

    db.run("UPDATE research_runs SET finished_at = ?, status = 'succeeded', stats_json = ? WHERE id = ?", nowIso(), JSON.stringify(stats), runId);
    return { runId, ...stats };
  } catch (err) {
    db.run(
      "UPDATE research_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?",
      nowIso(),
      (err?.message ?? String(err)).slice(0, 500),
      runId
    );
    throw err;
  }
}
