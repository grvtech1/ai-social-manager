// "Have I shown this before?" on Check (src/content/seen-videos.js). Read only: nothing about the video changes.
//   GET /api/content/:id/seen             the comparison, answered at once (data only)
//   GET /api/content/:id/seen?pictures=1  the same, after the missing small pictures were made (kept beside each render)
import { ok } from './http.js';
import { seenBefore, seenWithPictures } from '../content/seen-videos.js';

export function registerSeen(router, { db, log, makePicture }) {
  router.get('/api/content/:id/seen', async (req, res, { id }, url) => {
    if (url.searchParams.get('pictures') !== '1') return ok(res, seenBefore(db, id));
    return ok(res, await seenWithPictures(db, id, { log, ...(makePicture ? { make: makePicture } : {}) }));
  });
}
