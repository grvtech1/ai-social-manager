// "Fine as it is" under a sentence that leans on a cut one (src/content/loose-end-notes.js).
//   POST /api/content/:id/editor/loose-ends/fine  { lineId } -> { fine: true, written }
import { z } from 'zod';
import { invalid, notFound } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { getEditorDraft } from '../content/edit-drafts.js';
import { keepSentence } from '../content/loose-end-notes.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 1024;
const Fine = z.object({ lineId: z.string().min(1).max(60) }).strict();

export function registerEditorLoose(router, { db }) {
  router.post('/api/content/:id/editor/loose-ends/fine', async (req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    const parsed = Fine.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say which sentence is fine.');
    const line = getEditorDraft(db, id).project.package.takePlan?.lines?.find((l) => l.id === parsed.data.lineId);
    if (!line) throw notFound('This sentence');
    ok(res, { fine: true, written: keepSentence(db, id, line) });
  });
}
