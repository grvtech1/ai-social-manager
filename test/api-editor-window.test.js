// Editor 2c: POST /api/content/:id/editor/window-preview through the app's own router and error envelope
// (src/web/api-editor-window.js): a checked body, 409 for a video not made from takes or a draft that moved on, a job
// for a new section, and the kept preview at once (no job) when the same section was made already. No full render is
// needed, and no answer ever holds a folder of this PC.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerEditorWindow } from '../src/web/api-editor-window.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { windowFixture, handEdit } from './editor-window-fixture.js';
import fs from 'node:fs';

async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json' };
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

function setup(opts) {
  const f = windowFixture(opts);
  const router = createRouter();
  registerEditorWindow(router, { db: f.db, secrets: null, getSettings: () => f.settings });
  return { ...f, router, url: `/api/content/${f.item.id}/editor/window-preview` };
}

const SENTENCES = ['ctx:1', 'ctx:2'].map((id) => ({ id, sceneId: 'ctx', text: 'Invoice se nikalta hai', status: 'kept', why: 'test' }));
const jobs = (db) => db.all("SELECT * FROM jobs WHERE type = 'editor.window-preview'");
const NO_PATHS = /[A-Za-z]:[\\/]|\/Users\/|uploads/;

test('POST window-preview: a new section queues one job (no full render needed); asking again while it waits queues none', async () => {
  const f = setup();
  const r = await call(f.router, 'POST', f.url, { rev: f.rev, from: 3.5, length: 8 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.state, 'making');
  assert.equal(r.body.data.preview, null, 'nothing made yet');
  assert.equal(r.body.data.job.type, 'editor.window-preview');
  assert.deepEqual(r.body.data.job.payload, { contentId: f.item.id, rev: f.rev, from: 3.5, length: 8 });
  const again = await call(f.router, 'POST', f.url, { rev: f.rev, from: 3.5, length: 8 });
  assert.equal(again.body.data.job.id, r.body.data.job.id);
  assert.equal(jobs(f.db).length, 1);
  assert.doesNotMatch(JSON.stringify([r.body, again.body]), NO_PATHS, 'no folder of this PC');
});

test('POST window-preview: the same section already made is answered at once; nothing is queued', async () => {
  const f = setup();
  const deps = {
    plan: async () => ({ story: { pieces: [] }, edit: handEdit(f.takeA, f.takeB) }),
    match: async () => ({}),
    join: async ({ out }) => { fs.writeFileSync(out, 'j'); return { file: out, seconds: 9, matched: {} }; },
    render: async ({ contentId }) => {
      const { paths } = await import('../src/config.js');
      const { newId, nowIso } = await import('../src/core/util.js');
      const path = await import('node:path');
      const id = newId('rnd');
      const dir = path.join(paths.media, contentId, id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'final.mp4'), 'v');
      f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, created_at) VALUES (?, ?, 'v', 'range_preview', ?, ?, ?)", id, contentId, dir, path.join(dir, 'final.mp4'), nowIso());
      return { renderId: id, durationSeconds: 9 };
    },
  };
  const made = await renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from: 3.5, length: 8, deps });
  const r = await call(f.router, 'POST', f.url, { rev: f.rev, from: 3.5, length: 8 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.state, 'ready');
  assert.deepEqual(r.body.data.preview, { url: made.url, from: made.from, to: made.to, seconds: made.seconds, key: made.key, approximate: made.approximate });
  assert.equal(r.body.data.job, null);
  assert.equal(jobs(f.db).length, 0, 'a cache hit enqueues nothing');
  // Another start is new work: the kept preview is named with it, so the screen can keep showing it.
  const other = await call(f.router, 'POST', f.url, { rev: f.rev, from: 0, length: 8 });
  assert.equal(other.body.data.state, 'making');
  assert.equal(other.body.data.preview.url, made.url);
  assert.doesNotMatch(JSON.stringify([r.body, other.body]), NO_PATHS);
});

test('POST window-preview: what he chose is sent, not a time: the sentence, and the last of his words; each choice is its own section', async () => {
  const f = setup({ lines: SENTENCES });
  const ask = (choice) => call(f.router, 'POST', f.url, { rev: f.rev, ...choice });
  const line = await ask({ line: 'ctx:2' });
  assert.equal(line.status, 200, JSON.stringify(line.body));
  assert.deepEqual(line.body.data.job.payload, { contentId: f.item.id, rev: f.rev, line: 'ctx:2', length: 8 });
  const again = await ask({ line: 'ctx:2' });
  assert.equal(again.body.data.job.id, line.body.data.job.id);
  const words = await ask({ line: 'ctx:2', until: { takeId: f.takeA, word: 9 } });
  assert.notEqual(words.body.data.job.id, line.body.data.job.id);
  assert.deepEqual(words.body.data.job.payload.until, { takeId: f.takeA, word: 9 });
});

