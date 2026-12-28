// App v5 P1B (PR B4): the Script screen's calls: GET looks, PUT look, POST plan, POST undo, POST hooks/choose, POST regenerate.
// A fake api(method, path, body) records the calls; bodies are exactly the strict ones the server accepts (P1B-PLAN section 4, B3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadScript, scriptApi, plainError } from '../public/v5/features/script/script.api.js';

const fake = (answers = {}) => {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push(body === undefined ? [method, path] : [method, path, body]);
    const a = answers[`${method} ${path}`];
    if (a instanceof Error) throw a;
    return a;
  };
  return { api, calls };
};

test('loadScript reads the looks answer and, softly, the video page (for its approval); the looks must load', async () => {
  const { api, calls } = fake({
    'GET /api/content/cnt_1/looks?hooks=answers': { script: { state: 'ready' } },
    'GET /api/content/cnt_1': { item: { id: 'cnt_1', approved_version_id: 'ver_1', state: 'scheduled' } },
  });
  const got = await loadScript(api, 'cnt_1');
  assert.deepEqual(got.looks, { script: { state: 'ready' } });
  assert.deepEqual({ approved: got.approved, scheduled: got.scheduled }, { approved: true, scheduled: true });
  assert.deepEqual(calls.map((c) => c.join(' ')).sort(), ['GET /api/content/cnt_1', 'GET /api/content/cnt_1/looks?hooks=answers']);
  const bad = fake({ 'GET /api/content/c/looks?hooks=answers': new Error('Item not found'), 'GET /api/content/c': { item: {} } });
  await assert.rejects(loadScript(bad.api, 'c'), /Item not found/);
});

test('loadScript: an item with no approval is not approved; an unreadable video page counts as approved AND scheduled (the strongest warning, never lose an OK or a post silently)', async () => {
  const plain = fake({ 'GET /api/content/c/looks?hooks=answers': { script: {} }, 'GET /api/content/c': { item: { id: 'c', approved_version_id: null, state: 'draft' } } });
  const a = await loadScript(plain.api, 'c');
  assert.deepEqual({ approved: a.approved, scheduled: a.scheduled }, { approved: false, scheduled: false });
  const down = fake({ 'GET /api/content/c/looks?hooks=answers': { script: {} }, 'GET /api/content/c': new Error('down') });
  const b = await loadScript(down.api, 'c');
  assert.deepEqual({ approved: b.approved, scheduled: b.scheduled }, { approved: true, scheduled: true });
  const odd = fake({ 'GET /api/content/c/looks?hooks=answers': { script: {} }, 'GET /api/content/c': {} });
  const c = await loadScript(odd.api, 'c');
  assert.deepEqual({ approved: c.approved, scheduled: c.scheduled }, { approved: true, scheduled: true }, 'an answer without an item is also unknown');
});

test('the actions call the planned endpoints with strict bodies; ids are encoded', async () => {
  const { api, calls } = fake({});
  const a = scriptApi(api);
  await a.setLook('cnt_1', 's3', 'screen', 2);
  await a.plan('cnt_1');
  await a.undo('cnt_1', 'pck_abc1234567');
  await a.undo('cnt_1', 'pck_abc1234567', 'ver_9');
  await a.chooseHook('cnt_1', { index: 1, versionId: 'ver_9', text: 'Free mein?' });
  await a.regenerate('cnt_1', 'Use simpler words.');
  await a.looks('cnt_1');
  await a.setLook('a/b', 'x y', 'face', 0);
  assert.deepEqual(calls, [
    ['PUT', '/api/content/cnt_1/looks/s3', { look: 'screen', rev: 2 }],
    ['POST', '/api/content/cnt_1/looks/plan', {}],
    ['POST', '/api/ai-picks/pck_abc1234567/undo?content=cnt_1', {}],
    ['POST', '/api/ai-picks/pck_abc1234567/undo?content=cnt_1', { versionId: 'ver_9' }],
    ['POST', '/api/content/cnt_1/hooks/choose', { index: 1, versionId: 'ver_9', text: 'Free mein?' }],
    ['POST', '/api/content/cnt_1/regenerate', { stage: 'script', instructions: 'Use simpler words.' }],
    ['GET', '/api/content/cnt_1/looks?hooks=answers'],
    ['PUT', '/api/content/a%2Fb/looks/x%20y', { look: 'face', rev: 0 }],
  ]);
});

