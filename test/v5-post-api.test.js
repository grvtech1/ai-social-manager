// App v5 P1A (PR 2): the Post screen's calls to the existing API (no new endpoint). A fake api(method, path, body) records the calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPost, loadCovers, loadCoverPicks, loadCanWrite, postApi } from '../public/v5/features/post/post.api.js';

const fake = (answers) => {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    const a = answers[`${method} ${path}`];
    if (a instanceof Error) throw a;
    return a;
  };
  return { api, calls };
};

test('loadPost reads the video, accounts, settings and posts; accounts and posts may fail (shown as unknown / no spacing)', async () => {
  const { api, calls } = fake({
    'GET /api/content/cnt_1': { item: { id: 'cnt_1' } },
    'GET /api/accounts': new Error('down'),
    'GET /api/settings': { settings: { publishing: { timezone: 'Asia/Kolkata' } } },
    'GET /api/posts': new Error('down'),
  });
  const got = await loadPost(api, 'cnt_1');
  assert.deepEqual(got, { detail: { item: { id: 'cnt_1' } }, accounts: null, settings: { publishing: { timezone: 'Asia/Kolkata' } }, posts: [] });
  assert.deepEqual(calls.map((c) => c[1]).sort(), ['/api/accounts', '/api/content/cnt_1', '/api/posts', '/api/settings']);
});

test('loadPost fails when the video itself cannot be read', async () => {
  const { api } = fake({ 'GET /api/content/x': Object.assign(new Error('Not found'), { status: 404 }), 'GET /api/settings': { settings: {} } });
  await assert.rejects(loadPost(api, 'x'), /Not found/);
});

test('loadCovers: null without a render; the answer otherwise', async () => {
  const { api, calls } = fake({ 'GET /api/renders/rnd_1/covers': { renderId: 'rnd_1', runs: [] } });
  assert.equal(await loadCovers(api, null), null);
  assert.deepEqual(await loadCovers(api, 'rnd_1'), { renderId: 'rnd_1', runs: [] });
  assert.equal(calls.length, 1);
});

test('loadCoverPicks: the open cover picks of the video; any failure is an empty list (Undo then clears the cover as before)', async () => {
  const { api, calls } = fake({ 'GET /api/content/cnt_1/ai-picks?kind=cover&open=true': { picks: [{ id: 'pck_a' }] }, 'GET /api/content/bad/ai-picks?kind=cover&open=true': new Error('down') });
  assert.deepEqual(await loadCoverPicks(api, 'cnt_1'), [{ id: 'pck_a' }]);
  assert.deepEqual(await loadCoverPicks(api, 'bad'), []);
  assert.deepEqual(await loadCoverPicks(api, null), []);
  assert.equal(calls.length, 2);
});

test('loadCanWrite: the looks answer says laptop (true) or phone (false); anything unreadable counts as the phone', async () => {
  const { api, calls } = fake({ 'GET /api/content/a/looks': { canWrite: true }, 'GET /api/content/b/looks': { canWrite: false }, 'GET /api/content/c/looks': new Error('down'), 'GET /api/content/d/looks': { canWrite: 'yes' } });
  assert.equal(await loadCanWrite(api, 'a'), true);
  assert.equal(await loadCanWrite(api, 'b'), false);
  assert.equal(await loadCanWrite(api, 'c'), false);
  assert.equal(await loadCanWrite(api, 'd'), false, 'only an exact true');
  assert.equal(calls.length, 4);
});

test('undoPick: POST /api/ai-picks/:id/undo?content=<video id> with an empty body', async () => {
  const { api, calls } = fake({});
  await postApi(api).undoPick('cnt_1', 'pck_cover00001');
  assert.deepEqual(calls, [['POST', '/api/ai-picks/pck_cover00001/undo?content=cnt_1', {}]]);
});

test('the actions call the existing endpoints with the right bodies', async () => {
  const { api, calls } = fake({});
  const a = postApi(api);
  await a.publish('cnt_1', { platforms: ['youtube'] });
  await a.savePackage('cnt_1', { topic: {} }, 'ver_2');
  await a.savePackage('cnt_1', { topic: {} });
  await a.chooseCover('rnd_1', { run: 'R', id: '1A' });
  await a.clearCover('rnd_1');
  await a.makeFbVersion('cnt_1');
  assert.deepEqual(calls, [
    ['POST', '/api/content/cnt_1/publish', { platforms: ['youtube'] }],
    ['PUT', '/api/content/cnt_1/package', { package: { topic: {} }, note: 'Caption edited on the Post screen', expectedVersionId: 'ver_2' }],
    ['PUT', '/api/content/cnt_1/package', { package: { topic: {} }, note: 'Caption edited on the Post screen' }],
    ['PUT', '/api/renders/rnd_1/cover', { run: 'R', id: '1A' }],
    ['DELETE', '/api/renders/rnd_1/cover', undefined],
    ['POST', '/api/content/cnt_1/fb-version', {}],
  ]);
});
