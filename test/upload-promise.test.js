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
import { addVersion, createContentItem, currentVersion, getItem } from '../src/content/store.js';
import { queueUploadChain } from '../src/content/recording-route.js';
import { PROMISE_BROKEN, PROMISE_BROKEN_VOICE } from '../src/content/record-promise.js';
import { limitsOf, renderSettings } from '../src/content/promise-limits.js';
import { saveAndRender } from '../src/content/presenter-actions.js';
import { createRecording } from '../src/content/recording-start.js';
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
const storedPromise = (db, id) => parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json, {}).promise;
const jobsOf = (db, type = 'takes.transcribe') => db.all('SELECT * FROM jobs WHERE type = ?', type).map((j) => ({ ...j, payload: parseJson(j.payload_json, {}) }));
/** A take of the video whose stored promise is `promise` (as the upload route stores it), queued as the upload route queues it. */
function queued(f, contentId, promise) {
  const id = newId('ast');
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', 'x.mp4', 'x.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, contentId, new Date().toISOString(), JSON.stringify({ promise }));
  return { id, job: queueUploadChain(f.db, contentId, { takeId: id }) };
}
const takesOf = (db, id) => db.all("SELECT id FROM assets WHERE kind = 'take_video' AND content_id = ?", id);

/** What a worker would do with the queued transcriptions: the calls that would leave the PC are the spy's calls. */
async function runQueued(f) {
  const calls = [];
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.live.settings, _transcribe: async (args) => { calls.push(args.only); return { transcribed: 0, where: null, cleanup: null, notKept: [], unheard: [] }; } });
  const results = [];
  for (const job of jobsOf(f.db)) results.push(await handlers['takes.transcribe'](job.payload, { log: () => {}, job: { id: job.id }, heartbeat: () => {} }));
  return { calls, results };
}

test('no key (an older screen): the upload works as it always did; the server own key is the promise', { skip: SKIP }, async () => {
  const f = setup();
  const up = await post(f.router, upUrl(f.id), body(await recordingFile()));
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.ok(up.body.data.aiEditStarts);
  assert.equal(storedPromise(f.db, up.body.data.id), KEY_KAGGLE, 'no key sent: the server own key of that moment is stored with the take, so a change during the settle time is caught');
  assert.equal((await runQueued(f)).calls.length, 1, 'one transcription would go');
});

test('the right key: stored, queued with the promise, and the job sends once', { skip: SKIP }, async () => {
  const f = setup();
  const up = await post(f.router, upUrl(f.id, KEY_KAGGLE), body(await recordingFile()));
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.equal(up.body.data.promiseBroken, undefined);
  assert.ok(up.body.data.aiEditStarts);
  assert.equal(storedPromise(f.db, up.body.data.id), KEY_KAGGLE);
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
  queued(f, f.id, 'pc|false');
  f.change({ cloud: { enabled: true } });
  const { calls, results } = await runQueued(f);
  assert.equal(calls.length, 0, 'the sound is not sent');
  assert.equal(results[0].chainStopped, 'promise_changed');
  assert.match(getItem(f.db, f.id).state_reason, /setting changed/i);
  assert.equal(jobsOf(f.db, 'takes.plan').length, 0, 'the chain does not go on');
});

test('the same job with the promise still true sends once', async () => {
  const f = setup();
  queued(f, f.id, KEY_KAGGLE);
  assert.equal((await runQueued(f)).calls.length, 1);
});

test('a batch keeps every promise: A under "heard on this laptop", Kaggle on, B under "Kaggle": the job stops, A is never sent', async () => {
  const f = setup({ cloud: { enabled: false } });
  const a = queued(f, f.id, 'pc|false');
  f.change({ cloud: { enabled: true } }); // in another tab
  const b = queued(f, f.id, KEY_KAGGLE); // B is uploaded within the settle time, under the new note
  assert.equal(jobsOf(f.db).length, 1);
  assert.deepEqual(jobsOf(f.db)[0].payload.only, [a.id, b.id]);
  const { calls, results } = await runQueued(f);
  assert.equal(calls.length, 0, 'no take of the job is sent: A\'s own promise broke');
  assert.equal(results[0].chainStopped, 'promise_changed');
});

