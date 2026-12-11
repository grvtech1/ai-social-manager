// The routes of one shot on the Make screen (P1D D3). A shot is never part of the script version: none of these adds a version or
// touches an approval.
//   POST /api/content/:id/shots/:lineId/remake            { look? } -> 202 { shot, job } (200 { shot, job: null } for Your face and Text card)
//   GET  /api/content/:id/shots/:lineId/preview?look=     the picture of a made shot (phone allowed: it only reads); Paper drawing: the line's still in the reels folder
// Remake is the laptop's job (src/web/phone.js blocks it; checked here too). CSRF and the { ok, data, error } envelope come from the
// router and the guard. The preview is served only from the preview folder (preview-files.js): ids and looks are checked first.
import { z } from 'zod';
import { paths } from '../config.js';
import { AppError, invalid } from '../core/errors.js';
import { getItem, currentVersion } from '../content/store.js';
import { LOOK_KEYS, isLook } from '../looks/catalog.js';
import { findRisoStill } from '../looks/adapters/riso-still.js';
import { findPreview, previewsRoot } from '../looks/preview-files.js';
import { remakeShot } from '../looks/remake-service.js';
import { ok, readJson, serveFile, sniffMedia } from './http.js';
import { reelsProjectsRoot } from './reels-paths.js';

const BODY_LIMIT = 1024;
const ID = /^[\w-]{1,80}$/;
const PICTURES = Object.freeze(['jpeg', 'png']);

const RemakeBody = z.object({ look: z.enum(LOOK_KEYS).optional() }).strict();

const idOf = (id) => {
  if (!ID.test(id)) throw invalid('That is not a video of this app.');
  return id;
};
const lineOf = (lineId) => {
  if (!ID.test(lineId)) throw invalid('That is not a shot of this video.');
  return lineId;
};

const laptopOnly = (req) => {
  if (req.viaPhone) throw new AppError('laptop_only', 'Shots are made at the laptop: the next render needs your attention there', { status: 403 });
};

function parseRemake(raw) {
  const parsed = RemakeBody.safeParse(raw);
  if (!parsed.success) throw invalid('Send nothing, or a look from the list', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return Object.freeze({ look: parsed.data.look ?? null });
}

const gone = () => new AppError('not_found', 'The picture of this shot is gone.', { status: 404, hint: 'Make this shot again.' });

/** { file, root } of a made shot for the current version of the script, only when it really is a picture. Paper drawing lives in the reels folder. */
function previewFile(db, contentId, lineId, look) {
  getItem(db, contentId);
  const version = currentVersion(db, contentId);
  const root = look === 'riso' ? reelsProjectsRoot() : previewsRoot();
  const where = { root, contentId, versionId: version?.id, lineId };
  let file = null;
  if (version) file = look === 'riso' ? findRisoStill(db, where) : findPreview({ ...where, look });
  let kind = null;
  try {
    kind = file ? sniffMedia(file) : null;
  } catch {
    kind = null;
  }
  if (!PICTURES.includes(kind)) throw gone();
  return { file, root };
}

/** `shared` = what registerLooksMake returns ({ reads, checksNow }): the PC checks and reads are shared for a minute. */
export function registerShotsMake(router, { db, getSettings, secrets, log }, { reads, checksNow }) {
  const ctx = () => ({ db, settings: getSettings(), dataDir: paths.data, secrets, log }); // dataDir: the picture of a page the video shows

  router.post('/api/content/:id/shots/:lineId/remake', async (req, res, { id, lineId }) => {
    laptopOnly(req);
    idOf(id);
    lineOf(lineId);
    const body = parseRemake(await readJson(req, BODY_LIMIT));
    const done = await remakeShot(ctx(), id, lineId, body, { checks: checksNow(), deps: reads });
    ok(res, done.data, done.status);
  });

  router.get('/api/content/:id/shots/:lineId/preview', (req, res, { id, lineId }, url) => {
    idOf(id);
    lineOf(lineId);
    const look = url.searchParams.get('look');
    if (!isLook(look)) throw invalid('Say which look: ?look= one of the looks in the list.');
    const { file, root } = previewFile(db, id, lineId, look);
    serveFile(req, res, file, root);
  });
}

