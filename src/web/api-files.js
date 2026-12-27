// "Your files" (UI3): the list, what can replace a missing file, and putting a free clip into the files. Adding and
// deleting use the asset routes of api-content.js. The laptop and the phone may read; the stock download is laptop only
// (web/phone.js).
import fs from 'node:fs';
import { paths } from '../config.js';
import { listFiles } from '../content/files-list.js';
import { replaceChoices } from '../content/files-replace.js';
import { notFound } from '../core/errors.js';
import { downloadStock } from '../media/stock.js';
import { mediaUrl, ok, readJson } from './http.js';

export function registerFiles(router, { db, getSettings, secrets, fetchImpl }) {
  const look = Object.freeze({ url: (file) => mediaUrl(paths.data, file), exists: (file) => Boolean(file) && fs.existsSync(file) });
  const query = (url, name) => (url.searchParams.get(name) ?? '').slice(0, 200);

  router.get('/api/files', (req, res, p, url) => {
    ok(res, listFiles(db, { kind: query(url, 'kind'), q: query(url, 'q'), after: query(url, 'after') }, look));
  });

  router.get('/api/files/replace', (req, res, p, url) => {
    ok(res, replaceChoices(db, { assetId: query(url, 'asset'), contentId: query(url, 'video') }, look));
  });

  // A free clip, kept as a file. Unlike POST /api/content/:id/clips/stock it is put on no line, so no video changes.
  // `contentId` only says whose file it is (a missing clip of a video can only be replaced by a file of that video).
  router.post('/api/files/stock', async (req, res) => {
    const body = await readJson(req, 4096);
    const contentId = body?.contentId ? String(body.contentId) : null;
    if (contentId && !db.get('SELECT id FROM content_items WHERE id = ?', contentId)) throw notFound('Video');
    const asset = await downloadStock({ db, settings: getSettings(), apiKey: await secrets.get('pexels_api_key'), videoId: String(body?.videoId ?? ''), contentId, fetchImpl });
    ok(res, { id: asset.id, name: asset.original_name, credit: asset.attribution, license: asset.license, forVideo: contentId ? asset.content_id === contentId : true }, 201);
  });
}
