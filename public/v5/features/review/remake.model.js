const types = new Map([['content.qc', 'qc'], ['content.render', 'render']]);
export const stageOf = (job) => types.get(job?.type);
export const active = (job) => ['queued', 'running', 'paused'].includes(job?.status);
export const mine = (job, id) => job?.payload?.contentId === id && Boolean(stageOf(job)) && Boolean(job.id);

/** The makers of a finished video: the app's own list (src/content/baked.js), which the browser cannot import. */
export const FINISHED_BY = Object.freeze(['import', 'reels.render']);

export function choices(d) {
  const maker = d.version?.created_by;
  // An animated video the app filed itself still has its own screen; one brought in as a file does not.
  const animated = d.version?.package?.presenter?.mode === 'animated' && maker !== 'import';
  const imported = FINISHED_BY.includes(maker) || Boolean(d.render?.timings?.imported);
  const open = Boolean(d.version?.id && !d.item.approved_version_id
    && ['review_required', 'rendered', 'failed'].includes(d.item.state)
    && !d.posts?.some(p => ['scheduled', 'pending', 'uploading', 'scheduled_remote', 'processing_remote', 'needs_reconciliation', 'published'].includes(p.state)));
  const qc = Boolean(open && d.render?.id && (!d.render.status || d.render.status === 'succeeded'));
  const render = Boolean(open && !animated && !imported && !d.recordingNeeded);
  return { qc, render, animated, imported, open };
}

// The write accepts only a stage. Re-read the item before asking, including the exact file and checks.
export function sameReview(a, b) {
  return a.item.id === b?.item?.id && a.item.state === b.item.state && a.version?.id === b.version?.id
    && a.render?.id === b.render?.id && a.qc?.id === b.qc?.id;
}

export function workState(job, rows) {
  if (!job) return { phase: 'idle' };
  const stage = stageOf(job);
  if (active(job) || ['failed', 'cancelled'].includes(job.status)) return { phase: job.status, stage, job };
  if (job.status !== 'succeeded') return { phase: 'lost', stage };
  if (stage === 'qc') return { phase: 'finished', stage };
  if (job.result?.skipped) return { phase: 'skipped', stage };
  const id = job.result?.renderId;
  const child = id && rows.find(j => stageOf(j) === 'qc' && j.idempotency_key === `qc:${id}`);
  return child ? { ...workState(child, rows), replacement: id } : { phase: 'lost', stage };
}

const BATCH_OVER = ['done', 'failed'];

/**
 * What this video's cloud handoffs mean now (rows = its jobs, newest first; batches = GET /api/cloud/batches).
 *   cloud: a batch can still file a new video for this version. Approving meanwhile would not stop it: the import keeps the
 *          approval and files its copy beside the approved one (src/cloud/import.js 'locked'), so the review waits.
 *   changed: the new video is filed and this screen shows an older one. cloudEnded: the batch is over with no new video
 *          (nothing comes later: a finished batch is never imported again). null: nothing to say.
 * A batch the app no longer lists is over.
 */
export function cloudWork(rows, batches, d) {
  const sent = rows.filter(j => j.result?.cloud);
  const batchOf = j => batches.find(b => b.id === j.result.batchId);
  const carries = b => !b.sent?.length || b.sent.some(s => s.contentId === d.item.id && s.versionId === d.version.id);
  const delivered = d.render?.timings?.cloud?.batchId;
  if (sent.map(batchOf).some(b => b && b.id !== delivered && !BATCH_OVER.includes(b.status) && carries(b))) return 'cloud';
  const last = sent.find(j => j.created_at > (d.render?.created_at ?? ''));
  if (!last) return null;
  const batch = batchOf(last);
  const filed = batch?.result?.outcomes?.find(o => o.contentId === d.item.id)?.renderId;
  return filed && filed !== d.render?.id && carries(batch) ? 'changed' : 'cloudEnded';
}

const PAID_VOICES = ['elevenlabs', 'openai'];
const OWN_VOICES = ['upload', 'camera', 'avatar'];

/** What the question must also say. settings = null when it could not be read. */
export function warnings(d, settings, stage) {
  const { mode, auto } = settings?.publishing ?? {};
  const last = d.render?.tts_provider;
  const now = d.version?.package?.voice?.engine ?? settings?.production?.voice?.provider;
  return {
    auto: !mode ? 'autoMaybe' : mode === 'auto' && auto?.enabled ? 'autoOn' : '',
    paid: stage === 'render' && (PAID_VOICES.includes(last) || (!OWN_VOICES.includes(last) && PAID_VOICES.includes(now))),
  };
}
