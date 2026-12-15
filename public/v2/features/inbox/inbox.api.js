// R4-V2 P6-B2: the Inbox talks to the server only here. loadInbox() reads the comments and the posts (to name the video each comment is on)
// through the shared query (deduped, aborted when the route changes). commentsApi() holds the reply endpoints, the ones the v1 community
// view calls (public/js/views/community.js): draft, approve (PUT with the text), send, set a status (ignore, or put the old one back), fetch now.
// publishInboxCount() tells the shell badge. Pure at import: the real api is looked up on first use, so this file runs under node --test.
import { query } from '../../core/query.js';
import { lazyApi } from '../../core/jobs.js';
import { getAppData } from '../../core/store.js';
import { appCountsDetail } from '../../shared/status-model.js';
import { toItems } from './inbox.model.js';

export const COMMENTS_CAP = 200; // GET /api/comments returns at most 200 rows (src/web/api-growth.js), sent ones included
const POSTS_TTL_MS = 2_000; // the same key and time the shared app data uses: one request
const enc = encodeURIComponent;

/** A request that may fail without blanking the page; a cancelled one (route change) still ends the load. */
async function soft(promise, fallback) {
  try { return await promise; } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return fallback;
  }
}

/** deps (tests): ask (query), api(method, path), now(). Rejects when the comments cannot be read; the posts are optional (no "On <video>" without them). */
export async function loadInbox({ ask = query, api = lazyApi, now = Date.now } = {}) {
  const [rows, posts] = await Promise.all([
    ask('inbox:comments', () => api('GET', '/api/comments'), { ttl: 0 }),
    soft(ask('app:posts', () => api('GET', '/api/posts?covers=0'), { ttl: POSTS_TTL_MS }), []),
  ]);
  return { rows, posts, items: toItems(rows, { posts, now: now() }), capped: rows.length >= COMMENTS_CAP };
}

/** The reply endpoints. Each returns the server's data; a refusal throws an Error whose message is plain English (the server wrote it). */
export function commentsApi(api = lazyApi) {
  return Object.freeze({
    draft: (id) => api('POST', `/api/comments/${enc(id)}/draft`), // -> { reply, method }
    approve: (id, text) => api('PUT', `/api/comments/${enc(id)}`, { status: 'approved', draft_reply: text }),
    // queues the job (only an approved comment from the API is accepted) and answers with it. A send that is queued, running or paused answers with its own job.
    // After a failure that provably posted nothing the server starts a NEW job; after one that may have gone out it refuses (409, plain words) until he has checked
    // the platform and sends again with { confirmNotPosted: <the id of the try he checked> } (the body; the refusal's details.lastJobId, or `lastSendJobId` of the
    // list row; a plain true only when no send job exists). A stale or foreign id is refused again with the fresh one. A sent comment is refused.
    // An older server answers a second send with the OLD failed job.
    send: (id, body) => (body ? api('POST', `/api/comments/${enc(id)}/send`, body) : api('POST', `/api/comments/${enc(id)}/send`)),
    job: async (id) => (await api('GET', `/api/jobs/${enc(id)}`)).job, // { id, status: queued|running|paused|succeeded|failed|cancelled, last_error }
    setStatus: (id, status) => api('PUT', `/api/comments/${enc(id)}`, { status }),
    fetchNow: () => api('POST', '/api/comments/fetch'), // queues a community.fetch job
  });
}

/** The shell badge: `app:counts` carries every badge, so the other numbers come from the shared app data (wave 2: its stored badge numbers too, else the Posts badge would go). */
export function publishInboxCount(n, { appData = getAppData(), win = globalThis.window } = {}) {
  const { snapshot: snap, badges } = appData.store.get();
  const numbers = { ...badges, inbox: n }; // his live number replaces the stored Inbox number; the others stay
  win?.dispatchEvent(new CustomEvent('app:counts', { detail: snap ? appCountsDetail(snap, numbers) : numbers }));
}
