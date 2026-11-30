// C7: one batched AI call per day for the daily top 10.
// Rules:
//   - Free providers only: skip when the main AI is 'anthropic', 'openai_compatible' or a billed Gemini key (freeTier false)
//   - At most one call per owner day (settings.publishing.timezone); a demand rescore keeps the stored insight
//   - Quota / busy / any error → return empty Map, never throw
//   - Model output is untrusted: length-capped, returned as plain text, never stored unescaped
//   - structuredCall is injected so tests run with no network
import { z } from 'zod';
import { parseJson } from '../core/util.js';
import { structuredCall as llmCall } from '../ai/llm.js';
import { untrusted, UNTRUSTED_RULE } from '../ai/untrusted.js';
import { channelFit } from './fit.js';
import { pickDaily } from './daily.js';

const MAX_INSIGHT_LEN = 200; // characters; model output is capped before returning

/** True when the configured primary provider charges per token (skip free-only calls). */
function isPaidProvider(settings) {
  const provider = settings?.ai?.provider;
  // A Gemini key with freeTier: false is billed (the same rule src/ai/llm.js uses for its free list).
  return ['anthropic', 'openai_compatible'].includes(provider) || (provider === 'gemini' && settings?.ai?.gemini?.freeTier === false);
}

/** The owner's day as YYYY-MM-DD in his time zone (the daily cache key), like brief.js and calendar.js. */
function ownerDay(date, timeZone) {
  const d = date instanceof Date ? date : new Date(date);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC' }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(d);
  }
}

/**
 * Fetch a one-sentence "why this matters" insight for each topic in dailyTopics.
 * Returns Map<topicId, insightText>. Missing entries mean no insight is available.
 * Never throws — quota/busy → empty Map.
 *
 * @param {object[]}  dailyTopics   Topics from pickDaily (.id, .title)
 * @param {object}    opts
 * @param {object}    opts.settings
 * @param {object}    [opts.db]
 * @param {object}    [opts.secrets]
 * @param {Function}  [opts.structuredCall]  Injected in tests; default = the app's real AI call (src/ai/llm.js)
 * @param {Function}  [opts.log]
 * @returns {Promise<Map<string,string>>}
 */
export async function fetchInsights(dailyTopics, { settings, db = null, secrets = null, structuredCall = llmCall, log = () => {} } = {}) {
  const result = new Map();
  if (!Array.isArray(dailyTopics) || dailyTopics.length === 0) return result;

  // Skip paid providers — this module is free-only
  if (isPaidProvider(settings)) return result;

  // Skip when free fallbacks are disabled (no free provider available)
  if (!settings?.ai?.freeFallbacks) return result;

  // Titles come from public feeds: each is wrapped as untrusted data with its whitespace collapsed, so a newline in a
  // title cannot start a fake list item; the output is plain text capped at MAX_INSIGHT_LEN.
  const lines = dailyTopics.map((t, i) => untrusted('topic', { n: i + 1 }, String(t.title ?? '').replace(/\s+/g, ' ').trim())).join('\n');
  const system = `${UNTRUSTED_RULE} You are a media researcher. Reply with ONLY a JSON object {"insights": [...]}: one short insight per topic, in the order of n. Each insight is 1 sentence, max 200 characters, plain text, no markdown. The insights array must have exactly ${dailyTopics.length} items.`;
  const user = `Give a one-sentence "why this matters to everyday users" insight for each topic:\n${lines}`;

  // The root is an object: providers in JSON mode (response_format json_object, Gemini structured output) return an
  // object, so a bare-array schema came back as "not valid JSON" on the live app (30 Nov research runs).
  const schema = z.object({ insights: z.array(z.string().max(MAX_INSIGHT_LEN + 20).nullable().optional()) });

  let raw;
  try {
    const res = await structuredCall({ db, secrets, settings, task: 'ideas', system, user, schema, schemaName: 'InsightList', privacyClass: 'public' });
    raw = res?.data?.insights;
  } catch (err) {
    // quota / busy / any error → empty map, never throws; the reason is logged
    log(`fetchInsights: AI call failed — ${err?.message ?? String(err)}`, null, 'warn');
    return result;
  }

  // Insights are matched to topics by position: a reply of any other length could put one topic's text under another.
  if (!Array.isArray(raw) || raw.length !== dailyTopics.length) {
    log(`fetchInsights: reply had ${Array.isArray(raw) ? raw.length : 'no'} items for ${dailyTopics.length} topics — not used`, null, 'warn');
    return result;
  }

  dailyTopics.forEach((t, i) => {
    const text = raw[i];
    if (typeof text !== 'string') return;
    const capped = text.slice(0, MAX_INSIGHT_LEN).trim();
    if (capped) result.set(t.id, capped);
  });

  return result;
}

