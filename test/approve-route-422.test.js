// S0 (W3.2): the approve route answers 422 when a creator-only check is ticked without naming the render and the
// quality report he looked at; a re-render after the tick gives 409, never an approval of the new render.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createRouter, fail, send } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';

const manual = (id) => ({ id, status: 'manual', label: id, group: 'g', detail: 'look at it' });
const CHECKS = [manual('creator.visuals'), manual('creator.delivery')];
const ACK = ['creator.visuals', 'creator.delivery'];

async function setup(t) {
  const db = freshDb();
  const settings = settingsFor(db);
  const item = createContentItem(db, { title: getIdea('token-basics').title, series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('token-basics'), settings), { createdBy: 'template' });
  const first = await fakeRenderAndQc(db, item.id, version.id, { checks: CHECKS });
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
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); db.close(); }));
  const post = async (body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/content/${item.id}/approve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { db, item, version, first, post };
}

test('ticking a creator-only check without renderId and qcId answers 422 and approves nothing', async (t) => {
  const { db, item, version, post } = await setup(t);
  for (const extra of [{}, { renderId: 'x' }, { qcId: 'y' }]) {
    const r = await post({ versionId: version.id, acknowledged: ACK, ...extra });
    assert.equal(r.status, 422, JSON.stringify(r.json));
  }
  assert.equal(getItem(db, item.id).state, 'review_required');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', item.id).n, 0);
});

test('with the render and report he looked at, the approval goes through', async (t) => {
  const { db, item, version, first, post } = await setup(t);
  const qc = db.get('SELECT id FROM qc_reports WHERE render_id = ?', first.renderId);
  const r = await post({ versionId: version.id, acknowledged: ACK, renderId: first.renderId, qcId: qc.id });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', item.id).n, 1);
});

test('a re-render after ticking answers 409, not an approval of the new render', async (t) => {
  const { db, item, version, first, post } = await setup(t);
  const oldQc = db.get('SELECT id FROM qc_reports WHERE render_id = ?', first.renderId);
  await fakeRenderAndQc(db, item.id, version.id, { checks: CHECKS });
  const r = await post({ versionId: version.id, acknowledged: ACK, renderId: first.renderId, qcId: oldQc.id });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', item.id).n, 0);
});

test('a phone-safe check alone needs no ids (unchanged)', async (t) => {
  const { db, item, version, post } = await setup(t);
  db.run("UPDATE qc_reports SET checks_json = ? WHERE version_id = ?", JSON.stringify([{ id: 'disclosure.ai', status: 'manual', label: 'x', group: 'g', detail: '' }]), version.id);
  const r = await post({ versionId: version.id, acknowledged: ['disclosure.ai'] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
