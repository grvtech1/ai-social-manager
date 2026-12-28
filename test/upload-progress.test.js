// The one upload that reports its progress (public/js/upload.js): the older look's helper (js/lib.js apiUpload) and the new look's
// (v2/core/dom.js apiUpload) are both made by it. Checked with a made-up XMLHttpRequest: no network, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createUpload } from '../public/js/upload.js';

class ApiError extends Error {
  constructor(error, status) { super(error?.message ?? `HTTP ${status}`); Object.assign(this, { code: error?.code, hint: error?.hint, details: error?.details, status }); }
}

/** One request; the test plays the browser and the laptop. */
function fakeXhr() {
  const made = [];
  class Xhr {
    constructor() { this.upload = {}; this.headers = {}; made.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    send(body) { this.body = body; }
    abort() { this.aborted = true; this.onabort?.(); }
    answer(status, text) { this.status = status; this.responseText = text; this.onload(); }
  }
  return { Xhr, made };
}
const rig = (deps = {}) => { const f = fakeXhr(); return { ...f, upload: createUpload({ ApiError, csrf: 'token', Xhr: f.Xhr, ...deps }) }; };

test('it sends the file with the page token and tells how much has gone', async () => {
  const { upload, made } = rig();
  const parts = [];
  const going = upload('/api/assets?kind=take_video', 'the file', { headers: { 'Content-Type': 'video/mp4' }, onProgress: (p) => parts.push(p) });
  const [xhr] = made;
  assert.deepEqual([xhr.method, xhr.url, xhr.body], ['POST', '/api/assets?kind=take_video', 'the file']);
  assert.deepEqual(xhr.headers, { 'X-CSRF-Token': 'token', 'Content-Type': 'video/mp4' });
  xhr.upload.onprogress({ lengthComputable: true, loaded: 1, total: 4 });
  xhr.upload.onprogress({ lengthComputable: false, loaded: 2, total: 0 });
  xhr.upload.onprogress({ lengthComputable: true, loaded: 4, total: 4 });
  xhr.answer(201, '{"ok":true,"data":{"id":"ast_1"},"error":null}');
  assert.deepEqual(await going, { id: 'ast_1' });
  assert.deepEqual(parts, [0.25, 1]);
});

test('a refusal keeps its code, its status and its hint; the new look says it in its own words', async () => {
  const refused = '{"ok":false,"data":null,"error":{"code":"invalid","message":"Open Setup","hint":"Setup, then try again"}}';
  const plain = rig();
  const one = plain.upload('/x', 'f');
  plain.made[0].answer(422, refused);
  await assert.rejects(one, (e) => e instanceof ApiError && e.code === 'invalid' && e.status === 422 && e.message === 'Open Setup');
  const worded = rig({ words: (text) => String(text).replaceAll('Setup', 'Settings') });
  const two = worded.upload('/x', 'f');
  worded.made[0].answer(422, refused);
  await assert.rejects(two, (e) => e.message === 'Open Settings' && e.hint === 'Settings, then try again');
});

test('a dropped connection is an unknown answer (status 0), and an answer that is no answer of the app keeps its status', async () => {
  const { upload, made } = rig();
  const one = upload('/x', 'f');
  made[0].onerror();
  await assert.rejects(one, (e) => e instanceof ApiError && e.status === 0);
  const two = upload('/x', 'f');
  made[1].answer(502, '<html>');
  await assert.rejects(two, (e) => e instanceof ApiError && e.status === 502);
});

test('it can be stopped on the way, and one that was stopped before is not sent at all', async () => {
  const { upload, made } = rig();
  const stop = new AbortController();
  const going = upload('/x', 'f', { signal: stop.signal });
  stop.abort();
  await assert.rejects(going, (e) => e.name === 'AbortError');
  assert.equal(made[0].aborted, true);
  await assert.rejects(upload('/x', 'f', { signal: stop.signal }), (e) => e.name === 'AbortError');
  assert.equal(made.length, 1);
});

test('both looks use this one: no page of the app has a second copy', () => {
  const root = path.resolve(import.meta.dirname, '..', 'public');
  const code = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\/\/[^\n]*/g, '');
  const own = fs.readdirSync(root, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.js') && /XMLHttpRequest/.test(code(f)));
  assert.deepEqual(own, ['js/upload.js']);
  for (const file of ['js/lib.js', 'v2/core/dom.js']) {
    assert.match(code(file), /import \{ createUpload \} from '[./]*(?:js\/)?upload\.js'/, file);
    assert.match(code(file), /export const apiUpload = (?:createUpload\(|\(\.\.\.args\) => upload\(\.\.\.args\))/, file);
  }
});
