// P1C, PR C1: POST /api/recordings starts a recording-first video (src/web/api-recordings.js). The body is checked by a
// strict zod schema, the answer is the usual { ok, data, error } envelope, a write needs the CSRF token and the phone is
// refused (the upload that follows sends his recording to Kaggle: the laptop's job). Then his upload of the recording
// (POST /api/assets, kind take_video) starts the chain at once: one file is the whole recording.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { createRouter, createGuard, fail } from '../src/web/http.js';
import { registerRecordings } from '../src/web/api-recordings.js';
import { registerContent } from '../src/web/api-content.js';
import { phoneBlocked } from '../src/web/phone.js';
import { SESSION_COOKIE } from '../src/web/session.js';
import { currentVersion, getItem, addVersion, createContentItem } from '../src/content/store.js';
import { isRecordingOrigin } from '../src/content/recording-package.js';
import { UPLOAD_SETTLE_MS } from '../src/content/recording-route.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { newId, parseJson } from '../src/core/util.js';

const KAGGLE = { has: (n) => n === 'kaggle_api_token', get: async () => 'KGAT_test' };

/** Calls one route as the server does: its answer, or the error envelope the server sends for a refusal. */
async function call(router, method, url, body) {
  const u = new URL(url, 'http://127.0.0.1');
  const route = router.match(method, u.pathname);
  assert.ok(route, `no route for ${method} ${u.pathname}`);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(value) { reply.body = JSON.parse(value); } };
  const req = Buffer.isBuffer(body) ? Readable.from([body]) : Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  try {
    await route.handler(req, res, route.params, u);
  } catch (err) {
    fail(res, err);
  }
  return reply;
}

function setup(patch = {}) {
  const db = freshDb();
  const settings = settingsFor(db, patch);
  const router = createRouter();
  registerRecordings(router, { db, getSettings: () => settings });
  return { db, settings, router };
}

test('POST /api/recordings: 201 with { ok, data: { contentId, versionId }, error: null }; the video is made from his recording', async () => {
  const { db, router } = setup();
  const reply = await call(router, 'POST', '/api/recordings', { title: '  Gemini in one minute ', language: 'hinglish' });
  assert.equal(reply.status, 201);
  assert.deepEqual(Object.keys(reply.body).sort(), ['data', 'error', 'ok']);
  assert.equal(reply.body.ok, true);
  assert.equal(reply.body.error, null);
  const { contentId, versionId } = reply.body.data;
  assert.deepEqual(Object.keys(reply.body.data).sort(), ['contentId', 'versionId']);
  assert.equal(getItem(db, contentId).title, 'Gemini in one minute');
  assert.equal(currentVersion(db, contentId).id, versionId);
  assert.ok(isRecordingOrigin(currentVersion(db, contentId).package));
  const plain = await call(router, 'POST', '/api/recordings', {});
  assert.equal(plain.status, 201);
  assert.equal(currentVersion(db, plain.body.data.contentId).package.language, 'hinglish', 'Hinglish by default');
  const none = await call(router, 'POST', '/api/recordings');
  assert.equal(none.status, 201, 'an empty body is the defaults');
});

test('POST /api/recordings: bodies the schema refuses get a 422 envelope and make no video', async () => {
  const { db, router } = setup();
  const bad = [
    { title: 'x', extra: 1 },
    { title: '' },
    { title: '   ' },
    { title: 'x'.repeat(121) },
    { title: 42 },
    { language: 'fr' },
    { language: null },
    ['title'],
  ];
  for (const body of bad) {
    const reply = await call(router, 'POST', '/api/recordings', body);
    assert.equal(reply.status, 422, JSON.stringify(body));
    assert.deepEqual([reply.body.ok, reply.body.data, typeof reply.body.error?.message], [false, null, 'string'], JSON.stringify(body));
  }
  const notJson = await call(router, 'POST', '/api/recordings', '{nope');
  assert.equal(notJson.status, 400);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_items').n, 0);
});

test('POST /api/recordings refuses a title with control or hidden characters in plain words; the joiners are fine', async () => {
  const { db, router } = setup();
  const ch = (code) => String.fromCharCode(code);
  for (const title of [`Gemini${ch(0x202e)}tool`, `Bell${ch(7)}`, `Zero${ch(0x200b)}width`, `Line${ch(10)}break`]) {
    const reply = await call(router, 'POST', '/api/recordings', { title });
    assert.equal(reply.status, 422, JSON.stringify(title));
    assert.match(reply.body.error.message, /hidden or control characters/);
  }
  assert.equal(db.get('SELECT COUNT(*) AS n FROM content_items').n, 0);
  const joined = `क्${ch(0x200d)}ष tool`;
  const ok = await call(router, 'POST', '/api/recordings', { title: joined });
  assert.equal(ok.status, 201);
  assert.equal(getItem(db, ok.body.data.contentId).title, joined);
});

