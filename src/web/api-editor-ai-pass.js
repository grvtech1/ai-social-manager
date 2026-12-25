// The AI first pass on a recording-first video's editor draft (P1C).
//   POST /api/content/:id/editor/ai-pass       { rev }  -> { draft, summary }  (409: changed draft, pass already ran, ...)
//   POST /api/content/:id/editor/ai-pass/undo  { rev }  -> { draft, mode }     (mode 'undo' or 'inverse'; 409 when too old)
// Laptop only (src/web/phone.js). CSRF and the { ok, data, error } envelope come from the router.
import { z } from 'zod';
import { ok, readJson } from './http.js';
import { compareLineTakes, lockLineTake, suggestLineCuts, applyLineCut, undoLineCut } from '../content/editor-line-actions.js';
import { runAiPass, undoAiPass } from '../content/editor-ai-pass.js';
import { runCleanup, undoCleanup } from '../content/editor-cleanup.js';
import { invalid } from '../core/errors.js';
import { forScreen } from '../content/caption-anchor-context.js';

const BodySchema = z.object({ rev: z.number().int().min(0) }).strict();

async function revOf(req) {
  const body = BodySchema.safeParse(await readJson(req, 4096));
  if (!body.success) throw invalid('Send only the revision of the draft you opened', body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return body.data.rev;
}

const lineId = z.string().min(1).max(60);
const actionId = z.string().regex(/^[a-f0-9]{64}$/);
const lineBody = BodySchema.extend({lineId});
const actionBody = lineBody.extend({actionId});
async function readAction(req,schema) {
  const value=schema.safeParse(await readJson(req,4096));
  if(!value.success) throw invalid('Open a sentence and choose its current suggestion.');
  return value.data;
}

export function registerEditorAiPass(router, { db, getSettings }) {
  for(const [suffix,schema,fn] of [
    ['compare',lineBody,compareLineTakes],['suggest',lineBody,suggestLineCuts],
    ['lock',actionBody,lockLineTake],['apply',actionBody,applyLineCut],
    ['undo',BodySchema.extend({actionId}),undoLineCut],
  ]) router.post('/api/content/:id/editor/line-actions/'+suffix,async(req,res,{id})=>{
    const b=await readAction(req,schema);
    ok(res,forScreen(db,id,suffix==='undo'?fn(db,id,b.rev,b.actionId):fn(db,id,b.rev,b.lineId,b.actionId)));
  });
  router.post('/api/content/:id/editor/cleanup', async (req, res, { id }) => ok(res, forScreen(db, id, runCleanup(db, getSettings(), id, await revOf(req)))));
  router.post('/api/content/:id/editor/cleanup/undo', async (req, res, { id }) => ok(res, forScreen(db, id, undoCleanup(db, id, await revOf(req)))));
  router.post('/api/content/:id/editor/ai-pass', async (req, res, { id }) => ok(res, forScreen(db, id, runAiPass(db, getSettings(), id, await revOf(req)))));
  router.post('/api/content/:id/editor/ai-pass/undo', async (req, res, { id }) => ok(res, forScreen(db, id, undoAiPass(db, id, await revOf(req)))));
}
