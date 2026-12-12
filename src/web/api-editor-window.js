// Editor 2c, "Preview this section" of a recording made from his takes (no full render needed).
//   POST /api/content/:id/editor/window-preview  { rev, from, length? }
//     -> { state: 'ready', preview, job: null }  the same section was made already (nothing is queued)
//     -> { state: 'making', preview, job }      a job 'editor.window-preview' makes it; `preview` is the last one kept
//   409: not a recording made from takes, or the draft changed. CSRF and the { ok, data, error } envelope come from the router.
import { z } from 'zod';
import { ok, readJson } from './http.js';
import { enqueue } from '../jobs/queue.js';
import { invalid } from '../core/errors.js';
import { WINDOW } from '../edit/window.js';
import { latestWindowPreview, windowRequest } from '../content/editor-window-preview.js';
import { readKept } from '../content/editor-window-store.js';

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

export function registerEditorWindow(router, { db, getSettings }) {
  router.post('/api/content/:id/editor/window-preview', async (req, res, { id }) => {
    const { rev, from, length } = await bodyOf(req);
    const { requestKey } = windowRequest(db, getSettings(), id, { rev, from, length });
    const preview = latestWindowPreview(id);
    if (preview && readKept(id)?.requestKeys.includes(requestKey)) return ok(res, { state: 'ready', preview, job: null });
    const job = enqueue(db, { type: 'editor.window-preview', payload: { contentId: id, rev, from, length }, idempotencyKey: `window-preview:${id}:${requestKey}`, maxAttempts: 1, allowRepeat: true });
    return ok(res, { state: 'making', preview, job });
  });
}
