// "Show something real over the words" (Edit): what the sheet and the player read. The change itself is an editor command
// (insert.set, api-editor.js). Both only read, so the phone may ask too.
import path from 'node:path';
import { paths } from '../config.js';
import { invalid, notFound } from '../core/errors.js';
import { isMoving } from '../content/edit-inserts.js';
import { overChoices } from '../content/over-files.js';
import { fileHere } from '../content/over-words.js';
import { screenSourcePath } from '../media/screen-analyze.js';
import { takeFrame, WHOLE_STILL } from '../media/take-frames.js';
import { mediaUrl, ok, serveFile } from './http.js';

const LONGEST = 6 * 3600; // s: no clip of his is longer

export function registerOverWords(router, { db, getSettings }) {
  router.get('/api/content/:id/editor/over', (req, res, { id }, url) => {
    const said = (name) => (url.searchParams.get(name) ?? '').slice(0, 200);
    const words = said('takeId') ? { takeId: said('takeId'), fromWord: Number(said('fromWord')), toWord: Number(said('toWord')) } : {};
    ok(res, overChoices(db, getSettings(), id, { words, q: said('q'), after: said('after') }, (file) => mediaUrl(paths.data, file)));
  });

  // A still of a clip at `t` seconds, its whole picture: for the list of his files and the strip of a clip's parts. Made once, then served.
  router.get('/api/files/:id/still', async (req, res, { id }, url) => {
    const clip = db.get('SELECT * FROM assets WHERE id = ?', id);
    if (!clip || !isMoving(clip.kind) || !fileHere(clip.path)) throw notFound('Clip');
    const t = Number(url.searchParams.get('t') ?? 0);
    if (!(t >= 0 && t <= LONGEST)) throw invalid('A time inside the clip');
    const file = clip.kind === 'screen_recording' ? screenSourcePath(clip, getSettings()) : clip.path; // what was hidden on his screen stays hidden
    serveFile(req, res, await takeFrame({ id, path: file }, t, WHOLE_STILL, { copy: file !== clip.path }), path.join(paths.media, 'take-frames'));
  });
}
