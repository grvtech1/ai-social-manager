// UI3 step 11 (B1): the picture plan screen's calls on a fake `api` (method, path, body): the right paths and bodies, ids
// encoded, approve always names the version the screen showed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planApi } from '../public/v5/features/plan/plan.api.js';

function fakeApi(answers = {}) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const a = answers[`${method} ${path}`];
    if (a instanceof Error) throw a;
    return a === undefined ? {} : structuredClone(a);
  };
  return { api, calls };
}

test('read: the storyboard answer of this video (the id is encoded)', async () => {
  const { api, calls } = fakeApi({ 'GET /api/content/con_1/storyboard': { versionId: 'ver_1' } });
  assert.deepEqual(await planApi(api).read('con_1'), { versionId: 'ver_1' });
  await planApi(api).read('a b/c');
  assert.deepEqual(calls.map((c) => [c.method, c.path, c.body]), [['GET', '/api/content/con_1/storyboard', undefined], ['GET', '/api/content/a%20b%2Fc/storyboard', undefined]]);
});

test('make: one POST with an empty body', async () => {
  const { api, calls } = fakeApi({ 'POST /api/content/con_1/storyboard': { id: 'job_1', status: 'queued' } });
  assert.equal((await planApi(api).make('con_1')).id, 'job_1');
  assert.deepEqual(calls, [{ method: 'POST', path: '/api/content/con_1/storyboard', body: {} }]);
});

test('approve: sends the version the screen showed; without one it does not call at all', async () => {
  const { api, calls } = fakeApi({ 'POST /api/content/con_1/storyboard/approve': { versionNo: 4 } });
  assert.deepEqual(await planApi(api).approve('con_1', 'ver_9'), { versionNo: 4 });
  assert.deepEqual(calls, [{ method: 'POST', path: '/api/content/con_1/storyboard/approve', body: { versionId: 'ver_9' } }]);
  for (const bad of [undefined, null, '', 12]) await assert.rejects(planApi(api).approve('con_1', bad), TypeError);
  assert.equal(calls.length, 1, 'a missing version never reaches the server');
});

test('a refused call throws what the server said (an older version: 409)', async () => {
  const stale = Object.assign(new Error('This page shows an older version of the script. Reload.'), { status: 409 });
  const { api } = fakeApi({ 'POST /api/content/con_1/storyboard/approve': stale });
  await assert.rejects(planApi(api).approve('con_1', 'ver_1'), (e) => e === stale);
});

test('the answer of the calls is frozen: a screen cannot add a call', () => {
  assert.ok(Object.isFrozen(planApi(async () => ({}))));
  assert.deepEqual(Object.keys(planApi(async () => ({}))).sort(), ['approve', 'card', 'clip', 'looked', 'make', 'makeQuick', 'move', 'page', 'place', 'quick', 'read', 'say', 'split', 'takeOut', 'twice', 'video']);
});
