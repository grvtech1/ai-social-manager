// Recording-first videos (P1C).
//   POST /api/recordings  { title?, language?, firstEdit? }  a new video made from his recording; 201 { contentId, versionId }.
//     firstEdit 'all': he added files he filmed, so the first edit is made from all of them, whatever the setting says.
//   GET /api/recordings/truth  what would leave this laptop with a take of such a video (as GET /api/content/:id/record-truth
//     answers for one that exists), and `reader`: who reads his words for the first edit ('google' | 'here' | 'none'). Read only.
//   DELETE /api/recordings/:id  takes back a recording that never got a file.
// After the POST the client uploads the recording with POST /api/assets?kind=take_video&content_id=<id>&usage_rights=owned, and
// voice_consent=1 only when he ticked that the voice is his own (the client never sends it on his behalf).
// Laptop only (src/web/phone.js): what follows sends his recording to Kaggle. CSRF and the envelope come from the router.
import { z } from 'zod';
import { ok, readJson } from './http.js';
import { readerOf, withReader } from '../content/words-reader.js';
import { createRecording, dropEmptyRecording } from '../content/recording-start.js';
import { recordTruth } from '../content/record-truth.js';
import { hasHiddenChars } from '../edit/transcript-sentences.js';
import { invalid } from '../core/errors.js';

const HIDDEN_TITLE = 'The title cannot hold hidden or control characters (such as line breaks): type it again';
const BodySchema = z.object({
  title: z.string().refine((t) => !hasHiddenChars(t), HIDDEN_TITLE).pipe(z.string().trim().min(1).max(120)).optional(),
  language: z.enum(['hinglish', 'hi', 'en']).default('hinglish'),
  firstEdit: z.literal('all').optional(),
}).strict();

export function registerRecordings(router, { db, getSettings, secrets }) {
  router.get('/api/recordings/truth', async (req, res) => {
    const truth = recordTruth(db, getSettings(), secrets, { contentId: null, viaPhone: Boolean(req.viaPhone) });
    ok(res, withReader(truth, await readerOf({ secrets, getSettings })));
  });

  router.del('/api/recordings/:id', async (req, res, { id }) => {
    dropEmptyRecording(db, id);
    ok(res, { dropped: true });
  });

  router.post('/api/recordings', async (req, res) => {
    const body = BodySchema.safeParse(await readJson(req, 4096));
    if (!body.success) {
      const issues = body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      const hidden = issues.some((i) => i.message === HIDDEN_TITLE);
      throw invalid(hidden ? HIDDEN_TITLE : 'Give the video a title of up to 120 characters and a language: hinglish, hi or en', issues);
    }
    ok(res, createRecording(db, getSettings(), body.data), 201);
  });
}
