// R5 P3 hardening (Opus review, SHOULD FIX 7 and 8).
//  7. proposalView returned the raw, unscrubbed request from the job payload: markup, links and paths came back as typed.
//     It is scrubbed (plainText) on the way out; the stored original is kept.
//  8. accept.js caps `by` at 120 characters but propose.js built it from the model name: a long local model id made every
//     proposal "unreadable". The model id is cleaned and cut to 60 safe characters when `by` and `model` are built.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-view.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { acceptProposal, proposalView } from '../src/content/edit-propose/accept.js';
import { requestProposal } from '../src/content/edit-propose/job.js';
import { claimNext, complete, fail } from '../src/jobs/queue.js';
import { REQUEST_MAX } from '../src/content/edit-propose/policy.js';
import { GOOD, answer, jobFixture, mockAi, runArgs, storeProposal, shown } from './edit-propose-job-helpers.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';

const MARKUP = 'cut the slips <img src=x onerror="alert(1)"> in "point 2" <script>steal()</script> see https://evil.example/x and C:\\Users\\someone\\a.mp4 or me@evil.example';
const queuedRequest = (f, request) => {
  const out = requestProposal(f.db, settingsFor(f.db), f.contentId, { request, attempt: 1, seen: shown(f) });
  return out.jobId;
};

test('7. a queued request with markup, a link, a path and an address comes back as plain text; the stored original is untouched', () => {
  const f = jobFixture();
  const jobId = queuedRequest(f, MARKUP);
  const seen = proposalView(f.db, f.contentId).request;
  assert.ok(!/[<>]/.test(seen), seen);
  assert.ok(!/onerror|script|evil|Users|someone|\.mp4/.test(seen), seen); // the text between two tags is plain text and stays
  assert.match(seen, /cut the slips/);
  assert.match(seen, /"point 2"/, 'quotes are plain text: kept');
  assert.equal(JSON.parse(f.db.get('SELECT payload_json FROM jobs WHERE id = ?', jobId).payload_json).request, MARKUP, 'the stored request is as typed');
});

test('7. a failed job and a finished one are scrubbed the same way', async () => {
  const f = jobFixture();
  const jobId = queuedRequest(f, MARKUP);
  claimNext(f.db, 'w', 60_000);
  fail(f.db, jobId, new Error('The free AI did not answer clearly. Try again.'));
  assert.ok(!/[<>]|onerror|evil/.test(proposalView(f.db, f.contentId).request));
  const g = jobFixture();
  await storeProposal(g, [GOOD.pace], { request: MARKUP });
  const view = proposalView(g.db, g.contentId);
  assert.equal(view.state, 'ready');
  assert.ok(!/[<>]|onerror|evil|Users/.test(view.request), view.request);
});

test('7. the shown request is capped like a request and is a string for a payload without one', () => {
  const f = jobFixture();
  queuedRequest(f, `${'cut the slips '.repeat(40)}`.slice(0, REQUEST_MAX));
  assert.ok(proposalView(f.db, f.contentId).request.length <= REQUEST_MAX);
  const g = jobFixture();
  g.db.run("INSERT INTO jobs (id, type, payload_json, status, priority, attempts, max_attempts, run_after, created_at, updated_at) VALUES ('job_nopayload', 'content.edit_propose', ?, 'queued', 0, 0, 1, ?, ?, ?)", JSON.stringify({ contentId: g.contentId }), new Date().toISOString(), new Date().toISOString(), new Date().toISOString());
  assert.equal(proposalView(g.db, g.contentId).request, '');
});

const LONG_MODEL = 'hf.co/someone/very-long-local-model-name-'.repeat(8).slice(0, 300);

test('8. a 300-character model id does not make the proposal unreadable: by and model are cut to safe characters', async () => {
  const f = jobFixture();
  const stored = await proposeEdits(runArgs(f, mockAi(answer(GOOD.pace), { model: LONG_MODEL })));
  assert.ok(stored.model.length <= 60, `model ${stored.model.length}`);
  assert.ok(stored.by.length <= 120, `by ${stored.by.length}`);
  assert.match(stored.by, /^ai:gemini\//);
  assert.equal(stored.model, LONG_MODEL.slice(0, 60));
});

test('8. a long model id: the stored proposal reads, shows and can be used', async () => {
  const f = jobFixture();
  const job = queuedRequest(f, 'cut the slips in point 2 and fix caption spelling');
  claimNext(f.db, 'w', 60_000);
  complete(f.db, job, await proposeEdits(runArgs(f, mockAi(answer(GOOD.pace, GOOD.music), { model: LONG_MODEL }), { jobId: job })));
  const view = proposalView(f.db, f.contentId);
  assert.equal(view.state, 'ready');
  assert.equal(view.proposal.items.length, 2);
  assert.ok(view.proposal.model.length <= 60);
  const used = acceptProposal({ db: f.db, settings: settingsFor(f.db), contentId: f.contentId, proposalId: job, pick: [0, 1] });
  assert.equal(used.history.length, 1);
});

test('8. odd characters in a model id (markup, spaces, quotes) are dropped; an id with nothing usable becomes "unknown"', async () => {
  for (const [model, expected] of [['<img src=x onerror=alert(1)>', /^[\w.:/@+-]{1,60}$/], ['my model "v2" <b>', /^[\w.:/@+-]{1,60}$/], ['!!! ???', /^unknown$/], ['', /^unknown$/], [null, /^unknown$/]]) {
    const f = jobFixture();
    const stored = await proposeEdits(runArgs(f, mockAi(answer(GOOD.pace), { model })));
    assert.match(stored.model, expected, JSON.stringify(model));
    assert.match(stored.by, /^ai:[\w.:/@+-]+\/[\w.:/@+-]+$/, JSON.stringify(model));
  }
});

test('8. an ordinary model id is kept as it is', async () => {
  for (const model of ['gemini-2.0-flash', 'llama3.1:8b-instruct-q4_K_M', 'hf.co/user/model:Q4_K_M']) {
    const f = jobFixture();
    const stored = await proposeEdits(runArgs(f, mockAi(answer(GOOD.pace), { model })));
    assert.equal(stored.model, model);
    assert.equal(stored.by, `ai:gemini/${model}`);
  }
});
