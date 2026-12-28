// The first edit on the Edit screen (src/content/first-edit-log.js).
// GET .../editor carries `firstEdit: { takes, ai }` (offerFor) while one can be made from several takes.
//   POST /api/content/:id/editor/first/make   { ai }  -> { job }   (ai: false = nothing leaves this PC)
//   POST /api/content/:id/editor/first/heard  { kind, lines, heard, kept, seconds, ended } -> { counted: true }
import { z } from 'zod';
import { conflict, invalid } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { logHeard } from '../content/first-edit-log.js';
import { editablePackage } from '../content/presenter-actions.js';
import { firstEditOffer, fromAll, isRecordingItem } from '../content/recording-start.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { parseJson } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 1024;
const count = z.number().int().min(0).max(100_000);
const Heard = z.object({ kind: z.enum(['again', 'side', 'unheard', 'out']), lines: count, heard: count, kept: count, seconds: count, ended: z.boolean() }).strict();

const Make = z.object({ ai: z.boolean() }).strict();

/** Who would read his words: 'google' (free Gemini), 'here' (the AI on this PC), or 'none' (simple rules). */
export async function readerOf({ secrets, getSettings }) {
  const settings = getSettings();
  if (settings.aiEdit?.ai === 'main') return 'none'; // src/edit/ask-meaning.js: the main AI may cost money
  const ai = await editAiSettings({ settings, secrets });
  return ai.none ? 'none' : settings.aiEdit?.ai === 'local' ? 'here' : 'google';
}

/** The same for the words the next hearing of this video finds: 'none' for a video with a script, and when the edit is the newest take as it is. */
export const nextReaderOf = async (ctx, id) => (isRecordingItem(ctx.db, id) && fromAll(ctx.db, id, ctx.getSettings()) ? readerOf(ctx) : 'none');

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
    editablePackage(db, id, { asStored: true }); // approved to published, or a finished reel: refused in its own words
    if (!firstEditOffer(db, id)) throw conflict('This video has an edit of your own now, so a first edit is not made over it.');
    const key = `editor.first-edit:${id}`;
    assertSameChoice(db, key, parsed.data.ai);
    ok(res, { job: enqueue(db, { type: 'editor.first-edit', payload: { contentId: id, ai: parsed.data.ai }, idempotencyKey: key, allowRepeat: true, maxAttempts: 1 }) }, 202);
  });

  router.post('/api/content/:id/editor/first/heard', async (req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    const parsed = Heard.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('These are not counts of one listening.');
    logHeard(db, id, parsed.data);
    ok(res, { counted: true });
  });
}
