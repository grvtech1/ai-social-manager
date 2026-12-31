// A script job that gives up says why on the video, in plain words (31 Dec): the old "waits for the free AI quota" no
// longer stands there for weeks. Made-up titles; no AI, no ffmpeg, no browser.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { createContentItem } from '../src/content/store.js';
import { claimNext, enqueue, fail, recoverExpiredLeases } from '../src/jobs/queue.js';
import { regenerate } from '../src/content/produce.js';
import { scriptState } from '../src/looks/script-state.js';
import { healScriptReasons, scriptFailureWords } from '../src/content/script-failure.js';
import { isLocalNetworkFailure } from '../src/ai/openai-compatible.js';
import { nowIso } from '../src/core/util.js';

const item = (db, { state = 'researched', reason = null, version = null } = {}) => {
  const id = createContentItem(db, { title: 'Made-up piece', series: 'ai-in-30', pillar: 'tutorial', state }).id;
  db.run('UPDATE content_items SET state = ?, state_reason = ?, current_version_id = ?, updated_at = ? WHERE id = ?', state, reason, version, '2026-10-01T10:00:00.000Z', id);
  return id;
};
const rowOf = (db, id) => db.get('SELECT * FROM content_items WHERE id = ?', id);
const jobFor = (db, contentId, { status = 'queued', error = null, type = 'content.script', at = nowIso() } = {}) => {
  const job = enqueue(db, { type, payload: { contentId }, maxAttempts: 1 });
  db.run('UPDATE jobs SET status = ?, last_error = ?, created_at = ? WHERE id = ?', status, error, at, job.id);
  return job.id;
};
const WAITS = 'Script waits for the free AI quota (resets 05:35 IST)';

test('the words: what happened, in simple English, and what to press', () => {
  const says = (m) => scriptFailureWords(m);
  assert.equal(says('The free AI quota has been spent for 3 days in a row. Check Setup → AI or add credit to the provider account.'), 'Script not written: the free AI limit was used up. Press Try again.');
  assert.match(says('The AI provider (x) has no credit left on this account (insufficient_quota)'), /no credit left/);
  assert.match(says('There was no internet for about an hour, so the script could not be written.'), /there was no internet/);
  assert.match(says('The AI service is busy (503)'), /was busy/);
  assert.match(says('Cannot read properties of undefined'), /^Script not written: something went wrong\. Press Try again\.$/);
  assert.doesNotMatch(says('Failed to open C:\\Users\\someone\\file.json'), /Users/, 'no path of this PC on a screen');
});

test('a local AI that refuses is not "no internet"; a locked file or a full disk is not a refused key', () => {
  const says = (m) => scriptFailureWords(m);
  for (const m of ['Could not reach 127.0.0.1:1234: fetch failed', 'Could not reach localhost:1234: timeout', 'Local AI could not finish on this PC']) assert.match(says(m), /the AI on this laptop did not answer/, m);
  assert.match(says("EPERM: operation not permitted, open 'x.json'"), /a file on this laptop could not be opened/);
  assert.match(says("EACCES: permission denied, open 'x.json'"), /a file on this laptop could not be opened/);
  assert.match(says('ENOSPC: no space left on device, write'), /the disk of this laptop is full/);
  assert.match(says('403 PERMISSION_DENIED'), /the AI key was not accepted/);
  assert.match(says('Could not reach api.example.com: fetch failed'), /there was no internet/);
});

test('a refused connection to a server on this laptop does not mean this PC is offline', () => {
  const failed = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
  assert.equal(isLocalNetworkFailure(failed({ code: 'ECONNREFUSED', address: '127.0.0.1' })), false);
  assert.equal(isLocalNetworkFailure(failed({ code: 'ECONNREFUSED', address: '::1' })), false);
  assert.equal(isLocalNetworkFailure(failed({ code: 'ECONNREFUSED', errors: [{ address: '::1' }, { address: '127.0.0.1' }] })), false);
  assert.equal(isLocalNetworkFailure(failed({ code: 'ECONNREFUSED', address: '203.0.113.9' })), true);
  assert.equal(isLocalNetworkFailure(failed({ code: 'ENOTFOUND' })), true);
});

test('a job that gives up replaces the waiting message; nothing else of the video changes', () => {
  const db = freshDb('script-fail');
  const id = item(db, { reason: WAITS });
  const jobId = jobFor(db, id, { status: 'running' });
  const before = rowOf(db, id);
  fail(db, jobId, new Error('The free daily limit for this model is used up'), { retryable: false });
  assert.deepEqual({ ...rowOf(db, id) }, { ...before, state_reason: 'Script not written: the free AI limit was used up. Press Try again.' });
});

