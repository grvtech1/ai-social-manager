// Recording-first videos (P1C).
//   POST /api/recordings  { title?, language? }  a new video made from his recording; 201 { contentId, versionId }.
// Then the client uploads the recording with POST /api/assets?kind=take_video&content_id=<id>&usage_rights=owned&voice_consent=1.
// Laptop only (src/web/phone.js): what follows sends his recording to Kaggle. CSRF and the envelope come from the router.
import { z } from 'zod';
import { ok, readJson } from './http.js';
import { createRecording } from '../content/recording-start.js';
import { invalid } from '../core/errors.js';

const BodySchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  language: z.enum(['hinglish', 'hi', 'en']).default('hinglish'),
}).strict();

export function registerRecordings(router, { db, getSettings }) {
  router.post('/api/recordings', async (req, res) => {
    const body = BodySchema.safeParse(await readJson(req, 4096));
    if (!body.success) throw invalid('Give the video a title of up to 120 characters and a language: hinglish, hi or en', body.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    ok(res, createRecording(db, getSettings(), body.data), 201);
  });
}
