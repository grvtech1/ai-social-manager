// A clock moved by hand and a stand-in server for the v5 Comments tests. Not a test file itself.
import { createCommentsApi } from '../public/v5/features/comments/comments.api.js';
import { createController } from '../public/v5/features/comments/comments.ctl.js';
import { createSession } from '../public/v5/features/comments/comments.session.js';

export function fakeClock(start = Date.parse('2026-12-20T12:00:00Z')) {
  let at = start;
  let seq = 0;
  const timers = new Map();
  const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
  return {
    now: () => at,
    setTimeout(fn, ms) { seq += 1; timers.set(seq, { at: at + ms, fn }); return seq; },
    clearTimeout(id) { timers.delete(id); },
    pending: () => timers.size,
    /** The page was asleep: the time passed, no timer ran yet. */
    sleepFor(ms) { at += ms; },
    flush,
    /** Moves the time on, running every timer that falls due, in order. */
    async tick(ms) {
      const until = at + ms;
      await flush();
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        at = Math.max(at, due[1].at);
        due[1].fn();
        await flush();
      }
      at = until;
    },
  };
}

export const httpError = (status, message, code = 'conflict', details = null) => Object.assign(new Error(message), { status, code, details });

export const row = (id, category, more = {}) => ({
  id, platform: 'youtube', post_id: 'p1', remote_comment_id: `rc_${id}`, author: `Person ${id}`, text: `Comment ${id}`,
  published_at: '2026-12-20T09:00:00Z', fetched_at: '2026-12-20T09:00:00Z', category, status: 'new', draft_reply: null, source: 'api', needsCheck: false, sendJob: null, replyLimit: 500, ...more,
});

/** answers: 'METHOD /path' -> value, Error or a function of the body. Every call is kept in `calls`. */
export function fakeServer(answers = {}) {
  const calls = [];
  const table = {
    'GET /api/comments?waiting=1': [], 'GET /api/comments/waiting': { waiting: 0, wrong: 0, lastLookedAt: null },
    'GET /api/posts?covers=0': [{ id: 'p1', content_id: 'c1', title: 'Phone tricks', platform: 'youtube', remote_id: 'abcdefgh123' }],
    'GET /api/accounts': { youtube: { status: 'connected' }, instagram: { status: 'connected' } },
    'GET /api/settings': { settings: { community: { fetchComments: true } } },
    ...answers,
  };
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path}`;
    if (!(key in table)) return {};
    const answer = typeof table[key] === 'function' ? await table[key](body) : table[key];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { api, calls, table, comments: createCommentsApi(api), writes: () => calls.filter((c) => c.method !== 'GET') };
}

export const WAITING = 'GET /api/comments?waiting=1';
export const memory = (first = {}) => {
  const kept = new Map(Object.entries(first));
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
};

/** A screen over a stand-in server. The server's list is `list`: a test changes it as the real one would. */
export async function openScreen({ rows = [row('a', 'question'), row('b', 'question'), row('c', 'praise')], answers = {}, storage = memory(), copy = async () => true, session = null, clock = fakeClock(), view = {} } = {}) {
  const list = { rows };
  const server = fakeServer({ [WAITING]: () => list.rows, 'POST /api/comments/a/send': { id: 'job_12345678', status: 'queued' }, 'GET /api/jobs/job_12345678': { job: { id: 'job_12345678', status: 'succeeded' } }, ...answers });
  const own = session ?? createSession({ api: server.comments, clock });
  const said = [];
  const ctl = createController({ api: server.comments, session: own, clock, storage, copy, say: (t) => said.push(t), view });
  await ctl.load();
  const chosen = () => ctl.look().item?.id ?? null;
  const ids = () => ctl.look().shown.map((i) => i.id);
  return { ctl, server, clock, session: own, list, said, chosen, ids, storage };
}
