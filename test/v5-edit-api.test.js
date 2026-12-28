// App v5 P1C (PR C4): the Edit screen's calls to the existing API (src/web/api-editor.js, api-editor-ai-pass.js,
// api-takes.js, api-waveform.js, api-preflight.js, api-content.js). A fake api(method, path, body, opts) records the calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEdit, editApi } from '../public/v5/features/edit/edit.api.js';

const fake = (answers) => {
  const calls = [];
  const api = async (method, path, body, opts) => {
    calls.push(opts === undefined ? [method, path, body] : [method, path, body, opts]);
    const a = answers[`${method} ${path}`];
    if (a instanceof Error) throw a;
    return a;
  };
  return { api, calls };
};

test('loadEdit reads the video (with accounts, settings, posts), the editor draft, the takes and the preflight', async () => {
  const { api, calls } = fake({
    'GET /api/content/cnt_1': { item: { id: 'cnt_1' } },
    'GET /api/accounts': { youtube: { status: 'connected' } },
    'GET /api/settings': { settings: { publishing: {} } },
    'GET /api/posts?covers=0': [],
    'GET /api/content/cnt_1/editor': { rev: 3, takes: [] },
    'GET /api/content/cnt_1/takes': { takes: [], pauses: { face: 1 } },
    'GET /api/preflight': { checks: [] },
  });
  const got = await loadEdit(api, 'cnt_1');
  assert.deepEqual(got.detail, { item: { id: 'cnt_1' } });
  assert.deepEqual(got.editor, { rev: 3, takes: [] });
  assert.deepEqual(got.takes, { takes: [], pauses: { face: 1 } });
  assert.deepEqual(got.preflight, { checks: [] });
  assert.deepEqual(got.accounts, { youtube: { status: 'connected' } });
  assert.deepEqual(calls.map((c) => c[1]).sort(), ['/api/accounts', '/api/content/cnt_1', '/api/content/cnt_1/editor', '/api/content/cnt_1/takes', '/api/posts?covers=0', '/api/preflight', '/api/settings']);
});

test('loadEdit: the preflight may fail (null: the screen works without it); the draft may not', async () => {
  const base = { 'GET /api/content/c': { item: { id: 'c' } }, 'GET /api/settings': { settings: {} }, 'GET /api/content/c/takes': { takes: [] }, 'GET /api/preflight': new Error('down') };
  const ok = fake({ ...base, 'GET /api/content/c/editor': { rev: 0, takes: [] } });
  assert.equal((await loadEdit(ok.api, 'c')).preflight, null);
  const bad = fake({ ...base, 'GET /api/content/c/editor': new Error('This saved draft cannot be read') });
  await assert.rejects(loadEdit(bad.api, 'c'), /cannot be read/);
});

test('the actions call the existing endpoints with strict bodies; ids are encoded', async () => {
  const { api, calls } = fake({});
  const a = editApi(api);
  const cmd = { type: 'words.cut', takeId: 'ast_1', ranges: [{ firstWord: 1, lastWord: 1 }], cut: true };
  await a.command('cnt_1', 4, cmd);
  await a.undo('cnt_1', 5);
  await a.redo('cnt_1', 6);
  await a.reset('cnt_1', 7);
  await a.apply('cnt_1', 8);
  await a.cleanup('cnt_1', 11);
  await a.undoCleanup('cnt_1', 12);
  await a.editor('cnt_1');
  await a.waveform('ast/1');
  assert.deepEqual(calls, [
    ['POST', '/api/content/cnt_1/editor/command', { rev: 4, command: cmd }],
    ['POST', '/api/content/cnt_1/editor/undo', { rev: 5 }],
    ['POST', '/api/content/cnt_1/editor/redo', { rev: 6 }],
    ['POST', '/api/content/cnt_1/editor/reset', { rev: 7 }],
    ['POST', '/api/content/cnt_1/editor/apply', { rev: 8, make: 'full' }], // the finished video, not the older look's quick copy
    ['POST', '/api/content/cnt_1/editor/cleanup', { rev: 11 }],
    ['POST', '/api/content/cnt_1/editor/cleanup/undo', { rev: 12 }],
    ['GET', '/api/content/cnt_1/editor', undefined],
    ['GET', '/api/assets/ast%2F1/waveform', undefined],
  ]);
});

test('editor 2c: a section preview is asked with { rev, from }; its job is read back (the job only)', async () => {
  const { api, calls } = fake({ 'GET /api/jobs/job_1': { job: { id: 'job_1', status: 'running' }, events: [{ message: 'x' }] } });
  const a = editApi(api);
  await a.windowPreview('cnt/1', 4, 12.3);
  assert.deepEqual(await a.job('job_1'), { id: 'job_1', status: 'running' });
  assert.deepEqual(calls, [
    ['POST', '/api/content/cnt%2F1/editor/window-preview', { rev: 4, from: 12.3 }],
    ['GET', '/api/jobs/job_1', undefined],
  ]);
});

test('upload without his tick never says the face and voice are his (no voice_consent sent)', async () => {
  const { api, calls } = fake({});
  const file = { name: 'my clip.mp4', type: 'video/mp4' };
  await editApi(api).upload('cnt_1', file);
  await editApi(api).upload('cnt_1', file, { consent: 'yes' });
  for (const [, path] of calls) assert.equal(new URL(path, 'http://x').searchParams.has('voice_consent'), false);
});

test('upload sends his recording as a take of this video (raw body, owned, voice_consent only from his tick)', async () => {
  const { api, calls } = fake({});
  const file = { name: 'my clip.mp4', type: 'video/mp4' };
  await editApi(api).upload('cnt_1', file, { consent: true });
  const [method, path, body, opts] = calls[0];
  assert.equal(method, 'POST');
  const url = new URL(path, 'http://x');
  assert.equal(url.pathname, '/api/assets');
  assert.deepEqual(Object.fromEntries(url.searchParams), { kind: 'take_video', content_id: 'cnt_1', usage_rights: 'owned', voice_consent: '1', filename: 'my clip.mp4' });
  assert.equal(body, file);
  assert.deepEqual(opts, { raw: true, headers: { 'Content-Type': 'video/mp4' } });
});

test('P10 E2: pacing reads GET .../editor/pacing and a dismissal posts { key, reason } to .../pacing/dismiss', async () => {
  const calls = [];
  const api = async (method, path, body) => { calls.push([method, path, body]); return { ok: true }; };
  const e = editApi(api);
  await e.pacing('cnt 1');
  await e.dismissPacing('cnt 1', 'k1', 'not_now');
  assert.deepEqual(calls, [
    ['GET', '/api/content/cnt%201/editor/pacing', undefined],
    ['POST', '/api/content/cnt%201/editor/pacing/dismiss', { key: 'k1', reason: 'not_now' }],
  ]);
});
