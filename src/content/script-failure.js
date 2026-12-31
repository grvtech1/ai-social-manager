// Why a script job gave up, written on the video in plain words. Before this the video kept "Script waits for the free AI
// quota" weeks after the job had given up, or said nothing at all. updated_at is left alone: nothing he did has changed.
import { AGAIN, NOT_WRITTEN, plainError } from '../looks/script-state.js';

// Messages this app writes itself while a job waits: only these (and an earlier reason of ours, or none) are replaced.
const WAITING = ['Script waits for the free AI quota', 'No internet right now', NOT_WRITTEN];
const WHY = Object.freeze([
  [/no credit|insufficient_quota|billing/i, 'the AI account has no credit left'],
  [/quota|used up|daily limit|rate.?limit|\b429\b|neurons|RESOURCE_EXHAUSTED/i, 'the free AI limit was used up'],
  // A server on this laptop that does not answer, and a file of its own, are not the internet or the key.
  [/Local AI could not|could not reach (?:127\.0\.0\.1|localhost|\[::1\])/i, 'the AI on this laptop did not answer (is it running?)'],
  [/ENOSPC|no space left/i, 'the disk of this laptop is full'],
  [/\b(?:EPERM|EACCES|EBUSY)\b/, 'a file on this laptop could not be opened'],
  [/no internet|network|ENOTFOUND|EAI_AGAIN|fetch failed|ECONN/i, 'there was no internet'],
  [/timed? ?out|timeout/i, 'the AI took too long to answer'],
  [/busy|overloaded|high demand|\b50[023]\b|unavailable/i, 'the AI service was busy'],
  [/api.?key|\b40[13]\b|not authori[sz]ed|permission_denied/i, 'the AI key was not accepted (check Settings, AI)'],
  [/refus|safety|blocked/i, 'the AI would not write about this topic'],
  [/truncat|cut off|JSON|did not match|schema|empty answer|invalid/i, 'the answer of the AI could not be used'],
  [/interrupted/i, 'the app stopped while it was writing'],
]);

export function scriptFailureWords(error) {
  const text = String(error ?? '');
  const known = WHY.find(([re]) => re.test(text))?.[1];
  const said = known ?? plainError(text).replace(/^The script could not be written\. Try again\.$/, 'something went wrong').replace(/[.\s]+$/, '');
  return `${NOT_WRITTEN}: ${said}. ${AGAIN}`;
}

const replaceable = (item) => !item.state_reason ? !item.current_version_id : WAITING.some((start) => item.state_reason.startsWith(start));

/**
 * A script job ended 'failed': say why on its video, unless the video says something else that still holds. again: the video said so
 * before and he pressed Try again (content/produce.js regenerate), so a second failure is said too.
 */
export function noteScriptFailure(db, contentId, error, { again = false } = {}) {
  const item = db.get('SELECT state_reason, current_version_id FROM content_items WHERE id = ?', contentId);
  if (!item || !(replaceable(item) || (again && !item.state_reason))) return;
  db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', scriptFailureWords(error), contentId);
}

/**
 * At start-up: videos whose newest script job gave up before this was written down (an old waiting message, or none).
 * A waiting message with no job left behind it (cancelled) is taken away. Returns how many videos were changed.
 */
export function healScriptReasons(db) {
  const rows = db.all(
    `SELECT c.id, c.state_reason, c.current_version_id, j.status, j.last_error, j.created_at AS asked,
            (SELECT created_at FROM content_versions v WHERE v.id = c.current_version_id) AS written
     FROM content_items c
     JOIN jobs j ON j.id = (SELECT id FROM jobs WHERE type = 'content.script' AND json_extract(payload_json, '$.contentId') = c.id ORDER BY created_at DESC, rowid DESC LIMIT 1)
     WHERE c.state NOT IN ('published', 'cancelled')`,
  );
  return db.tx(() => rows.reduce((changed, row) => {
    if (!replaceable(row) || row.state_reason?.startsWith(NOT_WRITTEN)) return changed;
    const gaveUp = row.status === 'failed' && (!row.written || row.asked > row.written);
    const stale = row.state_reason && ['succeeded', 'cancelled', 'failed'].includes(row.status);
    if (!gaveUp && !stale) return changed;
    db.run('UPDATE content_items SET state_reason = ? WHERE id = ?', gaveUp ? scriptFailureWords(row.last_error) : null, row.id);
    return changed + 1;
  }, 0));
}
