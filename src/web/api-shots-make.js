// The routes of one shot on the Make screen (P1D D3). A shot is never part of the script version: none of these adds a version or
// touches an approval.
//   POST /api/content/:id/shots/:lineId/remake            { look?, shot?, action?, versionId } -> 202 { shot, job } (200 { shot, job: null } for Your face and Text card)
//                                                          `shot` = what an AI clip shows, when the script has not written it (cleanShot checks it)
//                                                          `action` = what a 3D shot shows: word | repair | object | gauge | compare (none said: the choice the line has, else the object it names, else word)
//                                                          `object` = the number a gauge or comparison shows, as the page says it (src/reels/object-input.js); remakeShot proves it first
//   POST /api/content/:id/shots/:lineId/master            { versionId } -> 202 { shot, job } (200 { shot, job: null, wait } when the engine queue is full): the full-size 3D shot (P06 C1)
//   POST /api/content/:id/shots/:lineId/promote           { versionId, jobId } -> { assetId, state: 'saved', next }: saves that finished master to the line (P06 C1)
//                                                          both are behind the switch engineReels.shotPromotion (409 promotion_off while it is off), laptop only
//   POST /api/content/:id/shots/:lineId/pick?kind=&versionId=[&timelineBytes=&from=]   RAW body: the timeline bytes (a clip of his reels), then the file -> { assetId, state: 'saved', next }
//                                                          `kind` clip (a Stage clip for a 3D line) | drawing (his own Paper picture or video for a Paper line); same switch, laptop only (P08 C5)
//   GET  /api/content/:id/shots/:lineId/preview?look=     the picture of a made shot (phone allowed: it only reads); Paper drawing: the line's still in the reels folder
//   GET  /api/content/:id/clips/:assetId                  the made AI clip (an ai_video of this video, an MP4 inside the uploads folder)
// Remake is the laptop's job (src/web/phone.js blocks it; checked here too). CSRF and the { ok, data, error } envelope come from the
// router and the guard. The preview is served only from the preview folder (preview-files.js): ids and looks are checked first.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { paths } from '../config.js';
import { AppError, invalid } from '../core/errors.js';
import { newId } from '../core/util.js';
import { getItem, currentVersion } from '../content/store.js';
import { LOOK_KEYS, isLook } from '../looks/catalog.js';
import { findRisoStill } from '../looks/adapters/riso-still.js';
import { clipPath } from '../looks/clip-files.js';
import { findPreview, previewsRoot } from '../looks/preview-files.js';
import { masterShot, remakeShot } from '../looks/remake-service.js';
import { assertPromotionOn, promoteShot } from '../looks/shot-promote.js';
import { dropFile } from '../looks/reuse-media.js';
import { checkPickLine, pickShot, takePickSlot } from '../looks/shot-reuse.js';
import { ok, readJson, serveFile, sniffMedia } from './http.js';
import { reelsProjectsRoot } from './reels-paths.js';
import { streamWithHead } from './upload-head.js';

const BODY_LIMIT = 4096;
const ID = /^[\w-]{1,80}$/;
const PICTURES = Object.freeze(['jpeg', 'png']);
const SHOT_TEXT_MAX = 1000; // a sane size for the body; the real rules (length, no web address, no private detail) are cleanShot's

// versionId = GET Make's versionId; optional here so an older page is told to reload (409 from remakeShot), never served.
const OBJECT_MAX = 4000; // characters of the object as JSON: a few numbers, labels and the words that prove them
const RemakeBody = z.object({ look: z.enum(LOOK_KEYS).optional(), shot: z.string().max(SHOT_TEXT_MAX).optional(), action: z.enum(['word', 'repair', 'object', 'gauge', 'compare']).optional(), object: z.record(z.string(), z.unknown()).refine((o) => JSON.stringify(o).length <= OBJECT_MAX, 'too long').optional(), versionId: z.string().regex(ID).optional() }).strict();

const MasterBody = z.object({ versionId: z.string().regex(ID) }).strict();
const PromoteBody = z.object({ versionId: z.string().regex(ID), jobId: z.string().regex(ID) }).strict();

// A pick: a clip of his reels comes with its timeline (a few KB to 1 MB); a drawing is one file alone.
const TIMELINE_MAX = 1_000_000;
const PICK_MAX = Object.freeze({ clip: 200e6, drawing: 200e6 }); // a clip of one line (15 s at most) is far smaller; the limit only stops a runaway upload
const PickQuery = z.object({
  kind: z.enum(['clip', 'drawing']),
  versionId: z.string().regex(ID),
  timelineBytes: z.coerce.number().int().min(1).max(TIMELINE_MAX).optional(),
  from: z.coerce.number().min(0).max(3600).optional(),
}).strict().refine((q) => q.kind === 'clip' || (q.timelineBytes === undefined && q.from === undefined), { message: 'A drawing is one file: no timeline.' });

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
  return Object.freeze({ look: parsed.data.look ?? null, shot: parsed.data.shot ?? null, action: parsed.data.action, ...(parsed.data.object ? { object: parsed.data.object } : {}), versionId: parsed.data.versionId ?? null });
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

  router.post('/api/content/:id/shots/:lineId/pick', async (req, res, { id, lineId }, url) => {
    laptopOnlyForMaster(req);
    idOf(id);
    lineOf(lineId);
    assertPromotionOn(getSettings()); // before the body is read
    const parsed = PickQuery.safeParse(Object.fromEntries(url.searchParams));
    if (!parsed.success) throw invalid('Send the kind (clip or drawing), the version of the script the screen showed, and for a clip its timeline.', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    const { kind, versionId, timelineBytes = 0, from = 0 } = parsed.data;
    const release = takePickSlot(); // one pick at a time: a clip is uploaded, read and encoded
    const stop = new AbortController();
    res.on('close', () => { // the call was dropped before the answer: the encode is stopped
      if (!res.writableFinished) stop.abort(new AppError('pick_cancelled', 'The upload was cancelled.', { status: 499 }));
    });
    const file = path.join(paths.uploads, `${newId('pck')}.src`);
    try {
      checkPickLine(ctx(), id, lineId, { kind, versionId }); // the cheap checks (the line, its look, its length) before one byte of the upload is read
      fs.mkdirSync(paths.uploads, { recursive: true });
      const { head } = await streamWithHead(req, { headBytes: timelineBytes, file, limit: PICK_MAX[kind], log });
      ok(res, await pickShot(ctx(), id, lineId, { kind, versionId, file, timeline: head.length ? head : null, from }, { signal: stop.signal }));
    } finally {
      release(); // first: nothing below may keep the next pick waiting
      dropFile(log, file); // the bytes he sent are not kept; the master the app made from them is (a file a reader holds is a warning, not an error)
    }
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

