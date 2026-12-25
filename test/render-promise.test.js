// "The picture stays on this laptop" holds for every render of the video: whoever queued it, whichever video the clip came from,
// and also when the recording arrived while a batch for the cloud was waiting. No test reaches Kaggle: the client here fails on any upload.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { dispatchBatch, queueCloudRender } from '../src/cloud/batches.js';
import { promisedLimits } from '../src/cloud/render-promise.js';
import { hearForCloud } from '../src/cloud/prehear.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const HERE = 'kaggle|false', AWAY = 'kaggle|true'; // "sound|cloud": the picture stays here, or the page said it goes
const ctx = () => ({ log: () => {}, job: { id: newId('job') }, heartbeat: () => {} });

function setup() {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  return { db, settings, handlers: createHandlers({ db, secrets: KAGGLE, getSettings: () => settings }) };
}
function video({ db, settings }) {
  const idea = getIdea('counter-arguments');
  const { id } = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, id, packageFromIdea(idea, settings), { createdBy: 'template' });
  return id;
}
function asset({ db }, contentId, kind, promise) {
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, 'x.mp4', 'x.mp4', 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)",
    id, kind, contentId, nowIso(), JSON.stringify(promise ? { promise } : {}));
  return id;
}
const batches = (db) => db.get('SELECT COUNT(*) AS n FROM cloud_batches').n;
const renders = (db) => db.all("SELECT payload_json FROM jobs WHERE type = 'content.render'").map((j) => parseJson(j.payload_json, {}));

test('a render queued with no limits asks the video itself: a take promised "this laptop" is never sent', async () => {
  const f = setup();
  const away = video(f), here = video(f);
  asset(f, away, 'take_video', AWAY);
  asset(f, here, 'take_video', AWAY);
  asset(f, here, 'take_video', HERE);
  const sent = await f.handlers['content.render']({ contentId: away, chain: true }, ctx());
  assert.equal(sent.cloud, true, 'the page said it goes to the cloud: as before');
  assert.equal(batches(f.db), 1);
  const kept = await f.handlers['content.render']({ contentId: here, chain: true }, ctx()).catch(() => null); // made here (it may fail: no real media in this test)
  assert.notEqual(kept?.cloud, true);
  assert.deepEqual(f.db.all('SELECT content_ids_json FROM cloud_batches').map((b) => JSON.parse(b.content_ids_json)), [[away]]);
});

test('a clip of another video keeps the promise of the takes it was made from', () => {
  const f = setup();
  const first = video(f), second = video(f);
  asset(f, first, 'take_video', HERE);
  const clip = asset(f, first, 'presenter_video', null); // the joined clip: it carries no promise of its own
  const pkg = currentVersion(f.db, second).package;
  assert.deepEqual(promisedLimits(f.db, f.settings, second, pkg), {});
  assert.deepEqual(promisedLimits(f.db, f.settings, second, { ...pkg, presenter: { ...pkg.presenter, assetId: clip } }), { noCloud: true });
});

test('a voice recording promised "not to Deepgram" keeps that limit whoever queued the render', () => {
  const f = setup();
  const id = video(f), pkg = currentVersion(f.db, id).package;
  asset(f, id, 'audio_narration', 'pc|true|true');
  assert.deepEqual(promisedLimits(f.db, f.settings, id, pkg), { noDeepgram: true });
});

test('before a batch leaves, a voice promised "this laptop" is not heard by Deepgram either', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const f = setup();
  const settings = settingsFor(f.db, { cloud: { enabled: true }, production: { timing: { method: 'deepgram' } } });
  const wav = path.join(paths.data, 'render-promise-voice.wav');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=1', wav]);
  const heardFor = async (promise) => {
    const id = video(f);
    f.db.run('UPDATE assets SET path = ? WHERE id = ?', wav, asset(f, id, 'audio_narration', promise));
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
  asset(f, id, 'take_video', HERE);
  const uploads = [];
  const client = { whoami: async () => 'me', deleteDataset: async () => {}, uploadFile: async (file) => { uploads.push(file); throw new Error('must not send'); } };
  const said = [];
  const out = await dispatchBatch({ db: f.db, secrets: KAGGLE, settings: f.settings, batchId, client, log: (m) => said.push(m) });
  assert.deepEqual(out, { empty: true });
  assert.deepEqual(uploads, []);
  assert.deepEqual(renders(f.db), [{ contentId: id, chain: true, local: true }]);
  assert.match(said.join('\n'), /made on this PC/);
});
