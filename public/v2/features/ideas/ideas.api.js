// R4-V2 P6-B3: Ideas data and the four server calls. loadIdeas() reads the candidate topics through the shared query (deduped, aborted when the
// route changes) and the shared app data (the Writing count). The calls are thin on purpose: the endpoints are the v1 ones
// (public/js/views/research.js), unchanged. Pure at import: no DOM, no network; the real api is looked up on first use.
import { query } from '../../core/query.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';
import { buildIdeas, DROP_REASONS } from './ideas.model.js';

/** Read the shared in-memory settings (set by the app shell). Never throws. */
export const readSettings = async () => { try { return (await import('../../core/dom.js')).state?.settings ?? null; } catch { return null; } };

export const TOPICS_PATH = '/api/topics?status=candidate';
const TOPICS_TTL_MS = 2_000;
export const TOPICS_CAP = 200; // the server returns at most 200 topics (src/web/api-content.js): a list this long may be cut
const topicPath = (id, action) => `/api/topics/${encodeURIComponent(id)}/${action}`;

/** An extra that may fail: its absence never blanks the page. A cancelled request (route change) is not an "extra failure". */
async function soft(promise, fallback) {
  try { return await promise; } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

/** The writing count and whether background work is paused, from the shared snapshot (null = unknown). */
export function writingOf(snapshot) {
  return { writing: Number.isInteger(snapshot?.counts?.writing) ? snapshot.counts.writing : null, workerPaused: Boolean(snapshot?.problems?.some((p) => p.id === 'worker-paused')) };
}

/** deps (tests replace them): appData, ask (query), api(method, path), now. Rejects only when the topics themselves cannot be read. */
export async function loadIdeas(deps = {}) {
  const { appData = getAppData(), ask = query, api = lazyApi, now = Date.now() } = deps;
  const [topics] = await Promise.all([ask('ideas:topics', () => api('GET', TOPICS_PATH), { ttl: TOPICS_TTL_MS }), soft(appData.load(), null)]);
  return { ideas: buildIdeas(topics, now), capped: Array.isArray(topics) && topics.length >= TOPICS_CAP, ...writingOf(appData.store.get().snapshot) };
}

/** Makes a video from a topic and starts its script. Resolves to { item, jobId }. */
export const startTopic = (api, id) => api('POST', topicPath(id, 'produce'));
/** Drops a topic. `reason` is one of DROP_REASONS (the server refuses any other word and counts only labelled drops for ranking); anything else sends no reason. */
export const dropTopic = (api, id, reason = null) => api('POST', topicPath(id, 'dismiss'), DROP_REASONS.some((r) => r.value === reason) ? { reason } : {});
/**
 * A topic of his own, then the same start. The two calls are not one step on the server, so `made` (title -> topic id, kept by the page)
 * remembers a topic whose start failed: the retry starts THAT topic instead of making a second one. A success forgets it.
 */
export async function startOwn(api, title, made = new Map()) {
  const text = String(title).trim();
  let id = made.get(text);
  if (id === undefined) {
    id = (await api('POST', '/api/topics', { title: text })).id;
    made.set(text, id);
  }
  await startTopic(api, id);
  made.delete(text);
  return { id, title: text };
}
export const runResearch = (api) => api('POST', '/api/research/run');
export const loadFactPack = (api, id) => api('GET', topicPath(id, 'factpack'));
