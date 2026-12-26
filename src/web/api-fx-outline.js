// POST /api/fx-outline { contentId, takeId, time }: his outline in one picture of his take (src/media/fx-outline.js).
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { outlineOf } from '../media/fx-outline.js';
import { ok, readJson } from './http.js';

const Ask = z.object({ contentId: z.string().min(1).max(60), takeId: z.string().min(1).max(60), time: z.number().finite().min(0) }).strict();

export function registerFxOutline(router, { db }) {
  router.post('/api/fx-outline', async (req, res) => {
    const asked = Ask.safeParse(await readJson(req, 1024));
    if (!asked.success) throw invalid('Say which recording and which moment of it.');
    ok(res, await outlineOf({ db, ...asked.data }));
  });
}
