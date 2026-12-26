// "Your files" (UI3): the one read route for the list. Adding and deleting use the asset routes of api-content.js.
// The laptop and the phone may read it.
import fs from 'node:fs';
import { paths } from '../config.js';
import { listFiles } from '../content/files-list.js';
import { mediaUrl, ok } from './http.js';

export function registerFiles(router, { db }) {
  const look = Object.freeze({ url: (file) => mediaUrl(paths.data, file), exists: (file) => Boolean(file) && fs.existsSync(file) });
  router.get('/api/files', (req, res, p, url) => {
    const q = (name) => (url.searchParams.get(name) ?? '').slice(0, 200);
    ok(res, listFiles(db, { kind: q('kind'), q: q('q'), after: q('after') }, look));
  });
}