test('a batch under one promise goes on', async () => {
  const f = setup();
  queued(f, f.id, KEY_KAGGLE);
  queued(f, f.id, KEY_KAGGLE);
  assert.equal((await runQueued(f)).calls.length, 1);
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

test('a job queued before promises lived with the takes keeps its payload promises: they are read as well', async () => {
  const f = setup();
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.live.settings, _transcribe: async () => { throw new Error('must not send'); } });
  const out = await handlers['takes.transcribe']({ contentId: f.id, chain: true, only: ['ast_a'], promises: ['pc|false'] }, { log: () => {}, job: { id: 'job_old' }, heartbeat: () => {} });
  assert.equal(out.chainStopped, 'promise_changed');
});

test('an older join job\'s payload promises still limit the render it queues: no cloud when any take was promised "this laptop"', async () => {
  const f = setup();
  const seen = [];
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.live.settings, _join: async (args) => { seen.push(args.renderLimits); return {}; } });
  const ctx = { log: () => {}, job: { id: 'job_x' }, heartbeat: () => {} };
  await handlers['takes.join']({ contentId: f.id, chain: true, promises: ['kaggle|true', 'pc|false'] }, ctx);
  await handlers['takes.join']({ contentId: f.id, chain: true, promises: ['kaggle|true'] }, ctx);
  await handlers['takes.join']({ contentId: f.id, chain: true }, ctx);
  assert.deepEqual(seen, [{ noCloud: true }, {}, null]);
});

test('the render after a join or a voice: promised "this laptop" it never goes to the cloud, even when Kaggle was switched on since', async () => {
  const f = setup({ cloud: { enabled: true } });
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.live.settings });
  const ctx = { log: () => {}, job: { id: 'job_r' }, heartbeat: () => {} };
  const batches = () => f.db.get('SELECT COUNT(*) AS n FROM cloud_batches').n;
  const control = await handlers['content.render']({ contentId: f.id, chain: true }, ctx).catch(() => null);
  assert.equal(control?.cloud, true, 'with no promise and the cloud on, it goes to the cloud as before');
  assert.equal(batches(), 1);
  const here = await handlers['content.render']({ contentId: f.id, chain: true, noCloud: true }, ctx).catch(() => null); // renders here (it may fail: no real media in this test)
  assert.notEqual(here?.cloud, true, 'not sent to the cloud');
  assert.equal(batches(), 1, 'no new cloud request');
});

test('saveAndRender and setPresenter put the limits on the render job', () => {
  const f = setup();
  const pkg = getItem(f.db, f.id) && currentVersion(f.db, f.id).package;
  saveAndRender(f.db, f.live.settings, f.id, pkg, 'x', { limits: { noCloud: true, noDeepgram: true } });
  const render = jobsOf(f.db, 'content.render')[0].payload;
  assert.deepEqual([render.noCloud, render.noDeepgram, render.chain], [true, true, true]);
});

test('limitsOf reads the keys the server makes: camera "sound|cloud", voice "heard|cloud|makes"', () => {
  assert.deepEqual(limitsOf('take_video', ['pc|false']), { noCloud: true });
  assert.deepEqual(limitsOf('take_video', ['kaggle|true', 'pc|false']), { noCloud: true });
  assert.deepEqual(limitsOf('take_video', ['kaggle|true']), {});
  assert.deepEqual(limitsOf('audio_narration', ['pc|true|true']), { noDeepgram: true });
  assert.deepEqual(limitsOf('audio_narration', ['deepgram|true|true']), {});
  assert.deepEqual(limitsOf('audio_narration', ['pc|false|true']), { noCloud: true, noDeepgram: true });
  assert.deepEqual(limitsOf('take_video', ['nowhere|true']), { noCloud: true }, 'the page said "Nothing is sent anywhere."');
  assert.deepEqual(limitsOf('audio_narration', ['deepgram|true|false']), { noCloud: true }, 'a voice that is only kept: the page named no cloud');
  assert.deepEqual(limitsOf('audio_narration', ['nowhere|true|true']), { noDeepgram: true }, 'no words looked for, but the page said the video goes to Kaggle');
  assert.deepEqual(limitsOf('take_video', []), {});
  const f = setup({ cloud: { enabled: true } });
  const t = recordTruth(f.db, f.live.settings, KAGGLE, { contentId: f.id });
  assert.equal(t.keys.camera.split('|')[1], String(t.rendersInCloud));
  assert.equal(t.keys.voice.split('|')[1], String(t.rendersInCloud));
  assert.equal(t.keys.voice.split('|')[0], t.voiceHeard);
});

