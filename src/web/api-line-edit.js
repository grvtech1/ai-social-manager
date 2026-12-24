// The words of ONE script line, changed by hand (UI3 step 4).
//   PUT /api/content/:id/lines/:lineId   { words, versionId, confirm } -> { versionId, versionNo, queued | waitingFor,
//                                          approvalTakenBack, postsStopped, dropped }  (or { unchanged: true, ... } for the same words)
// The server is the guard. Every refusal comes before any write, in this order: the phone (403), an unknown line (404), a video made
// from his recording, a script that moved since the page loaded (version_stale), the opening line (hook_locked), words that are too
// short or too long (422), the same words (nothing to save), a post being sent or on a platform, an OK or a scheduled post that
// would be taken back without `confirm: true` (needs_confirm). Then ONE new version and its render (saveAndRender), as after any
// other edit: it never approves, schedules or publishes anything. `/package` is not touched.
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { isRecordingOrigin } from '../content/recording-origin.js';
import { saveAndRender } from '../content/presenter-actions.js';
import { currentVersion, getItem } from '../content/store.js';
import { WORDS_MAX, WORDS_MIN, cleanWords, lineEdited } from '../content/line-edit.js';
import { assertOpen } from '../looks/apply-service.js';
import { ok, readJson } from './http.js';

const BODY_LIMIT = 8192;
const LINE_ID = /^[a-z0-9-]{1,12}$/;
const NOTE = 'One line changed by hand';

const refuse = (code, message, status = 409, details = null) => new AppError(code, message, { status, details });

/** The OK would be taken back (and a scheduled post stopped) by a new version: he must say yes. */
function assertConfirmed(db, contentId, confirm) {
  const approved = Boolean(getItem(db, contentId).approved_version_id);
  const scheduled = Boolean(db.get("SELECT 1 AS found FROM posts WHERE content_id = ? AND state IN ('scheduled', 'scheduled_remote') LIMIT 1", contentId));
  if ((approved || scheduled) && confirm !== true) {
    const stops = approved && scheduled ? ' Your scheduled post will stop.' : '';
    throw refuse('needs_confirm', `Saving these words makes a new version. The OK is taken back and it needs a new OK.${stops}`, 409, { approved, scheduled });
  }
  return approved;
}

/** Posts a new version cancels with the OK it takes back (store.js addVersion). */
const stoppedPosts = (db, contentId) => db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')", contentId).n;

function checkedWords(raw) {
  const words = typeof raw === 'string' ? cleanWords(raw) : null;
  if (words === null || words.length < WORDS_MIN) throw invalid(`Write at least ${WORDS_MIN} letters.`);
  if (words.length > WORDS_MAX) throw invalid(`Use ${WORDS_MAX} letters at most.`);
  return words;
}

export function registerLineEdit(router, { db, getSettings }) {
  router.put('/api/content/:id/lines/:lineId', async (req, res, { id, lineId }) => {
    if (req.viaPhone) throw new AppError('laptop_only', 'Words are changed at the laptop: the next render needs your attention there', { status: 403 });
    const body = await readJson(req, BODY_LIMIT);
    const version = currentVersion(db, id);
    if (!version) throw notFound('Content version');
    const index = LINE_ID.test(lineId) ? version.package.scenes.findIndex((s) => s.id === lineId) : -1;
    if (index < 0) throw notFound('Line');
    if (isRecordingOrigin(version.package)) throw conflict('This video uses your recording. Change it in Edit.');
    if (body?.versionId !== version.id) throw refuse('version_stale', 'This script changed. Reload to see the latest.');
    if (index === 0) throw refuse('hook_locked', 'To change line 1, pick another hook.');
    const words = checkedWords(body.words);
    if (words === cleanWords(version.package.scenes[index].narration)) {
      ok(res, { versionId: version.id, versionNo: version.version_no, unchanged: true, approvalTakenBack: false, postsStopped: 0, dropped: [] });
      return;
    }
    assertOpen(db, id);
    const approved = assertConfirmed(db, id, body.confirm);
    const postsStopped = approved ? stoppedPosts(db, id) : 0;
    const { pkg, dropped } = lineEdited(version.package, lineId, words);
    const saved = saveAndRender(db, getSettings(), id, pkg, NOTE);
    ok(res, { ...saved, versionId: currentVersion(db, id).id, approvalTakenBack: approved, postsStopped, dropped });
  });
}
