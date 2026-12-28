// What the AI changed in a video, and taking it back (P1B).
//   GET  /api/content/:id/ai-picks[?kind=look|hook|cover][&open=true|false]  -> { picks }  (phone allowed: it only reads)
//   POST /api/ai-picks/:id/undo?content=<video id>  { versionId? }  -> what was put back (kind-specific, see src/ai-picks/undo.js)
// Undo is the laptop's job (src/web/phone.js; checked here too): a hook Undo makes a new version and cancels an approval, a cover
// Undo changes what is published. The one who undoes is the session's, never the request's. An Undo must name the video it is
// on (?content=, a 422 without it): a pick of another video is a 404, and the pick's video must still exist.
import { z } from 'zod';
import { AppError, invalid, notFound } from '../core/errors.js';
import { getItem } from '../content/store.js';
import { listViews } from '../ai-picks/view.js';
import { PICK_KINDS, getPick } from '../ai-picks/store.js';
import { undoPick } from '../ai-picks/undo.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 4096;
const PICK_ID = /^pck_[a-z0-9]{10,20}$/;
const UndoBody = z.object({ versionId: z.string().min(1).max(80).optional() }).strict(); // the script version the page showed
const ListQuery = z.object({ kind: z.enum(PICK_KINDS).optional(), open: z.enum(['true', 'false']).optional() }).strict();
const UndoQuery = z.object({ content: z.string().min(1).max(80) }).strict();

/** The query as { name: value }; a name given twice, or a name the route does not know, is refused. */
function queryOf(url, schema) {
  const names = [...url.searchParams.keys()];
  const parsed = names.length === new Set(names).size ? schema.safeParse(Object.fromEntries(url.searchParams)) : { success: false, error: { issues: [{ path: [], message: 'Each setting can be given once' }] } };
  if (!parsed.success) throw invalid('Use only the settings this page offers', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return parsed.data;
}

export function registerAiPicks(router, { db, getSettings, log }) {
  router.get('/api/content/:id/ai-picks', (req, res, { id }, url) => {
    const query = queryOf(url, ListQuery);
    getItem(db, id); // 404 for an unknown video
    // canWrite: not the phone (Undo is the laptop's job): the Post screen reads it here instead of asking for the whole looks answer.
    ok(res, { picks: listViews({ db, settings: getSettings(), log }, id, { kind: query.kind ?? null, open: query.open === 'true' }), canWrite: !req.viaPhone });
  });

  router.post('/api/ai-picks/:id/undo', async (req, res, { id }, url) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Undo is done at the laptop: it can change the script or the cover, and the next render needs your attention there', { status: 403 });
    if (!PICK_ID.test(id)) throw invalid('That is not an AI pick.');
    const query = queryOf(url, UndoQuery);
    const body = UndoBody.safeParse(await readJson(req, BODY_LIMIT));
    if (!body.success) throw invalid('Undo takes no settings');
    const pick = getPick(db, id);
    if (!pick || query.content !== pick.contentId) throw notFound('AI pick');
    getItem(db, pick.contentId); // a pick whose video is gone is a 404
    // The session decides who undoes (never the request). The phone is refused above, so today this is always 'owner'; the
    // flag is read here so a later, deliberate opening of Undo to the phone is recorded as the phone.
    ok(res, undoPick({ db, settings: getSettings(), log }, id, { by: req.viaPhone ? 'phone' : 'owner', versionId: body.data.versionId }));
  });
}
