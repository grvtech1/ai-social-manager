// What the tests about "who may read the words of his recording" share (test/words-permission*.test.js): a recording with two heard files, its
// routes and jobs as the app runs them, and a network that only counts what goes out. Made-up words, no model, no key, no real AI.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { HERE, addFile, allTakes, filmed } from './heard-here-helpers.js';
import { take } from './first-edit-helpers.js';
import { createRouter, fail } from '../src/web/http.js';
import { registerTakes } from '../src/web/api-takes.js';
import { registerEditorFirst } from '../src/web/api-editor-first.js';
import { registerEditorPropose } from '../src/web/api-editor-propose.js';
import { registerStoryboard } from '../src/web/api-storyboard.js';
import { registerPresenter } from '../src/web/api-presenter.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { boundNow } from '../src/content/bound-takes.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { parseJson } from '../src/core/util.js';

export const GOOGLE = 'generativelanguage.googleapis.com';
export const KEYS = { has: (n) => ['gemini_api_key', 'groq_api_key', 'openrouter_api_key', 'anthropic_api_key'].includes(n), get: async () => 'made-up' };
export const words = (...lines) => ({ source: 'Whisper', method: 'asr', clock: 'file', words: take('t', lines).words });
export const FIRST = words('aaj dukaan ke ek kaam ki baat', 'dukaan ka invoice printer se nikalta hai');
export const SECOND = words('mera secret bhaav kisi ko mat batana', 'dukaan mein grahak ko paisa wapas turant milta');

/** A recording with two heard files; `told`: who he was told reads the words of each (undefined: nothing kept). */
export function video(...told) {
  const v = filmed(HERE);
  v.ids = [FIRST, SECOND].map((transcript, i) => addFile(v, `${i}.mp4`, { transcript, ...(told[i] ? { toldReader: told[i] } : {}) }));
  return v;
}

/** The jobs as the app runs them; without `settings` they read what the video's settings are at each moment (v.settings). */
export const handlersOf = (v, settings = null) => createHandlers({ db: v.db, secrets: KEYS, getSettings: () => settings ?? v.settings, _transcribe: async () => ({ where: 'kaggle', transcribed: 2 }) });
const lines = [];
export const CTX = { log: (text) => { lines.push(text); }, heartbeat: () => {}, signal: null, job: { id: 'job_t' } };

/** What went out while `work` ran: [{ host, query, body }], and what the job wrote in its log. `answer(n, body)` may give the nth answer, or do something at that moment; else a 400. */
export async function sentBy(t, work, answer = () => null) {
  const sent = [];
  lines.length = 0;
  const net = t.mock.method(globalThis, 'fetch', async (url, init) => {
    const at = new URL(String(url));
    sent.push({ host: at.host, query: at.searchParams.get('query'), body: String(init?.body ?? '') });
    return answer(sent.length, sent.at(-1).body) ?? new Response('{"error":{"message":"made up"}}', { status: 400 });
  });
  let error = null;
  let result = null;
  try { result = await work(); } catch (err) { error = err; } finally { net.mock.restore(); }
  return { sent, error, result, log: [...lines] };
}
/** What the app keeps with a job of the hearing when it is queued now; every other job gets its own from its press. */
export const boundTo = (v, type = 'takes.transcribe', settings = null) => (type === 'takes.transcribe' ? { only: allTakes(v), bound: boundNow(v.db, settings ?? v.settings, v.contentId) } : {});
export const job = (t, v, type, payload = {}, settings = null, answer = undefined) => sentBy(t, () => handlersOf(v, settings)[type]({ contentId: v.contentId, ...boundTo(v, type, settings), ...payload }, CTX), answer);

