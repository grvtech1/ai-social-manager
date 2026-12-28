// Who reads the words of his recording for the first edit, and who he was told reads them. The page sends what it said with each upload and each
// press (`reader`); it is kept with the take (asset.meta_json.reader), beside the promise about the sound (promise-limits.js). Words he was not
// told about never go to Google's AI: the first edit is then made by rules, and Edit says so (aiNotAsked).
import { invalid } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { hasDraftSteps } from './edit-drafts.js';
import { isFirstEdit } from './recording-package.js';
import { fromAll, isRecordingItem } from './recording-start.js';
import { TAKE_KIND } from './takes-job.js';

const READERS = Object.freeze(['google', 'here', 'none']);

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

/** Keeps who he was told reads the words: with one take (its upload), or with every take of the video (a press: the edit is made of them all). */
export function keepReader(db, contentId, reader, takeId = null) {
  for (const { id, meta } of takeRows(db, contentId)) {
    if (takeId === null || id === takeId) db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...meta, reader }), id);
  }
}

/** True when Google's AI would read the words now and he was told otherwise about one of the takes. An older take has nothing kept: no limit. */
export const mustNotAsk = (db, contentId, readerNow) => readerNow === 'google' && takeRows(db, contentId).some(({ meta }) => meta.reader !== undefined && meta.reader !== 'google');

/** True while the video's edit is the app's own first edit and Google's AI was not asked, because he was told otherwise. */
export const aiNotAsked = async (ctx, version) => isFirstEdit(version.package.takePlan) && version.created_by === 'system'
  && !hasDraftSteps(ctx.db, version.content_id) && mustNotAsk(ctx.db, version.content_id, await nextReaderOf(ctx, version.content_id));
