// UI3 step 6: the two ways a take is saved. A camera take goes through the Edit screen's own upload (take_video); a voice-only take goes
// the way the older recorder sends a narration (audio_narration, owned, with his tick as voice_consent), so the server treats it as a narration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordApi } from '../public/v5/features/record/record.api.js';

const fakeApi = () => { const calls = []; const api = async (method, path, body, opts) => { calls.push({ method, path, body, opts }); return { id: 'ast_1', applied: null }; }; return { api, calls }; };
const file = { name: 'script-take-1.webm', type: 'audio/webm' };

test('a voice take is uploaded as audio_narration, owned, with the content id and his tick', async () => {
  const { api, calls } = fakeApi();
  await recordApi(api).uploadNarration('cnt_1', file, { consent: true });
  const q = new URL(calls[0].path, 'http://x').searchParams;
  assert.equal(calls[0].method, 'POST');
  assert.equal(new URL(calls[0].path, 'http://x').pathname, '/api/assets');
  assert.deepEqual(Object.fromEntries(q), { kind: 'audio_narration', usage_rights: 'owned', voice_consent: '1', filename: 'script-take-1.webm', content_id: 'cnt_1' });
  assert.equal(calls[0].body, file);
  assert.equal(calls[0].opts.raw, true);
  assert.equal(calls[0].opts.headers['Content-Type'], 'audio/webm');
});

test('without his tick no consent is sent (the server then refuses the file)', async () => {
  const { api, calls } = fakeApi();
  await recordApi(api).uploadNarration('c', file, {});
  assert.equal(new URL(calls[0].path, 'http://x').searchParams.has('voice_consent'), false);
});

test('a camera take uses the Edit upload as it is: take_video', async () => {
  const { api, calls } = fakeApi();
  await recordApi(api).upload('cnt_1', { name: 't.webm', type: 'video/webm' }, { consent: true });
  const q = new URL(calls[0].path, 'http://x').searchParams;
  assert.equal(q.get('kind'), 'take_video');
  assert.equal(q.get('voice_consent'), '1');
});

test('the script version he read is sent with a voice take; without one nothing is sent', async () => {
  const { api, calls } = fakeApi();
  await recordApi(api).uploadNarration('c', file, { consent: true, readVersion: 'ver_9' });
  await recordApi(api).uploadNarration('c', file, { consent: true });
  assert.equal(new URL(calls[0].path, 'http://x').searchParams.get('read_version'), 'ver_9');
  assert.equal(new URL(calls[1].path, 'http://x').searchParams.has('read_version'), false);
});

test('the truth about what leaves the laptop is one read-only GET, and a failure is null (never a guess)', async () => {
  const { api, calls } = fakeApi();
  assert.deepEqual(await recordApi(api).truth('cnt 1'), { id: 'ast_1', applied: null });
  assert.deepEqual([calls[0].method, calls[0].path], ['GET', '/api/content/cnt%201/record-truth']);
  const broken = async () => { throw new Error('offline'); };
  assert.equal(await recordApi(broken).truth('c'), null);
});

test('the key of what the page told him is sent with either kind of take; without one nothing is sent', async () => {
  const { api, calls } = fakeApi();
  const r = recordApi(api);
  await r.uploadNarration('c', file, { consent: true, truthKey: 'pc|false|true' });
  await r.upload('c', file, { consent: true, truthKey: 'kaggle|false' });
  await r.upload('c', file, { consent: true });
  const key = (i) => new URL(calls[i].path, 'http://x').searchParams.get('truth_key');
  assert.deepEqual([key(0), key(1), key(2)], ['pc|false|true', 'kaggle|false', null]);
  assert.equal(new URL(calls[1].path, 'http://x').searchParams.get('kind'), 'take_video');
});