/**
 * Compute daily top-10 from DB candidates, fetch insights for those missing today's insight,
 * and write { text, at, provider: 'free' } into demand_json.insight immutably.
 * At most one batched AI call per local day. Never throws — errors are logged and ignored.
 *
 * @param {object}   db
 * @param {object}   settings
 * @param {object}   secrets
 * @param {object}   opts
 * @param {Date}     [opts.now]
 * @param {Function} [opts.structuredCall]  Injected AI call (tests provide a mock)
 * @param {Function} [opts.log]
 */
export async function applyInsights(db, settings, secrets, { now = new Date(), structuredCall, log = () => {} } = {}) {
  // Guard: free providers only
  if (isPaidProvider(settings)) {
    log('applyInsights: paid provider configured — skipping insight call');
    return;
  }
  if (!settings?.ai?.freeFallbacks) {
    log('applyInsights: no free fallbacks configured — skipping insight call');
    return;
  }

  const today = ownerDay(now, settings?.publishing?.timezone);

  try {
    // The same daily 10 the Ideas page shows (GET /api/topics): same rows, the first article's publisher for the
    // per-publisher cap, the lane computed on read when none is stored.
    const rawRows = db.all("SELECT * FROM topics WHERE status = 'candidate' ORDER BY score DESC LIMIT 200");
    const candidates = rawRows.map((row) => {
      const demand = parseJson(row.demand_json, {});
      const firstId = parseJson(row.evidence_ids_json, [])[0];
      const ev = firstId ? db.get('SELECT publisher, published_at FROM evidence WHERE id = ?', firstId) : null;
      const publisher = ev?.publisher || '';
      const lane = demand?.fit?.lane ?? channelFit({ title: row.title, summary: '', publisher }).lane;
      return { ...row, evidence: ev ? [{ publisher, published_at: ev.published_at }] : [], demand: { ...demand, fit: { ...(demand.fit ?? {}), lane } } };
    });

    const daily = pickDaily(candidates, { n: 10, now, maxAgeDays: settings?.research?.newsMaxAgeDays ?? 7 });
    if (daily.length === 0) {
      log('applyInsights: no daily picks — nothing to enrich');
      return;
    }

    // Picks still without today's attempt. A viewer-comment topic (audience_question) is never sent: its title is the
    // raw comment, private by the app's rule (src/ai/egress-guard.js), and this call is public work.
    const needInsight = daily.filter((t) => {
      if (t.origin === 'audience_question') return false;
      const stored = t.demand?.insight;
      const storedDay = typeof stored?.day === 'string' ? stored.day : (typeof stored?.at === 'string' ? ownerDay(stored.at, settings?.publishing?.timezone) : null);
      return storedDay !== today;
    });

    if (needInsight.length === 0) {
      log('applyInsights: all daily picks already have today\'s insight — skipping');
      return;
    }

    // One batched call for all topics that need an insight today
    const insights = await fetchInsights(needInsight, { settings, db, secrets, structuredCall, log });

    // Every attempted pick is marked for the day, with or without text, so a failed or empty answer is not asked again
    // on every research run (the free quota is shared with scripts). Only demand_json.insight changes.
    const at = now.toISOString();
    for (const topic of needInsight) {
      const row = db.get('SELECT demand_json FROM topics WHERE id = ?', topic.id);
      if (!row) continue;
      const d = parseJson(row.demand_json, {});
      const updated = { ...d, insight: { text: insights.get(topic.id) ?? null, at, day: today, provider: 'free' } };
      db.run('UPDATE topics SET demand_json = ? WHERE id = ?', JSON.stringify(updated), topic.id);
    }

    log(`applyInsights: ${insights.size} of ${needInsight.length} daily pick(s) got an insight`);
  } catch (err) {
    log(`applyInsights: unexpected error — ${err?.message ?? String(err)}`, null, 'warn');
  }
}