test('a render promised "no Deepgram" is made with the timing that does not send his voice anywhere', () => {
  const settings = { production: { timing: { method: 'deepgram', whisperModel: 'a/b' } } };
  const out = renderSettings(settings, { noDeepgram: true });
  assert.equal(out.production.timing.method, 'whisper');
  assert.equal(settings.production.timing.method, 'deepgram', 'the settings are not changed');
  assert.equal(renderSettings(settings, {}), settings);
  assert.equal(renderSettings({ production: { timing: { method: 'estimate' } } }, { noDeepgram: true }).production.timing.method, 'estimate');
});

test('the stop is visible even when the video cannot take a note (his lines exist, or it is locked): the job fails with the reason', async () => {
  const f = setup({ cloud: { enabled: false } });
  const rec = createRecording(f.db, f.live.settings, { title: 'From a recording' }).contentId;
  f.db.run("UPDATE content_items SET state = 'approved' WHERE id = ?", rec);
  queued(f, rec, 'pc|false');
  f.change({ cloud: { enabled: true } });
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.live.settings, _transcribe: async () => { throw new Error('must not send'); } });
  const job = jobsOf(f.db).find((j) => j.payload.contentId === rec);
  await assert.rejects(handlers['takes.transcribe'](job.payload, { log: () => {}, job: { id: job.id }, heartbeat: () => {} }), /setting changed/i);
});

test('one true sentence for each case: camera not sent; a voice saved but not added', () => {
  assert.match(PROMISE_BROKEN, /^A setting changed after you chose this recording, so it was not sent\. Check where it goes now in Settings, then press Transcribe\.$/);
  assert.match(PROMISE_BROKEN_VOICE, /^A setting changed after you chose this voice recording, so it was saved but not added to the video, and nothing was sent\. Check where it goes now in Settings, then add it again\.$/);
  assert.doesNotMatch(PROMISE_BROKEN_VOICE, /Transcribe/);
});

test('a voice upload whose promise broke during the upload: kept, not added, no render, and the video says the voice sentence', { skip: SKIP }, async () => {
  const f = setup({ cloud: { enabled: false } });
  const key = recordTruth(f.db, f.live.settings, KAGGLE, { contentId: f.id }).keys.voice;
  const file = path.join(paths.uploads, `v-${newId('t')}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=16000:d=1', file]);
  const req = Object.assign(new PassThrough(), { viaPhone: false });
  const pending = post(f.router, `/api/assets?kind=audio_narration&content_id=${f.id}&usage_rights=owned&voice_consent=1&filename=v.wav&truth_key=${encodeURIComponent(key)}`, req);
  const bytes = fs.readFileSync(file);
  req.write(bytes.subarray(0, 100));
  await new Promise((r) => setTimeout(r, 30));
  f.change({ cloud: { enabled: true } });
  req.end(bytes.subarray(100));
  const up = await pending;
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.equal(up.body.data.promiseBroken, true);
  assert.equal(jobsOf(f.db, 'content.render').length, 0, 'the video is not made again');
  assert.equal(getItem(f.db, f.id).state_reason, PROMISE_BROKEN_VOICE);
});

test('the "kept, not sent" answer to the phone names no path on the laptop', { skip: SKIP }, async () => {
  const f = setup({ cloud: { enabled: false } });
  const key = recordTruth(f.db, f.live.settings, KAGGLE, { contentId: f.id, viaPhone: true }).keys.camera;
  const bytes = await recordingFile();
  const req = Object.assign(new PassThrough(), { viaPhone: true });
  const pending = post(f.router, upUrl(f.id, key), req);
  req.write(bytes.subarray(0, 100));
  await new Promise((r) => setTimeout(r, 30));
  f.change({ cloud: { enabled: true } });
  req.end(bytes.subarray(100));
  const up = await pending;
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.equal(up.body.data.promiseBroken, true);
  assert.equal(up.body.data.path, undefined);
  assert.ok(!JSON.stringify(up.body).includes(JSON.stringify(paths.data).slice(1, -1)));
});
