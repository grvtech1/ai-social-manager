// Optional direct Veo routes. The central session/CSRF/origin guard still applies; every mutation is laptop-only.
import { AppError, invalid } from '../core/errors.js';
import { ok, readJson } from './http.js';
import { createVeoRuntime } from '../cloud/veo/runtime.js';

function laptop(req) {
  if (req.viaPhone) throw new AppError('laptop_only', 'Veo production controls are available on the laptop only', { status: 403 });
}
function keys(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.includes(key))) throw invalid('The Veo request contains unsupported fields');
  return body;
}
export function registerVeo(router, ctx) {
  const runtime = ctx.veoRuntime ?? createVeoRuntime({ db: ctx.db, getSettings: ctx.getSettings });
  router.get('/api/content/:id/veo', (req, res, { id }) => ok(res, runtime.status(id)));
  router.get('/api/content/:id/veo/capabilities', (req, res, { id }) => {
    const { capabilities, enabled, configured, reasons } = runtime.status(id);
    ok(res, { capabilities, enabled, configured, reasons });
  });
  router.get('/api/content/:id/veo/attempts', (req, res, { id }) => ok(res, runtime.status(id).attempts));
  router.post('/api/content/:id/veo/readiness', async (req, res, { id }) => {
    laptop(req);
    const b = keys(await readJson(req, 128 * 1024), ['intent', 'consent', 'sceneId', 'narrationAssetId']);
    ok(res, runtime.readiness(id, b));
  });
  router.post('/api/content/:id/veo/prepare', async (req, res, { id }) => {
    laptop(req);
    const b = keys(await readJson(req, 128 * 1024), ['intent', 'consent', 'sceneId', 'narrationAssetId']);
    ok(res, await runtime.prepare(id, b), 202);
  });
  for (const [route, action] of [['submit', 'submit'], ['poll', 'poll'], ['retry-import', 'retryImport'], ['cancel', 'cancel']]) {
    router.post(`/api/content/:id/veo/attempts/:attemptId/${route}`, async (req, res, { id, attemptId }) => {
      laptop(req);
      keys(await readJson(req, 1024), []);
      ok(res, await runtime[action](id, attemptId), route === 'cancel' ? 200 : 202);
    });
  }
  router.post('/api/content/:id/veo/assemble', async (req, res, { id }) => {
    laptop(req);
    const b = keys(await readJson(req, 1_000_000), ['versionId', 'plan', 'captions', 'music', 'narrationGain']);
    ok(res, runtime.queueAssembly(id, b), 202);
  });
  return runtime;
}
