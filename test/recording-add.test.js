// The server side of "Edit your recording": a new video made from files he filmed. The first edit of such a video reads every
// take whatever the setting says; what leaves the laptop is said before the video exists; the run that waits for more files can
// start at once; a recording that never got a file is taken back; one take may be 2 GB.
import { freshDb, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRouter, fail } from '../src/web/http.js';
import { registerRecordings } from '../src/web/api-recordings.js';
import { registerContent } from '../src/web/api-content.js';
import { registerTakes } from '../src/web/api-takes.js';
import { phoneBlocked } from '../src/web/phone.js';
import { REQUEST_TIME_MS } from '../src/web/http.js';
import { paths } from '../src/config.js';
import { currentVersion, getItem } from '../src/content/store.js';
import { createRecording, firstEditAhead, meaningForRecording, startRecordingEdit } from '../src/content/recording-start.js';
import { queueUploadChain, UPLOAD_SETTLE_MS } from '../src/content/recording-route.js';
import { newId, nowIso } from '../src/core/util.js';
import { take } from './first-edit-helpers.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };
const GOOGLE = { has: (n) => n === 'kaggle_api_token' || n === 'gemini_api_key', get: async () => 'k' };
const NONE = { has: () => false, get: async () => null };
const CLOUD = { cloud: { enabled: true } };

const FIRST = ['aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai', 'agle hafte phir milenge dosto'];
const SECOND = ['dukaan ka invoice printer se nikalta hai', 'grahak ko paisa wapas turant milta', 'agle hafte phir milenge dosto'];

/** Calls one route as the server does: its answer, or the error envelope of a refusal. */
async function call(router, method, url, body, extra = {}) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Object.assign(body instanceof EventEmitter ? body : Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), extra);
  try { await route.handler(req, res, route.params, u); } catch (err) { fail(res, err); }
  return reply;
}

function app(patch = {}, secrets = KAGGLE) {
  const db = freshDb();
  const settings = settingsFor(db, patch);
  const ctx = { db, getSettings: () => settings, secrets };
  const router = createRouter();
  registerRecordings(router, ctx);
  registerContent(router, ctx);
  registerTakes(router, ctx);
  return { db, settings, router };
}

let order = 0;
/** A heard take of the video: a row only (no file is read), newer than the one before it. */
function addTake(db, contentId, sentences) {
  const id = newId('ast');
  const meta = { takeLook: { seconds: 65 }, transcript: { source: 'Whisper', method: 'asr', clock: 'file', words: take(id, sentences).words } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, 'recording.mp4', ?, 'upload', 'owned', '[]', 1, ?, ?, ?)",
    id, path.join(paths.uploads, `${id}.mp4`), id, contentId, new Date(Date.parse(nowIso()) + (order += 1) * 1000).toISOString(), JSON.stringify(meta));
  return id;
}
const takesUsed = (db, id) => [...new Set(currentVersion(db, id).package.takePlan.lineChoices.map((c) => c.takeId))];
const chainJobs = (db) => db.all("SELECT * FROM jobs WHERE type = 'takes.transcribe' ORDER BY rowid");
const videos = (db) => db.get('SELECT COUNT(*) AS n FROM content_items').n;

// ── The first edit is made from every take ────────────────────────────────────

test('a recording made to be edited from all takes keeps that choice with it, and not in his settings', async () => {
  const { db, settings, router } = app();
  assert.equal(settings.aiEdit.firstEdit, 'newest');
  const reply = await call(router, 'POST', '/api/recordings', { title: 'Shop talk', firstEdit: 'all' });
  assert.equal(reply.status, 201);
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['contentId', 'versionId']);
  assert.equal(currentVersion(db, reply.body.data.contentId).package.generation.firstEdit, 'all');
  assert.equal(settings.aiEdit.firstEdit, 'newest');
  const plain = await call(router, 'POST', '/api/recordings', { title: 'Shop talk' });
  assert.equal('firstEdit' in currentVersion(db, plain.body.data.contentId).package.generation, false, 'a call that does not ask stays as it was');
  for (const firstEdit of ['newest', 'yes', true, null]) assert.equal((await call(router, 'POST', '/api/recordings', { firstEdit })).status, 422, String(firstEdit));
});

test('its first edit reads every take whatever the setting says, and so does the next one after a later take', async () => {
  const { db, settings } = app();
  const { contentId } = createRecording(db, settings, { title: 'Shop talk', firstEdit: 'all' });
  const a = addTake(db, contentId, FIRST);
  const b = addTake(db, contentId, SECOND);
  const asked = [];
  assert.equal(await meaningForRecording({ db, secrets: NONE, settings, contentId, ask: async (q) => { asked.push(q.lines.length); return null; } }), null);
  assert.deepEqual(asked, [6], 'the reader of his words is asked about every sentence');
  const ahead = await firstEditAhead({ db, contentId });
  assert.equal(ahead?.step, 'makeFirstEdit');
  assert.equal(startRecordingEdit(db, contentId, () => {}, { ahead }).editReady, true);
  assert.deepEqual(takesUsed(db, contentId), [a, b]);
  const c = addTake(db, contentId, ['kal dukaan band rahegi dosto', ...SECOND]);
  assert.equal(startRecordingEdit(db, contentId).editReady, true);
  assert.ok(takesUsed(db, contentId).includes(c) && takesUsed(db, contentId).includes(a), 'the choice went on with the video');
});

