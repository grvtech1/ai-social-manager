// PUT /api/content/:id/package with an optional expectedVersionId: a caption saved from a copy that is no longer the current version
// is refused (409, simple English) instead of overwriting the newer words. Without the field (the v2 callers) it saves as before.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';

async function serve(t, db, settings) {
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: {} });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const match = router.match(req.method, url.pathname);
      if (match) return await match.handler(req, res, match.params, url);
      return send(res, 404, 'not found');
    } catch (err) { fail(res, err); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, body) => fetch(`${base}${path}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function seed(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const item = createContentItem(db, { title: 'Expected version test', series: 'ai-in-30', pillar: 'tutorial' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v1 = addVersion(db, item.id, pkg, { createdBy: 'test' });
  const withCaption = (text) => ({ ...pkg, platforms: { ...pkg.platforms, instagram: { ...pkg.platforms.instagram, caption: text } } });
  return { db, settings, item, v1, withCaption };
}

const versionCount = (db, id) => db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', id).n;

test('expectedVersionId = the current version: the new package is saved', async (t) => {
  const { db, settings, item, v1, withCaption } = seed('pkg-expected-current');
  const put = await serve(t, db, settings);
  const r = await put(`/api/content/${item.id}/package`, { package: withCaption('Naya caption'), note: 'Caption edited on the Post screen', expectedVersionId: v1.id });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j.error));
  assert.equal(versionCount(db, item.id), 2);
});

test('expectedVersionId of an older version: 409 in simple English, nothing saved', async (t) => {
  const { db, settings, item, v1, withCaption } = seed('pkg-expected-stale');
  addVersion(db, item.id, withCaption('Changed elsewhere'), { createdBy: 'user' }); // someone saved meanwhile
  const put = await serve(t, db, settings);
  const r = await put(`/api/content/${item.id}/package`, { package: withCaption('From the old copy'), expectedVersionId: v1.id });
  const j = await r.json();
  assert.equal(r.status, 409);
  assert.equal(j.ok, false);
  assert.equal(j.error.code, 'version_stale', 'its own code: the screen tells it apart from the other 409s');
  assert.equal(j.error.message, 'This video changed since you opened it. Reload to see the latest version.');
  assert.equal(versionCount(db, item.id), 2, 'the old copy did not overwrite the newer words');
});

test('a 409 for another reason (a post is uploading) keeps code "conflict" and its own message, even with the current version', async (t) => {
  const { db, settings, item, v1, withCaption } = seed('pkg-expected-inflight');
  db.run("INSERT INTO posts (id, content_id, version_id, approval_id, platform, state, mode, created_at, updated_at) VALUES ('pst_1', ?, ?, 'apr_x', 'youtube', 'uploading', 'publish', datetime('now'), datetime('now'))", item.id, v1.id);
  const put = await serve(t, db, settings);
  const r = await put(`/api/content/${item.id}/package`, { package: withCaption('Naya'), expectedVersionId: v1.id });
  const j = await r.json();
  assert.equal(r.status, 409);
  assert.equal(j.error.code, 'conflict');
  assert.match(j.error.message, /^Cannot edit while a youtube post is uploading/);
});

test('no expectedVersionId (the v2 callers): saves as before, even over a newer version', async (t) => {
  const { db, settings, item, withCaption } = seed('pkg-expected-none');
  addVersion(db, item.id, withCaption('Changed elsewhere'), { createdBy: 'user' });
  const put = await serve(t, db, settings);
  const r = await put(`/api/content/${item.id}/package`, { package: withCaption('Studio edit'), note: 'tweak' });
  assert.equal(r.status, 200);
  assert.equal(versionCount(db, item.id), 3);
});
