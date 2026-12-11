// Secrets in an error text are cut out before the text is logged or stored: redactString knows more shapes, and a failed job's
// last_error (which the jobs routes serve to the browser) is redacted when it is saved. Nothing reads last_error for a code:
// retry decisions use err.retryable and the idempotency key, never the text.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { redactString } from '../src/core/logger.js';
import { claimNext, enqueue, fail } from '../src/jobs/queue.js';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXBhcnQ';
const SECRETS = [
  ['password=Hunter2Hunter2', 'Hunter2'],
  ['PASSWORD: Hunter2Hunter2', 'Hunter2'],
  ['KEY=abc123def456ghi789jkl', 'abc123def'],
  ['api_key = abc123def456ghi789jkl', 'abc123def'],
  ['client_secret=s3cr3tvalue99', 's3cr3t'],
  ['github_pat_11ABCDEFGHIJ0123456789_abcdefghij', 'github_pat_11'],
  ['0123456789abcdef0123456789abcdef', '0123456789abcdef0123456789abcdef'],
  [JWT, 'eyJ'],
];

test('redactString cuts a key=value secret, a GitHub token, a raw JWT and a 32-hex key', () => {
  for (const [secret, part] of SECRETS) {
    const out = redactString(`Request failed (${secret}) at the service`);
    assert.ok(out.includes('[REDACTED]'), secret);
    assert.ok(!out.includes(part), secret);
    assert.match(out, /^Request failed \(.*\) at the service$/, 'the rest of the sentence stays');
  }
});

test('redactString leaves ordinary sentences, ids and hashes alone', () => {
  for (const text of [
    'No Gemini API key: add one in Setup',
    'Gemini answered 503 at fetch',
    'ENOSPC: no space left on device',
    'The free quota is used up for today.',
    'password must be typed again',
    `sha256 ${'a1b2c3d4'.repeat(8)} did not match`,
    'content cnt_0mxhsqruhda63fe21b9 failed',
    'token refreshed: ok',
  ]) assert.equal(redactString(text), text);
});

test('a failed job keeps no secret in last_error, its event or its hint; the status and retry rules are the same', () => {
  const db = freshDb('redact-queue');
  for (const [i, [secret, part]] of SECRETS.entries()) {
    const job = enqueue(db, { type: 'content.script', payload: {}, idempotencyKey: `r:${i}`, maxAttempts: 1 });
    claimNext(db, 'w1', 60_000);
    const error = Object.assign(new Error(`Service refused: ${secret}`), { hint: `check ${secret}` });
    const failed = fail(db, job.id, error, { retryable: false });
    assert.equal(failed.status, 'failed');
    assert.ok(failed.last_error.includes('[REDACTED]'), secret);
    assert.ok(!failed.last_error.includes(part), secret);
    const events = db.all('SELECT message FROM job_events WHERE job_id = ?', job.id).map((e) => e.message).join('\n');
    assert.ok(!events.includes(part), secret);
  }
});

test('a retry and a pause also store the redacted text, and still retry or pause', () => {
  const db = freshDb('redact-queue');
  const retried = enqueue(db, { type: 'content.script', payload: {}, idempotencyKey: 'r:retry', maxAttempts: 3 });
  claimNext(db, 'w1', 60_000);
  const again = fail(db, retried.id, new Error('Gemini said password=Hunter2Hunter2'), { retryable: true });
  assert.equal(again.status, 'queued');
  assert.ok(!again.last_error.includes('Hunter2'));
  const paused = enqueue(db, { type: 'content.script', payload: {}, idempotencyKey: 'r:pause', maxAttempts: 3 });
  claimNext(db, 'w1', 60_000);
  const waiting = fail(db, paused.id, new Error('Quota used, token=abc123def456ghi789jkl'), { paused: true });
  assert.equal(waiting.status, 'paused');
  assert.ok(!waiting.last_error.includes('abc123def'));
});

test('a plain error text is stored as it was', () => {
  const db = freshDb('redact-queue');
  const job = enqueue(db, { type: 'content.script', payload: {}, idempotencyKey: 'r:plain', maxAttempts: 1 });
  claimNext(db, 'w1', 60_000);
  const failed = fail(db, job.id, Object.assign(new Error('The disk is nearly full (ENOSPC)'), { hint: 'Free some space' }));
  assert.equal(failed.last_error, 'The disk is nearly full (ENOSPC) — Free some space');
});
