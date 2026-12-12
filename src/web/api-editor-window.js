// Editor 2c, "Preview this section" of a recording made from his takes (no full render needed).
//   POST /api/content/:id/editor/window-preview  { rev, from, length? }
//     -> { state: 'ready', preview, job: null }  the same section was made already (nothing is queued)
//     -> { state: 'making', preview, job }      a job 'editor.window-preview' makes it; `preview` is the last one kept
//   `from` is taken to 0.1 s, and a newer request replaces this video's section preview still waiting in the queue.
//   409: not a recording made from takes, or the draft changed. CSRF and the { ok, data, error } envelope come from the router.
import { z } from 'zod';
import { ok, readJson } from './http.js';
import { cancelJob, enqueue } from '../jobs/queue.js';
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { WINDOW } from '../edit/window.js';
import { latestWindowPreview, windowRequest } from '../content/editor-window-preview.js';
import { readKept } from '../content/editor-window-store.js';

const JOB_TYPE = 'editor.window-preview';
const MAX_FROM_SECONDS = 3 * 3600;
const BodySchema = z.object({
  rev: z.number().int().min(0),
  from: z.number().finite().min(0).max(MAX_FROM_SECONDS),
  length: z.number().finite().min(WINDOW.min).max(WINDOW.max).default(8),
}).strict();

async function bodyOf(req) {
  const body = BodySchema.safeParse(await readJson(req, 4096));
  if (!body.success) {
    throw invalid(`Send the draft revision, where the section starts (seconds) and its length (${WINDOW.min}-${WINDOW.max} seconds)`, body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return body.data;
}

/** Section previews of this video still waiting (never one already running) are replaced by the newer request. */
function supersedeWaiting(db, contentId, keepKey) {
  const waiting = db.all("SELECT id, payload_json, idempotency_key FROM jobs WHERE type = ? AND status = 'queued'", JOB_TYPE);
  for (const job of waiting) {
    if (job.idempotency_key !== keepKey && parseJson(job.payload_json, {})?.contentId === contentId) cancelJob(db, job.id);
  }
}

export function registerEditorWindow(router, { db, getSettings }) {
  router.post('/api/content/:id/editor/window-preview', async (req, res, { id }) => {
    const { rev, from: hint, length } = await bodyOf(req);
    const { from, requestKey } = windowRequest(db, getSettings(), id, { rev, from: hint, length });
    const preview = latestWindowPreview(id);
    if (preview && readKept(id)?.requestKeys.includes(requestKey)) return ok(res, { state: 'ready', preview, job: null });
    const idempotencyKey = `window-preview:${id}:${requestKey}`;
    supersedeWaiting(db, id, idempotencyKey);
    const job = enqueue(db, { type: JOB_TYPE, payload: { contentId: id, rev, from, length }, idempotencyKey, maxAttempts: 1, allowRepeat: true });
    return ok(res, { state: 'making', preview, job });
  });
}
