const types = new Map([['content.qc', 'qc'], ['content.render', 'render']]);
export const stageOf = (job) => types.get(job?.type);
export const active = (job) => ['queued', 'running', 'paused'].includes(job?.status);
export const mine = (job, id) => job?.payload?.contentId === id && Boolean(stageOf(job)) && Boolean(job.id);

export function choices(d) {
  const animated = d.version?.package?.presenter?.mode === 'animated';
  const imported = d.version?.created_by === 'import';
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
  if (job.result?.cloud) return { phase: 'cloud', stage };
  const id = job.result?.renderId;
  const child = id && rows.find(j => stageOf(j) === 'qc' && j.idempotency_key === `qc:${id}`);
  return child ? { ...workState(child, rows), replacement: id } : { phase: 'lost', stage };
}
