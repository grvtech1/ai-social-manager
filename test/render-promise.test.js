// "The picture stays on this laptop" holds for every render of the video: whoever queued it, whichever video the clip came from,
// and also when the recording arrived while a batch for the cloud was waiting. No test reaches Kaggle: the client is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { enqueue } from '../src/jobs/queue.js';
import { dispatchBatch, getBatch, queueCloudRender } from '../src/cloud/batches.js';
import { promisedLimits } from '../src/cloud/render-promise.js';
import { hearForCloud } from '../src/cloud/prehear.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderFingerprints } from '../src/media/render.js';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const HERE = 'kaggle|false', AWAY = 'kaggle|true'; // "sound|cloud": the picture stays here, or the page said it goes
const ctx = () => ({ log: () => {}, job: { id: newId('job') }, heartbeat: () => {} });

function setup(settingsPatch = {}) {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true }, ...settingsPatch });
  return { db, settings, handlers: createHandlers({ db, secrets: KAGGLE, getSettings: () => settings }) };
}
function video({ db, settings }) {
  const idea = getIdea('counter-arguments');
  const { id } = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, id, packageFromIdea(idea, settings), { createdBy: 'template' });
  return id;
}
function asset({ db }, contentId, kind, meta = {}, file = 'x.mp4') {
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, 'x.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    id, kind, file, contentId, nowIso(), JSON.stringify(meta));
  return id;
}
const take = (f, contentId, promise) => asset(f, contentId, 'take_video', promise ? { promise } : {});
/** The takes joined into one clip, as src/content/takes-job.js keeps it: the clip names its takes and carries no promise of its own. */
const clipOf = (f, contentId, takeIds) => asset(f, contentId, 'presenter_video', { joinedFrom: { segments: takeIds.map((takeId) => ({ sceneId: 's1', takeId, in: 0, out: 1 })) } });
const withClip = (pkg, assetId) => ({ ...pkg, presenter: { ...pkg.presenter, mode: 'camera', assetId } });
/** The first point shows this file while the voice goes on. */
const withPiece = (pkg, assetId) => ({ ...pkg, scenes: pkg.scenes.map((s, i) => (i ? s : { ...s, broll: { kind: 'recording', assetId } })) });
function show(f, contentId, assetId) {
  addVersion(f.db, contentId, withClip(currentVersion(f.db, contentId).package, assetId), { createdBy: 'owner' });
  return assetId;
}
const joined = (f, contentId, ...promises) => show(f, contentId, clipOf(f, contentId, promises.map((p) => take(f, contentId, p))));
const limits = (f, contentId, pkg = currentVersion(f.db, contentId).package) => promisedLimits(f.db, f.settings, contentId, pkg);
const batches = (db) => db.get('SELECT COUNT(*) AS n FROM cloud_batches').n;
const renders = (db) => db.all("SELECT payload_json FROM jobs WHERE type = 'content.render'").map((j) => parseJson(j.payload_json, {}));
/** Kaggle as the batch sees it: what was uploaded is counted, nothing leaves. */
function kaggle(over = {}) {
  const seen = { uploads: 0, datasets: [] };
  return { seen, whoami: async () => 'me', deleteDataset: async () => {}, uploadFile: async () => { seen.uploads += 1; return 'token'; }, createDataset: async (d) => { seen.datasets.push(d.slug); return {}; }, ...over };
}
const send = (f, batchId, client, over = {}) => dispatchBatch({ db: f.db, secrets: KAGGLE, settings: f.settings, batchId, client, ...over });

test('a render queued with no limits asks the video itself: a take promised "this laptop" is never sent', async () => {
  const f = setup();
  const away = video(f), here = video(f);
  joined(f, away, AWAY);
  joined(f, here, AWAY, HERE);
  const sent = await f.handlers['content.render']({ contentId: away, chain: true }, ctx());
  assert.equal(sent.cloud, true, 'the page said it goes to the cloud: as before');
  assert.equal(batches(f.db), 1);
  const kept = await f.handlers['content.render']({ contentId: here, chain: true }, ctx()).catch(() => null); // made here (it may fail: no real media in this test)
  assert.notEqual(kept?.cloud, true);
  assert.deepEqual(f.db.all('SELECT content_ids_json FROM cloud_batches').map((b) => JSON.parse(b.content_ids_json)), [[away]]);
});