export async function call(v, method, url, body) {
  const router = createRouter();
  const ctx = { db: v.db, secrets: v.secrets ?? KEYS, getSettings: () => v.settings };
  for (const register of [registerTakes, registerEditorFirst, registerEditorPropose, registerStoryboard]) register(router, ctx);
  const { handler, params } = router.match(method, url);
  const reply = {};
  const res = { writeHead(status) { reply.status = status; }, end(text) { const got = JSON.parse(text); reply.data = got.data; reply.error = got.error; } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  try { await handler(req, res, params, new URL(url, 'http://127.0.0.1')); } catch (err) { fail(res, err); }
  return reply;
}

/** The newest job of a type, run by the app's own handler with exactly what its press queued. `again`: it is run once more (a retry). */
export function queued(t, v, type, settings = null, answer = undefined, { again = false } = {}) {
  const row = v.db.get('SELECT id, status, payload_json FROM jobs WHERE type = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', type);
  assert.ok(row && (again || row.status === 'queued'), `a ${type} job is queued`);
  v.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", row.id); // the next press queues a new one
  return sentBy(t, () => handlersOf(v, settings)[type](parseJson(row.payload_json), CTX), answer);
}
export const waiting = (v, type) => v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = ? AND status = 'queued'", type).n;

export const WISH = 'make the middle part more exciting';
/** The buttons that may end in a question to an AI: the page each is on, and what that page sends of what it showed. */
const PRESS = {
  'content.edit_propose': ['editor/proposal', 'editor/propose', ({ reader, files, takes, draft }, { text }) => ({ request: text, reader, files, takes, ...draft })],
  'content.edit_chat': ['storyboard', 'chat', ({ asks }, { text }) => ({ text, ...(asks ? { asks } : {}) })],
  'content.storyboard': ['storyboard', 'storyboard', ({ versionId, asks }) => ({ versionId, ...(asks ? { asks } : {}) })],
  'editor.first-edit': ['takes', 'editor/first/make', ({ firstEdit, asks }) => ({ ai: true, reader: 'google', takeIds: firstEdit.takeIds, asks })],
  'takes.transcribe': ['takes', 'takes/transcribe', ({ toHear, asks }) => ({ reader: 'google', takeIds: toHear, asks })],
};
/** What he sees when he opens the page of that button. */
export const page = async (v, type) => (await call(v, 'GET', `/api/content/${v.contentId}/${PRESS[type][0]}`)).data;
/** He presses it, on the page as it was when he opened it (`shown`), else as it is now. */
export async function press(v, type, { shown = null, text = WISH } = {}) {
  const [, route, body] = PRESS[type];
  return call(v, 'POST', `/api/content/${v.contentId}/${route}`, body(shown ?? await page(v, type), { text }));
}
/** He presses it on the page as it is now, and its job runs at once. */
export async function pressed(t, v, type, { text = WISH, answer = undefined } = {}) {
  const { status, error } = await press(v, type, { text });
  assert.equal(status, 202, JSON.stringify(error));
  return queued(t, v, type, null, answer);
}

/** An answer of Google's free AI, as it comes over the network. */
export const reply = (content) => new Response(JSON.stringify({ model: 'gemini-test', choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
export const busy = () => new Response('{"error":{"message":"busy"}}', { status: 503, headers: { 'content-type': 'application/json' } });
/** Nothing went out, and the reason is the app's own refusal. */
export const refused = ({ sent, error }, code, says = null) => {
  assert.deepEqual([sent, error?.code], [[], code]);
  if (says) assert.match(error.message, says);
};

export const kept = (v) => v.ids.map((id) => parseJson(v.db.get('SELECT meta_json FROM assets WHERE id = ?', id).meta_json).toldReader);
export const label = (v, id, reader) => v.db.run('UPDATE assets SET meta_json = json_set(meta_json, \'$.toldReader\', ?) WHERE id = ?', reader, id);

/** The same with its first edit made by rules, whatever the takes say afterwards. */
export async function edited(t, ...told) {
  const v = video('none', 'none');
  const { error } = await job(t, v, 'takes.transcribe');
  assert.equal(error, null);
  assert.ok(currentVersion(v.db, v.contentId).package.takePlan);
  v.ids.forEach((id, i) => (told[i] ? label(v, id, told[i]) : v.db.run('UPDATE assets SET meta_json = json_remove(meta_json, \'$.toldReader\') WHERE id = ?', id)));
  return v;
}

export const hostsOf = (sent) => [...new Set(sent.map((s) => s.host))];
/** A new version of the video, made from its newest one. */
export function newVersion(v, change, note = 'changed') {
  const { package: pkg } = currentVersion(v.db, v.contentId);
  return addVersion(v.db, v.contentId, change(pkg), { createdBy: 'owner', note, actor: 'owner' });
}
/** A version whose own record says that Gemini wrote it, on top of his recording. */
export const otherOrigin = (v) => newVersion(v, (pkg) => ({ ...pkg, generation: { ...pkg.generation, method: 'ai', provider: 'gemini' } }));
/** Free AI only, nothing from the cache. */
export const freeOnly = (settings) => ({ ...settings, ai: { ...settings.ai, provider: 'template', freeFallbacks: true, cacheResponses: false } });
/** The suggestions of the Edit screen switched on. */
export const withSuggestions = (v, ai = 'free') => { v.settings = { ...freeOnly(v.settings), aiEdit: { ...v.settings.aiEdit, proposals: true, ai } }; return v; };

/** The stock clips of a video with a made-up Pexels key: the job that picks them, and the routes of the page. */
const PEXELS = { has: () => true, get: async () => 'made-up' };
export const stockJob = (t, v) => sentBy(t, () => createHandlers({ db: v.db, secrets: PEXELS, getSettings: () => v.settings })['content.stock_autopick']({ contentId: v.contentId }, CTX), () => new Response('{"videos":[]}', { status: 200, headers: { 'content-type': 'application/json' } }));
export async function stockRoute(v, method, rest) {
  const router = createRouter();
  registerPresenter(router, { db: v.db, secrets: PEXELS, getSettings: () => v.settings });
  const { handler, params } = router.match(method, `/api/content/${v.contentId}/${rest}`);
  let body = '';
  await handler(Readable.from([]), { writeHead: () => {}, end: (x) => { body = String(x ?? ''); } }, params, new URL('http://127.0.0.1/'));
  return JSON.parse(body);
}
