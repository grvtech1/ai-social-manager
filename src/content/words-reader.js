// Who reads the words of his recording for the first edit, and who he was told reads them. The page sends what it said with each upload and each
// press (`reader`); it is kept with the take (asset.meta_json.toldReader), beside the promise about the sound (promise-limits.js). Words he was not
// told about never go to Google's AI (his-words.js): the first edit is then made by rules, and Edit says so (aiNotAsked). An older app kept
// "google" as meta_json.reader for simple rules and for a guess too, so that one counts for nothing.
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { hasDraftSteps } from './apps-edit.js';
import { mayGoToGoogle, readersTold } from './his-words.js';
import { BY_MODEL, isFirstEdit } from './recording-package.js';
import { fromAll, isRecordingItem } from './recording-start.js';
import { TAKE_KIND } from './takes-job.js';

const READERS = Object.freeze(['google', 'here', 'none']);
/** Kept with a take when he chose simple rules although an AI was offered: a no, until a later press says otherwise. */
export const CHOSE_RULES = 'rules';

/** Who would read his words: 'google' (free Gemini), 'here' (the AI on this PC), or 'none' (simple rules). */
export async function readerOf({ secrets, getSettings }) {
  const settings = getSettings();
  if (settings.aiEdit?.ai === 'main') return 'none'; // src/edit/ask-meaning.js: the main AI may cost money
  const ai = await editAiSettings({ settings, secrets });
  return ai.none ? 'none' : settings.aiEdit?.ai === 'local' ? 'here' : 'google';
}

/** The same for the words the next hearing of this video finds: 'none' for a video with a script, and when the edit is the newest take as it is. */
export const nextReaderOf = async (ctx, id) => (isRecordingItem(ctx.db, id) && fromAll(ctx.db, id, ctx.getSettings()) ? readerOf(ctx) : 'none');

/** The answer about what leaves this laptop (record-truth.js) with the reader: also among the keys, which the page sends back with an upload. */
export const withReader = (truth, reader) => ({ ...truth, reader, keys: { ...truth.keys, reader } });

/** The reader a page says it told him; null when it said none. */
export function readerSaid(value) {
  if (value === undefined) return null;
  if (!READERS.includes(value)) throw invalid('Say who reads the words: google, here or none.');
  return value;
}

const takeRows = (db, contentId) => db.all('SELECT id, meta_json FROM assets WHERE content_id = ? AND kind = ?', contentId, TAKE_KIND)
  .map((row) => ({ id: row.id, meta: parseJson(row.meta_json, {}) }));

/**
 * Keeps who he was told reads the words: with the takes named, or with every take of the video (a no speaks of them all). null takes the kept
 * answer away. Each new answer gets the next number (toldRev), so a press from before it counts no more (his-words.js); the same one again is no new one.
 */
export function keepReader(db, contentId, reader, takeIds = null) {
  for (const { id, meta: { toldReader: old, toldRev = 0, ...meta } } of takeRows(db, contentId)) {
    if ((takeIds === null || takeIds.includes(id)) && (old ?? null) !== (reader || null)) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, toldRev: toldRev + 1, ...(reader ? { toldReader: reader } : {}) }), id);
  }
}

/** True when Google's AI would read the words now and he was not told so about every take (also an older one, with nothing kept). */
export const mustNotAsk = (db, contentId, readerNow) => readerNow === 'google' && !mayGoToGoogle(db, contentId);

/** Whether a take with words holds the AI back for another reason than his own choice of simple rules. */
const notToldOf = (db, contentId) => readersTold(db, contentId).some((reader) => ![CHOSE_RULES, 'google'].includes(reader));

/** True while the video's edit is the app's own first edit by rules and Google's AI was not asked, because he was not told that it would be. */
export const aiNotAsked = async (ctx, version) => isFirstEdit(version.package.takePlan) && version.package.takePlan.by !== BY_MODEL && version.created_by === 'system'
  && !hasDraftSteps(ctx.db, version.content_id) && notToldOf(ctx.db, version.content_id) && mustNotAsk(ctx.db, version.content_id, await nextReaderOf(ctx, version.content_id));
