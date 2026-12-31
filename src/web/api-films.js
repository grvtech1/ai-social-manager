// Settings, "Old files and disk room": the films of posted videos (src/ops/films.js). His own press only, on the laptop or
// from his paired phone; the guard of http.js has checked who it is.
//   GET  /api/films          what may go now, and how much must stay for now
//   POST /api/films/delete   { ids, what: 'films' | 'copies', files: how many his question named }; every rule is checked again
import { paths } from '../config.js';
import { invalid } from '../core/errors.js';
import { deleteFilms, listFilms } from '../ops/films.js';
import { mediaUrl, ok, readJson } from './http.js';

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 80;

export function registerFilms(router, { db }) {
  router.get('/api/films', async (req, res) => ok(res, listFilms(db, { toUrl: (file) => mediaUrl(paths.data, file) })));
  router.post('/api/films/delete', async (req, res) => {
    const { ids, what, files } = (await readJson(req, 100_000)) ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(isId) || !['films', 'copies'].includes(what) || !(Number.isInteger(files) && files > 0)) throw invalid('Choose the videos to delete');
    ok(res, deleteFilms(db, { ids, copies: what === 'copies', most: files }));
  });
}
