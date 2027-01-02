// Only built-in examples, in one throw-away SQLite database. No laptop API registry.
import { openDatabase } from '../db/database.js';
import { getSettings } from '../core/settings.js';
import { conflict, invalid } from '../core/errors.js';
import { packageFromIdea } from '../scripting/template.js';
import { createContentItem, addVersion, currentVersion, listContent } from '../content/store.js';
import { chooseHook } from '../content/hook-choice.js';
import { createRouter, ok, readJson } from '../web/http.js';
import { registerLooks } from '../web/api-looks.js';
import { previewQueue } from './preview-queue.js';
import { getEditorDraft } from '../content/edit-drafts.js';
import { bundledSamples, sampleFingerprint } from './preview-spec.js';

// Declared separately from registration so adding a laptop route never publishes it.
const allowed = new Set([
  'GET /api/content',
  'GET /api/content/:id/looks',
  'PUT /api/content/:id/looks/:lineId',
  'POST /api/content/:id/looks/plan',
  'POST /api/content/:id/hooks/choose',
]);

export function sampleWorkspace(workerHash, now = Date.now) {
  const db = openDatabase(':memory:');
  const settings = getSettings(db);
  const samples = new Map();
  const ideas = bundledSamples();
  for (const idea of ideas) {
    const pkg = packageFromIdea(idea, settings);
    const item = createContentItem(db, {
      title: idea.title, series: idea.series, pillar: idea.pillar, language: pkg.language, sample: true,
    });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    samples.set(item.id, samples.size);
  }
  const router = createRouter();
  const previews = workerHash && previewQueue(workerHash, now, (id) => {
    const v = currentVersion(db, id);
    const draft = getEditorDraft(db,id);
    const pkg = draft.project.package;
    const { captions, mix, sfx } = pkg.editSettings ?? {};
    const sample = samples.get(id);
    return { sample, fingerprint:sampleFingerprint(ideas[sample]), hook:v.package.recommendedHook, version:v.id+'.'+draft.rev,
      stale:draft.stale, style:pkg.cardStyle, captions, mix, sfx };
  });
  router.get('/api/content', (req, res) => ok(res, workerHash ? listContent(db) : listContent(db).map(({ id, title, sample }) => ({ id, title, sample }))));
  registerLooks(router, { db, getSettings: () => settings });
  // Same opening and caption change as Studio. Do not use chooseHookVersion here:
  // that laptop operation can also start a render.
  router.post('/api/content/:id/hooks/choose', async (req, res, { id }) => {
    const body = await readJson(req, 4096);
    const version = currentVersion(db, id);
    if (!Number.isInteger(body?.index) || !version.package.hooks[body.index]) throw invalid('Choose a listed opening.');
    if (version.id !== body.versionId || body.text !== version.package.hooks[body.index].text) {
      throw conflict('This script changed. Reload before choosing an opening.');
    }
    if (version.version_no >= 50) throw conflict('This sample has reached the trial limit. Try another sample.');
    const change = chooseHook(version.package, body.index, { chosenBy: 'owner', contentRevision: version.version_no });
    const saved = change ? addVersion(db, id, change.pkg, { createdBy: 'edit', actor: 'user' }) : version;
    ok(res, { versionId: saved.id });
  });
  return {
    db, samples, previews,
    match(method, pathname) {
      const route = router.match(method, pathname);
      if (!route || !allowed.has(method + ' ' + route.pattern)) return null;
      return route.params.id && !samples.has(route.params.id) ? null : route;
    },
    close: () => db.close(),
  };
}
