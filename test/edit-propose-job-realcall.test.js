// R5 P3b: the job through the REAL structuredCall (guards, privacy class, free Gemini leg, envelope schema, cost record), with only
// the network replaced: global fetch answers from memory and fails any request that is not the free Gemini chat endpoint.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-realcall.test.js
import './helpers.js';
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { aboutNow } from '../src/content/edit-propose/job.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { TAKE_ID } from './edit-propose-fixture.js';
import { GOOD, answer, counts, jobFixture, runArgs, SECRET_KEY } from './edit-propose-job-helpers.js';

const REAL = { aiCall: undefined, toldNow: [TAKE_ID] }; // the page said that Google's AI reads this take, and he pressed

const realFetch = globalThis.fetch;
const requests = [];
const reply = (content) => new Response(JSON.stringify({ model: 'gemini-test', choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });

function fakeNetwork(responder) {
  requests.length = 0;
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    if (!/^https:\/\/generativelanguage\.googleapis\.com\//.test(String(url))) throw new Error(`unexpected request to ${url}`);
    return responder(init);
  };
}
afterEach(() => { globalThis.fetch = realFetch; });
after(() => { globalThis.fetch = realFetch; });

test('the real call path: one request to the free Gemini endpoint, the envelope described in the prompt, the answer checked item by item', async () => {
  fakeNetwork(() => reply(answer(GOOD.cut, { cmd: { type: 'publish' }, why: 'x' }, GOOD.pace)));
  const f = jobFixture();
  const before = counts(f.db, f.contentId);
  const result = await proposeEdits(runArgs(f, { call: undefined }, REAL));
  assert.equal(requests.length, 1);
  const body = JSON.parse(requests[0].init.body);
  assert.equal(requests[0].init.headers.Authorization, `Bearer ${SECRET_KEY}`, 'the key goes only to the Gemini host');
  assert.match(body.messages[0].content, /JSON Schema/);
  assert.match(body.messages[0].content, /"items"/);
  assert.match(body.messages[1].content, /<untrusted_request/);
  assert.ok(!JSON.stringify(body).includes('CANARY'));
  assert.ok(!/data:image|image_url|inline_data/.test(requests[0].init.body));
  assert.deepEqual(result.items.map((i) => i.command.type), ['words.cut', 'pace.set']);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.by, 'ai:gemini/gemini-test');
  assert.deepEqual(counts(f.db, f.contentId), before);
});

test('the real call path: a provider answer that is not JSON at all ends in the plain message, not the provider\'s words', async () => {
  fakeNetwork(() => new Response(JSON.stringify({ model: 'gemini-test', choices: [{ message: { content: 'Sorry, I cannot help with sk-LEAK-777 right now.' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 }));
  const f = jobFixture();
  await assert.rejects(proposeEdits(runArgs(f, { call: undefined }, REAL)), (e) => e.code === 'suggest_ai_failed' && !/sk-LEAK|Sorry/.test(`${e.message} ${e.hint}`));
});

test('the real call path: a rate-limit answer from the provider is "reached its limit", and nothing changes', async () => {
  fakeNetwork(() => new Response(JSON.stringify({ error: { message: 'Quota exceeded for key sk-LEAK-888' } }), { status: 429, headers: { 'Content-Type': 'application/json' } }));
  const f = jobFixture();
  const before = counts(f.db, f.contentId);
  await assert.rejects(proposeEdits(runArgs(f, { call: undefined }, REAL)), (e) => e.code === 'suggest_ai_failed' && /reached its limit/.test(e.message) && !/sk-LEAK/.test(`${e.message} ${e.hint}`));
  assert.deepEqual(counts(f.db, f.contentId), before);
});

test('the real call path: a page that did not say who reads his words, or a take added since: nothing is sent', async () => {
  fakeNetwork(() => reply(answer(GOOD.pace)));
  const f = jobFixture();
  const about = aboutNow(f.db, settingsFor(f.db), f.contentId);
  for (const [other, code] of [[{ told: false }, 'words_not_told'], [{ told: true, files: [] }, 'suggest_files_changed'], [{ told: true, files: about.files.map((file) => ({ ...file, rev: file.rev + 1 })) }, 'suggest_files_changed']]) {
    await assert.rejects(proposeEdits(runArgs(f, { call: undefined }, { aiCall: undefined, about: { ...about, ...other } })), (e) => e.code === code);
  }
  assert.equal(requests.length, 0);
});
