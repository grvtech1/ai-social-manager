// The AI first pass on a recording-first video's editor draft (P1C).
//   POST /api/content/:id/editor/ai-pass       { rev }  -> { draft, summary }  (409: changed draft, pass already ran, ...)
//   POST /api/content/:id/editor/ai-pass/undo  { rev }  -> { draft, mode }     (mode 'undo' or 'inverse'; 409 when too old)
// Laptop only (src/web/phone.js). CSRF and the { ok, data, error } envelope come from the router.
import { z } from 'zod';
import { ok, readJson } from './http.js';
import { runAiPass, undoAiPass } from '../content/editor-ai-pass.js';
import { runCleanup, undoCleanup } from '../content/editor-cleanup.js';
import { invalid } from '../core/errors.js';

const BodySchema = z.object({ rev: z.number().int().min(0) }).strict();

async function revOf(req) {
  const body = BodySchema.safeParse(await readJson(req, 4096));
  if (!body.success) throw invalid('Send only the revision of the draft you opened', body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return body.data.rev;
}

export function registerEditorAiPass(router, { db, getSettings }) {
  router.post('/api/content/:id/editor/cleanup', async (req, res, { id }) => ok(res, runCleanup(db, getSettings(), id, await revOf(req))));
  router.post('/api/content/:id/editor/cleanup/undo', async (req, res, { id }) => ok(res, undoCleanup(db, id, await revOf(req))));
  router.post('/api/content/:id/editor/ai-pass', async (req, res, { id }) => ok(res, runAiPass(db, getSettings(), id, await revOf(req))));
  router.post('/api/content/:id/editor/ai-pass/undo', async (req, res, { id }) => ok(res, undoAiPass(db, id, await revOf(req))));
}
