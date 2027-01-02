// One preview at a time. Never re-issue a lost lease: it may already be rendering.
import { randomUUID, createHash } from 'node:crypto';
import { safeEqual } from '../web/session.js';
import { conflict, invalid, AppError } from '../core/errors.js';
import { readJson, ok } from '../web/http.js';
import { previewSpec } from './preview-spec.js';

export function previewQueue(hash, now, current) {
  let job, seen = -Infinity, count = 0;
  function expire() {
    if (job && ['waiting','running'].includes(job.state) && now() >= job.until) {
      job.state = 'expired';
      seen = -Infinity;
    }
  }
  function status(id) {
    expire();
    const spec = current(id);
    const info = { online:now()-seen < 30000, revision:spec.version, conflict:spec.stale };
    if (!job) return { ...info, state: 'idle' };
    const active = ['waiting','running'].includes(job.state);
    if (id !== job.content) return { ...info, state: active ? 'busy' : 'idle' };
    return { ...info, state: job.state, stale: spec.version !== job.version };
  }
  function queue(id, version) {
    expire();
    const spec = current(id);
    if (spec.stale || version !== spec.version) throw conflict('Reload this script before rendering.');
    if (job && ['waiting','running'].includes(job.state)) {
      if (job.content === id && job.version === version) return status(id);
      throw conflict('A preview is already in progress.');
    }
    if (now() - seen >= 30000) throw conflict('Start the preview worker on the laptop.');
    if (count >= 12) throw conflict('This session has reached the preview limit.');
    count++;
    job = { content: id, version, state: 'waiting', until: now()+60000 };
    return status(id);
  }
  async function worker(req, res) {
    const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token || !safeEqual(createHash('sha256').update(token).digest('hex'), hash) || req.headers.cookie)
      throw new AppError('worker','Worker sign-in required.',{status:401});
    const body = await readJson(req, 512);
    expire();
    if (body?.action === 'poll' && Object.keys(body).length === 1) {
      seen = now();
      if (job?.state !== 'waiting') return ok(res, null);
      const spec = current(job.content);
      if (spec.stale || spec.version !== job.version) { job.state = 'changed'; return ok(res,null); }
      const {version,stale,...parts} = spec;
      const work = previewSpec.parse({ ...parts, lease:randomUUID() });
      Object.assign(job,{ state:'running', lease:work.lease, until:now()+900000 });
      return ok(res,work);
    }
    if (!['saved','failed','pulse'].includes(body?.action) || Object.keys(body).length !== 2)
      throw invalid('Unknown worker request.');
    if (job?.state !== 'running' || job.lease !== body.lease) throw conflict('Expired or unknown preview.');
    seen = body.action === 'pulse' ? now() : -Infinity;
    if (body.action !== 'pulse') job.state = body.action;
    return ok(res, { state: job.state });
  }
  return { queue, status, worker };
}
