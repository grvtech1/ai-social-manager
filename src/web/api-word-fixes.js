// The words he corrected (src/content/word-fixes.js), for Settings, "Look and captions".
//   GET  /api/word-fixes                 -> { words: [{ id, heard, right }] }, the newest first
//   POST /api/word-fixes/remove  { id }  -> the same list without it
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { removePair, wordPairs } from '../content/word-fixes.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 1024;
const Remove = z.object({ id: z.string().min(1).max(60) }).strict();

export function registerWordFixes(router, { db }) {
  const list = () => ({ words: wordPairs(db).toReversed() });
  router.get('/api/word-fixes', (_req, res) => ok(res, list()));
  router.post('/api/word-fixes/remove', async (req, res) => {
    const parsed = Remove.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('Say which word goes.');
    removePair(db, parsed.data.id);
    ok(res, list());
  });
}