test('a recording that did not ask follows the setting, as before', async () => {
  const { db, settings } = app();
  const { contentId } = createRecording(db, settings, { title: 'Shop talk' });
  addTake(db, contentId, FIRST);
  const b = addTake(db, contentId, SECOND);
  assert.equal(await firstEditAhead({ db, contentId }), null);
  startRecordingEdit(db, contentId);
  assert.deepEqual(takesUsed(db, contentId), [b]);
});

// ── What leaves this laptop, before a recording exists ────────────────────────

const STATES = [
  ['the words are found on Kaggle', CLOUD, KAGGLE],
  ['no Kaggle token', CLOUD, NONE],
  ['the cloud is off', { cloud: { enabled: false } }, KAGGLE],
  ['joining by itself is off', { ...CLOUD, aiEdit: { fromRecorder: false } }, KAGGLE],
  ['the points engine', { ...CLOUD, aiEdit: { engine: 'points' } }, KAGGLE],
  ['the words are found on this laptop', { ...CLOUD, production: { timing: { method: 'faster-whisper' } } }, KAGGLE],
];
for (const [name, patch, secrets] of STATES) {
  test(`before a recording exists the page gets the answer a new recording would get: ${name}`, async () => {
    const { db, settings, router } = app(patch, secrets);
    const written = () => ['content_items', 'content_versions', 'jobs', 'audit_log'].map((table) => db.get(`SELECT COUNT(*) AS n FROM ${table}`).n);
    const was = written();
    const before = await call(router, 'GET', '/api/recordings/truth');
    assert.equal(before.status, 200);
    assert.deepEqual(written(), was, 'looking makes nothing');
    const { contentId } = createRecording(db, settings, { title: 'Shop talk', firstEdit: 'all' });
    const after = await call(router, 'GET', `/api/content/${contentId}/record-truth`);
    assert.deepEqual(before.body.data, after.body.data);
    assert.equal(before.body.data.reader, 'none');
  });
}

test('it also says who reads his words for the first edit, or that nobody does', async () => {
  const { db, router } = app(CLOUD, GOOGLE);
  const made = await call(router, 'POST', '/api/recordings', { firstEdit: 'all' });
  const plain = await call(router, 'POST', '/api/recordings', {});
  const readerFor = async (id) => (await call(router, 'GET', `/api/content/${id}/record-truth`)).body.data.reader;
  assert.equal(await readerFor(made.body.data.contentId), 'google', 'files added to it: Google reads their words too');
  assert.equal(await readerFor(plain.body.data.contentId), 'none', 'one take as it is: nobody reads the words');
  addTake(db, made.body.data.contentId, FIRST);
  assert.equal(await readerFor(made.body.data.contentId), 'google');
  const readerOf = async (patch, secrets) => (await call(app(patch, secrets).router, 'GET', '/api/recordings/truth')).body.data.reader;
  assert.equal(await readerOf(CLOUD, GOOGLE), 'google');
  assert.equal(await readerOf(CLOUD, KAGGLE), 'none');
  assert.equal(await readerOf({ ...CLOUD, aiEdit: { ai: 'local' } }, GOOGLE), 'here');
  assert.equal(await readerOf({ aiEdit: { ai: 'local' } }, GOOGLE), 'none', 'nothing finds the words by itself: nobody reads them');
  assert.equal(await readerOf({ aiEdit: { ai: 'main' } }, GOOGLE), 'none', 'the main AI may cost money: it is not asked');
});

test('on the phone the answer says so, for the page to send him to the laptop', async () => {
  const reply = await call(app(CLOUD).router, 'GET', '/api/recordings/truth', undefined, { viaPhone: true });
  assert.deepEqual([reply.body.data.soundGoes, reply.body.data.why], ['nowhere', 'phone']);
});

// ── "Start now" ───────────────────────────────────────────────────────────────

test('"Start now" brings the waiting run forward: the same run, with every take in it', async () => {
  const { db, settings, router } = app(CLOUD);
  const { contentId } = createRecording(db, settings, { firstEdit: 'all' });
  queueUploadChain(db, contentId, { takeId: 'ast_a' });
  const waiting = queueUploadChain(db, contentId, { takeId: 'ast_b' });
  assert.ok(Date.parse(waiting.run_after) > Date.now() + UPLOAD_SETTLE_MS / 2);
  const reply = await call(router, 'POST', `/api/content/${contentId}/takes/start`);
  assert.equal(reply.status, 200);
  assert.equal(reply.body.data.started, true);
  const jobs = chainJobs(db);
  assert.deepEqual(jobs.map((j) => j.id), [waiting.id], 'one job, not two');
  assert.ok(Date.parse(jobs[0].run_after) <= Date.now(), 'it may start at once');
  assert.deepEqual(JSON.parse(jobs[0].payload_json).only, ['ast_a', 'ast_b']);
});

