import { AppError, invalid } from '../core/errors.js';
import { ok, readJson } from './http.js';
import { getShotProject, startShotProject, commandShotProject, assembleShotProject } from '../content/shot-project.js';

function laptop(req) {
  if (req.viaPhone) throw new AppError('laptop_only', 'Shot planning and assembly controls are available on the laptop only', { status: 403 });
}
function bodyShape(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !allowed.includes(key))) throw invalid('The shot request contains unsupported fields');
  return value;
}
export function registerShotProject(router, ctx) {
  const { db, veoRuntime } = ctx;
  router.get('/api/content/:id/shots', (req, res, { id }) => ok(res, getShotProject(db, id)));
  router.post('/api/content/:id/shots/start', async (req, res, { id }) => {
    laptop(req);
    const body = bodyShape(await readJson(req, 4096), ['versionId', 'narrationAssetId', 'rev']);
    ok(res, await startShotProject(db, id, body));
  });
  router.post('/api/content/:id/shots/command', async (req, res, { id }) => {
    laptop(req);
    const body = bodyShape(await readJson(req, 8192), ['rev', 'command']);
    ok(res, await commandShotProject(db, id, body));
  });
  router.post('/api/content/:id/shots/assemble', async (req, res, { id }) => {
    laptop(req);
    const body = bodyShape(await readJson(req, 1024), ['rev']);
    ok(res, assembleShotProject(db, veoRuntime, id, body), 202);
  });
}
