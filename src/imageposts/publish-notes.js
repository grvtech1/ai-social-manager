// What is kept when a publish attempt ends without the post going live, and what a later success clears. Each platform
// keeps its own record, `failure: { note, check }`, beside its saved progress (ig_state_json / fb_state_json), so one
// platform's failure can never hide the other's. Only that key is added: carouselId, mediaId, postSent and postId, which
// the edit locks and a resume read, are never touched here. image_posts.last_error holds the one note the post shows.
import { nowIso } from '../core/util.js';
import { asksToCheck, isStarted, REFUSAL, unreadableAdvice } from './publish-status.js';
import { readState, setFbState, setIgState } from './store.js';

const PLATFORMS = Object.freeze({
  Instagram: { key: 'instagram', other: 'Facebook', state: 'ig_state_json', posted: 'ig_posted_at', save: setIgState },
  Facebook: { key: 'facebook', other: 'Instagram', state: 'fb_state_json', posted: 'fb_posted_at', save: setFbState },
});

/** The saved progress to resume from: everything but the old failure record. */
export function resumeState(state) {
  const { failure: _old, ...progress } = state ?? {};
  return progress;
}

function save(db, postId, platform, note, { check = false, beforeSend = false } = {}) {
  const row = db.get('SELECT * FROM image_posts WHERE id = ?', postId);
  const of = PLATFORMS[platform];
  if (!row || row[of.posted]) return;                       // gone, or already live there: nothing is missing
  const post = { igState: readState(row.ig_state_json), fbState: readState(row.fb_state_json) };
  // An unreadable column (null) is left exactly as it is: it may hold progress, and counts as an attempt that may have
  // reached the platform.
  const before = readState(row[of.state]);
  // "Nothing was sent this time" never replaces the record of an attempt that may have reached the platform.
  if (before) {
    const keepOwn = beforeSend && before.failure && (before.failure.check || isStarted(post, of.key));
    of.save(db, postId, { ...before, failure: keepOwn ? before.failure : { note, check: check || Boolean(before.failure?.check) } });
  }
  // The one note on the post: a "check your profile" warning stays, and so does a "Held:" note when nothing was sent,
  // unless the new note itself asks him to check (unreadable progress).
  const current = String(row.last_error ?? '');
  const warns = (name) => !row[PLATFORMS[name].posted] && (current.startsWith(name) || current.startsWith(`Not sent to ${name}`))
    && (asksToCheck(current) || !readState(row[PLATFORMS[name].state]) || isStarted(post, PLATFORMS[name].key));
  if (warns(of.other) || (beforeSend && !asksToCheck(note) && (current.startsWith('Held:') || warns(platform)))) return;
  db.run('UPDATE image_posts SET last_error = ?, updated_at = ? WHERE id = ?', note, nowIso(), postId);
}

/**
 * An attempt that reached the sending step failed. One Publish press makes one attempt: rate limits keep their progress
 * for his explicit resume, and an uncertain transport result is never a reason to publish again by itself. The note
 * starts with the platform's name (a network error or a stop does not say it).
 */
export function rememberPublishFailure(db, postId, platform, err, { mayBeLive = false } = {}) {
  const check = Boolean(mayBeLive || err.details?.uncertain || err.details?.alreadyPublished);
  const resume = check && err.details?.containerExpired ? ` ${unreadableAdvice(PLATFORMS[platform].key)}`   // it can never be resumed
    : check && (err.retryable || !asksToCheck(err.message)) ? ` Automatic retry is off. Check ${platform} before resuming this post.`
    : !err.retryable ? ''
      : ' Automatic retry is off. Wait, then press Publish to resume the saved progress.';
  const what = err.message.startsWith(platform) || REFUSAL.test(err.message) ? err.message : `${platform} publishing failed: ${err.message}`;
  save(db, postId, platform, `${what}${resume}`.slice(0, 2000), { check });
}

/** Runs the checks made before anything is sent; a refusal (not ready, a hold, the token, a pause) is saved, then thrown on. */
export async function savingRefusal(db, postId, platform, checks) {
  try {
    return await checks();
  } catch (err) {
    const note = REFUSAL.test(err.message) ? err.message : `Not sent to ${platform}: ${err.message}`;
    save(db, postId, platform, note.slice(0, 2000), { beforeSend: true });
    throw err;
  }
}

/**
 * Once a platform took the post, an earlier "Held: ..." note and that platform's own earlier failure ("Instagram ...",
 * "Not sent to Instagram: ...") are out of date; any other note stays (a render issue, the other platform's failure).
 */
export function clearResolvedNote(db, postId, platform) {
  db.run("UPDATE image_posts SET last_error = NULL, updated_at = ? WHERE id = ? AND (substr(last_error, 1, 5) = 'Held:' OR substr(last_error, 1, ?) = ? OR substr(last_error, 1, ?) = ?)",
    nowIso(), postId, platform.length, platform, platform.length + 12, `Not sent to ${platform}`);
}
