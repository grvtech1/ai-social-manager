// The first edit on the Edit screen (src/content/first-edit-log.js).
//   POST /api/content/:id/editor/first/heard  { kind, lines, heard, kept, seconds, ended } -> { counted: true }
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { logHeard } from '../content/first-edit-log.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 1024;
const count = z.number().int().min(0).max(100_000);
const Heard = z.object({ kind: z.enum(['again', 'side', 'out']), lines: count, heard: count, kept: count, seconds: count, ended: z.boolean() }).strict();

export function registerEditorFirst(router, { db }) {
  router.post('/api/content/:id/editor/first/heard', async (req, res, { id }) => {
    getItem(db, id); // 404 for an unknown video
    const parsed = Heard.safeParse(await readJson(req, BODY_LIMIT));
    if (!parsed.success) throw invalid('These are not counts of one listening.');
    logHeard(db, id, parsed.data);
    ok(res, { counted: true });
  });
}
