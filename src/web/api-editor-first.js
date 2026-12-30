// The first edit on the Edit screen (src/content/first-edit-log.js).
// GET .../editor carries `firstEdit: { takes, ai, takeIds }` (offerFor) while one can be made from several takes.
//   POST /api/content/:id/editor/first/make   { ai, reader?, takeIds? }  -> { job }   (ai: false = nothing leaves this PC; reader: who he was told
//   reads his words; takeIds: the takes with words that the page spoke of)
//   POST /api/content/:id/editor/first/heard  { kind, lines, heard, kept, seconds, ended } -> { counted: true }
import { z } from 'zod';
import { conflict, invalid } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { logHeard } from '../content/first-edit-log.js';
import { editablePackage } from '../content/presenter-actions.js';
import { firstEditOffer } from '../content/recording-start.js';
import { takeIdsShape } from '../content/asked-shape.js';
import { askedNow, mayGoToGoogle, sameFiles, takesWithWords } from '../content/his-words.js';
import { CHOSE_RULES, keepReader, readerOf, readerSaid } from '../content/words-reader.js';
import { parseJson } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 16 * 1024;
const count = z.number().int().min(0).max(100_000);
const Heard = z.object({ kind: z.enum(['again', 'side', 'unheard', 'out']), lines: count, heard: count, kept: count, seconds: count, ended: z.boolean() }).strict();

const Make = z.object({ ai: z.boolean(), reader: z.string().optional(), takeIds: takeIdsShape.optional() }).strict();

/** { firstEdit: { takes, ai, takeIds } } for the Edit screen, or {}. */
export async function offerFor(ctx, id) {
  const offer = firstEditOffer(ctx.db, id);
  return offer ? { firstEdit: { ...offer, ai: await readerOf(ctx), takeIds: takesWithWords(ctx.db, id) } } : {};
}

/** The same video is being made with the other choice: that job is not given back, for its AI would read his words (or would not). */
function assertSameChoice(db, key, ai) {
  const job = db.get("SELECT payload_json FROM jobs WHERE idempotency_key = ? AND status IN ('queued', 'running', 'paused')", key);
  if (job && parseJson(job.payload_json, {}).ai !== ai) throw conflict(`A first edit with ${ai ? 'simple rules' : 'the AI'} is being made now. Wait until it is ready.`);
}

/**
 * "The AI may read them" is a yes for the takes the page named, and only while those are all the takes with words. A page that names none (an
 * older one) gives no yes: it goes on when he said yes to every take before.
 */
function takesOfYes(db, id, takeIds) {
  if (takeIds ? sameFiles(takeIds, takesWithWords(db, id)) : mayGoToGoogle(db, id)) return takeIds ?? [];
  throw conflict('Your takes changed since this page was opened. Nothing was sent.', 'Open this video in Edit again: it says who reads the words of which takes.');
}

export function registerEditorFirst(router, { db, getSettings }) {
  router.post('/api/content/:id/editor/first/make', async (req, res, { id }) => {
    getItem(db, id);
    const parsed = Make.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say whether the free AI may read your words, and name each take once.');
    const reader = readerSaid(parsed.data.reader);
    editablePackage(db, id, { asStored: true }); // approved to published, or a finished reel: refused in its own words
    if (!firstEditOffer(db, id)) throw conflict('This video has an edit of your own now, so a first edit is not made over it.');
    const key = `editor.first-edit:${id}`;
    // Simple rules although an AI was offered is a no; with no AI to offer ('none') it is not. A no is kept also when this press is refused
    // because an AI edit waits: that one then sends nothing.
    const told = parsed.data.ai || reader === 'none' ? reader : CHOSE_RULES;
    if (told === CHOSE_RULES) keepReader(db, id, told);
    const named = parsed.data.ai && reader === 'google' ? takesOfYes(db, id, parsed.data.takeIds) : null; // null: a no, or "on this PC", is about every take
    assertSameChoice(db, key, parsed.data.ai);
    const job = db.tx(() => {
      if (told) keepReader(db, id, told, named);
      return enqueue(db, { type: 'editor.first-edit', payload: { contentId: id, ai: parsed.data.ai, asked: askedNow(db, getSettings(), id) }, idempotencyKey: key, allowRepeat: true, maxAttempts: 1 });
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