test('"Nothing is sent anywhere" is a promise too: a take whose sound went nowhere, and a voice that was only kept', () => {
  const f = setup();
  const phone = video(f), kept = video(f), used = video(f);
  joined(f, phone, 'nowhere|true');
  asset(f, kept, 'audio_narration', { promise: 'deepgram|true|false' });
  asset(f, used, 'audio_narration', { promise: 'nowhere|true|true' }); // its words are not looked for, but the page said the video goes to Kaggle
  assert.deepEqual(limits(f, phone), { noCloud: true });
  assert.deepEqual(limits(f, kept), { noCloud: true });
  assert.deepEqual(limits(f, used), { noDeepgram: true });
});

test('a clip of another video keeps the promise of the takes it was made from', () => {
  const f = setup();
  const first = video(f), second = video(f);
  const clip = clipOf(f, first, [take(f, first, HERE)]);
  const pkg = currentVersion(f.db, second).package;
  assert.deepEqual(limits(f, second), {});
  assert.deepEqual(limits(f, second, withClip(pkg, clip)), { noCloud: true });
});

test('only what is in the picture holds: not a take left out of the join, not a picture borrowed from a video with such a take', () => {
  const f = setup();
  const first = video(f), second = video(f);
  joined(f, first, AWAY);
  take(f, first, HERE);
  const pkg = currentVersion(f.db, second).package;
  assert.deepEqual(limits(f, first), {});
  assert.deepEqual(limits(f, second, withPiece(pkg, asset(f, first, 'screen_recording'))), {});
  assert.deepEqual(limits(f, second, withPiece(pkg, take(f, first, HERE))), { noCloud: true }, 'the take itself, shown in the other video');
});

test('a take deleted after the join cannot be asked any more: its picture stays here. An older take without a promise is as before', () => {
  const f = setup();
  const gone = video(f), older = video(f);
  const id = take(f, gone, HERE);
  show(f, gone, clipOf(f, gone, [id]));
  f.db.run('DELETE FROM assets WHERE id = ?', id);
  joined(f, older, null);
  assert.deepEqual(limits(f, gone), { noCloud: true });
  assert.deepEqual(limits(f, older), {});
});

test('a voice recording promised "not to Deepgram" keeps that limit whoever queued the render', async () => {
  const f = setup({ cloud: { enabled: false }, production: { timing: { method: 'deepgram' } } });
  const told = video(f), kept = video(f);
  asset(f, told, 'audio_narration', { promise: 'deepgram|true|true' });
  asset(f, kept, 'audio_narration', { promise: 'pc|true|true' });
  assert.deepEqual(limits(f, kept), { noDeepgram: true });
  const methods = {};
  const handlers = createHandlers({ db: f.db, secrets: KAGGLE, getSettings: () => f.settings, _renderContent: async ({ contentId, settings }) => { methods[contentId] = settings.production.timing.method; throw new Error('stop here'); } });
  for (const contentId of [told, kept]) await assert.rejects(handlers['content.render']({ contentId, chain: false }, ctx()), /stop here/);
  assert.deepEqual(methods, { [told]: 'deepgram', [kept]: 'whisper' });
});

test('before a batch leaves, a voice promised "this laptop" is not heard by Deepgram either', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const f = setup();
  const settings = settingsFor(f.db, { cloud: { enabled: true }, production: { timing: { method: 'deepgram' } } });
  const wav = path.join(paths.data, 'render-promise-voice.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=1', wav]);
  const heardFor = async (promise) => {
    const id = video(f);
    asset(f, id, 'audio_narration', { promise }, wav);
    const sent = [];
    const deepgram = async (file) => { sent.push(file); return { engine: 'test', words: [{ text: 'hello', start: 0.1, end: 0.4 }] }; };
    await hearForCloud({ db: f.db, secrets: { has: () => true, get: async () => 'dg_test' }, settings, contentIds: [id], deepgram });
    return sent.length;
  };
  assert.equal(await heardFor('deepgram|true|true'), 1, 'the page said Deepgram: as before');
  assert.equal(await heardFor('pc|true|true'), 0, 'the page said this laptop');
});

test('a recording that arrives while the batch waits: the video is left out, nothing is uploaded, and it is made on this PC', async () => {
  const f = setup();
  const id = video(f);
  const batchId = queueCloudRender(f.db, f.settings, id);
  joined(f, id, HERE);
  const client = kaggle(), said = [];
  assert.deepEqual(await send(f, batchId, client, { log: (m) => said.push(m) }), { empty: true });
  assert.equal(client.seen.uploads, 0);
  assert.deepEqual(renders(f.db), [{ contentId: id, chain: true, local: true }]);
  assert.match(said.join('\n'), /made on this PC/);
});