test('after "Start now" a take that comes while the app works gets its own run and its own two minutes, as before', async () => {
  const { db, settings, router } = app(CLOUD);
  const { contentId } = createRecording(db, settings, { firstEdit: 'all' });
  const first = queueUploadChain(db, contentId, { takeId: 'ast_a' });
  await call(router, 'POST', `/api/content/${contentId}/takes/start`);
  db.run("UPDATE jobs SET status = 'running' WHERE id = ?", first.id);
  const next = queueUploadChain(db, contentId, { takeId: 'ast_b' });
  assert.notEqual(next.id, first.id);
  assert.ok(Date.parse(next.run_after) > Date.now() + UPLOAD_SETTLE_MS / 2);
});

test('"Start now" with nothing waiting starts nothing, and touches no other video and no run of another kind', async () => {
  const { db, settings, router } = app(CLOUD);
  const { contentId } = createRecording(db, settings, {});
  const other = createRecording(db, settings, {});
  const theirs = queueUploadChain(db, other.contentId, { takeId: 'ast_x' });
  const reply = await call(router, 'POST', `/api/content/${contentId}/takes/start`);
  assert.deepEqual([reply.status, reply.body.data.started], [200, false]);
  assert.deepEqual(chainJobs(db).map((j) => [j.id, j.run_after]), [[theirs.id, theirs.run_after]]);
  assert.equal((await call(router, 'POST', '/api/content/cnt_missing/takes/start')).status, 404);
});

// ── A recording that never got a file ─────────────────────────────────────────

test('a recording whose first file could not be saved is taken back: nothing is left that looks like a video', async () => {
  const { db, router } = app(CLOUD);
  const { contentId } = (await call(router, 'POST', '/api/recordings', { firstEdit: 'all' })).body.data;
  const reply = await call(router, 'DELETE', `/api/recordings/${contentId}`);
  assert.equal(reply.status, 200);
  assert.equal(videos(db), 0);
  for (const table of ['content_versions', 'state_transitions']) assert.equal(db.get(`SELECT COUNT(*) AS n FROM ${table}`).n, 0, table);
  assert.equal((await call(router, 'DELETE', `/api/recordings/${contentId}`)).status, 404);
});

test('nothing else can be taken back that way: a video with a take, with his edit, or from a script stays', async () => {
  const { db, settings, router } = app(CLOUD);
  const withTake = createRecording(db, settings, {}).contentId;
  addTake(db, withTake, FIRST);
  assert.equal((await call(router, 'DELETE', `/api/recordings/${withTake}`)).status, 409);
  startRecordingEdit(db, withTake);
  db.run('DELETE FROM assets');
  assert.equal((await call(router, 'DELETE', `/api/recordings/${withTake}`)).status, 409, 'its lines exist');
  const scripted = createRecording(db, settings, {}).contentId;
  const row = db.get('SELECT id, package_json FROM content_versions WHERE content_id = ?', scripted);
  const pkg = JSON.parse(row.package_json);
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify({ ...pkg, generation: { ...pkg.generation, provider: 'owner' } }), row.id);
  assert.equal((await call(router, 'DELETE', `/api/recordings/${scripted}`)).status, 409);
  assert.equal(videos(db), 2);
  assert.ok(getItem(db, withTake) && getItem(db, scripted));
});

// ── One take may be 2 GB ──────────────────────────────────────────────────────

/** An upload whose bytes are only counted: no 2 GB are sent in a test. */
function countedUpload() {
  const req = Object.assign(new EventEmitter(), { headers: {}, pipe() {}, unpipe() {}, resume() {}, pause() {} });
  return { req, more: (length) => req.emit('data', { length }) };
}

test('one take may be 2 GB; above it the answer says the limit in GB', async () => {
  const { db, settings, router } = app(CLOUD);
  const { contentId } = createRecording(db, settings, {});
  const upload = countedUpload();
  let answered = false;
  const answer = call(router, 'POST', `/api/assets?kind=take_video&usage_rights=owned&voice_consent=1&filename=a.mp4&content_id=${contentId}`, upload.req).finally(() => { answered = true; });
  await new Promise((r) => setTimeout(r, 20));
  upload.more(1.99e9);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(answered, false, '1.99 GB is taken');
  upload.more(0.02e9);
  const reply = await answer;
  assert.equal(reply.status, 413);
  assert.equal(reply.body.error.message, 'File larger than 2 GB');
});

test('the server gives one request the time a 2 GB file needs on a slow disk', () => {
  assert.ok(2e9 / (REQUEST_TIME_MS / 1000) < 2e6, 'under 2 MB a second is fast enough');
});

// ── The phone ─────────────────────────────────────────────────────────────────

test('from the phone a recording is not made, not taken back, and its run is not started', () => {
  assert.ok(phoneBlocked('POST', '/api/recordings'));
  assert.ok(phoneBlocked('DELETE', '/api/recordings/cnt_1'));
  assert.ok(phoneBlocked('POST', '/api/content/cnt_1/takes/start'));
  assert.ok(!phoneBlocked('GET', '/api/recordings/truth'), 'what would happen may be read');
});
