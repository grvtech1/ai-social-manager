// R5 P3b: the propose job body (proposeEdits) with a fake AI call, on a fresh database.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-run.test.js
import './helpers.js';
import { billedWithSuggestions, settingsFor } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { AppError } from '../src/core/errors.js';
import { assertNoFeedbackText, resolvePrivacyClass } from '../src/ai/egress-guard.js';
import { commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { nowIso } from '../src/core/util.js';
import { TAKE_ID, item } from './edit-propose-fixture.js';
import { GOOD, answer, counts, failingAi, jobFixture, mockAi, noGeminiKey, runArgs } from './edit-propose-job-helpers.js';

const PAID = 'Suggestions use only free AI. Switch AI Edit to Free in Settings.';

test('a good answer becomes a stored proposal: real ids, timed captions, flags, the base version and draft revision it was made on', async () => {
  const f = jobFixture();
  const ai = mockAi(answer(GOOD.cut, GOOD.pace, GOOD.caption));
  const result = await proposeEdits(runArgs(f, ai));
  assert.equal(ai.calls.length, 1);
  const call = ai.calls[0];
  assert.equal(call.task, 'edit_propose');
  assert.equal(call.schemaName, 'edit-propose.v1');
  assert.equal(call.jobId, 'job_test');
  assert.equal(call.contentId, f.contentId);
  assert.equal(result.baseVersionId, f.version.id);
  assert.equal(result.draftRev, 0);
  assert.equal(result.by, 'ai:gemini/gemini-test');
  assert.equal(result.request, 'cut the slips in point 2 and fix caption spelling');
  assert.equal(result.reply, 'Here are some changes.');
  assert.deepEqual(result.items.map((i) => [i.index, i.command.type]), [[0, 'take.exclude'], [1, 'pace.set'], [2, 'caption.override']]);
  assert.equal(result.items[0].command.takeId, TAKE_ID, 'the real id, not the alias the model wrote');
  assert.deepEqual(result.items[0].ask, GOOD.cut.cmd, 'what the model wrote is kept so that accepting can check it again');
  assert.deepEqual([result.items[2].command.startMs, result.items[2].command.endMs], [1000, 2200], 'caption times come from the cue');
  assert.deepEqual(result.items[2].flags, ['check against voice']);
  assert.equal(result.items[0].why, 'The word matlab is said twice');
  assert.deepEqual(result.skipped, []);
});

test('asking changes nothing: no version, no render, no other job, no approval change, no editor audit row, same draft revision and project', async () => {
  const f = jobFixture({ withCues: false });
  f.db.run("UPDATE content_items SET state = 'approved', approved_version_id = ? WHERE id = ?", f.version.id, f.contentId);
  const before = counts(f.db, f.contentId);
  const draftBefore = JSON.stringify(getEditorDraft(f.db, f.contentId));
  const result = await proposeEdits(runArgs(f, mockAi(answer(GOOD.cut, GOOD.pace, GOOD.music, GOOD.layout, GOOD.move))));
  assert.equal(result.items.length, 5);
  assert.deepEqual(counts(f.db, f.contentId), before);
  assert.equal(JSON.stringify(getEditorDraft(f.db, f.contentId)), draftBefore);
  assert.equal(before.state, 'approved');
});

test('the AI is called with the free-Gemini settings and the call is private work', async () => {
  const f = jobFixture();
  const ai = mockAi(answer(GOOD.pace));
  await proposeEdits(runArgs(f, ai));
  const call = ai.calls[0];
  assert.equal(call.settings.ai.provider, 'template');
  assert.equal(call.settings.ai.freeFallbacks, true);
  assert.deepEqual(call.settings.ai.fallbackOnly, ['gemini']);
  assert.notEqual(call.privacyClass, 'public');
  assert.equal(resolvePrivacyClass({ task: call.task, privacyClass: call.privacyClass, system: call.system, user: call.user }), 'private');
  assert.doesNotThrow(() => assertNoFeedbackText(call.system, call.user));
  assert.match(call.user, /<untrusted_request/);
  assert.match(call.user, /<untrusted_transcript/);
});

test('the local route works too and is asked with the local settings', async () => {
  const f = jobFixture({ aiPatch: { ai: 'local' } });
  const ai = mockAi(answer(GOOD.pace));
  await proposeEdits(runArgs(f, ai));
  assert.equal(ai.calls[0].settings.ai.provider, 'local');
  assert.equal(ai.calls[0].settings.ai.freeFallbacks, false);
});

test('structuredCall gets a permissive envelope: one bad item does not sink the answer', async () => {
  const f = jobFixture();
  const ai = mockAi(answer(item({ type: 'publish' }), item({ type: 'scene.layout', sceneId: 'p9', layout: 'split' }), GOOD.pace));
  const result = await proposeEdits(runArgs(f, ai));
  const { schema } = ai.calls[0];
  assert.ok(schema.safeParse({ items: [{ nonsense: true }, 7, null], reply: 'x' }).success, 'any list of anything passes the envelope');
  assert.ok(schema.safeParse({ items: [] }).success, 'a missing reply is not fatal');
  assert.ok(!schema.safeParse({ items: 'x', reply: 'x' }).success, 'but items must be a list');
  assert.ok(!schema.safeParse('hello').success);
  assert.deepEqual(schema.safeParse({ items: [], publish: true }).data, { items: [], publish: true }, 'extra top-level keys survive so that validateProposal can refuse them by name');
  const described = z.toJSONSchema(schema); // the providers put this in the prompt: it must be describable
  assert.equal(described.type, 'object');
  assert.deepEqual(described.required, ['items']);
  assert.deepEqual(result.items.map((i) => i.command.type), ['pace.set']);
  assert.deepEqual(result.skipped.map((s) => s.index), [0, 1]);
  assert.match(result.skipped[1].reason, /Point p9 does not exist/);
  assert.ok(result.skipped.every((s) => typeof s.reason === 'string' && s.reason.length > 0));
});

test('an empty answer and an all-rejected answer both finish with their reasons and change nothing', async () => {
  const f = jobFixture();
  const before = counts(f.db, f.contentId);
  const empty = await proposeEdits(runArgs(f, mockAi({ items: [], reply: 'Nothing to change here.' })));
  assert.deepEqual([empty.items, empty.skipped, empty.reply], [[], [], 'Nothing to change here.']);
  const none = await proposeEdits(runArgs(f, mockAi(answer(item({ type: 'take.exclude', takeId: 't1', firstWord: 0, lastWord: 3 }), item({ type: 'point.move', sceneId: 'p9', toIndex: 0 })))));
  assert.equal(none.items.length, 0);
  assert.equal(none.skipped.length, 2);
  assert.match(none.skipped[0].reason, /hook/);
  assert.deepEqual(counts(f.db, f.contentId), before);
});

test('garbage that is not an answer at all fails plainly: "did not answer clearly", nothing changes', async () => {
  for (const garbage of ['hello', null, 42, [], { items: 'x' }, { reply: 'no items' }, { items: { 0: 1 } }]) {
    const f = jobFixture();
    const before = counts(f.db, f.contentId);
    await assert.rejects(proposeEdits(runArgs(f, mockAi(garbage))), (e) => e instanceof AppError && e.code === 'suggest_ai_failed' && /did not answer clearly/.test(e.message) && Boolean(e.hint), JSON.stringify(garbage));
    assert.deepEqual(counts(f.db, f.contentId), before);
  }
});

test('every failure of the AI call is told in plain words, never in its own words, and nothing changes', async () => {
  const leak = 'key sk-LEAK-123 at C:\\Users\\Gaurav\\data 10.0.0.1 Cannot read properties of undefined';
  const cases = [
    ['quota', new AppError('ai_quota', `daily limit reached ${leak}`, { status: 429 }), /reached its limit/],
    ['rate limit', new AppError('ai_rate_limited', leak, { status: 429, retryable: true }), /reached its limit/],
    ['no credit', new AppError('ai_no_credit', leak, { status: 402 }), /reached its limit/],
    ['bad output', new AppError('ai_bad_output', leak, { retryable: true }), /did not answer clearly/],
    ['refusal', new AppError('ai_refusal', leak), /did not answer clearly/],
    ['unavailable', new AppError('ai_unavailable', leak, { status: 503, retryable: true }), /could not be reached/],
    ['timeout', Object.assign(new Error(`timeout ${leak}`), { name: 'AbortError' }), /could not be reached/],
    ['network', new TypeError(`fetch failed ETIMEDOUT ${leak}`), /could not be reached/],
    ['a bug', new RangeError(leak), /did not answer clearly/],
  ];
  for (const [name, error, message] of cases) {
    const f = jobFixture();
    const before = counts(f.db, f.contentId);
    const logged = [];
    await assert.rejects(proposeEdits(runArgs(f, failingAi(error), { log: (m) => logged.push(m) })), (e) => {
      assert.ok(e instanceof AppError, name);
      assert.equal(e.code, 'suggest_ai_failed', name);
      assert.match(e.message, message, name);
      assert.ok(e.hint, `${name}: a hint says what to do`);
      assert.ok(!/sk-LEAK|C:\\|10\.0\.0\.1|Cannot read/.test(`${e.message} ${e.hint}`), `${name}: nothing of the raw error is shown`);
      assert.equal(e.retryable, false, `${name}: the job queue must not run it again by itself`);
      return true;
    });
    assert.ok(logged.length > 0, `${name}: the detail goes to the job log`);
    assert.deepEqual(counts(f.db, f.contentId), before);
  }
});

test('a failing AI call with no job log given still ends in the plain error (the default log does nothing)', async () => {
  const f = jobFixture();
  await assert.rejects(proposeEdits(runArgs(f, failingAi(new Error('boom')))), (e) => e.code === 'suggest_ai_failed');
});

test('the billed ("main") route is refused before any AI call, with the plain sentence', async () => {
  const f = jobFixture();
  const ai = mockAi(answer(GOOD.pace));
  await assert.rejects(proposeEdits(runArgs(f, ai, { settings: billedWithSuggestions(settingsFor(f.db)) })), (e) => e.message === PAID && e.status === 409);
  assert.equal(ai.calls.length, 0);
});

test('a baked reel (import, reels.render, or a render marked imported) is refused with the plain reason, before any AI call', async () => {
  for (const createdBy of ['import', 'reels.render']) {
    const f = jobFixture({ createdBy });
    const ai = mockAi(answer(GOOD.pace));
    await assert.rejects(proposeEdits(runArgs(f, ai)), (e) => /Made in Stage\/3D: change it there and import again/.test(e.message) && e.status === 409, createdBy);
    assert.equal(ai.calls.length, 0);
  }
  const f = jobFixture();
  f.db.run("INSERT INTO renders (id, content_id, version_id, status, timings_json, created_at) VALUES ('rnd_baked', ?, ?, 'succeeded', ?, ?)", f.contentId, f.version.id, JSON.stringify({ imported: { by: 'import' } }), nowIso());
  const ai = mockAi(answer(GOOD.pace));
  await assert.rejects(proposeEdits(runArgs(f, ai)), (e) => /Made in Stage\/3D/.test(e.message));
  assert.equal(ai.calls.length, 0);
});

test('with the switch off the job stops first: no AI, no database write', async () => {
  const f = jobFixture({ proposals: false });
  const before = f.db.get('SELECT (SELECT COUNT(*) FROM audit_log) AS a, (SELECT COUNT(*) FROM jobs) AS j, (SELECT rev FROM edit_drafts) AS r');
  const ai = mockAi(answer(GOOD.pace));
  await assert.rejects(proposeEdits(runArgs(f, ai)), (e) => e.status === 404 && e.code === 'suggest_not_enabled');
  assert.equal(ai.calls.length, 0);
  assert.deepEqual(f.db.get('SELECT (SELECT COUNT(*) FROM audit_log) AS a, (SELECT COUNT(*) FROM jobs) AS j, (SELECT rev FROM edit_drafts) AS r'), before);
});

test('without the free Gemini key the job says so plainly and does not call', async () => {
  const f = jobFixture();
  const ai = mockAi(answer(GOOD.pace));
  await assert.rejects(proposeEdits(runArgs(f, ai, { secrets: noGeminiKey })), (e) => e.status === 412 && /free Gemini key/.test(e.message) && /Secrets/.test(e.hint));
  assert.equal(ai.calls.length, 0);
});

test('a request of 2 or 401 letters, or not text, is refused before any AI call; extra spaces are squeezed', async () => {
  const f = jobFixture();
  for (const request of ['ab', '  a  ', 'x'.repeat(401), '', null, 5, { text: 'cut it' }]) {
    const ai = mockAi(answer(GOOD.pace));
    await assert.rejects(proposeEdits(runArgs(f, ai, { request })), (e) => e.status === 422 && /3-400 letters/.test(e.message), String(request));
    assert.equal(ai.calls.length, 0);
  }
  const ai = mockAi(answer(GOOD.pace));
  const ok = await proposeEdits(runArgs(f, ai, { request: '  cut   the\n slips  ' }));
  assert.equal(ok.request, 'cut the slips');
  assert.equal((await proposeEdits(runArgs(f, mockAi(answer()), { request: `${'ab '.repeat(133)}a` }))).request.length, 400, 'exactly 400 letters is the longest');
});

test('"Try again" (attempt n) changes the text sent, so the cache cannot hand back the refused answer', async () => {
  const f = jobFixture();
  const ai = mockAi(answer(GOOD.pace));
  await proposeEdits(runArgs(f, ai));
  await proposeEdits(runArgs(f, ai, { attempt: 3 }));
  await proposeEdits(runArgs(f, ai, { attempt: 'nonsense' }));
  assert.ok(!/ATTEMPT/.test(ai.calls[0].user));
  assert.match(ai.calls[1].user, /ATTEMPT 3/);
  assert.ok(!/ATTEMPT/.test(ai.calls[2].user), 'a bad count is read as the first try');
});

test('a draft older than the saved version gets no suggestions: the plain conflict, before any AI call', async () => {
  const f = jobFixture();
  const { addVersion } = await import('../src/content/store.js');
  commandEditorDraft(f.db, f.contentId, getEditorDraft(f.db, f.contentId).rev, { type: 'style.set', cardStyle: 'neo' });
  addVersion(f.db, f.contentId, { ...f.version.package, cardStyle: 'pink' }, { createdBy: 'user' }); // both changed the card colour: the draft cannot follow
  const ai = mockAi(answer(GOOD.pace));
  await assert.rejects(proposeEdits(runArgs(f, ai)), (e) => e.status === 409 && /newer saved version/.test(e.message));
  assert.equal(ai.calls.length, 0);
});

test('moving a point is offered and accepted only when the recording\'s order is free', async () => {
  const f = jobFixture({ withCues: false });
  const free = mockAi(answer(GOOD.move));
  const a = await proposeEdits(runArgs(f, free));
  assert.equal(a.items.length, 1);
  assert.match(free.calls[0].system, /"type":"point\.move"/);
  f.db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at) VALUES ('ast_voice', 'audio_narration', 'v.wav', 'v.wav', 'h', 'user_upload', 'owned', ?, ?)", f.contentId, nowIso());
  const fixed = mockAi(answer(GOOD.move));
  const b = await proposeEdits(runArgs(f, fixed));
  assert.equal(b.items.length, 0);
  assert.match(b.skipped[0].reason, /recorded order/);
  assert.ok(!/point\.move/.test(fixed.calls[0].system), 'a fixed recording never hears that a point can move');
});

test('a hand that changed the draft first: the proposal says which draft revision it belongs to', async () => {
  const f = jobFixture();
  const { commandEditorDraft } = await import('../src/content/edit-drafts.js');
  commandEditorDraft(f.db, f.contentId, 0, { type: 'music.set', volumeDb: -25 });
  const result = await proposeEdits(runArgs(f, mockAi(answer(GOOD.music))));
  assert.equal(result.draftRev, 1);
  assert.equal(result.items[0].command.volumeDb, -30);
});
