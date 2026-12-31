// Who reads his words is kept with each take as he was told it. When a key for Google's AI is saved later, words he was not told about do not
// go there: the first edit is made by rules, and Edit says so with the way to ask the AI. Made-up words; Google is a stand-in that counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { allTakes, HERE, addFile, filmed } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { registerEditorFirst } from '../src/web/api-editor-first.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { boundNow } from '../src/content/bound-takes.js';
import { askedNow, takesWithWords } from '../src/content/his-words.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { parseJson } from '../src/core/util.js';

const GOOGLE = { has: (n) => n === 'gemini_api_key', get: async () => 'made-up' };
const words = (...lines) => ({ source: 'Whisper', method: 'asr', clock: 'file', words: take('t', lines).words });
const FIRST = words('aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai');
const SECOND = words('dukaan ka invoice printer se nikalta hai', 'grahak ko paisa wapas turant milta');

/** A recording with two heard files; `told`: who he was told reads the words of each (undefined: an older take, nothing kept). */
function video(...told) {
  const v = filmed(HERE);
  v.ids = [FIRST, SECOND].map((transcript, i) => addFile(v, `${i}.mp4`, { transcript, ...(told[i] ? { toldReader: told[i] } : {}) }));
  return v;
}

/** Runs a job with Google's key saved; the answer is what was sent to Google. */
async function run(t, v, type, payload = {}) {
  const sent = [];
  const google = t.mock.method(globalThis, 'fetch', async (url, init) => { sent.push(`${url} ${init?.body ?? ''}`); return new Response('{"error":{"message":"made up"}}', { status: 400 }); });
  const handlers = createHandlers({ db: v.db, secrets: GOOGLE, getSettings: () => v.settings, _transcribe: async () => ({ where: 'kaggle', transcribed: 2 }) });
  try { await handlers[type]({ contentId: v.contentId, ...(type === 'takes.transcribe' ? { only: allTakes(v), bound: boundNow(v.db, v.settings, v.contentId) } : {}), ...payload }, { log: () => {}, heartbeat: () => {}, signal: null, job: { id: 'job_t' } }); } finally { google.mock.restore(); }
  assert.ok(currentVersion(v.db, v.contentId).package.takePlan, 'the first edit is made either way');
  return sent.filter((line) => line.includes('dukaan'));
}

async function call(v, method, url, body) {
  const router = createRouter();
  const ctx = { db: v.db, secrets: GOOGLE, getSettings: () => v.settings };
  registerTakes(router, ctx);
  registerEditorFirst(router, ctx);
  const { handler, params } = router.match(method, url);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(text) { reply.data = JSON.parse(text).data; } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  try { await handler(req, res, params, new URL(url, 'http://127.0.0.1')); } catch (err) { fail(res, err); }
  return reply;
}
/** What the page showed of the takes: it is sent back with a press. */
const asksOf = async (v) => (await call(v, 'GET', `/api/content/${v.contentId}/takes`)).data.asks;
const toldNow = (v) => v.ids.map((id) => parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json).toldReader);
const notAsked = async (v) => (await call(v, 'GET', `/api/content/${v.contentId}/takes`)).data.aiNotAsked;

test('he read "Google\'s free AI": it reads the words', async (t) => {
  const v = video('google', 'google');
  assert.ok((await run(t, v, 'takes.transcribe')).length > 0);
  assert.equal(await notAsked(v), false);
});

test('he read that no AI, or the AI here, reads them, and Google\'s key was saved later: the edit is made by rules, and Edit can say so', async (t) => {
  for (const reader of ['none', 'here']) {
    const v = video(reader, reader);
    assert.deepEqual(await run(t, v, 'takes.transcribe'), []);
    assert.equal(await notAsked(v), true);
  }
});

test('one file of two was promised: the words of both would go, so none go', async (t) => {
  assert.deepEqual(await run(t, video('none', 'google'), 'takes.transcribe'), []);
});

test('takes from before this was kept: he was never told, so nothing goes, and Edit says how to ask the AI', async (t) => {
  const v = video();
  assert.deepEqual(await run(t, v, 'takes.transcribe'), []);
  assert.equal(await notAsked(v), true);
});

test('"Make my first edit" keeps to it too', async (t) => {
  const make = (v) => run(t, v, 'editor.first-edit', { ai: true, asked: askedNow(v.db, v.settings, v.contentId) });
  assert.deepEqual(await make(video('none', 'none')), []);
  assert.ok((await make(video('google', 'google'))).length > 0);
});

test('an edit of his own: nothing about an AI that would not be asked', async (t) => {
  const v = video('none', 'none');
  await run(t, v, 'takes.transcribe');
  addVersion(v.db, v.contentId, currentVersion(v.db, v.contentId).package, { createdBy: 'owner', note: 'his own', actor: 'owner' });
  assert.equal(await notAsked(v), false);
});

test('a press says who reads the words now: that holds for the files it names, and the AI is asked once all are named', async (t) => {
  const v = video('none', 'none');
  await run(t, v, 'takes.transcribe');
  const press = async (body) => { const got = await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { ...body, asks: await asksOf(v) }); v.db.run("UPDATE jobs SET status = 'succeeded'"); return got; }; // its job is done before the next one
  assert.equal((await press({ again: [v.ids[0]], reader: 'google' })).status, 202);
  assert.deepEqual(toldNow(v), ['google', 'none']);
  assert.equal(await notAsked(v), true, 'the other file still holds it back');
  assert.equal((await press({ again: [v.ids[1]], reader: 'google' })).status, 202);
  assert.deepEqual(toldNow(v), ['google', 'google']);
  assert.equal(await notAsked(v), false, 'the line goes: the AI is asked now');
  assert.ok((await run(t, v, 'takes.transcribe')).length > 0);
});

test('a press that does not say it changes nothing, and one that says something else is refused', async () => {
  const v = video('none', 'google');
  assert.equal((await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { takeIds: [], asks: await asksOf(v) })).status, 202);
  assert.deepEqual(toldNow(v), ['none', 'google']);
  assert.equal((await call(v, 'POST', `/api/content/${v.contentId}/takes/transcribe`, { reader: 'everyone' })).status, 422);
});

test('"Make my first edit" says it with the press', async () => {
  const v = video('none', 'none');
  const make = (body) => call(v, 'POST', `/api/content/${v.contentId}/editor/first/make`, body);
  assert.equal((await make({ ai: true, reader: 'everyone' })).status, 422);
  assert.equal((await make({ ai: true, reader: 'google', takeIds: takesWithWords(v.db, v.contentId), asks: await asksOf(v) })).status, 202);
  assert.deepEqual(toldNow(v), ['google', 'google']);
});
