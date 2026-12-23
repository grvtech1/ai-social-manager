// Regenerate returns a job directly. Each call creates a new one, even on the same video.
export const listWork = (api) => api('GET', '/api/jobs');
export const listBatches = (api) => api('GET', '/api/cloud/batches').then((r) => r.batches);
/** The settings, or null when they cannot be read (the question then says "may"). */
export const readSettings = (api) => api('GET', '/api/settings').then((r) => r?.settings ?? null, () => null);
export function startWork(api, id, stage) {
  if (stage !== 'qc' && stage !== 'render') throw new RangeError('Unsupported stage');
  return api('POST', `/api/content/${encodeURIComponent(id)}/regenerate`, { stage });
}
export const cancelWork = (api, id) => api('POST', `/api/jobs/${encodeURIComponent(id)}/cancel`, {});
