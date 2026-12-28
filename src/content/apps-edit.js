// The edit the app made of his recording, as long as he has not worked on it: only that one is made again by itself, when more words are found
// (recording-start.js), and only for that one the finished video waits for them (hears.js).
import { getSettings } from '../core/settings.js';
import { currentVersion } from './store.js';

export const RECORDING_NOTE = 'Lines from your recording';

/** Whether his editor draft of this video holds a step, done or undone: nothing is then made again over it. */
export function hasDraftSteps(db, id) {
  const row = db.get('SELECT commands_json FROM edit_drafts WHERE content_id = ?', id);
  return Boolean(row) && JSON.parse(row.commands_json).length > 0;
}

/** A first edit from every take, or the newest take as it is: what the recording was made with, else the setting. */
export const fromAll = (db, contentId, settings = getSettings(db)) => (currentVersion(db, contentId)?.package.generation?.firstEdit ?? settings.aiEdit?.firstEdit) === 'all';

/** The app wrote this version from his words, and he has done nothing to it (with the first edit of every take a step in his draft counts too). */
export const isAppsEdit = (db, contentId, version, all) => version.created_by === 'system' && String(version.change_note ?? '').startsWith(RECORDING_NOTE) && !(all && hasDraftSteps(db, contentId));
