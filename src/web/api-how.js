// How one video looks, all its choices in one press (the new look's "How it looks" sheet).
//
// PUT  /api/content/:id/how        { versionId, presenter?{mode, assetId, focusY, background}, look?, splitOrder?,
//                                    cardStyle?, layouts?{ sceneId: 'half'|'full' }, coldOpen? ('auto' | null | sceneId),
//                                    expectedApprovalId?, expectedWaitingPostIds? (409 approval_changed when they differ) }
//                                  -> { versionNo, changed[], queued | waitingFor } or { unchanged: true }
// POST /api/content/:id/how/check  the same body -> what that press would start; nothing is saved.
//
// Both are the laptop's (src/web/phone.js). The values themselves are checked where each one is applied.
import { checkHow, saveHow } from '../content/how-save.js';
import { invalid } from '../core/errors.js';
import { ok, readJson } from './http.js';

const SCENE_ID = /^[a-z0-9-]{1,12}$/; // as src/content/package-schema.js has it
const MOST_LINES = 60;
const MOST_POSTS = 20;
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v) => typeof v === 'string' && v.length > 0 && v.length <= 100;

function presenterOf(v) {
  if (!isObject(v)) throw invalid('Choose who is on screen');
  const { mode, assetId = null, focusY = null, background = null } = v;
  if (mode !== undefined && !text(mode)) throw invalid('Choose who is on screen');
  if (assetId !== null && !text(assetId)) throw invalid('Choose a file for who is on screen');
  if (focusY !== null && !(Number.isFinite(focusY) && focusY >= 0 && focusY <= 1)) throw invalid('Where you stand is a number from 0 to 1');
  if (background !== null && !text(background)) throw invalid('Choose your own room or the studio');
  return { mode, assetId, focusY, background };
}

function layoutsOf(v) {
  const entries = isObject(v) ? Object.entries(v) : null;
  if (!entries || entries.length > MOST_LINES || !entries.every(([id, show]) => SCENE_ID.test(id) && text(show))) throw invalid('Choose half or full for a line of this video');
  return Object.fromEntries(entries);
}

/** The OK and the waiting posts the page asked him about: passed on only when it names them. */
function namedOf({ expectedApprovalId, expectedWaitingPostIds }) {
  if (expectedApprovalId !== undefined && expectedApprovalId !== null && !text(expectedApprovalId)) throw invalid('Open How it looks again: the OK it names is not right');
  const posts = expectedWaitingPostIds;
  if (posts !== undefined && !(Array.isArray(posts) && posts.length <= MOST_POSTS && posts.every(text))) throw invalid('Open How it looks again: the posts it names are not right');
  return {
    ...(expectedApprovalId === undefined ? {} : { expectedApprovalId }),
    ...(posts === undefined ? {} : { expectedWaitingPostIds: posts }),
  };
}

/** The body's shape; only the choices it names are passed on. */
export function readChoice(body) {
  if (!isObject(body) || !text(body.versionId)) throw invalid('Open How it looks again: the version on screen is missing');
  const { versionId, presenter, look, splitOrder, cardStyle, layouts, coldOpen } = body;
  for (const [name, value] of [['look', look], ['splitOrder', splitOrder], ['cardStyle', cardStyle]]) {
    if (value !== undefined && !text(value)) throw invalid(`The ${name} choice is not right`);
  }
  if (coldOpen !== undefined && coldOpen !== null && !(typeof coldOpen === 'string' && (coldOpen === 'auto' || SCENE_ID.test(coldOpen)))) {
    throw invalid('Choose how the first second starts');
  }
  return {
    versionId,
    ...namedOf(body),
    ...(presenter === undefined ? {} : { presenter: presenterOf(presenter) }),
    ...(look === undefined ? {} : { look }),
    ...(splitOrder === undefined ? {} : { splitOrder }),
    ...(cardStyle === undefined ? {} : { cardStyle }),
    ...(layouts === undefined ? {} : { layouts: layoutsOf(layouts) }),
    ...(coldOpen === undefined ? {} : { coldOpen }),
  };
}

export function registerHow(router, ctx) {
  const { db, getSettings } = ctx;
  const read = async (req) => readChoice(await readJson(req, 8192));
  router.put('/api/content/:id/how', async (req, res, { id }) => {
    ok(res, saveHow(db, getSettings(), id, await read(req)));
  });
  router.post('/api/content/:id/how/check', async (req, res, { id }) => {
    ok(res, checkHow(db, getSettings(), id, await read(req)));
  });
}
