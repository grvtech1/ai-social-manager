// Changes he made in Edit and did not take into the video ("Next: Check"): they wait in his draft, and the video he looks at is without them.
// approve() (store.js), the auto-publish rules, Telegram and the lists ask here. Read only. A draft without a change of his follows every new
// version by itself (draft-follow.js), so it never waits. Nor does one behind a finished file made outside the app: no change in Edit can go into that.
import { AppError } from '../core/errors.js';
import { canonicalJson, parseJson } from '../core/util.js';
import { finishedReelOf } from './finished-reel.js';

const NOT_IN_IT = 'Your last changes in Edit are not in this video.';
export const EDIT_WAITS = `${NOT_IN_IT} Approve it as it is?`;
export const EDIT_WAITS_CHAT = `${NOT_IN_IT} Open Check in the app: make it again, or approve it as it is.`;

/** Edit's own rule for "changed" (edit-project.js sameProject). A draft that cannot be read holds nothing: Edit says so, with Reset. */
function isChanged({ project_json: draft, base_json: base }) {
  const [now, was] = [parseJson(draft, null), parseJson(base, null)];
  return Boolean(now?.package && was?.package) && canonicalJson(now) !== canonicalJson(was);
}

/** { rev } of the draft with changes that are not in his version, or null. */
export function waitingEdit(db, contentId) {
  const row = db.get('SELECT d.rev, d.project_json, d.base_json, c.current_version_id FROM edit_drafts d JOIN content_items c ON c.id = d.content_id WHERE d.content_id = ?', contentId);
  return row && isChanged(row) && !finishedReelOf(db, row.current_version_id) ? { rev: row.rev } : null;
}

/** The videos that wait for his check with such a draft -> Set of content ids. One query for the whole list. */
export function editsWaiting(db) {
  const rows = db.all(`SELECT d.content_id, d.project_json, d.base_json, c.current_version_id FROM edit_drafts d JOIN content_items c ON c.id = d.content_id
    WHERE c.state = 'review_required' AND d.project_json <> d.base_json`);
  return new Set(rows.filter((r) => isChanged(r) && !finishedReelOf(db, r.current_version_id)).map((r) => r.content_id));
}

/** The question before an approval, once for each state of the draft: `answered` = the rev of the draft he said "as it is" to. */
export function askAboutEdits(db, contentId, answered) {
  const waits = waitingEdit(db, contentId);
  if (waits && waits.rev !== answered) {
    throw new AppError('edit_waiting', EDIT_WAITS, { status: 409, hint: 'Open Check: make the video again with your changes, or approve it as it is there.' });
  }
}
