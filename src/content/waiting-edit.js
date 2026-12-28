// Changes he made in Edit and did not take into the video ("Next: Check"): they wait in his draft, and the video he looks at is without them.
// approve() (store.js), the auto-publish rules, Telegram and the lists ask here. Read only. A draft without a change of his follows every new
// version by itself (draft-follow.js), so it never waits. Nor does one behind a finished file made outside the app: no change in Edit can go into that.
import { AppError } from '../core/errors.js';
import { canonicalJson, parseJson } from '../core/util.js';
import { finishedReelOf } from './finished-reel.js';
import { isRecordingOrigin } from './recording-origin.js';

const notInIt = (waits) => `Your last changes ${waits.sound ? 'on "Captions and sound"' : 'in Edit'} are not in this video.`;
export const editWaitsAsk = (waits) => `${notInIt(waits)} Approve it as it is?`;
export const editWaitsChat = (waits) => `${notInIt(waits)} Open Check in the app: make it again, or approve it as it is.`;

/** Edit's own rule for "changed" (edit-project.js sameProject). A draft that cannot be read holds nothing: Edit says so, with Reset. */
function isChanged({ project_json: draft, base_json: base }) {
  const [now, was] = [parseJson(draft, null), parseJson(base, null)];
  return Boolean(now?.package && was?.package) && canonicalJson(now) !== canonicalJson(was);
}

/** A video that speaks with the app's voice is changed on "Captions and sound": its Edit page has no words of his to change. */
function isOnSound({ project_json: draft }) {
  const pkg = parseJson(draft, null)?.package;
  return Boolean(pkg) && !pkg.takePlan && !isRecordingOrigin(pkg);
}

/** { rev } of the draft with changes that are not in his version, or null. sound: he made them on "Captions and sound". */
export function waitingEdit(db, contentId) {
  const row = db.get('SELECT d.rev, d.project_json, d.base_json, c.current_version_id FROM edit_drafts d JOIN content_items c ON c.id = d.content_id WHERE d.content_id = ?', contentId);
  return row && isChanged(row) && !finishedReelOf(db, row.current_version_id) ? { rev: row.rev, ...(isOnSound(row) ? { sound: true } : {}) } : null;
}

// A draft is read whole (his words, his plan) once for each state of it: `state` changes with every write (edit-drafts.js, draft-follow.js).
const seenDrafts = new WeakMap(); // db -> Map content id -> { state, waits: null | 'edit' | 'sound' }
function waitsNow(db, { content_id: id, state }) {
  if (!seenDrafts.has(db)) seenDrafts.set(db, new Map());
  const seen = seenDrafts.get(db);
  if (seen.get(id)?.state !== state) {
    const draft = db.get('SELECT project_json, base_json FROM edit_drafts WHERE content_id = ?', id);
    seen.set(id, { state, waits: !isChanged(draft) ? null : isOnSound(draft) ? 'sound' : 'edit' });
  }
  return seen.get(id).waits;
}

/** The videos that wait for his check with such a draft -> Map content id -> 'edit' | 'sound' (where he changed it). One query for the whole list. */
export function editsWaiting(db) {
  const rows = db.all(`SELECT d.content_id, d.rev || ':' || d.base_version_id || ':' || d.updated_at AS state, c.current_version_id
    FROM edit_drafts d JOIN content_items c ON c.id = d.content_id WHERE c.state = 'review_required'`);
  return new Map(rows.filter((r) => waitsNow(db, r) && !finishedReelOf(db, r.current_version_id)).map((r) => [r.content_id, waitsNow(db, r)]));
}

/** The question before an approval, once for each state of the draft: `answered` = the rev of the draft he said "as it is" to. */
export function askAboutEdits(db, contentId, answered) {
  const waits = waitingEdit(db, contentId);
  if (waits && waits.rev !== answered) {
    throw new AppError('edit_waiting', editWaitsAsk(waits), { status: 409, hint: 'Open Check: make the video again with your changes, or approve it as it is there.' });
  }
}
