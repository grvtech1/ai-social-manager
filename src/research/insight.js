// C7: one batched AI call per day for the daily top 10.
// Rules:
//   - Free providers only: skip when settings.ai.provider is 'anthropic' or 'openai_compatible'
//   - Quota / busy / any error → return empty Map, never throw
//   - Model output is untrusted: length-capped, returned as plain text, never stored unescaped
//   - structuredCall is injected so tests run with no network
import { z } from 'zod';

const MAX_INSIGHT_LEN = 200; // characters; model output is capped before returning

/** True when the configured primary provider charges per token (skip free-only calls). */
function isPaidProvider(settings) {
  return ['anthropic', 'openai_compatible'].includes(settings?.ai?.provider);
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
 * @param {Function}  opts.structuredCall  Injected; default = llm.structuredCall
 * @returns {Promise<Map<string,string>>}
 */
export async function fetchInsights(dailyTopics, { settings, db = null, secrets = null, structuredCall } = {}) {
  const result = new Map();
  if (!Array.isArray(dailyTopics) || dailyTopics.length === 0) return result;

  // Skip paid providers — this module is free-only
  if (isPaidProvider(settings)) return result;

  // Skip when free fallbacks are disabled (no free provider available)
  if (!settings?.ai?.freeFallbacks) return result;

  const lines = dailyTopics.map((t, i) => `${i + 1}. ${String(t.title ?? '').trim()}`).join('\n');
  const system = 'You are a media researcher. Reply with ONLY a JSON array of short insights, one per topic. Each insight is 1 sentence, max 200 characters, plain text, no markdown. The array must have the same length as the input list.';
  const user = `Give a one-sentence "why this matters to everyday users" insight for each topic:\n${lines}`;

  const schema = z.array(z.string().max(MAX_INSIGHT_LEN + 20).nullable().optional());

  let raw;
  try {
    const res = await structuredCall({ db, secrets, settings, task: 'research.insight', system, user, schema, schemaName: 'InsightList', privacyClass: 'public' });
    raw = res?.data;
  } catch {
    // quota / busy / any error → empty map, never throws
    return result;
  }

  if (!Array.isArray(raw)) return result;

  dailyTopics.forEach((t, i) => {
    const text = raw[i];
    if (typeof text !== 'string') return;
    const capped = text.slice(0, MAX_INSIGHT_LEN).trim();
    if (capped) result.set(t.id, capped);
  });

  return result;
}
