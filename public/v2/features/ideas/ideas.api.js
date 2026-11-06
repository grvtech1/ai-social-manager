// R4-V2 P6-B3: Ideas data and the four server calls. loadIdeas() reads the candidate topics through the shared query (deduped, aborted when the
// route changes) and the shared app data (the Writing count). The calls are thin on purpose: the endpoints are the v1 ones
// (public/js/views/research.js), unchanged. Pure at import: no DOM, no network; the real api is looked up on first use.
import { query } from '../../core/query.js';
import { getAppData } from '../../core/store.js';
import { lazyApi } from '../../core/jobs.js';
import { buildIdeas } from './ideas.model.js';

export const TOPICS_PATH = '/api/topics?status=candidate';
const TOPICS_TTL_MS = 2_000;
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
  return { ideas: buildIdeas(topics, now), ...writingOf(appData.store.get().snapshot) };
}

/** Makes a video from a topic and starts its script. Resolves to { item, jobId }. */
export const startTopic = (api, id) => api('POST', topicPath(id, 'produce'));
/** Drops a topic (no reason: the five reason chips of v1 are not asked here). */
export const dropTopic = (api, id) => api('POST', topicPath(id, 'dismiss'), {});
/** A topic of his own, then the same start. Resolves to the new topic. */
export async function startOwn(api, title) {
  const topic = await api('POST', '/api/topics', { title: String(title).trim() });
  await startTopic(api, topic.id);
  return topic;
}
export const runResearch = (api) => api('POST', '/api/research/run');
export const loadFactPack = (api, id) => api('GET', topicPath(id, 'factpack'));
