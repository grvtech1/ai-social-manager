// Route-level guards for api-editor-resources.js — TDD red-then-green.
// Asserts that range-draft and range routes refuse with 409 when no full render exists,
// and that no job row is inserted on refusal.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter } from '../src/web/http.js';
import { registerEditorResources } from '../src/web/api-editor-resources.js';

function mockReq(body) {
  const r = new Readable({ read() {} });
  r.push(Buffer.from(JSON.stringify(body)));
  r.push(null);
  return r;
}

function fixture() {
  const db = freshDb('api-editor-resources');
  const settings = settingsFor(db, { production: { voice: { provider: 'sapi' } } });
  const idea = getIdea('token-basics');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'test' });
  const version = currentVersion(db, item.id);
  const router = createRouter();
  registerEditorResources(router, { db });
  return { db, item, version, router };
}

test('range-draft: refuses 409 when no full render exists', async () => {
  const { db, item, version, router } = fixture();
  const m = router.match('POST', `/api/content/${item.id}/editor/range-draft`);
  assert.ok(m, 'route must be registered');

  const req = mockReq({ versionId: version.id, sceneFrom: 0, sceneTo: 1 });
  await assert.rejects(
    () => m.handler(req, {}, m.params),
    (e) => e.status === 409 && /Render the full video first/.test(e.message),
  );
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0, 'no job inserted on refusal');
});

test('range-draft: reason text matches can-do reason', async () => {
  const { item, version, router } = fixture();
  const m = router.match('POST', `/api/content/${item.id}/editor/range-draft`);
  const req = mockReq({ versionId: version.id, sceneFrom: 0, sceneTo: 0 });
  await assert.rejects(
    () => m.handler(req, {}, m.params),
    (e) => e.status === 409 && /^Render$/.test(e.hint),
  );
});

test('range: refuses 409 when no full render exists', async () => {
  const { db, item, version, router } = fixture();
  const m = router.match('POST', `/api/content/${item.id}/editor/range`);
  assert.ok(m, 'range route must be registered');

  const req = mockReq({ versionId: version.id, from: 0, to: 5 });
  await assert.rejects(
    () => m.handler(req, {}, m.params),
    (e) => e.status === 409 && /Render the full video first/.test(e.message),
  );
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0, 'no job inserted on refusal');
});

test('range: a succeeded render with no known length refuses 409, not a 500', async () => {
  const { db, item, version, router } = fixture();
  db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, created_at) VALUES (?, ?, ?, 'succeeded', NULL, ?)",
    'rnd_nolen', item.id, version.id, new Date().toISOString());
  const m = router.match('POST', `/api/content/${item.id}/editor/range`);
  const req = mockReq({ versionId: version.id, from: 0, to: 5 });
  await assert.rejects(
    () => m.handler(req, {}, m.params),
    (e) => e.status === 409 && /no known length/.test(e.message),
  );
  assert.equal(db.get('SELECT COUNT(*) AS n FROM jobs').n, 0, 'no job inserted on refusal');
});