test('POST /api/recordings needs the CSRF token on the laptop and is refused from the phone (403)', () => {
  const guard = createGuard({ port: 8787, csrfToken: 'csrf', sessionKey: 'sk', phone: { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) } });
  const laptop = (headers) => ({ method: 'POST', headers: { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787', cookie: `${SESSION_COOKIE}=sk`, ...headers } });
  assert.throws(() => guard(laptop({}), '/api/recordings'), (e) => e.status === 403 && e.code === 'csrf');
  assert.throws(() => guard(laptop({ 'x-csrf-token': 'wrong' }), '/api/recordings'), (e) => e.status === 403 && e.code === 'csrf');
  assert.deepEqual(guard(laptop({ 'x-csrf-token': 'csrf' }), '/api/recordings'), { viaPhone: false });
  const phone = { method: 'POST', headers: { host: 'laptop.tail.ts.net', origin: 'https://laptop.tail.ts.net', 'x-csrf-token': 'csrf' } };
  assert.throws(() => guard(phone, '/api/recordings'), (e) => e.status === 403 && e.code === 'laptop_only');
  assert.equal(phoneBlocked('POST', '/api/recordings'), true);
});

/** A short camera recording (picture and sound) as his phone or laptop makes one. */
async function recordingFile() {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `src-${newId('t')}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=160x284:r=30:d=1.5', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=1.5', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return fs.readFileSync(file);
}

test('his recording uploaded into a recording item waits the usual settle time before Kaggle, like any take', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const router = createRouter();
  registerRecordings(router, { db, getSettings: () => settings });
  registerContent(router, { db, getSettings: () => settings, secrets: KAGGLE });
  const bytes = await recordingFile();
  const made = (await call(router, 'POST', '/api/recordings', { title: 'Upload test' })).body.data;
  const upload = (id) => call(router, 'POST', `/api/assets?kind=take_video&content_id=${id}&usage_rights=owned&voice_consent=1&filename=rec.mp4`, bytes);
  const before = Date.now();
  const up = await upload(made.contentId);
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  const startsIn = Date.parse(up.body.data.aiEditStarts) - before;
  assert.ok(startsIn >= UPLOAD_SETTLE_MS - 1000, `starts in ${startsIn} ms: time to mark a part never to use, or press Not now`);
  assert.equal(up.body.data.aiEditWaits, undefined);
  const job = db.get("SELECT * FROM jobs WHERE type = 'takes.transcribe' AND json_extract(payload_json, '$.contentId') = ?", made.contentId);
  assert.equal(parseJson(job.payload_json, {}).chain, true);
  const idea = getIdea('counter-arguments');
  const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
  addVersion(db, item.id, packageFromIdea(idea, settings), { createdBy: 'template' });
  const t0 = Date.now();
  const scripted = await upload(item.id);
  assert.ok(Date.parse(scripted.body.data.aiEditStarts) - t0 >= UPLOAD_SETTLE_MS - 1000, 'a script video keeps its settle time');
});

test('he leaves while the app still checks his first file: the empty video is taken back, and the file does not stay without one', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: true } });
  const router = createRouter();
  registerRecordings(router, { db, getSettings: () => settings, secrets: KAGGLE });
  registerContent(router, { db, getSettings: () => settings, secrets: KAGGLE });
  const bytes = await recordingFile();
  const kept = () => fs.readdirSync(paths.uploads).filter((name) => name.startsWith('ast_')).sort();
  const before = kept();
  const made = (await call(router, 'POST', '/api/recordings', { firstEdit: 'all' })).body.data;
  const upload = call(router, 'POST', `/api/assets?kind=take_video&content_id=${made.contentId}&usage_rights=owned&voice_consent=1&filename=rec.mp4`, bytes);
  assert.equal((await call(router, 'DELETE', `/api/recordings/${made.contentId}`)).status, 200);
  assert.equal((await upload).status, 404);
  assert.deepEqual([db.get('SELECT COUNT(*) AS n FROM assets').n, kept()], [0, before]);
});

test('with Kaggle off, his recording upload answers what to do and the video says it too', { skip: !ffmpegVersion() && 'FFmpeg not installed' }, async () => {
  const db = freshDb();
  const settings = settingsFor(db, { cloud: { enabled: false } });
  const router = createRouter();
  registerRecordings(router, { db, getSettings: () => settings });
  registerContent(router, { db, getSettings: () => settings, secrets: KAGGLE });
  const bytes = await recordingFile();
  const made = (await call(router, 'POST', '/api/recordings', {})).body.data;
  const up = await call(router, 'POST', `/api/assets?kind=take_video&content_id=${made.contentId}&usage_rights=owned&voice_consent=1&filename=rec.mp4`, bytes);
  assert.equal(up.status, 201, JSON.stringify(up.body.error));
  assert.equal(up.body.data.aiEditStarts, undefined);
  assert.equal(up.body.data.aiEditWaits, 'Turn on Kaggle in Setup to transcribe your recording.');
  assert.equal(getItem(db, made.contentId).state_reason, 'Turn on Kaggle in Setup to transcribe your recording.');
});