test('a retry that is still coming says nothing yet, and another job type says nothing', () => {
  const db = freshDb('script-fail-retry');
  const id = item(db, { reason: WAITS });
  const job = enqueue(db, { type: 'content.script', payload: { contentId: id }, maxAttempts: 3 });
  claimNext(db, 'w', 60_000);
  fail(db, job.id, new Error('busy'), { retryable: true });
  assert.equal(rowOf(db, id).state_reason, WAITS);
  const other = jobFor(db, id, { status: 'running', type: 'content.render' });
  fail(db, other, new Error('broke'), { retryable: false });
  assert.equal(rowOf(db, id).state_reason, WAITS);
});

test('a reason that still holds is not written over', () => {
  const db = freshDb('script-fail-keep');
  for (const [reason, version] of [['Waiting for your recording', 'v1'], ['QC warn: 0 fail', 'v1'], [null, 'v1']]) {
    const id = item(db, { state: 'scripted', reason, version });
    fail(db, jobFor(db, id, { status: 'running' }), new Error('busy'), { retryable: false });
    assert.equal(rowOf(db, id).state_reason, reason);
  }
});

test('a job the app gave up on after stopping under it says so too', () => {
  const db = freshDb('script-fail-lease');
  const id = item(db);
  const jobId = jobFor(db, id, { status: 'running' });
  db.run("UPDATE jobs SET attempts = 5, lease_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", jobId);
  recoverExpiredLeases(db);
  assert.equal(rowOf(db, id).state_reason, 'Script not written: the app stopped while it was writing. Press Try again.');
});

test('at start-up the old ones are told: a stale message, or none, after the newest job gave up', () => {
  const db = freshDb('script-heal');
  const stale = item(db, { reason: WAITS });
  jobFor(db, stale, { status: 'failed', error: 'The free AI quota has been spent' });
  const silent = item(db, { state: 'idea' });
  jobFor(db, silent, { status: 'failed', error: 'The AI service is busy' });
  const waiting = item(db, { reason: WAITS });
  jobFor(db, waiting, { status: 'succeeded', at: '2026-10-01T00:00:00.000Z' });
  jobFor(db, waiting, { status: 'queued' });
  const cancelled = item(db, { reason: WAITS });
  jobFor(db, cancelled, { status: 'cancelled' });
  const done = item(db, { state: 'scripted', version: 'v1' });
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES ('v1', ?, 1, '{}', 'h', 'ai', ?)", done, '2026-12-01T00:00:00.000Z');
  jobFor(db, done, { status: 'failed', error: 'busy', at: '2026-11-01T00:00:00.000Z' });
  assert.equal(healScriptReasons(db), 3);
  assert.match(rowOf(db, stale).state_reason, /free AI limit was used up/);
  assert.match(rowOf(db, silent).state_reason, /was busy/);
  assert.equal(rowOf(db, waiting).state_reason, WAITS, 'a job still waits');
  assert.equal(rowOf(db, cancelled).state_reason, null);
  assert.equal(rowOf(db, done).state_reason, null);
  assert.equal(rowOf(db, stale).updated_at, '2026-10-01T10:00:00.000Z', 'the video was not touched');
  assert.equal(healScriptReasons(db), 0, 'once');
});

test('Try again that fails too says so again, also on a video that has an older script', () => {
  const db = freshDb('script-again');
  const id = item(db, { reason: WAITS, version: 'v1' });
  fail(db, jobFor(db, id, { status: 'running' }), new Error('The free AI quota has been spent'), { retryable: false });
  assert.match(rowOf(db, id).state_reason, /^Script not written: the free AI limit was used up/);
  const again = regenerate(db, id, 'script');
  assert.equal(rowOf(db, id).state_reason, null);
  db.run("UPDATE jobs SET status = 'running' WHERE id = ?", again.id);
  fail(db, again.id, new Error('getaddrinfo ENOTFOUND'), { retryable: false });
  assert.match(rowOf(db, id).state_reason, /^Script not written: there was no internet/);

  const quiet = item(db, { version: 'v1' }); // it has its script and said nothing before: another try that fails leaves the video as it is
  const first = regenerate(db, quiet, 'script');
  db.run("UPDATE jobs SET status = 'running' WHERE id = ?", first.id);
  fail(db, first.id, new Error('getaddrinfo ENOTFOUND'), { retryable: false });
  assert.equal(rowOf(db, quiet).state_reason, null);
});

test('the script page gives the same reason; Try again takes the message away', () => {
  const db = freshDb('script-page');
  const id = item(db);
  fail(db, jobFor(db, id, { status: 'running' }), new Error('The free AI quota has been spent'), { retryable: false });
  assert.equal(scriptState(db, id, null).error, 'The free AI limit was used up.');
  regenerate(db, id, 'script');
  assert.equal(rowOf(db, id).state_reason, null);
  assert.equal(scriptState(db, id, null).state, 'writing');
});
