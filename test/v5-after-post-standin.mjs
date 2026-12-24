// A stand-in for the app's server, in memory: the five routes the after-Post buttons use, with the rules src/publishing/publisher.js
// applies to them. Synthetic posts only; no network, no database, nothing real. api(method, path, body) is what the page's own api is.
import { zonedMs } from '../public/js/publish-spacing.js';

export const TZ = 'Asia/Kolkata';
export const NOW = Date.parse('2026-12-07T04:30:00Z'); // Mon 7 Dec 2026, 10:00 in India

class Refused extends Error {
  constructor(message, hint = '', status = 409) { super(message); this.status = status; this.hint = hint; }
}

/**
 * The shown rows of one video. rows: [{ id, platform, state, approval_id, scheduled_at, needsManualCheck?, checking? }].
 * control: down = nothing answers; lost = a write never arrives; dropAnswer = a write is done but its answer is lost; refuse = { message, hint };
 * slow = a promise every call waits for.
 */
export function standIn({ rows, contentId = 'c1', approvalId = 'a1', now = NOW, exportDir = 'D:\\synthetic\\exports\\2026-12-07_demo_v2' } = {}) {
  const calls = [];
  const posts = rows.map((r) => ({ ...r }));
  const control = { down: false, lost: false, dropAnswer: false, slow: null, refuse: null };
  const find = (id) => posts.find((p) => p.id === id) ?? (() => { throw new Refused('Post not found', '', 404); })();
  const sameApproval = (p) => p.approval_id === approvalId;
  const base = `/api/content/${contentId}`;

  const routes = {
    [`POST ${base}/reschedule`]: (body) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body?.date ?? '') || !/^\d{2}:\d{2}$/.test(body?.time ?? '')) throw new Refused('Give a date (YYYY-MM-DD) and time (HH:MM)', '', 422);
      const at = zonedMs(body.date, body.time, TZ);
      if (at < now - 60_000) throw new Refused('Choose a future time', '', 422);
      const moving = posts.filter((p) => ['scheduled', 'missed'].includes(p.state));
      if (moving.some((p) => !sameApproval(p))) throw new Refused('The approval behind these posts was revoked or replaced', 'Approve the current version, then publish it again.');
      for (const p of moving) { p.state = 'scheduled'; p.scheduled_at = new Date(at).toISOString(); }
      return { moved: moving.length, at: new Date(at).toISOString() };
    },
    [`POST ${base}/manual-post`]: (body) => {
      // the server's rule (recordManualPost): a post waiting for his check or a failed one is settled by his link, a platform with no post gets one,
      // and a platform that already has a live post is refused
      const same = posts.filter((x) => x.platform === body?.platform);
      const p = same.find((x) => (x.state === 'needs_reconciliation' && x.needsManualCheck) || x.state === 'failed' || x.state === 'cancelled') ?? null;
      if (!p && same.length) throw new Refused(`A ${body?.platform} post is already recorded for this item`, '', 409);
      if (!/^https:\/\/[\w.-]+\/\S+$/.test(body?.url ?? '')) throw new Refused('That is not a link to a post on this platform', '', 422);
      const post = p ?? posts[posts.push({ id: `p-${body.platform}`, platform: body.platform, approval_id: approvalId, version_id: 'v2' }) - 1];
      post.state = 'published'; post.needsManualCheck = false;
      return { ...post, verification: { status: 'unknown' } };
    },
    [`POST ${base}/export`]: () => ({ dir: exportDir, videoUrl: '/files/exports/demo/video.mp4' }),
  };
  const postRoute = (method, path) => {
    const m = /^\/api\/posts\/([\w-]+)\/(retry|cancel|reconcile)$/.exec(path);
    if (method !== 'POST' || !m) return null;
    const [, id, what] = m;
    return (body) => {
      const p = find(id);
      if (what === 'reconcile') return { id: `job-${id}`, type: 'publish.reconcile', status: 'queued' };
      if (what === 'retry') {
        const manual = p.state === 'needs_reconciliation' && p.needsManualCheck;
        if (!manual && !['failed', 'missed'].includes(p.state)) throw new Refused(`A ${p.state} post cannot be retried`);
        if (!sameApproval(p)) throw new Refused('The approval for this post was revoked or replaced', 'Approve the current version and publish it.');
        p.state = 'scheduled'; p.scheduled_at = new Date(now).toISOString(); p.needsManualCheck = false;
        return { ...p };
      }
      if (body?.notOnAccount === true) {
        if (!(p.state === 'needs_reconciliation' && p.needsManualCheck)) throw new Refused('This post does not wait for your check');
        if (p.checking) throw new Refused('The app is checking this post right now', 'Wait a moment, then try again.');
      } else if (!['scheduled', 'pending', 'missed', 'failed', 'held_for_review'].includes(p.state)) throw new Refused(`A ${p.state} post cannot be cancelled here`);
      p.state = 'cancelled';
      return { ...p };
    };
  };

  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (control.slow) await control.slow;
    if (control.down) throw Object.assign(new Error('Failed to fetch'), { status: 0 });
    const write = method !== 'GET';
    if (write && control.lost) throw Object.assign(new Error('Failed to fetch'), { status: 0 });
    if (control.refuse && write) throw new Refused(control.refuse.message, control.refuse.hint ?? '');
    if (method === 'GET' && path === base) return { posts: posts.map((p) => ({ ...p })) };
    const handler = routes[`${method} ${path}`] ?? postRoute(method, path);
    if (!handler) throw new Refused(`No route ${method} ${path}`, '', 404);
    const answer = handler(body);
    if (write && control.dropAnswer) throw Object.assign(new Error('Failed to fetch'), { status: 0 });
    return answer;
  };
  return { api, calls, posts, control, writes: () => calls.filter((c) => c.method !== 'GET') };
}
