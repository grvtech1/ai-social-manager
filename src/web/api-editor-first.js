// The first edit on the Edit screen (src/content/first-edit-log.js).
// GET .../editor carries `firstEdit: { takes, ai }` (offerFor) while one can be made from several takes.
//   POST /api/content/:id/editor/first/make   { ai, reader? }  -> { job }   (ai: false = nothing leaves this PC; reader: who he was told reads his words)
//   POST /api/content/:id/editor/first/heard  { kind, lines, heard, kept, seconds, ended } -> { counted: true }
import { z } from 'zod';
import { conflict, invalid } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { logHeard } from '../content/first-edit-log.js';
import { editablePackage } from '../content/presenter-actions.js';
import { firstEditOffer } from '../content/recording-start.js';
import { CHOSE_RULES, keepReader, readerOf, readerSaid } from '../content/words-reader.js';
import { parseJson } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 1024;
const count = z.number().int().min(0).max(100_000);
const Heard = z.object({ kind: z.enum(['again', 'side', 'unheard', 'out']), lines: count, heard: count, kept: count, seconds: count, ended: z.boolean() }).strict();

const Make = z.object({ ai: z.boolean(), reader: z.string().optional() }).strict();

/** { firstEdit: { takes, ai } } for the Edit screen, or {}. */
export async function offerFor(ctx, id) {
  const offer = firstEditOffer(ctx.db, id);
  return offer ? { firstEdit: { ...offer, ai: await readerOf(ctx) } } : {};
}

/** The same video is being made with the other choice: that job is not given back, for its AI would read his words (or would not). */
function assertSameChoice(db, key, ai) {
  const job = db.get("SELECT payload_json FROM jobs WHERE idempotency_key = ? AND status IN ('queued', 'running', 'paused')", key);
  if (job && parseJson(job.payload_json, {}).ai !== ai) throw conflict(`A first edit with ${ai ? 'simple rules' : 'the AI'} is being made now. Wait until it is ready.`);
}

export function registerEditorFirst(router, { db }) {
  router.post('/api/content/:id/editor/first/make', async (req, res, { id }) => {
    getItem(db, id);
    const parsed = Make.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say whether the free AI may read your words.');
    const reader = readerSaid(parsed.data.reader);
    editablePackage(db, id, { asStored: true }); // approved to published, or a finished reel: refused in its own words
    if (!firstEditOffer(db, id)) throw conflict('This video has an edit of your own now, so a first edit is not made over it.');
    const key = `editor.first-edit:${id}`;
    // Simple rules although an AI was offered is a no; with no AI to offer ('none') it is not. A no is kept also when this press is refused
    // because an AI edit waits: that one then sends nothing.
    const told = parsed.data.ai || reader === 'none' ? reader : CHOSE_RULES;
    if (told === CHOSE_RULES) keepReader(db, id, told);
    assertSameChoice(db, key, parsed.data.ai);
    const job = db.tx(() => {
      if (told) keepReader(db, id, told);
      return enqueue(db, { type: 'editor.first-edit', payload: { contentId: id, ai: parsed.data.ai }, idempotencyKey: key, allowRepeat: true, maxAttempts: 1 });
    });
    ok(res, { job }, 202);
  });

  router.post('/api/content/:id/editor/first/heard', async (req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    const parsed = Heard.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('These are not counts of one listening.');
    logHeard(db, id, parsed.data);
    ok(res, { counted: true });
  });
}
