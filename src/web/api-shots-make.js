// The routes of one shot on the Make screen (P1D D3). A shot is never part of the script version: none of these adds a version or
// touches an approval.
//   POST /api/content/:id/shots/:lineId/remake            { look?, shot?, versionId } -> 202 { shot, job } (200 { shot, job: null } for Your face and Text card)
//                                                          `shot` = what an AI clip shows, when the script has not written it (cleanShot checks it)
//   POST /api/content/:id/shots/:lineId/master            { versionId } -> 202 { shot, job } (200 { shot, job: null, wait } when the engine queue is full): the full-size 3D shot (P06 C1)
//   POST /api/content/:id/shots/:lineId/promote           { versionId, jobId } -> { assetId, state: 'saved', next }: saves that finished master to the line (P06 C1)
//                                                          both are behind the switch engineReels.shotPromotion (409 promotion_off while it is off), laptop only
//   GET  /api/content/:id/shots/:lineId/preview?look=     the picture of a made shot (phone allowed: it only reads); Paper drawing: the line's still in the reels folder
//   GET  /api/content/:id/clips/:assetId                  the made AI clip (an ai_video of this video, an MP4 inside the uploads folder)
// Remake is the laptop's job (src/web/phone.js blocks it; checked here too). CSRF and the { ok, data, error } envelope come from the
// router and the guard. The preview is served only from the preview folder (preview-files.js): ids and looks are checked first.
import { z } from 'zod';
import { paths } from '../config.js';
import { AppError, invalid } from '../core/errors.js';
import { getItem, currentVersion } from '../content/store.js';
import { LOOK_KEYS, isLook } from '../looks/catalog.js';
import { findRisoStill } from '../looks/adapters/riso-still.js';
import { clipPath } from '../looks/clip-files.js';
import { findPreview, previewsRoot } from '../looks/preview-files.js';
import { masterShot, remakeShot } from '../looks/remake-service.js';
import { assertPromotionOn, promoteShot } from '../looks/shot-promote.js';
import { ok, readJson, serveFile, sniffMedia } from './http.js';
import { reelsProjectsRoot } from './reels-paths.js';

const BODY_LIMIT = 4096;
const ID = /^[\w-]{1,80}$/;
const PICTURES = Object.freeze(['jpeg', 'png']);
const SHOT_TEXT_MAX = 1000; // a sane size for the body; the real rules (length, no web address, no private detail) are cleanShot's

// versionId = GET Make's versionId; optional here so an older page is told to reload (409 from remakeShot), never served.
const RemakeBody = z.object({ look: z.enum(LOOK_KEYS).optional(), shot: z.string().max(SHOT_TEXT_MAX).optional(), versionId: z.string().regex(ID).optional() }).strict();

const MasterBody = z.object({ versionId: z.string().regex(ID) }).strict();
const PromoteBody = z.object({ versionId: z.string().regex(ID), jobId: z.string().regex(ID) }).strict();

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

// The master and promote routes: the sentence and the hint of their PHONE_BLOCKED entry (src/web/phone.js), so the answer is the same either way.
const laptopOnlyForMaster = (req) => {
  if (req.viaPhone) throw new AppError('laptop_only', 'Make and save shots at the laptop.', { status: 403, hint: 'Open the app on the laptop.' });
};

function parseBody(schema, raw) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw invalid('Send the version of the script the screen showed (and, to save, the job).', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return Object.freeze({ ...parsed.data });
}

function parseRemake(raw) {
  const parsed = RemakeBody.safeParse(raw);
  if (!parsed.success) throw invalid('Send nothing, or a look from the list (and for an AI clip, what it shows)', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return Object.freeze({ look: parsed.data.look ?? null, shot: parsed.data.shot ?? null, versionId: parsed.data.versionId ?? null });
}

/** The AI clip of this video as an MP4 inside the uploads folder: by its id AND this video AND its kind, never by a path. */
function clipFile(db, contentId, assetId) {
  getItem(db, contentId);
  const row = db.get("SELECT path FROM assets WHERE id = ? AND content_id = ? AND kind = 'ai_video'", assetId, contentId);
  const real = clipPath(row?.path); // the path is judged, then its real path; only then is the file looked into
  let kind = null;
  try {
    kind = real ? sniffMedia(real) : null;
  } catch {
    kind = null;
  }
  if (kind !== 'mp4') throw new AppError('not_found', 'The AI clip of this shot is gone.', { status: 404, hint: 'Make this shot again.' });
  return real;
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

  router.post('/api/content/:id/shots/:lineId/master', async (req, res, { id, lineId }) => {
    laptopOnlyForMaster(req);
    idOf(id);
    lineOf(lineId);
    assertPromotionOn(getSettings()); // before anything is read or queued
    const body = parseBody(MasterBody, await readJson(req, BODY_LIMIT));
    const done = await masterShot(ctx(), id, lineId, body, { checks: checksNow(), deps: reads });
    ok(res, done.data, done.status);
  });

  router.post('/api/content/:id/shots/:lineId/promote', async (req, res, { id, lineId }) => {
    laptopOnlyForMaster(req);
    idOf(id);
    lineOf(lineId);
    assertPromotionOn(getSettings());
    const { versionId, jobId } = parseBody(PromoteBody, await readJson(req, BODY_LIMIT));
    ok(res, await promoteShot(ctx(), id, lineId, { versionId, jobId }));
  });

  router.get('/api/content/:id/shots/:lineId/preview', (req, res, { id, lineId }, url) => {
    idOf(id);
    lineOf(lineId);
    const look = url.searchParams.get('look');
    if (!isLook(look)) throw invalid('Say which look: ?look= one of the looks in the list.');
    const { file, root } = previewFile(db, id, lineId, look);
    serveFile(req, res, file, root);
  });

  router.get('/api/content/:id/clips/:assetId', (req, res, { id, assetId }) => {
    if (!ID.test(id) || !ID.test(assetId)) throw new AppError('invalid', 'That is not a clip of this video.', { status: 400 });
    serveFile(req, res, clipFile(db, id, assetId), paths.uploads);
  });
}