test('regenerate sends no instructions key when there are none (Write the script, Try again)', async () => {
  const { api, calls } = fake({});
  const a = scriptApi(api);
  await a.regenerate('cnt_1');
  await a.regenerate('cnt_1', '   ');
  await a.regenerate('cnt_1', null);
  assert.deepEqual(calls.map((c) => c[2]), [{ stage: 'script' }, { stage: 'script' }, { stage: 'script' }]);
});

test('the instructions are trimmed and cut at 600 letters, the limit the server keeps', async () => {
  const { api, calls } = fake({});
  await scriptApi(api).regenerate('c', `  ${'a'.repeat(700)}  `);
  assert.equal(calls[0][2].instructions.length, 600);
});

test('the answers come back as the server gave them', async () => {
  const { api } = fake({ 'POST /api/content/c/looks/plan': { planned: 7, pickId: 'pck_x' }, 'PUT /api/content/c/looks/s1': { line: { lineId: 's1', rev: 3 } } });
  const a = scriptApi(api);
  assert.deepEqual(await a.plan('c'), { planned: 7, pickId: 'pck_x' });
  assert.deepEqual(await a.setLook('c', 's1', 'face', 2), { line: { lineId: 's1', rev: 3 } });
});

test('errors keep the server\'s plain message and its hint; nothing else (no stack, no code) is shown', () => {
  assert.equal(plainError({ message: 'This line\'s look changed in another window. Reload.', hint: 'Press Reload.', code: 'conflict', stack: 'at x' }), 'This line\'s look changed in another window. Reload. Press Reload.');
  assert.equal(plainError({ message: 'That cover is gone' }), 'That cover is gone');
  assert.equal(plainError(new Error('Nope')), 'Nope');
  assert.equal(plainError(null), 'Something went wrong. Try again.');
  assert.equal(plainError({ message: '   ' }), 'Something went wrong. Try again.');
});

test('lineEdit sends the words, the version the screen showed and both confirms to the line of the video; ids are encoded', async () => {
  const { api, calls } = fake({});
  await scriptApi(api).lineEdit('cnt_1', 's3', { words: 'New words here.', versionId: 'ver_9', confirm: true, confirmPosts: true });
  await scriptApi(api).lineEdit('a/b', 'x y', { words: 'More words.', versionId: 'ver_9', confirm: false, confirmPosts: false });
  assert.deepEqual(calls, [
    ['PUT', '/api/content/cnt_1/lines/s3', { words: 'New words here.', versionId: 'ver_9', confirm: true, confirmPosts: true }],
    ['PUT', '/api/content/a%2Fb/lines/x%20y', { words: 'More words.', versionId: 'ver_9', confirm: false, confirmPosts: false }],
  ]);
});

test('loadScript: scheduled is true only when a post will really be cancelled (an OK, and a pending, scheduled or missed post); unknown posts follow the video state', async () => {
  const read = async (item, posts) => (await loadScript(fake({ 'GET /api/content/c/looks?hooks=answers': { script: {} }, 'GET /api/content/c': { item, ...(posts === undefined ? {} : { posts }) } }).api, 'c')).scheduled;
  const ok = { id: 'c', approved_version_id: 'ver_1', state: 'approved' };
  for (const state of ['pending', 'scheduled', 'missed']) assert.equal(await read(ok, [{ state: 'published' }, { state }]), true, state);
  assert.equal(await read(ok, [{ state: 'published' }, { state: 'failed' }, { state: 'cancelled' }]), false);
  assert.equal(await read(ok, []), false);
  assert.equal(await read({ ...ok, approved_version_id: null }, [{ state: 'pending' }]), false, 'no OK: a new version cancels no post');
  assert.equal(await read({ ...ok, state: 'scheduled' }, [{ state: 'published' }]), false, 'the video says scheduled but no post would stop');
  assert.equal(await read({ ...ok, state: 'scheduled' }, undefined), true, 'posts not read: the video state decides');
  assert.equal(await read(ok, undefined), false);
});
