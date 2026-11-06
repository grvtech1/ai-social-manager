// Shared set-up of the reply-send tests (comment-send-retry, comment-send-safety): the comment routes called without a socket, an approved comment,
// the worker's steps for one job, and a stand-in for the network. Not a test file itself.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { registerGrowth } from '../src/web/api-growth.js';
import { claimNext, complete, enqueue, fail, getJob } from '../src/jobs/queue.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';

const TOKENS = { refresh_token: 'r', access_token: 'tok', expires_at: Date.now() + 3_600_000 };
export const secrets = { getJson: async () => TOKENS };

/**
 * The comment routes: post(id, body, { viaPhone }) = POST /api/comments/:id/send, put(id, body, { viaPhone }) = PUT /api/comments/:id,
 * list(status) = GET /api/comments. Each answers { job } / { comment } (the envelope's data) or { error } (what the server turns into the error envelope).
 */
export function rig() {
  const db = freshDb();
  const routes = {};
  const router = new Proxy({}, { get: (_, method) => (p, handler) => { routes[`${String(method)} ${p}`] = handler; } });
  registerGrowth(router, { db, secrets, getSettings: () => settingsFor(db), port: 0 });
  const call = async (route, id, body, { viaPhone } = {}) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { viaPhone });
    let out = null;
    const res = { writeHead(status) { this.status = status; }, end(b) { out = JSON.parse(b); } };
    try {
      await routes[route](req, res, { id });
    } catch (error) {
      return { error };
    }
    return { data: out.data };
  };
  const post = async (id, body, opts) => { const r = await call('post /api/comments/:id/send', id, body, opts); return r.error ? r : { job: r.data }; };
  const put = async (id, body, opts) => { const r = await call('put /api/comments/:id', id, body, opts); return r.error ? r : { comment: r.data }; };
  const list = (status) => {
    let out = null;
    const res = { writeHead() {}, end(b) { out = JSON.parse(b).data; } };
    routes['get /api/comments']({}, res, {}, new URL(`http://127.0.0.1/api/comments${status ? `?status=${status}` : ''}`));
    return out;
  };
  return { db, post, put, list };
}

export function approved(db, extra = {}) {
  const id = `cmt_${Math.random().toString(36).slice(2, 10)}`;
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source, draft_reply)
     VALUES (?, ?, NULL, ?, 'viewer', 'kaise kare?', ?, ?, 'question', ?, 'api', 'Aise karo.')`,
    id, extra.platform ?? 'youtube', `r_${id}`, now, now, extra.status ?? 'approved',
  );
  return id;
}

export const statusOf = (db, id) => db.get('SELECT status FROM comments WHERE id = ?', id).status;
export const jobsOf = (db, id) => db.all("SELECT * FROM jobs WHERE type = 'community.send_reply' AND payload_json LIKE ? ORDER BY created_at, id", `%${id}%`);
export const connect = (db, scopes = [YOUTUBE_SCOPES.readonly, YOUTUBE_SCOPES.comments]) => saveAccount(db, 'youtube', { status: 'connected', scopes });
export const tick = () => new Promise((resolve) => setImmediate(resolve));

const handlersOf = (db) => createHandlers({ db, secrets, getSettings: () => settingsFor(db) });

/** What the worker does with one job: claim it, run the real handler, then complete / pause / fail it. */
export async function runNext(db) {
  const job = claimNext(db, 'test-worker', 60_000);
  assert.ok(job, 'a job was waiting');
  try {
    complete(db, job.id, await handlersOf(db)['community.send_reply'](job.payload, { job, log: () => {} }));
  } catch (err) {
    fail(db, job.id, err, { retryable: Boolean(err?.retryable), paused: Boolean(err?.paused) });
  }
  return getJob(db, job.id);
}

/** Claims the next job and starts its real handler WITHOUT waiting for it (the worker is busy); `running` is the handler's promise. */
export async function startNext(db) {
  const job = claimNext(db, 'test-worker', 60_000);
  assert.ok(job, 'a job was waiting');
  const running = handlersOf(db)['community.send_reply'](job.payload, { job, log: () => {} });
  running.catch(() => {}); // a test that never settles it must not end the run with an unhandled rejection
  await tick();
  return { job, running };
}

/** Replace the network for one test: `respond(url, init)` gives a Response or throws what fetch throws. */
export function stubFetch(t, respond) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push(String(url)); return respond(String(url), init); };
  t.after(() => { globalThis.fetch = real; });
  return calls;
}
export const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
export const networkError = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });

/**
 * A send job that already ran and failed, without the network: `delivery` is what the failure means ('ambiguous', 'not_delivered', or null = an older job with
 * no record). `attempt` is the number of the try (1 = reply:<id>, 2 = reply:<id>:2). Returns the job id.
 */
export function failedSend(db, commentId, delivery = 'ambiguous', attempt = 1) {
  const key = attempt === 1 ? `reply:${commentId}` : `reply:${commentId}:${attempt}`;
  const job = enqueue(db, { type: 'community.send_reply', payload: { commentId }, idempotencyKey: key, maxAttempts: 1 });
  claimNext(db, 'test-worker', 60_000);
  fail(db, job.id, new Error('The send failed'));
  if (delivery) db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify({ delivery }), job.id);
  return job.id;
}
