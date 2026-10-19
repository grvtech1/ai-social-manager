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
import { inScope } from './scope.js';

const CLUSTER_SIMILARITY = 0.3;
const DEMAND_LOOKUPS_PER_RUN = 12;
const YOUTUBE_LOOKUPS_PER_RUN = 5; // 1 search call + 1 unit each

/** Whether a feed item is kept: an AI feed's always; a general (newspaper tech) feed's when it is about what the channel covers (scope.js). */
export const keepsItem = (source, item, scope) => !source.topics.includes('general') || inScope(item.title, scope, item.summary);

export function historyKeywords(db) {
  return db.all('SELECT keywords_json FROM topic_history ORDER BY covered_at DESC LIMIT 300').map((r) => parseJson(r.keywords_json, []));
}

function upsertTopicsFromEvidence(db, evidenceRows, settings, now) {
  const recentTopics = db
    .all("SELECT id, title, evidence_ids_json FROM topics WHERE kind = 'time_sensitive' AND status IN ('candidate', 'selected') AND created_at >= ?", new Date(now.getTime() - 4 * 86_400_000).toISOString())
    .map((t) => ({ ...t, kw: keywords(t.title), ids: parseJson(t.evidence_ids_json, []) }));
  let created = 0;
  let updated = 0;
  const order = { primary: 0, reputable: 1, community: 2 };
  for (const ev of [...evidenceRows].sort((a, b) => order[a.trust_tier] - order[b.trust_tier])) {
    const kw = keywords(ev.title);
    const match = recentTopics.find((t) => jaccard(kw, t.kw) >= CLUSTER_SIMILARITY);
    if (match) {
      if (!match.ids.includes(ev.id)) {
        match.ids = [...match.ids, ev.id];
        db.run('UPDATE topics SET evidence_ids_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(match.ids), nowIso(), match.id);
        updated += 1;
      }
      continue;
    }
    const id = newId('top');
    const published = ev.published_at ? new Date(ev.published_at) : now;
    const expires = new Date(published.getTime() + settings.research.newsMaxAgeDays * 86_400_000).toISOString();
    db.run(
      `INSERT INTO topics (id, title, pillar, series, audience, problem, kind, status, evidence_ids_json, cluster_key, origin, expires_at, created_at, updated_at)
       VALUES (?, ?, 'news', 'ai-news', ?, ?, 'time_sensitive', 'candidate', ?, ?, 'research', ?, ?, ?)`,
      id, ev.title, settings.audience.segments.join(', '), 'What changed, and does it matter to me?', JSON.stringify([ev.id]), `ev:${ev.id}`, expires, nowIso(), nowIso()
    );
    recentTopics.push({ id, title: ev.title, kw, ids: [ev.id] });
    created += 1;
  }
  return { created, updated };
}

export function rescoreTopic(db, topicId, settings, { demand = null, now = new Date() } = {}) {
  const t = db.get('SELECT * FROM topics WHERE id = ?', topicId);
  if (!t) return null;
  const evidence = evidenceByIds(db, parseJson(t.evidence_ids_json, []));
  const d = demand ?? parseJson(t.demand_json, {});
  const questions = db.get("SELECT COUNT(*) AS n FROM comments WHERE category = 'question' AND status != 'ignored' AND text LIKE ?", `%${keywords(t.title)[0] ?? '~~'}%`).n;
  // (Audience questions join what is stored, so a live trend kept there still counts.)
  const demandCtx = d?.available ? d : questions ? { ...d, audienceQuestions: questions } : d;
  const { score, breakdown } = scoreTopic(
    { title: t.title, kind: t.kind },
    evidence,
    { now, demand: demandCtx, history: historyKeywords(db), excludeTopics: settings.research.excludeTopics, needsDemo: false }
  );
  db.run('UPDATE topics SET score = ?, score_breakdown_json = ?, demand_json = ?, label = ?, updated_at = ? WHERE id = ?', score, JSON.stringify(breakdown), JSON.stringify(d ?? {}), demandLabel(demandCtx, settings, now), nowIso(), topicId);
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

export async function runResearch({ db, secrets = null, settings, log = () => {}, now = new Date() }) {
  const runId = newId('run');
  db.run("INSERT INTO research_runs (id, started_at, status) VALUES (?, ?, 'running')", runId, nowIso());
  const stats = { sources: 0, fetchedSources: 0, failedSources: [], items: 0, newEvidence: 0, skippedOld: 0, skippedUndated: 0, skippedIrrelevant: 0, known: 0, topicsCreated: 0, topicsUpdated: 0, demandChecks: 0, expired: 0 };
  try {
    const cutoff = now.getTime() - settings.research.newsMaxAgeDays * 86_400_000;
    const fresh = [];
    const sources = listSources(db).filter((s) => s.enabled);
    stats.sources = sources.length;

    for (const source of sources) {
      let items;
      try {
        const res = await safeFetch(source.url, { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        items = parseFeed(res.text);
        db.run('UPDATE sources SET last_fetched_at = ?, last_status = ? WHERE id = ?', nowIso(), `ok (${items.length} items)`, source.id);
        stats.fetchedSources += 1;
      } catch (err) {
        db.run('UPDATE sources SET last_fetched_at = ?, last_status = ? WHERE id = ?', nowIso(), `error: ${err.message}`.slice(0, 200), source.id);
        stats.failedSources.push({ name: source.name, error: err.message });
        log(`source failed: ${source.name}: ${err.message}`, null, 'warn');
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

    const { created, updated } = upsertTopicsFromEvidence(db, fresh, settings, now);
    stats.topicsCreated = created;
    stats.topicsUpdated = updated;

    const expired = db.run("UPDATE topics SET status = 'expired', updated_at = ? WHERE kind = 'time_sensitive' AND status = 'candidate' AND expires_at < ?", nowIso(), now.toISOString());
    stats.expired = Number(expired.changes ?? 0);

    // Score everything once without demand, then spend the limited demand lookups on the best.
    const open = db.all("SELECT id, title FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate'");
    for (const t of open) rescoreTopic(db, t.id, settings, { now });
    // YouTube search (when a key is set) is the closest signal to this audience; it goes first and
    // Hacker News fills in for the topics it did not cover.
    const ytChecked = new Set();
    if (settings.research.demandProviders.includes('youtube_search') && secrets?.has('youtube_api_key')) {
      const yt = createYoutubePublic({ db, apiKey: await secrets.get('youtube_api_key'), timeZone: settings.publishing.timezone });
      const top = db.all("SELECT id, title FROM topics WHERE kind = 'time_sensitive' AND status = 'candidate' ORDER BY score DESC LIMIT ?", YOUTUBE_LOOKUPS_PER_RUN);
      for (const t of top) {
        try {
          rescoreTopic(db, t.id, settings, { demand: await yt.searchDemand(t.title, { days: 7 }), now });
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
          rescoreTopic(db, t.id, settings, { demand, now });
          stats.demandChecks += 1;
        } catch (err) {
          log(`demand lookup failed for "${t.title}": ${err.message}`, null, 'warn');
        }
      }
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
