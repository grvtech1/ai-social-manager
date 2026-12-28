// "Fine as it is" under a sentence that leans on a cut one (src/content/loose-end-notes.js).
//   POST /api/content/:id/editor/loose-ends/fine  { lineId } -> { fine: true, written }
// "It is right" for a word he should listen to (src/content/heard-checks.js): it is not asked again for this video.
//   POST /api/content/:id/editor/words/fine       { key }    -> { heardWords }
import { z } from 'zod';
import { invalid, notFound } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { getEditorDraft } from '../content/edit-drafts.js';
import { keepSentence } from '../content/loose-end-notes.js';
import { captionLinesOf } from '../content/caption-words.js';
import { heardWordsOf } from '../content/heard-checks.js';
import { keepFine } from '../content/word-fixes.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 1024;
const Fine = z.object({ lineId: z.string().min(1).max(60) }).strict();

const Word = z.object({ key: z.string().trim().min(1).max(160) }).strict();

export function registerEditorLoose(router, { db }) {
  router.post('/api/content/:id/editor/loose-ends/fine', async (req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    const parsed = Fine.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say which sentence is fine.');
    const line = getEditorDraft(db, id).project.package.takePlan?.lines?.find((l) => l.id === parsed.data.lineId);
    if (!line) throw notFound('This sentence');
    ok(res, { fine: true, written: keepSentence(db, id, line) });
  });
  router.post('/api/content/:id/editor/words/fine', async (req, res, { id }) => {
    getItem(db, id);
    const parsed = Word.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say which word is right.');
    const pkg = getEditorDraft(db, id).project.package;
    const list = () => heardWordsOf(db, id, pkg, captionLinesOf(db, pkg));
    if (list()?.checks.some((c) => c.key === parsed.data.key)) keepFine(db, id, parsed.data.key);
    ok(res, { heardWords: list() });
  });
}
