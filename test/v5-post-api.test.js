// App v5 P1A (PR 2): the Post screen's calls to the existing API (no new endpoint). A fake api(method, path, body) records the calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPost, loadCovers, loadCoverPicks, postApi } from '../public/v5/features/post/post.api.js';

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
    'GET /api/settings': { settings: { publishing: { timezone: 'Asia/Kolkata' } }, ops: { emergencyStop: true } },
    'GET /api/posts': new Error('down'),
  });
  const got = await loadPost(api, 'cnt_1');
  assert.deepEqual(got, { detail: { item: { id: 'cnt_1' } }, accounts: null, settings: { publishing: { timezone: 'Asia/Kolkata' } }, ops: { emergencyStop: true }, posts: [] });
  assert.deepEqual(calls.map((c) => c[1]).sort(), ['/api/accounts', '/api/content/cnt_1', '/api/posts?covers=0', '/api/settings']);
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

test('loadCoverPicks: { picks, canWrite } from the one ai-picks answer; a failure is no picks and an unknown flag (null), never a guess', async () => {
  const key = (id) => `GET /api/content/${id}/ai-picks?kind=cover&open=true`;
  const { api, calls } = fake({
    [key('cnt_1')]: { picks: [{ id: 'pck_a' }], canWrite: true },
    [key('phone')]: { picks: [{ id: 'pck_b' }], canWrite: false },
    [key('old')]: { picks: [] },
    [key('odd')]: { picks: 'x', canWrite: 'yes' },
    [key('bad')]: new Error('down'),
  });
  assert.deepEqual(await loadCoverPicks(api, 'cnt_1'), { picks: [{ id: 'pck_a' }], canWrite: true });
  assert.deepEqual(await loadCoverPicks(api, 'phone'), { picks: [{ id: 'pck_b' }], canWrite: false });
  assert.deepEqual(await loadCoverPicks(api, 'old'), { picks: [], canWrite: null }, 'an answer without the flag');
  assert.deepEqual(await loadCoverPicks(api, 'odd'), { picks: [], canWrite: null }, 'only a real true or false counts');
  assert.deepEqual(await loadCoverPicks(api, 'bad'), { picks: [], canWrite: null });
  assert.deepEqual(await loadCoverPicks(api, null), { picks: [], canWrite: null });
  assert.equal(calls.length, 5, 'one request per video, and no request for the looks');
  assert.ok(calls.every((c) => c[1].includes('/ai-picks?')));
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
