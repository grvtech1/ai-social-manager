// App v5 P1A: Home's startVideo keeps a topic id only while a retry can still use it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startVideo } from '../public/v5/features/home/home.api.js';

const failing = (status) => Object.assign(new Error(`failed ${status}`), { status });

function fakeApi({ produce }) {
  const calls = [];
  const api = async (method, url) => {
    calls.push(`${method} ${url}`);
    if (url === '/api/topics') return { id: `top_${calls.length}` };
    return produce();
  };
  return { api, calls };
}

test('a failed start (server error) keeps the topic so a retry starts the same one', async () => {
  const made = new Map();
  const { api, calls } = fakeApi({ produce: () => { throw failing(500); } });
  await assert.rejects(() => startVideo(api, 'My topic', made));
  assert.equal(made.get('My topic'), 'top_1');
  const second = fakeApi({ produce: () => ({ item: { id: 'cnt_1' }, jobId: 'job_1' }) });
  const done = await startVideo(second.api, 'My topic', made);
  assert.deepEqual(second.calls, ['POST /api/topics/top_1/produce']);
  assert.equal(done.item.id, 'cnt_1');
  assert.equal(made.has('My topic'), false);
  assert.equal(calls.length, 2);
});

test('a 404 or 400 on produce (topic dismissed or expired) forgets the topic so a retry makes a fresh one', async () => {
  for (const status of [404, 400]) {
    const made = new Map();
    const { api } = fakeApi({ produce: () => { throw failing(status); } });
    await assert.rejects(() => startVideo(api, 'Old topic', made));
    assert.equal(made.has('Old topic'), false, `status ${status}`);
  }
});