test('a recording that arrives while the voices are heard is found before the job file is made', async () => {
  const f = setup({ production: { timing: { method: 'deepgram' } } });
  const id = video(f);
  const batchId = queueCloudRender(f.db, f.settings, id);
  let arrived = 0;
  const secrets = { ...KAGGLE, has: (n) => { if (n === 'deepgram_api_key' && !arrived++) joined(f, id, HERE); return KAGGLE.has(n); } };
  const client = kaggle();
  assert.deepEqual(await send(f, batchId, client, { secrets }), { empty: true });
  assert.equal(arrived, 1);
  assert.equal(client.seen.uploads, 0);
  assert.deepEqual(renders(f.db), [{ contentId: id, chain: true, local: true }]);
});

test('a batch of two: the promised video is made here and the other one goes, alone in the job file', async () => {
  const f = setup();
  const here = video(f), away = video(f);
  fs.mkdirSync(paths.uploads, { recursive: true });
  const wav = path.join(paths.uploads, 'render-promise-away.wav');
  fs.writeFileSync(wav, 'RIFF fake wav');
  asset(f, away, 'audio_narration', { promise: 'pc|true|true' }, wav);
  const batchId = queueCloudRender(f.db, f.settings, here);
  assert.equal(queueCloudRender(f.db, f.settings, away), batchId);
  joined(f, here, HERE);
  const client = kaggle();
  const out = await send(f, batchId, client);
  assert.equal(out.videos, 1);
  assert.equal(client.seen.uploads, 1);
  const batch = getBatch(f.db, batchId);
  assert.deepEqual([batch.contentIds, batch.sent.map((s) => s.contentId)], [[away], [away]]);
  assert.deepEqual(renders(f.db), [{ contentId: here, chain: true, local: true }]);
});

test('a video already asked for here, or already made, is not made a second time', async () => {
  const f = setup();
  const asked = video(f), made = video(f);
  const batchId = queueCloudRender(f.db, f.settings, asked);
  queueCloudRender(f.db, f.settings, made);
  joined(f, asked, HERE);
  joined(f, made, HERE);
  enqueue(f.db, { type: 'content.render', payload: { contentId: asked, chain: true, noCloud: true }, idempotencyKey: 'render:its-own-change' });
  const file = path.join(paths.data, 'render-promise-made.mp4');
  fs.writeFileSync(file, 'x');
  f.db.run("INSERT INTO renders (id, content_id, version_id, status, fingerprint, video_path, timings_json, created_at) VALUES (?, ?, ?, 'succeeded', ?, ?, ?, ?)",
    newId('rnd'), made, currentVersion(f.db, made).id, renderFingerprints(f.db, f.settings, made).measured, file, JSON.stringify({ captionClearance: { status: 'clear' } }), nowIso());
  assert.deepEqual(await send(f, batchId, kaggle()), { empty: true });
  assert.deepEqual(renders(f.db), [{ contentId: asked, chain: true, noCloud: true }]);
});

test('a promised video that still waits for his voice recording is held, not queued', async () => {
  const f = setup({ production: { voice: { provider: 'upload' } } });
  const id = video(f);
  const batchId = queueCloudRender(f.db, f.settings, id);
  addVersion(f.db, id, withPiece(currentVersion(f.db, id).package, take(f, id, HERE)), { createdBy: 'owner' }); // his take shows one point; the voice is still to come
  assert.deepEqual(limits(f, id), { noCloud: true });
  assert.deepEqual(await send(f, batchId, kaggle()), { empty: true });
  assert.deepEqual(renders(f.db), []);
  assert.equal(f.db.get('SELECT state_reason FROM content_items WHERE id = ?', id).state_reason, 'Waiting for your voice recording');
});

test('a cut-off upload that ends with nothing to send: what it left on Kaggle is looked for again until it is gone', async () => {
  const f = setup();
  const id = video(f);
  const batchId = queueCloudRender(f.db, f.settings, id);
  f.db.run("UPDATE cloud_batches SET status = 'uploading', owner = 'me', dataset_ref = 'me/asm-job-left' WHERE id = ?", batchId);
  joined(f, id, HERE);
  const offline = async () => { throw Object.assign(new Error('no connection'), { retryable: true }); };
  assert.deepEqual(await send(f, batchId, kaggle({ deleteDataset: offline, datasetStatus: offline })), { empty: true });
  const batch = getBatch(f.db, batchId);
  assert.equal(batch.status, 'done');
  assert.match(batch.cleanupPending.join('\n'), /me\/asm-job-left/);
  assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'cloud.poll' AND status = 'queued'").n, 1);
});
