// P1C PR C3: the AI first pass routes (src/web/api-editor-ai-pass.js). POST /api/content/:id/editor/ai-pass and
// .../ai-pass/undo take a strict { rev } body and answer the usual { ok, data, error } envelope; a write needs the CSRF
// token, the phone is refused (the laptop's job, like Suggest edits), a stale rev is a 409.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, createGuard, fail } from '../src/web/http.js';
import { registerEditorAiPass } from '../src/web/api-editor-ai-pass.js';
import { phoneBlocked } from '../src/web/phone.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { canonicalJson } from '../src/core/util.js';
import { recordingVideo } from './editor-ai-pass-helpers.js';

/** Calls one route as the server does: its answer, or the error envelope the server sends for a refusal. */
async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

function setup() {
  const f = recordingVideo();
  const router = createRouter();
  registerEditorAiPass(router, { db: f.db, getSettings: () => f.settings });
  return { ...f, router };
}

test('POST .../editor/ai-pass: 200 { ok, data: { draft, summary }, error: null }; then .../undo gives the base back', async () => {
  const f = setup();
  const reply = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass`, { rev: f.draft.rev });
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(reply.body).sort(), ['data', 'error', 'ok']);
  assert.equal(reply.body.ok, true);
  assert.equal(reply.body.error, null);
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['draft', 'summary']);
  assert.equal(reply.body.data.summary.cuts, 2);
  assert.equal(reply.body.data.draft.history.at(-1).by, 'ai');

  const undo = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass/undo`, { rev: reply.body.data.draft.rev });
  assert.equal(undo.status, 200);
  assert.deepEqual(Object.keys(undo.body.data).sort(), ['draft', 'mode']);
  assert.equal(undo.body.data.mode, 'undo');
  assert.equal(canonicalJson(undo.body.data.draft.project), canonicalJson(f.base));
});

test('a stale rev is a 409 envelope; a second pass is a 409; undo with nothing to undo is a 409', async () => {
  const f = setup();
  const stale = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass`, { rev: f.draft.rev + 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.ok, false);
  assert.equal(stale.body.data, null);
  assert.equal(stale.body.error.code, 'conflict');
  const none = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass/undo`, { rev: f.draft.rev });
  assert.equal(none.status, 409);
  assert.match(none.body.error.message, /no AI edit to undo/);
  const first = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass`, { rev: f.draft.rev });
  const second = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass`, { rev: first.body.data.draft.rev });
  assert.equal(second.status, 409);
  const staleUndo = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass/undo`, { rev: f.draft.rev });
  assert.equal(staleUndo.status, 409);
});

test('the body is strict: only an integer rev of 0 or more; unknown keys (such as "by") are refused (422)', async () => {
  const f = setup();
  for (const body of [{ rev: f.draft.rev, by: 'owner' }, { rev: -1 }, { rev: 1.5 }, { rev: '0' }, {}, [], '"x"']) {
    const reply = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass`, body);
    assert.equal(reply.status, 422, JSON.stringify(body));
    assert.equal(reply.body.ok, false);
    assert.equal(reply.body.error.code, 'validation_failed');
    const undo = await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass/undo`, body);
    assert.equal(undo.status, 422, JSON.stringify(body));
  }
  // nothing was changed by the refused calls
  assert.equal((await call(f.router, 'POST', `/api/content/${f.id}/editor/ai-pass`, { rev: f.draft.rev })).status, 200);
});

test('an unknown video is a 404 envelope', async () => {
  const f = setup();
  const reply = await call(f.router, 'POST', '/api/content/cnt_nope/editor/ai-pass', { rev: 0 });
  assert.equal(reply.status, 404);
  assert.equal(reply.body.ok, false);
});

test('both routes need the CSRF token on the laptop and are refused from the phone (403)', () => {
  const guard = createGuard({ port: 8787, csrfToken: 'csrf', sessionKey: 'sk', phone: { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) } });
  const laptop = (headers) => ({ method: 'POST', headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', cookie: `${SESSION_COOKIE}=sk`, ...headers } });
  const phone = { method: 'POST', headers: { host: 'laptop.tail.ts.net', origin: 'https://laptop.tail.ts.net', 'x-csrf-token': 'csrf' } };
  for (const url of ['/api/content/cnt_1/editor/ai-pass', '/api/content/cnt_1/editor/ai-pass/undo']) {
    assert.throws(() => guard(laptop({}), url), (e) => e.status === 403 && e.code === 'csrf');
    assert.throws(() => guard(laptop({ 'x-csrf-token': 'wrong' }), url), (e) => e.status === 403 && e.code === 'csrf');
    assert.deepEqual(guard(laptop({ 'x-csrf-token': 'csrf' }), url), { viaPhone: false });
    assert.throws(() => guard(phone, url), (e) => e.status === 403 && e.code === 'laptop_only');
    assert.equal(phoneBlocked('POST', url), true);
  }
  assert.equal(phoneBlocked('POST', '/api/content/cnt_1/editor/ai-pass/other'), false);
});

test('the server registers both routes', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ registerEditorAiPass \} from '\.\/web\/api-editor-ai-pass\.js';/);
  assert.match(source, /registerEditorAiPass\(router, ctx\)/);
});

test('cleanup and undo use strict revisions, block phones and reject stale requests', async () => {
  const f = setup();
  for (const suffix of ['', '/undo']) {
    const url = '/api/content/' + f.id + '/editor/cleanup' + suffix;
    assert.equal(phoneBlocked('POST', url), true);
    for (const rev of [-1, '1', 0.7]) assert.equal((await call(f.router, 'POST', url, { rev })).status, 422);
    assert.equal((await call(f.router, 'POST', url, { rev: 0, kind: 'cleanup' })).status, 422);
    assert.equal((await call(f.router, 'POST', url, { rev: 90 })).status, 409);
    const ok = await call(f.router, 'POST', url, { rev: f.draft.rev + Number(Boolean(suffix)) });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.draft.history[0].applied, !suffix);
  }
});
