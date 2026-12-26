// App v5 Ideas: one request per press, the right address and body, and no second video after a second press or a lost answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../public/v5/features/ideas/ideas.api.js';

/** A fake `api` that records its calls; `answer(method, path)` may return a promise. */
function fake(answer = () => ({})) {
  const calls = [];
  const api = async (method, path, body) => { calls.push(body === undefined ? [method, path] : [method, path, body]); return answer(method, path, body); };
  api.calls = calls;
  return api;
}

test('two presses on Make send one request and give one video', async () => {
  let release;
  const api = fake(() => new Promise((resolve) => { release = resolve; }));
  const make = A.createMaker(api);
  const first = make('top 1');
  const second = make('top 1');
  release({ item: { id: 'v1' }, jobId: 'j1' });
  assert.deepEqual(await first, { videoId: 'v1', existing: false });
  assert.equal(await second, await first);
  assert.deepEqual(api.calls, [['POST', '/api/topics/top%201/produce']]);
});

test('after a lost answer the next press asks again and takes the video the server already made', async () => {
  let lost = true;
  const api = fake(() => { if (lost) { lost = false; throw Object.assign(new Error('gone'), { code: 'offline', status: 0 }); } return { item: { id: 'v1' }, existing: true }; });
  const make = A.createMaker(api);
  await assert.rejects(make('t1'), /gone/);
  assert.deepEqual(await make('t1'), { videoId: 'v1', existing: true });
  assert.equal(api.calls.length, 2);
});

test('each write names its own address and sends only what he chose', async () => {
  const api = fake();
  await A.dropTopic(api, 't1', 'Just PR');
  await A.dropTopic(api, 't2', null);
  await A.flagSource(api, 'ev 1', 'disputed', 'wrong date');
  await A.setSource(api, 's1', false);
  await A.deleteSource(api, 's1');
  await A.makePicturePost(api, 't1');
  await A.addIdea(api, { title: 'x' });
  assert.deepEqual(api.calls, [
    ['POST', '/api/topics/t1/dismiss', { reason: 'Just PR' }],
    ['POST', '/api/topics/t2/dismiss', {}],
    ['POST', '/api/evidence/ev%201/status', { status: 'disputed', note: 'wrong date' }],
    ['PUT', '/api/sources/s1', { enabled: false }],
    ['DELETE', '/api/sources/s1'],
    ['POST', '/api/image-posts', { kind: 'news', topicId: 't1' }],
    ['POST', '/api/ideas', { idea: { title: 'x' } }],
  ]);
});

test('reading only reads', async () => {
  const api = fake(() => []);
  for (const read of [A.loadTopics, A.loadRuns, A.loadDrafts, A.loadTrending, A.loadChannels, A.loadSources, A.loadStrong]) await read(api);
  await A.loadFactPack(api, 't1');
  await A.loadJob(api, 'j1');
  assert.deepEqual([...new Set(api.calls.map(([m]) => m))], ['GET']);
  assert.equal(api.calls[0][1], '/api/topics?status=candidate&all=1');
});
