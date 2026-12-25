// The promise lives with the take: stored in the asset's own meta when the upload is stored, read back by every step that sends or renders
// (a job payload can lose it at any hand-over). Real joins through setPresenter (lines and points), the real handlers, no network: Kaggle is a
// spy (_transcribe) or a stub client, the render is a spy (_renderContent) or ends before any cloud batch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerContent } from '../src/web/api-content.js';
import { addVersion, createContentItem, currentVersion, getItem } from '../src/content/store.js';
import { queueUploadChain } from '../src/content/recording-route.js';
import { recordTruth } from '../src/content/record-truth.js';
import { joinPlannedTakes, planJoins, transcribeTakes } from '../src/content/takes-job.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';

const SKIP = !ffmpegVersion() && 'FFmpeg not installed';
const LINES = ['Claude ne police ko ek fake tip bhej di.', 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.', 'Comment mein batao aap kya karte ho.'];
const CTX = { log: () => {}, heartbeat: () => {} };
const jobsOf = (db, type) => db.all('SELECT * FROM jobs WHERE type = ? ORDER BY created_at', type).map((j) => ({ ...j, payload: parseJson(j.payload_json, {}) }));

/** The accounts: only slot 2 has a token and Transcribe uses it, so the sound may go to Kaggle but a render may not (kaggle|false); adding slot 1 turns cloud rendering on (kaggle|true). */
function accounts() {
  const tokens = new Set(['kaggle_api_token_2']);
  return { tokens, secrets: { has: (n) => tokens.has(n), get: async () => 'KGAT_test' } };
}
const cloudSettings = (db, extra = {}) => settingsFor(db, { cloud: { enabled: true, accounts: { ...settingsFor(db).cloud.accounts, transcribe: 2 } }, production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' }, ...extra });

const said = (text, t0) => text.replace(/[.,]/g, '').split(' ').map((w, i) => ({ text: w, start: Math.round((t0 + i * 0.42) * 1000) / 1000, end: Math.round((t0 + i * 0.42 + 0.3) * 1000) / 1000 }));
async function takeFile(words, seconds) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('ast')}.mp4`);
  const on = words.map((w) => `between(t,${w.start},${w.end})`).join('+');
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=gray:s=360x640:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*(${on})':s=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return file;
}
function video(db, settings) {
  const item = createContentItem(db, { title: 'Takes', series: 'ai-in-30', pillar: 'news' });
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: ['hook', 'ctx', 'cta'][i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [] };
  });
  addVersion(db, item.id, { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) }, { createdBy: 'test' });
  return item.id;
}
/** One take of the video: a row with its transcript (heard already) and, when given, the promise stored with it as the upload route stores it. */
function addTake(db, contentId, file, words, seconds, promise) {
  const id = newId('ast');
  const meta = { transcript: { source: 'test', method: 'asr', clock: 'file', words }, takeLook: { seconds, offset: 0, lufs: -20 }, ...(promise ? { promise } : {}) };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, file, `${id}.mp4`, contentId, nowIso(), JSON.stringify(meta));
  return id;
}
/** Three takes that each say one line, so a join uses every one of them. */
async function threeTakes(db, id, promises) {
  const out = [];
  for (const [i, line] of LINES.entries()) {
    const words = said(line, 0.5);
    out.push(addTake(db, id, await takeFile(words, 8), words, 8, promises[i]));
  }
  return out;
}

test('the exact sequence: A (promised: not rendered in the cloud) is running, Kaggle rendering is switched on, B is uploaded; the joined video still renders on this PC', { skip: SKIP }, async () => {
  const db = freshDb();
  const { tokens, secrets } = accounts();
  const settings = cloudSettings(db);
  const id = video(db, settings);
  const wordsA = [...said(LINES[0], 0.5), ...said(LINES[1], 5)];
  const wordsB = said(LINES[2], 0.5);
  const A = addTake(db, id, await takeFile(wordsA, 12), wordsA, 12, 'kaggle|false');
  const fileB = await takeFile(wordsB, 8);
  const sent = [];
  let B = null;
  const handlers = createHandlers({ db, secrets, getSettings: () => settingsFor(db), _transcribe: async (args) => {
    sent.push(args.only);
    if (args.only[0] === A) { // A is on its way: meanwhile the render is switched on in another tab, and B is uploaded under the new note
      tokens.add('kaggle_api_token');
      B = addTake(db, id, fileB, wordsB, 8, 'kaggle|true');
      queueUploadChain(db, id, { takeId: B });
    }
    return { transcribed: 1, where: 'kaggle', notKept: [], unheard: [] };
  }, _renderContent: async () => { throw new Error('rendered on this PC'); } });
  const first = queueUploadChain(db, id, { takeId: A });
  db.run("UPDATE jobs SET status = 'running' WHERE id = ?", first.id);
  assert.equal((await handlers['takes.transcribe'](first.payload ?? parseJson(first.payload_json, {}), { ...CTX, job: { id: first.id } })).next, 'takes.transcribe', 'the plan waits for the next run');
  db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", first.id);
  const next = jobsOf(db, 'takes.transcribe').find((j) => j.id !== first.id);
  db.run("UPDATE jobs SET status = 'running' WHERE id = ?", next.id);
  await handlers['takes.transcribe'](next.payload, { ...CTX, job: { id: next.id } });
  assert.deepEqual(sent, [[A], [B]]);
  const plan = jobsOf(db, 'takes.plan')[0];
  await handlers['takes.plan'](plan.payload, { ...CTX, job: { id: plan.id } });
  const join = jobsOf(db, 'takes.join')[0];
  await handlers['takes.join'](join.payload, { ...CTX, job: { id: join.id } });
  const render = jobsOf(db, 'content.render')[0];
  assert.equal(render.payload.noCloud, true, 'A\'s face is in the clip: it was promised "not in the cloud"');
  const logged = [];
  const r = await handlers['content.render'](render.payload, { ...CTX, log: (line) => logged.push(line), job: { id: render.id } }).catch((e) => ({ error: e.message }));
  assert.equal(r.error, 'rendered on this PC', 'rendered here, never sent as a cloud request');
  assert.ok(logged.some((line) => /^Cloud rendering is on, but this video is made on this PC/.test(line)), 'the job says why it did not use the cloud');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM cloud_batches').n, 0);
});

test('a join through the lines engine: the render of a video made of takes promised differently stays on this PC; all promised the cloud, it may go', { skip: SKIP }, async () => {
  for (const [promises, noCloud] of [[['kaggle|true', 'kaggle|false', 'kaggle|true'], true], [['kaggle|true', 'kaggle|true', 'kaggle|true'], undefined], [[undefined, undefined, undefined], undefined]]) {
    const db = freshDb();
    const settings = cloudSettings(db);
    const id = video(db, settings);
    await threeTakes(db, id, promises);
    await planJoins({ db, secrets: { has: () => false }, settings, contentId: id });
    await joinPlannedTakes({ db, settings, contentId: id });
    assert.equal(jobsOf(db, 'content.render')[0].payload.noCloud, noCloud, JSON.stringify(promises));
  }
});

test('a join through the points engine (the other setPresenter call) is limited the same way', { skip: SKIP }, async () => {
  const db = freshDb();
  const settings = cloudSettings(db, { aiEdit: { engine: 'points' } });
  const id = video(db, settings);
  const [A, B] = [8, 6].map(() => newId('ast'));
  fs.mkdirSync(paths.uploads, { recursive: true });
  for (const [take, seconds, promise] of [[A, 10, 'kaggle|false'], [B, 6, 'kaggle|true']]) {
    const file = path.join(paths.uploads, `${take}.mp4`);
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=gray:s=360x640:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
    db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'x', 'user_upload', 'owned', '[]', 1, ?, ?, ?)", take, file, `${take}.mp4`, id, nowIso(), JSON.stringify({ promise }));
  }
  const w = (text, t0) => text.split(' ').map((x, i) => ({ w: ` ${x}`, s: t0 + i * 0.38, e: t0 + i * 0.38 + 0.3, p: 0.9 }));
  const results = { [A]: { hindi: { words: [...w(LINES[0].replace('.', ''), 0.4), ...w('July 18 ko test mein ye hua aur kisi ko pata nahi chala', 3.2), ...w('Comment mein batao aap kya karte ho', 7.2)] } }, [B]: { hindi: { words: w('July 18 ko test mein ye hua aur kisi ko pata nahi chala', 0.5) } } };
  await transcribeTakes({ db, secrets: { has: () => false }, settings, contentId: id, kaggleClient: {}, asr: async () => ({ results, cleanup: null }) });
  await planJoins({ db, secrets: { has: () => false }, settings, contentId: id });
  await joinPlannedTakes({ db, settings, contentId: id });
  assert.equal(jobsOf(db, 'content.render')[0].payload.noCloud, true);
});

test('two batches: each job asks for the promises of ITS takes only, read from the takes (not from a payload)', async () => {
  const db = freshDb();
  const { secrets } = accounts();
  const settings = cloudSettings(db); // now: kaggle|false
  const id = video(db, settings);
  const file = path.join(paths.uploads, 'x.mp4');
  const a = addTake(db, id, file, [], 1, 'kaggle|false');
  const b = addTake(db, id, file, [], 1, 'pc|false'); // promised "heard on this laptop"
  const calls = [];
  const handlers = createHandlers({ db, secrets, getSettings: () => settingsFor(db), _transcribe: async (args) => { calls.push(args.only); return { transcribed: 0, where: null, cleanup: null, notKept: [], unheard: [] }; } });
  const one = queueUploadChain(db, id, { takeId: a });
  db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", one.id);
  const two = queueUploadChain(db, id, { takeId: b });
  const run = (job) => handlers['takes.transcribe'](parseJson(db.get('SELECT payload_json FROM jobs WHERE id = ?', job.id).payload_json, {}), { ...CTX, job: { id: job.id } });
  await run(one);
  const held = await run(two);
  assert.deepEqual(calls, [[a]], 'the first batch goes; the second held: its own take was promised the laptop');
  assert.equal(held.chainStopped, 'promise_changed');
});

test('a take with no stored promise (an older upload) behaves as it does live today', async () => {
  const db = freshDb();
  const { secrets } = accounts();
  const settings = cloudSettings(db);
  const id = video(db, settings);
  const a = addTake(db, id, path.join(paths.uploads, 'x.mp4'), [], 1, null);
  const calls = [];
  const handlers = createHandlers({ db, secrets, getSettings: () => settingsFor(db), _transcribe: async (args) => { calls.push(args.only); return { transcribed: 0, where: null, cleanup: null, notKept: [], unheard: [] }; } });
  const job = queueUploadChain(db, id, { takeId: a });
  await handlers['takes.transcribe'](parseJson(job.payload_json, {}), { ...CTX, job: { id: job.id } });
  assert.deepEqual(calls, [[a]]);
});

test('restart between store and queue: the promise is in the database, so a job queued later by a fresh process still holds', async () => {
  const db = freshDb();
  const { secrets } = accounts();
  const settings = cloudSettings(db);
  const id = video(db, settings);
  const a = addTake(db, id, path.join(paths.uploads, 'x.mp4'), [], 1, 'pc|false'); // stored; the process stops here, before the job is queued
  const { openDatabase } = await import('../src/db/database.js');
  const again = openDatabase(db.get('PRAGMA database_list').file);
  const job = queueUploadChain(again, id, { takeId: a }); // the next start queues it
  const calls = [];
  const handlers = createHandlers({ db: again, secrets, getSettings: () => settingsFor(again), _transcribe: async (args) => { calls.push(args.only); return {}; } });
  const out = await handlers['takes.transcribe'](parseJson(again.get('SELECT payload_json FROM jobs WHERE id = ?', job.id).payload_json, {}), { ...CTX, job: { id: job.id } });
  assert.equal(out.chainStopped, 'promise_changed');
  assert.equal(calls.length, 0);
  again.close();
});

async function post(router, url, req) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match('POST', u.pathname);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  try { await route.handler(req, res, route.params, u); } catch (err) { fail(res, err); }
  return reply;
}

test('the upload route stores the promise with the take (the key sent, else its own key at that moment)', { skip: SKIP }, async () => {
  const db = freshDb();
  const { secrets } = accounts();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: { has: (n) => n === 'kaggle_api_token', get: async () => 'k' } });
  const id = video(db, settings);
  const file = path.join(paths.uploads, `src-${newId('t')}.mp4`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=160x284:r=30:d=1.5', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=1.5', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  const bytes = fs.readFileSync(file);
  const send = (key) => post(router, `/api/assets?kind=take_video&content_id=${id}&usage_rights=owned&voice_consent=1&filename=r.mp4${key ? `&truth_key=${encodeURIComponent(key)}` : ''}`, Object.assign(new PassThrough().end(bytes), { viaPhone: false }));
  const keyed = await send('kaggle|true');
  const bare = await send(null);
  const meta = (r) => parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', r.body.data.id).meta_json, {});
  assert.equal(meta(keyed).promise, 'kaggle|true');
  assert.equal(meta(bare).promise, 'kaggle|true', 'no key sent: the server\'s own key of that moment');
  assert.ok(jobsOf(db, 'takes.transcribe').length >= 1);
  assert.equal(jobsOf(db, 'takes.transcribe')[0].payload.promises, undefined, 'nothing about it rides in the payload any more');
  void secrets;
});

test('a voice upload with no key still limits the render it queues (its key of that moment)', { skip: SKIP }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: false }, production: { voice: { provider: 'upload' } } });
  const router = createRouter();
  registerContent(router, { db, getSettings: () => settings, secrets: { has: () => false, get: async () => null } });
  const id = video(db, settings);
  const file = path.join(paths.uploads, `v-${newId('t')}.wav`);
  fs.mkdirSync(paths.uploads, { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=16000:d=1', file]);
  const up = await post(router, `/api/assets?kind=audio_narration&content_id=${id}&usage_rights=owned&voice_consent=1&filename=v.wav`, Object.assign(new PassThrough().end(fs.readFileSync(file)), { viaPhone: false }));
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  const render = jobsOf(db, 'content.render')[0];
  assert.ok(render, 'the video is made again with the voice');
  assert.equal(render.payload.noCloud, true);
  assert.equal(render.payload.noDeepgram, true);
  assert.equal(parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', up.body.data.id).meta_json, {}).promise, recordTruth(db, settings, { has: () => false }, { contentId: id }).keys.voice);
  void getItem; void currentVersion;
});

test('content.render with noDeepgram hands renderContent the settings without Deepgram; without it, the settings as they are', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { production: { timing: { method: 'deepgram', whisperModel: 'a/b' } }, cloud: { enabled: false } });
  const id = video(db, settings);
  const seen = [];
  const handlers = createHandlers({ db, secrets: { has: () => false, get: async () => null }, getSettings: () => settingsFor(db), _renderContent: async (args) => { seen.push(args.settings.production.timing.method); return { renderId: 'rnd_x' }; } });
  const run = (payload) => handlers['content.render']({ contentId: id, chain: false, ...payload }, { ...CTX, job: { id: 'job_r' } }).catch(() => null);
  await run({ noDeepgram: true });
  await run({});
  assert.deepEqual(seen, ['whisper', 'deepgram']);
});