test('POST window-preview: the answer says how long the last one took, from his press to the end; one that was there already does not count', async () => {
  const f = setup({ lines: SENTENCES });
  const first = await call(f.router, 'POST', f.url, { rev: f.rev, line: 'ctx:2' });
  assert.equal(first.body.data.took, null, 'none was made yet: nothing is promised');
  const done = (id, from, to, reused) => f.db.run("INSERT INTO jobs (id, type, payload_json, status, run_after, result_json, created_at, updated_at, started_at, finished_at) VALUES (?, 'editor.window-preview', '{}', 'succeeded', ?, ?, ?, ?, ?, ?)", id, from, JSON.stringify({ reused }), from, to, from, to);
  done('job_a', '2026-12-28T05:00:00.000Z', '2026-12-28T05:00:59.400Z', false);
  done('job_b', '2026-12-28T06:00:00.000Z', '2026-12-28T06:00:01.000Z', true);
  assert.equal((await call(f.router, 'POST', f.url, { rev: f.rev, line: 'ctx:1' })).body.data.took, 59);
});

test('POST window-preview: a body that is not { rev, from or line, length } is a plain 422', async () => {
  const f = setup();
  for (const body of [{ rev: f.rev, line: 'ctx:1', from: 0 }, { rev: f.rev, line: '' }, { rev: f.rev, from: 0, until: { takeId: 'a', word: 1 } }, { rev: f.rev, line: 'ctx:1', until: { word: 1 } }, {}, { rev: f.rev }, { rev: -1, from: 0 }, { rev: f.rev, from: -2 }, { rev: f.rev, from: 'x' }, { rev: f.rev, from: 0, length: 3 }, { rev: f.rev, from: 0, length: 11 }, { rev: f.rev, from: 0, path: 'C:/x' }, { rev: f.rev, from: 1e9 }]) {
    const r = await call(f.router, 'POST', f.url, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal(r.body.ok, false);
  }
  assert.equal(jobs(f.db).length, 0);
});

test('POST window-preview: 409 for a video not made from takes, and for a draft that changed', async () => {
  for (const opts of [{ mode: 'none' }, { lines: false }]) {
    const f = setup(opts);
    const r = await call(f.router, 'POST', f.url, { rev: f.rev, from: 0, length: 8 });
    assert.equal(r.status, 409, JSON.stringify(opts));
    assert.match(r.body.error.message, /recording/i);
  }
  const f = setup();
  const stale = await call(f.router, 'POST', f.url, { rev: f.rev + 3, from: 0, length: 8 });
  assert.equal(stale.status, 409);
  assert.match(stale.body.error.message, /changed/i);
  assert.equal(jobs(f.db).length, 0);
  const none = await call(f.router, 'POST', '/api/content/cnt_nothere/editor/window-preview', { rev: 0, from: 0, length: 8 });
  assert.ok([404, 409].includes(none.status), String(none.status));
});

test('POST window-preview: scrubbing queues one job: the start is taken to 0.1 s, and a newer section replaces one still waiting', async () => {
  const f = setup();
  const first = await call(f.router, 'POST', f.url, { rev: f.rev, from: 3.51, length: 8 });
  const near = await call(f.router, 'POST', f.url, { rev: f.rev, from: 3.54, length: 8 });
  assert.equal(near.body.data.job.id, first.body.data.job.id, '3.51 s and 3.54 s are the same request');
  assert.equal(first.body.data.job.payload.from, 3.5);
  const later = await call(f.router, 'POST', f.url, { rev: f.rev, from: 7, length: 8 });
  assert.notEqual(later.body.data.job.id, first.body.data.job.id);
  const queued = jobs(f.db).filter((j) => j.status === 'queued');
  assert.deepEqual(queued.map((j) => j.id), [later.body.data.job.id], 'only the newest one waits');
  assert.equal(jobs(f.db).find((j) => j.id === first.body.data.job.id).status, 'cancelled');
  // A job already running is left alone.
  f.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", later.body.data.job.id);
  const next = await call(f.router, 'POST', f.url, { rev: f.rev, from: 9, length: 8 });
  assert.equal(jobs(f.db).find((j) => j.id === later.body.data.job.id).status, 'running');
  assert.equal(next.body.data.job.status, 'queued');
});
