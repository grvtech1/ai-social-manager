import { ok, readJson } from './http.js';
import { AppError, invalid } from '../core/errors.js';
import { applyEditorFormat, editorDeliveryStatus, editorFormats, queueEditorDelivery } from '../content/editor-delivery.js';

function bodyKeys(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !allowed.includes(k))) throw invalid('This request has unsupported fields');
  return body;
}
function laptop(req) { if (req.viaPhone) throw new AppError('laptop_only', 'Create delivery exports and apply production formats on the laptop', { status: 403 }); }
export function registerEditorDelivery(router, { db, getSettings }) {
  router.get('/api/content/:id/editor/formats', (req, res, { id }) => ok(res, editorFormats(db, id, getSettings())));
  router.post('/api/content/:id/editor/formats/apply', async (req, res, { id }) => {
    laptop(req);
    const body = bodyKeys(await readJson(req, 8192), ['rev', 'formatId', 'selectedChangeIds']);
    ok(res, applyEditorFormat(db, id, getSettings(), body));
  });
  router.get('/api/content/:id/editor/delivery', (req, res, { id }) => ok(res, editorDeliveryStatus(db, id)));
  router.post('/api/content/:id/editor/delivery', async (req, res, { id }) => {
    laptop(req);
    const body = bodyKeys(await readJson(req, 4096), ['versionId', 'renderId', 'aspectRatio']);
    ok(res, queueEditorDelivery(db, id, body), 202);
  });
}
