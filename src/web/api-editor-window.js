// Editor 2c, "Preview this section" of a recording made from his takes (no full render needed).
//   POST /api/content/:id/editor/window-preview  { rev, line, until?, length? } or { rev, from, length? }
//     -> { state: 'ready', preview, job: null }  the same section was made already (nothing is queued)
//     -> { state: 'making', preview, job, took }  a job 'editor.window-preview' makes it; `preview` is the last one kept, `took` the
//        seconds from the press to the end the last time one was made (null: none was)
//   `line`: the id of the sentence he chose, `until` { takeId, word }: the last of the words he chose; the join's own plan says where they stand
//   (src/edit/window.js chosenWindow). `from`: a second of the video, taken to 0.1 s. A newer request replaces this video's section preview still
//   waiting in the queue.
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
  from: z.number().finite().min(0).max(MAX_FROM_SECONDS).optional(),
  line: z.string().min(1).max(200).optional(),
  until: z.object({ takeId: z.string().min(1).max(200), word: z.number().int().min(0) }).strict().optional(),
  length: z.number().finite().min(WINDOW.min).max(WINDOW.max).default(8),
}).strict().refine((b) => (b.line === undefined) !== (b.from === undefined) && !(b.until && !b.line), 'Send the sentence, or a second');

async function bodyOf(req) {
  const body = BodySchema.safeParse(await readJson(req, 4096));
  if (!body.success) {
    throw invalid(`Send the draft revision, the sentence or the second where the section starts, and its length (${WINDOW.min}-${WINDOW.max} seconds)`, body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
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

/** Seconds from the press to the end the last time a section was made (a video of any), or null. */
function lastTook(db) {
  const job = db.get("SELECT created_at, finished_at FROM jobs WHERE type = ? AND status = 'succeeded' AND json_extract(result_json, '$.reused') = 0 ORDER BY finished_at DESC LIMIT 1", JOB_TYPE);
  return job ? Math.round((Date.parse(job.finished_at) - Date.parse(job.created_at)) / 1000) : null;
}

export function registerEditorWindow(router, { db, getSettings }) {
  router.post('/api/content/:id/editor/window-preview', async (req, res, { id }) => {
    const { rev, length, ...chosen } = await bodyOf(req);
    const { place, requestKey } = windowRequest(db, getSettings(), id, { ...chosen, rev, length });
    const preview = latestWindowPreview(id);
    if (preview && readKept(id)?.requestKeys.includes(requestKey)) return ok(res, { state: 'ready', preview, job: null });
    const idempotencyKey = `window-preview:${id}:${requestKey}`;
    supersedeWaiting(db, id, idempotencyKey);
    const job = enqueue(db, { type: JOB_TYPE, payload: { contentId: id, rev, ...place, length }, idempotencyKey, maxAttempts: 1, allowRepeat: true });
    return ok(res, { state: 'making', preview, job, took: lastTook(db) });
  });
}
