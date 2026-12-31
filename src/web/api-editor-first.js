// The first edit on the Edit screen (src/content/first-edit-log.js).
// GET .../editor carries `firstEdit: { takes, ai, takeIds, asks }` (offerFor) while one can be made from several takes.
//   POST /api/content/:id/editor/first/make   { ai, reader?, takeIds?, asks? }  -> { job }   (ai: false = nothing leaves this PC; reader: who he was
//   told reads his words; takeIds: the takes with words that the page spoke of; asks: what the page showed, needed for an AI)
//   POST /api/content/:id/editor/first/heard  { kind, lines, heard, kept, seconds, ended } -> { counted: true }
import { z } from 'zod';
import { conflict, invalid } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { logHeard } from '../content/first-edit-log.js';
import { editablePackage } from '../content/presenter-actions.js';
import { firstEditOffer } from '../content/recording-start.js';
import { pageShape, takeIdsShape } from '../content/asked-shape.js';
import { activeJob } from '../content/hear-press.js';
import { assertSeen, mayGoToGoogle, sameFiles, takesPage, takesWithWords } from '../content/his-words.js';
import { CHOSE_RULES, assertYes, keepReader, readerNowOf, readerOf, readerSaid } from '../content/words-reader.js';
import { canonicalJson } from '../core/util.js';
import { enqueue, getJob } from '../jobs/queue.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 16 * 1024;
const count = z.number().int().min(0).max(100_000);
const Heard = z.object({ kind: z.enum(['again', 'side', 'unheard', 'out']), lines: count, heard: count, kept: count, seconds: count, ended: z.boolean() }).strict();

const Make = z.object({ ai: z.boolean(), reader: z.string().optional(), takeIds: takeIdsShape.optional(), asks: pageShape.optional() }).strict();

/** { firstEdit: { takes, ai, takeIds, asks } } for the Edit screen, or {}. */
export async function offerFor(ctx, id) {
  if (!firstEditOffer(ctx.db, id)) return {};
  const settings = ctx.getSettings(); // one reading: who reads the words, and the mark of the page (`asks`)
  const ai = await readerOf({ ...ctx, getSettings: () => settings });
  const offer = firstEditOffer(ctx.db, id); // again: the offer and its mark are of one moment
  return offer ? { firstEdit: { ...offer, ai, takeIds: takesWithWords(ctx.db, id), asks: takesPage(ctx.db, settings, id, ai) } } : {};
}

/**
 * The job of this video that is being made already (`active`) is given back for the same press alone: the other choice, or an AI edit of the takes as
 * they were before, is not what he asks for now. null: there is none.
 */
function sameJob(db, active, press, now) {
  if (!active) return null;
  const { ai, press: before, asked } = active.payload;
  if (ai !== press.ai) throw conflict(`A first edit with ${press.ai ? 'simple rules' : 'the AI'} is being made now. Wait until it is ready.`);
  if (!ai || (canonicalJson(asked) === canonicalJson(now) && (canonicalJson(before) === canonicalJson(press) || canonicalJson(press.asks) === canonicalJson(now)))) return getJob(db, active.id);
  throw conflict('A first edit of your takes as they were before is being made now. Wait until it is ready.');
}

/**
 * "The AI may read them" is a yes for the takes the page named, and only while those are all the takes with words. A page that names none (an
 * older one) gives no yes: it goes on when he said yes to every take before.
 */
function takesOfYes(db, id, takeIds) {
  if (takeIds ? sameFiles(takeIds, takesWithWords(db, id)) : mayGoToGoogle(db, id)) return takeIds ?? [];
  throw conflict('Your takes changed since this page was opened. Nothing was sent.', 'Open this video in Edit again: it says who reads the words of which takes.');
}

export function registerEditorFirst(router, ctx) {
  const { db, getSettings } = ctx;
  router.post('/api/content/:id/editor/first/make', async (req, res, { id }) => {
    getItem(db, id);
    const parsed = Make.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say whether the free AI may read your words, and name each take once.');
    const reader = readerSaid(parsed.data.reader);
    const may = parsed.data.ai ? await readerNowOf(ctx, readerOf) : null; // first: the rest is read in one go
    editablePackage(db, id, { asStored: true }); // approved to published, or a finished reel: refused in its own words
    if (!firstEditOffer(db, id)) throw conflict('This video has an edit of your own now, so a first edit is not made over it.');
    const key = `editor.first-edit:${id}`;
    // Simple rules although an AI was offered is a no; with no AI to offer ('none') it is not. A no is kept also when this press is refused
    // because an AI edit waits: that one then sends nothing.
    const told = parsed.data.ai || reader === 'none' ? reader : CHOSE_RULES;
    if (told === CHOSE_RULES) keepReader(db, id, told);
    const { ai, takeIds, asks } = parsed.data;
    const press = { ai, reader, takeIds: takeIds ?? null, asks: asks ?? null };
    const job = db.tx(() => {
      const now = takesPage(db, getSettings(), id, may?.reader);
      const same = sameJob(db, activeJob(db, key), press, now);
      if (same) return same;
      if (ai) {
        assertSeen(now, asks ?? null);
        assertYes(reader, asks.shown, may, getSettings());
      }
      const named = ai && reader === 'google' ? takesOfYes(db, id, takeIds) : null; // null: a no, or "on this PC", is about every take
      if (told) keepReader(db, id, told, named);
      return enqueue(db, { type: 'editor.first-edit', payload: { contentId: id, ai, press, asked: takesPage(db, getSettings(), id, may?.reader) }, idempotencyKey: key, allowRepeat: true, maxAttempts: 1 });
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
