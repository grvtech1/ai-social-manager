// What the page told him leaves this laptop is checked again at every point where something could leave it: before the file is read,
// after it is stored (a slow upload), and right before a queued job sends anything. A broken promise keeps the take and sends nothing.
// No test reaches Kaggle or any network: the transcription is a spy (createHandlers _transcribe), and no worker runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { addVersion, createContentItem, getItem } from '../src/content/store.js';
import { afterPlanChain, afterTranscribeChain, queueUploadChain } from '../src/content/recording-route.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { recordTruth } from '../src/content/record-truth.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, parseJson } from '../src/core/util.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const SKIP = !ffmpegVersion() && 'FFmpeg not installed';
const KEY_KAGGLE = 'kaggle|true';
const KEY_NOWHERE = 'nowhere|false';

function setup(patch = { cloud: { enabled: true } }) {
  const db = freshDb();
  const live = { settings: settingsFor(db, patch) };
  const change = (next) => { live.settings = settingsFor(db, next); };
  const router = createRouter();
  registerContent(router, { db, getSettings: () => live.settings, secrets: KAGGLE });
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, live.settings), { createdBy: 'template' });
  return { db, live, change, router, id: item.id };
}

async function recordingFile() {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `src-${newId('t')}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=160x284:r=30:d=1.5', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=1.5', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return fs.readFileSync(file);
}

/** Runs the upload route as the server does. `req` is the body stream; its answer, or the error envelope. */
async function post(router, url, req) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match('POST', u.pathname);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  try { await route.handler(req, res, route.params, u); } catch (err) { fail(res, err); }
  return reply;
}
const body = (bytes, { viaPhone = false } = {}) => Object.assign(Readable.from([bytes]), { viaPhone });
const upUrl = (id, key) => `/api/assets?kind=take_video&content_id=${id}&usage_rights=owned&voice_consent=1&filename=rec.mp4${key === undefined ? '' : `&truth_key=${encodeURIComponent(key)}`}`;
const jobsOf = (db, type = 'takes.transcribe') => db.all('SELECT * FROM jobs WHERE type = ?', type).map((j) => ({ ...j, payload: parseJson(j.payload_json, {}) }));
const takesOf = (db, id) => db.all("SELECT id FROM assets WHERE kind = 'take_video' AND content_id = ?", id);

/** What a worker would do with the queued transcriptions: the calls that would leave the PC are the spy's calls. */
async function runQueued(f) {
  const calls = [];
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.live.settings, _transcribe: async (args) => { calls.push(args.only); return { transcribed: 0, where: null, cleanup: null, notKept: [], unheard: [] }; } });
  const results = [];
  for (const job of jobsOf(f.db)) results.push(await handlers['takes.transcribe'](job.payload, { log: () => {}, job: { id: job.id }, heartbeat: () => {} }));
  return { calls, results };
}

test('no key (an older screen): the upload works as it always did and carries no promise', { skip: SKIP }, async () => {
  const f = setup();
  const up = await post(f.router, upUrl(f.id), body(await recordingFile()));
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.ok(up.body.data.aiEditStarts);
  assert.equal(jobsOf(f.db)[0].payload.promise, undefined);
  assert.equal((await runQueued(f)).calls.length, 1, 'one transcription would go');
});

test('the right key: stored, queued with the promise, and the job sends once', { skip: SKIP }, async () => {
  const f = setup();
  const up = await post(f.router, upUrl(f.id, KEY_KAGGLE), body(await recordingFile()));
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.equal(up.body.data.promiseBroken, undefined);
  assert.ok(up.body.data.aiEditStarts);
  assert.equal(jobsOf(f.db)[0].payload.promise, KEY_KAGGLE);
  assert.equal((await runQueued(f)).calls.length, 1);
});

test('a setting changed before the upload: refused (409), nothing stored, nothing queued', { skip: SKIP }, async () => {
  const f = setup();
  const up = await post(f.router, upUrl(f.id, KEY_NOWHERE), body(await recordingFile()));
  assert.equal(up.status, 409);
  assert.equal(up.body.error.code, 'record_changed');
  assert.equal(takesOf(f.db, f.id).length, 0);
  assert.equal(jobsOf(f.db).length, 0);
});

test('a setting changed DURING a slow upload: the take is kept, nothing leaves the PC, the answer says so', { skip: SKIP }, async () => {
  const f = setup({ cloud: { enabled: false } }); // the page said: "Nothing is sent anywhere"
  assert.equal(recordTruth(f.db, f.live.settings, KAGGLE, { contentId: f.id }).keys.camera, KEY_NOWHERE);
  const bytes = await recordingFile();
  const req = Object.assign(new PassThrough(), { viaPhone: false });
  const pending = post(f.router, upUrl(f.id, KEY_NOWHERE), req); // passes the first check: the key is right now
  req.write(bytes.subarray(0, 100));
  await new Promise((r) => setTimeout(r, 30));
  f.change({ cloud: { enabled: true } }); // he turns Kaggle on in another tab while the file is still coming
  req.end(bytes.subarray(100));
  const up = await pending;
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.equal(up.body.data.promiseBroken, true);
  assert.equal(up.body.data.aiEditStarts, undefined);
  assert.equal(takesOf(f.db, f.id).length, 1, 'the take is kept');
  assert.equal(jobsOf(f.db).length, 0, 'nothing queued');
  assert.match(getItem(f.db, f.id).state_reason, /setting changed/i, 'the video says it too, so a reload agrees');
  assert.equal((await runQueued(f)).calls.length, 0, 'no sound would leave');
});

test('a setting changed after queueing but before the job runs: the job sends nothing and waits for him', { skip: SKIP }, async () => {
  const f = setup({ cloud: { enabled: false } });
  // The page promised "heard on this laptop" (pc|false); the job was queued; then Kaggle was turned on.
  queueUploadChain(f.db, f.id, { takeId: 'ast_a', promise: 'pc|false' });
  f.change({ cloud: { enabled: true } });
  const { calls, results } = await runQueued(f);
  assert.equal(calls.length, 0, 'the sound is not sent');
  assert.equal(results[0].chainStopped, 'promise_changed');
  assert.match(getItem(f.db, f.id).state_reason, /setting changed/i);
  assert.equal(jobsOf(f.db, 'takes.plan').length, 0, 'the chain does not go on');
});

test('the same job with the promise still true sends once', async () => {
  const f = setup();
  queueUploadChain(f.db, f.id, { takeId: 'ast_a', promise: KEY_KAGGLE });
  assert.equal((await runQueued(f)).calls.length, 1);
});

test('the promise rides along: a later upload in the same batch keeps it, an older screen\'s upload does not remove it', () => {
  const f = setup();
  queueUploadChain(f.db, f.id, { takeId: 'ast_a', promise: KEY_KAGGLE });
  queueUploadChain(f.db, f.id, { takeId: 'ast_b' });
  assert.equal(jobsOf(f.db).length, 1);
  assert.equal(jobsOf(f.db)[0].payload.promise, KEY_KAGGLE);
  assert.deepEqual(jobsOf(f.db)[0].payload.only, ['ast_a', 'ast_b']);
});

test('an upload from the phone with its key: stored, nothing queued, the answer says what to do', { skip: SKIP }, async () => {
  const f = setup();
  const key = recordTruth(f.db, f.live.settings, KAGGLE, { contentId: f.id, viaPhone: true }).keys.camera;
  assert.equal(key, KEY_KAGGLE.replace('kaggle', 'nowhere'));
  const up = await post(f.router, upUrl(f.id, key), body(await recordingFile(), { viaPhone: true }));
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.equal(takesOf(f.db, f.id).length, 1);
  assert.equal(jobsOf(f.db).length, 0);
  assert.equal(up.body.data.aiEditStarts, undefined);
});

test('the promise rides on to the plan and the join, and each asks again before it starts', async () => {
  const f = setup();
  afterTranscribeChain(f.db, f.id, { transcribed: 1, where: 'kaggle', notKept: [] }, () => {}, { promise: KEY_KAGGLE });
  assert.equal(jobsOf(f.db, 'takes.plan')[0].payload.promise, KEY_KAGGLE);
  afterPlanChain(f.db, f.id, { versionNo: 2, missing: [], undecided: 0 }, () => {}, { promise: KEY_KAGGLE });
  assert.equal(jobsOf(f.db, 'takes.join')[0].payload.promise, KEY_KAGGLE);
  // Kaggle off meanwhile, the promise says "pc": neither step does its work (a plan or join with no takes would throw if it ran).
  f.change({ cloud: { enabled: false } });
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.live.settings, _transcribe: async () => { throw new Error('must not send'); } });
  const ctx = { log: () => {}, job: { id: 'job_x' }, heartbeat: () => {} };
  assert.equal((await handlers['takes.plan']({ contentId: f.id, chain: true, promise: KEY_KAGGLE }, ctx)).chainStopped, 'ai_edit_off');
  f.change({ cloud: { enabled: true } });
  assert.equal((await handlers['takes.join']({ contentId: f.id, chain: true, promise: 'pc|false' }, ctx)).chainStopped, 'promise_changed');
  assert.equal((await handlers['takes.plan']({ contentId: f.id, chain: true, promise: 'pc|false' }, ctx)).chainStopped, 'promise_changed');
});
