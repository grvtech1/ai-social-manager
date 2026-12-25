// Saving the words of ONE script line (UI3 step 4): the refusals, then one new version. Everything from the read of the current version
// to the render being queued runs in ONE transaction, so a failure anywhere (a render that cannot be queued) leaves the OK, the posts
// and the versions exactly as they were. Every refusal comes before any write, in this order:
//   404 unknown line · 409 cancelled · 409 starts from his recording / his own sound plays / custom caption texts · 409 version_stale ·
//   409 hook_locked · 422 words that cannot be saved · same words: nothing to save · 409 a post being sent or on a platform ·
//   409 needs_confirm (the OK taken back needs `confirm: true`; a post it would stop needs `confirmPosts: true`).
// A stored voice or an animated video is saved but no render is queued (it would stop or be skipped): the answer has `waitingFor`.
import { AppError, conflict, invalid, notFound } from '../core/errors.js';
import { assertOpen } from '../looks/apply-service.js';
import { isRecordingOrigin } from './recording-origin.js';
import { addVersion, currentVersion, getItem } from './store.js';
import { saveAndRender } from './presenter-actions.js';
import { lineVoiceKind, storedVoiceMatches } from './line-edit-voice.js';
import { HOLD } from './hold-reasons.js';
import { WORDS_MAX, cleanWords, lineEdited, wordsProblem } from './line-edit.js';
import { cuesOf, followedLineWords, hasUnanchoredCues } from './caption-follow.js';

const LINE_ID = /^[a-z0-9-]{1,12}$/;
const NOTE = 'One line changed by hand';
const RECORDING = 'This video uses your recording. Change it in Edit.';
const FINISHED = 'This video was brought in as a finished file. Make changes in the original project.'; // as the Review panel says it (en.remake.js imported)
const WORDS_ERROR = Object.freeze({ short: 'Write a few words.', hidden: 'These words hold a hidden character. Remove it and try again.', long: `Use ${WORDS_MAX} letters at most.` });

const refuse = (code, message, details = null) => new AppError(code, message, { status: 409, details });

/** Posts a new version cancels together with the OK it takes back (store.js addVersion). */
const stoppedPosts = (db, contentId) => db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state IN ('pending', 'scheduled', 'missed')", contentId).n;

/** The OK taken back needs `confirm: true`, a post it would stop needs its own `confirmPosts: true` (never one answer for both). Returns { approved, posts }. */
function assertConfirmed(db, contentId, body) {
  const approved = Boolean(getItem(db, contentId).approved_version_id);
  const posts = approved ? stoppedPosts(db, contentId) : 0;
  if ((approved && body.confirm !== true) || (posts > 0 && body.confirmPosts !== true)) {
    const stops = posts > 0 ? ' Your scheduled post will stop.' : '';
    throw refuse('needs_confirm', `Saving these words makes a new version. The OK is taken back and it needs a new OK.${stops}`, { approved, scheduled: posts > 0, posts });
  }
  return { approved, posts };
}

function lineIndex(pkg, lineId) {
  const index = LINE_ID.test(lineId) ? pkg.scenes.findIndex((s) => s.id === lineId) : -1;
  if (index < 0) throw notFound('Line');
  return index;
}

/** Everything that would make the new words disagree with what the render keeps. Returns the kind of voice (line-edit-voice.js). */
function assertEditable(db, settings, contentId, version) {
  const { package: pkg } = version;
  if (getItem(db, contentId).state === 'cancelled') throw refuse('cancelled', 'This video was cancelled.');
  if (isRecordingOrigin(pkg)) throw conflict(RECORDING);
  const kind = lineVoiceKind(db, settings, contentId, pkg, version);
  if (kind === 'baked') throw conflict(FINISHED); // an app render would replace the finished picture and sound
  if (kind === 'own') throw conflict(RECORDING);
  if (hasUnanchoredCues(pkg)) throw conflict('Reset custom caption timings before changing the words of a line', 'Do this in Edit.');
  return kind;
}

/** A new version that waits (no render is queued): the same state the other writers leave a video in while it waits for something. */
function saveAndHold(db, contentId, pkg, wait) {
  const v = addVersion(db, contentId, pkg, { createdBy: 'owner', note: NOTE, actor: 'owner' });
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', `Waiting for ${wait}`, contentId);
  return { versionNo: v.version_no, waitingFor: wait };
}

/** ctx = { db, settings }. body = { words, versionId, confirm, confirmPosts }. */
export function saveLineEdit({ db, settings }, contentId, lineId, body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  return db.tx(() => {
    const version = currentVersion(db, contentId);
    if (!version) throw notFound('Content version');
    const index = lineIndex(version.package, lineId);
    const kind = assertEditable(db, settings, contentId, version);
    if (b.versionId !== version.id) throw refuse('version_stale', 'This script changed. Reload to see the latest.');
    if (index === 0) throw refuse('hook_locked', 'To change line 1, pick another hook.');
    const words = cleanWords(typeof b.words === 'string' ? b.words : '');
    const problem = typeof b.words === 'string' ? wordsProblem(words) : 'short';
    if (problem) throw invalid(WORDS_ERROR[problem]);
    if (words === cleanWords(version.package.scenes[index].narration)) {
      return { versionId: version.id, versionNo: version.version_no, unchanged: true, approvalTakenBack: false, postsStopped: 0, dropped: [] };
    }
    assertOpen(db, contentId);
    const { approved, posts } = assertConfirmed(db, contentId, b);
    const { pkg: edited, dropped } = lineEdited(version.package, lineId, words);
    const pkg = cuesOf(edited).length ? followedLineWords(edited, lineId) : edited; // captions of this line wait for a check: its new voice has new times
    // A stored voice that already says the new words (the old words put back) is found by the render: no need to wait for a new one.
    const waits = kind === 'stored' ? !storedVoiceMatches(db, contentId, pkg, pkg.scenes) : kind === 'animated';
    const saved = waits ? saveAndHold(db, contentId, pkg, HOLD[kind]) : saveAndRender(db, settings, contentId, pkg, NOTE);
    return { ...saved, versionId: currentVersion(db, contentId).id, approvalTakenBack: approved, postsStopped: posts, dropped };
  });
}
