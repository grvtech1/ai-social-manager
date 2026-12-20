// The look of each script line (P1B). A look is never part of the script version: none of these routes adds a version or touches an approval.
//   GET  /api/content/:id/looks            the Script screen's whole answer (phone allowed: it only reads)
//   PUT  /api/content/:id/looks/:lineId    his pick for one line { look, rev } -> { line }  (409: the line changed in another window)
//   POST /api/content/:id/looks/plan       plan the lines that have no look yet {} -> { planned, pickId }
// The two writes are the laptop's job (src/web/phone.js); the check here is a second line behind the guard. CSRF and the
// { ok, data, error } envelope come from the router and the guard.
import { z } from 'zod';
import { AppError, invalid } from '../core/errors.js';
import { paths } from '../config.js';
import { LOOK_KEYS } from '../looks/catalog.js';
import { looksView, planScriptLooks, setOwnerLook } from '../looks/service.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 4096;
const LINE_ID = /^[a-z0-9-]{1,12}$/;
const PutBody = z.object({ look: z.enum(LOOK_KEYS), rev: z.number().int().min(0) }).strict();
const EmptyBody = z.object({}).strict();

async function bodyOf(req, schema, message) {
  const parsed = schema.safeParse(await readJson(req, BODY_LIMIT));
  if (!parsed.success) throw invalid(message, parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return parsed.data;
}

const laptopOnly = (req) => {
  if (req.viaPhone) throw new AppError('laptop_only', 'Looks are changed at the laptop: the next render needs your attention there', { status: 403 });
};

export function registerLooks(router, { db, getSettings }) {
  const ctx = () => ({ db, settings: getSettings(), dataDir: paths.data });

  // ?hooks=answers: the Script screen also wants each hook's answer line and whether its figures are backed (reads the sources)
  router.get('/api/content/:id/looks', (req, res, { id }, url) => ok(res, looksView(ctx(), id, { canWrite: !req.viaPhone, hookAnswers: url?.searchParams.get('hooks') === 'answers' })));

  router.put('/api/content/:id/looks/:lineId', async (req, res, { id, lineId }) => {
    laptopOnly(req);
    if (!LINE_ID.test(lineId)) throw invalid('That is not a line of this script.');
    const body = await bodyOf(req, PutBody, 'Send one of the looks in the list and the revision of the line you opened');
    ok(res, setOwnerLook(ctx(), id, lineId, body));
  });

  router.post('/api/content/:id/looks/plan', async (req, res, { id }) => {
    laptopOnly(req);
    await bodyOf(req, EmptyBody, 'Planning looks takes no settings');
    ok(res, planScriptLooks(ctx(), id));
  });
}
