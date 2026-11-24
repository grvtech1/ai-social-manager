// Slice 1A B2: the routes of the exact range preview. POST /preview takes an optional { start, end } (checked with the job's own
// rules before a job exists), the job view says the exact frames, times and sound mode, and GET /preview/:id serves the job's OWN
// run folder file: a preview of another range never retires it, a newer preview of the same range does. Fake engine, real DB.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { world } from './engine-reels-world.js';

const API = '/api/engine-reels';
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(1500, 9)]);
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rangeOf = (f0, f1) => ({ f0, f1, frames: f1 - f0, start: f0 / 30, end: f1 / 30, fps: 30 });

let lastMs = 0;
function previewJob(w, { f0 = 615, f1 = 699, result = {}, status = 'succeeded', payloadRange } = {}) {
  const id = `job_rng${Math.random().toString(36).slice(2, 12)}`;
  lastMs = Math.max(Date.now(), lastMs + 1);
  const now = new Date(lastMs).toISOString();
  const ranged = f0 !== null;
  const payload = { projectDir: w.realProject, specFile: w.realSpec, mode: 'preview', ...(ranged ? { range: payloadRange ?? { start: f0 / 30, end: f1 / 30 } } : {}) };
  const res = ranged
    ? { mode: 'preview', reelId: w.reelId, previewFile: `runs/range-${f0}-${f1}/preview.mp4`, runFolder: `runs/range-${f0}-${f1}`, range: rangeOf(f0, f1), previewAudio: 'mix', audioMode: 'full', bytes: MP4.length, sha256: sha256(MP4), windows: { total: 2, cached: 1, rendered: 1 }, minutes: 1, gpu: null, ...result }
    : { mode: 'preview', reelId: w.reelId, previewFile: 'make/preview.mp4', previewAudio: 'mix', bytes: MP4.length, sha256: sha256(MP4), windows: { total: 3, cached: 1, rendered: 2 }, minutes: 1, gpu: null, ...result };
  w.db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, result_json, created_at, updated_at, finished_at) VALUES (?, 'engine.reels', ?, ?, 1, 1, 6, ?, ?, ?, ?, ?)",
    id, JSON.stringify(payload), status, now, JSON.stringify(res), now, now, now);
  return id;
}
const writeFile = (w, rel, bytes = MP4) => {
  const f = path.join(w.scratch, w.reelId, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, bytes);
};
const get = (w, id) => w.call('GET', `${API}/preview/${id}`);
const view = async (w, id) => (await w.call('GET', `${API}/jobs/${id}`)).json.data.job;

test('POST /preview with a start and an end queues a range preview; the payload keeps them exactly', async (t) => {
  const w = world(t);
  const r = await w.call('POST', `${API}/preview`, { ...w.body, range: { start: 20.5, end: 23.3 } });
  assert.equal(r.status, 202, JSON.stringify(r.json));
  assert.deepEqual(w.jobs()[0].payload.range, { start: 20.5, end: 23.3 });
  assert.equal(w.jobs()[0].payload.mode, 'preview');
});

test('POST /preview: a range the engine would refuse is a plain 422 and no job; a range on a full render is refused', async (t) => {
  const w = world(t);
  for (const range of [{ start: 20, end: 30 }, { start: 5, end: 5 }, { start: 1, end: 1.01 }, { start: -1, end: 2 }, { start: 1 }, { start: 1, end: 2, x: 1 }, 'a:b']) {
    const r = await w.call('POST', `${API}/preview`, { ...w.body, range });
    assert.equal(r.status, 422, JSON.stringify(range));
    assert.doesNotMatch(JSON.stringify(r.json), /[A-Za-z]:[\\/]/);
  }
  assert.match((await w.call('POST', `${API}/preview`, { ...w.body, range: { start: 20, end: 30 } })).json.error.message, /beyond the reel/);
  assert.equal((await w.call('POST', `${API}/render`, { ...w.body, range: { start: 1, end: 2 } })).status, 422);
  assert.equal(w.jobs().length, 0);
});

test('job view: a range preview shows its exact frames, times and sound mode next to the video link', async (t) => {
  const w = world(t);
  writeFile(w, 'runs/range-615-699/preview.mp4');
  const id = previewJob(w);
  const job = await view(w, id);
  assert.equal(job.result.previewUrl, `${API}/preview/${id}`);
  assert.deepEqual(job.result.range, rangeOf(615, 699));
  assert.equal(job.result.audioMode, 'full');
  assert.equal(job.result.previewAudio, 'mix');
});

test('GET /preview/:id serves the range\'s own file from its run folder', async (t) => {
  const w = world(t);
  writeFile(w, 'runs/range-615-699/preview.mp4');
  writeFile(w, 'make/preview.mp4', Buffer.concat([MP4, Buffer.from('FULL')]));
  const r = await get(w, previewJob(w));
  assert.equal(r.status, 200, r.status === 200 ? '' : r.buffer.toString('utf8'));
  assert.deepEqual(r.buffer, MP4);
});

test('GET /preview/:id: a preview of ANOTHER range (or the full preview) does not retire it; a newer preview of the SAME range does (410)', async (t) => {
  const w = world(t);
  writeFile(w, 'runs/range-615-699/preview.mp4');
  writeFile(w, 'runs/range-0-90/preview.mp4');
  writeFile(w, 'make/preview.mp4');
  const a = previewJob(w);
  previewJob(w, { f0: 0, f1: 90 });
  const full = previewJob(w, { f0: null });
  assert.equal((await get(w, a)).status, 200, 'another range is another file');
  assert.equal((await get(w, full)).status, 200);
  const newerSame = previewJob(w);
  assert.equal((await get(w, a)).status, 410);
  assert.equal((await get(w, newerSame)).status, 200);
});

test('GET /preview/:id: a job making the same range makes it 410; a job making another range does not', async (t) => {
  const w = world(t);
  writeFile(w, 'runs/range-615-699/preview.mp4');
  const a = previewJob(w);
  const other = previewJob(w, { f0: 0, f1: 90, status: 'running' });
  assert.equal((await get(w, a)).status, 200);
  w.db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", other);
  previewJob(w, { status: 'queued', payloadRange: { start: 20.5, end: 23.3 } });
  assert.equal((await get(w, a)).status, 410);
});

test('GET /preview/:id: a stored result whose file name, range or reel id is not exactly what the job writes offers nothing', async (t) => {
  const w = world(t);
  writeFile(w, 'runs/range-615-699/preview.mp4');
  fs.writeFileSync(path.join(w.base, 'secret.mp4'), Buffer.concat([MP4, Buffer.from('SECRET')]));
  const hostile = [
    { previewFile: 'runs/range-615-699/../../../secret.mp4' }, { previewFile: 'runs/range-615-699\\preview.mp4' }, { previewFile: 'runs/range-1-2/preview.mp4' },
    { previewFile: 'runs/range-615-699/other.mp4' }, { previewFile: 'win/x/preview.mp4' }, { range: rangeOf(600, 699) }, { range: { ...rangeOf(615, 699), frames: 5 } },
    { range: null }, { range: { ...rangeOf(615, 699), fps: 'x' } }, { reelId: '..' },
  ];
  for (const result of hostile) {
    const id = previewJob(w, { result });
    const r = await get(w, id);
    assert.ok(!r.buffer.includes('SECRET'), JSON.stringify(result));
    assert.equal(r.status, 404, JSON.stringify(result));
    assert.equal((await view(w, id)).result.previewUrl ?? null, null, JSON.stringify(result));
  }
});
