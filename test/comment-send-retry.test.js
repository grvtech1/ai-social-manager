// A public reply can be sent again after a failure only when it is safe: the platform never took the first try.
// One reply per comment is never doubled: a queued, running, paused or finished send blocks a new one, and a send
// that may have reached the platform (timeout, server error) waits for the captain to check the platform first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import * as comments from '../src/community/comments.js';
import { claimNext, complete, enqueue, fail, getJob, resumePaused } from '../src/jobs/queue.js';
import { YOUTUBE_SCOPES } from '../src/publishing/youtube.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { updateOps } from '../src/core/settings.js';
import { AppError, IntegrationError, MissingRequirementError } from '../src/core/errors.js';
import { PausedError } from '../src/publishing/publisher.js';
import { secrets, rig, approved, statusOf, jobsOf, connect, runNext, stubFetch, json, networkError, failedSend } from './comment-send-rig.mjs';

// ---------- what each failure means for a second send ----------

test('replyDelivery: only a failure that proves nothing was posted counts as not delivered', () => {
  const kind = (err) => comments.replyDelivery(err);
  // The connection was never made.
  assert.equal(kind(new IntegrationError('Network error', { retryable: true, details: { uncertain: false, notSent: true } })), 'not_delivered');
  // The platform answered and refused the request (nothing was posted).
  assert.equal(kind(new IntegrationError('YouTube reply failed: forbidden', { status: 403 })), 'not_delivered');
  assert.equal(kind(new IntegrationError('Instagram reply failed: bad text', { status: 400, details: { graphCode: 100 } })), 'not_delivered');
  assert.equal(kind(new MissingRequirementError('Instagram access token is invalid or expired', 'Reconnect')), 'not_delivered');
  // It may have gone through.
  assert.equal(kind(new IntegrationError('Network error: timeout', { retryable: true, details: { uncertain: true } })), 'ambiguous');
  assert.equal(kind(new IntegrationError('YouTube reply failed: backendError', { status: 500, retryable: true })), 'ambiguous');
  assert.equal(kind(new IntegrationError('Instagram asked to wait', { status: 429, retryable: true })), 'ambiguous', '429 from Instagram can also be a "temporary problem" that delivered');
  assert.equal(kind(new IntegrationError('YouTube reply failed: timeout', { status: 408 })), 'ambiguous');
  assert.equal(kind(new IntegrationError('Instagram reply failed: unknown error', { status: 400, details: { graphCode: 1 } })), 'ambiguous', 'Meta code 1 may deliver anyway');
  assert.equal(kind(new Error('something unexpected')), 'ambiguous');
  assert.equal(kind(new AppError('job_timeout', 'ran longer than the limit')), 'ambiguous');
  assert.equal(kind(null), 'ambiguous');
});

// ---------- the route ----------

test('a second send while the first is queued returns the same job', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const a = await post(id);
  const b = await post(id);
  assert.equal(a.job.status, 'queued');
  assert.equal(b.job.id, a.job.id);
  assert.equal(jobsOf(db, id).length, 1);
});

test('a send that is running or waiting for a pause is not started twice', async () => {
  const { db, post } = rig();
  connect(db);
  const id = approved(db);
  const first = await post(id);
  claimNext(db, 'test-worker', 60_000);
  db.run("UPDATE comments SET status = 'sending' WHERE id = ?", id); // the handler claimed the comment
  const running = await post(id);
  assert.equal(running.job.id, first.job.id, 'a running send answers with its own job');
  db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", first.job.id);
  db.run("UPDATE comments SET status = 'approved' WHERE id = ?", id);
  const paused = await post(id);
  assert.equal(paused.job.id, first.job.id, 'a paused send waits for the pause to end');
  assert.equal(jobsOf(db, id).length, 1);
});

test('publishing paused: the send waits as before, the comment stays approved, and it goes out after the pause', async (t) => {
  const { db, post } = rig();
  connect(db);
  const calls = stubFetch(t, () => json(200, { id: 'yt_reply_9' }));
  const id = approved(db);
  updateOps(db, { paused: { publishing: true } });
  const queued = await post(id);
  const waiting = await runNext(db);
  assert.equal(waiting.id, queued.job.id);
  assert.equal(waiting.status, 'paused');
  assert.equal(statusOf(db, id), 'approved');
  assert.equal((await post(id)).job.id, queued.job.id, 'no second job while it waits');
  assert.equal(calls.length, 0, 'nothing reached the platform');
  updateOps(db, { paused: { publishing: false } });
  resumePaused(db, ['community.send_reply']);
  const done = await runNext(db);
  assert.equal(done.status, 'succeeded');
  assert.equal(statusOf(db, id), 'sent');
  assert.equal(calls.length, 1);
  assert.equal(jobsOf(db, id).length, 1);
});

test('failed because the account may not reply: a new send is allowed once that is fixed, and only one reply goes out', async (t) => {
  const { db, post } = rig();
  connect(db, [YOUTUBE_SCOPES.readonly]); // no permission to reply yet
  const calls = stubFetch(t, () => json(200, { id: 'yt_reply_1' }));
  const id = approved(db);
  const first = await post(id);
  const failed = await runNext(db);
  assert.equal(failed.id, first.job.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.last_error, /permission to reply/);
  assert.equal(statusOf(db, id), 'approved');
  assert.equal(calls.length, 0);

  connect(db); // reconnected with the permission
  const second = await post(id);
  assert.notEqual(second.job.id, first.job.id, 'a new job, not the old failed one');
  assert.equal(second.job.status, 'queued');
  assert.equal(getJob(db, first.job.id).status, 'failed', 'the old job stays as the record of the first try');
  assert.notEqual(second.job.idempotency_key, first.job.idempotency_key, 'one key per attempt');
  assert.equal((await post(id)).job.id, second.job.id, 'a double press now returns the new job');

  const done = await runNext(db);
  assert.equal(done.status, 'succeeded');
  assert.equal(statusOf(db, id), 'sent');
  assert.equal(calls.length, 1, 'one public reply');

  const again = await post(id);
  assert.ok(again.error, 'a sent comment is refused');
  assert.match(again.error.message, /already sent/i);
  assert.equal(jobsOf(db, id).length, 2);
});

test('the platform refused the reply (HTTP 403): safe to send again', async (t) => {
  const { db, post } = rig();
  connect(db);
  let answer = json(403, { error: { errors: [{ reason: 'forbidden' }], message: 'The caller does not have permission' } });
  const calls = stubFetch(t, () => answer);
  const id = approved(db);
  await post(id);
  assert.equal((await runNext(db)).status, 'failed');
  assert.equal(statusOf(db, id), 'approved');
  answer = json(200, { id: 'yt_reply_2' });
  const retry = await post(id);
  assert.equal(retry.job.status, 'queued');
  assert.equal((await runNext(db)).status, 'succeeded');
  assert.equal(calls.length, 2);
  assert.equal(statusOf(db, id), 'sent');
});

test('no connection was made (offline): safe to send again', async (t) => {
  const { db, post } = rig();
  connect(db);
  let offline = true;
  stubFetch(t, () => { if (offline) throw networkError('ENOTFOUND'); return json(200, { id: 'yt_reply_3' }); });
  const id = approved(db);
  await post(id);
  assert.equal((await runNext(db)).status, 'failed');
  offline = false;
  const retry = await post(id);
  assert.equal(retry.job.status, 'queued');
  assert.equal((await runNext(db)).status, 'succeeded');
});

for (const [name, respond] of [
  ['a server error (HTTP 500)', () => json(500, { error: { message: 'Backend Error' } })],
  ['the connection dropped after it was made', () => { throw networkError('ECONNRESET'); }],
  ['a timeout', () => { throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }); }],
]) {
  test(`${name}: the reply may have gone out, so the app asks him to check the platform first`, async (t) => {
    const { db, post } = rig();
    connect(db);
    let answer = respond;
    const calls = stubFetch(t, (url, init) => answer(url, init));
    const id = approved(db);
    const first = await post(id);
    const failed = await runNext(db);
    assert.equal(failed.status, 'failed');
    assert.equal(statusOf(db, id), 'approved', 'the comment goes back to approved');
    assert.equal(failed.result?.delivery, 'ambiguous');

    const refused = await post(id);
    assert.ok(refused.error, 'no new job');
    assert.equal(refused.error.code, 'conflict');
    assert.equal(refused.error.status, 409);
    assert.match(refused.error.message, /may already have gone out/i);
    assert.match(refused.error.message, /YouTube/);
    assert.match(refused.error.message, /mark it as sent/i);
    assert.match(refused.error.message, /confirm/i);
    assert.doesNotMatch(refused.error.message, /ambiguous|idempoten|HTTP|job/i, 'plain words');
    assert.equal(jobsOf(db, id).length, 1);

    // The refusal names the try he is asked to check; a bare "true" does not answer it.
    assert.equal(refused.error.details.lastJobId, first.job.id);
    answer = () => json(200, { id: 'yt_reply_4' });
    assert.equal((await post(id, { confirmNotPosted: true })).error?.status, 409, 'a bare confirm does not say which try he checked');
    assert.equal(jobsOf(db, id).length, 1);
    // He checked, the reply is not there: a deliberate new send for THAT try is allowed.
    const deliberate = await post(id, { confirmNotPosted: refused.error.details.lastJobId });
    assert.notEqual(deliberate.job.id, first.job.id);
    assert.equal((await runNext(db)).status, 'succeeded');
    assert.equal(statusOf(db, id), 'sent');
    assert.equal(calls.length, 2, 'the failed try and the deliberate one');
  });
}

test('a failed send with no record of what happened (older job) is treated as unsure', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const old = enqueue(db, { type: 'community.send_reply', payload: { commentId: id }, idempotencyKey: `reply:${id}`, maxAttempts: 1 });
  claimNext(db, 'test-worker', 60_000);
  fail(db, old.id, new Error('YouTube reply failed: backendError'));
  const refused = await post(id);
  assert.ok(refused.error);
  assert.match(refused.error.message, /may already have gone out/i);
  assert.equal(refused.error.details.lastJobId, old.id);
  assert.equal(jobsOf(db, id).length, 1);
  assert.equal((await post(id, { confirmNotPosted: true })).error?.status, 409, 'a bare confirm is not enough after a failed try');
  assert.equal((await post(id, { confirmNotPosted: old.id })).job.status, 'queued', 'naming that try is');
});

test('a send the app was interrupted in (comment still "sending") needs the same check; confirming puts it back and queues it', async () => {
  const { db, post } = rig();
  const id = approved(db, { status: 'sending' });
  const refused = await post(id);
  assert.ok(refused.error);
  assert.match(refused.error.message, /may already have gone out/i);
  assert.equal(statusOf(db, id), 'sending');
  assert.equal(refused.error.details.lastJobId, null, 'there is no earlier job to name');
  const deliberate = await post(id, { confirmNotPosted: true });
  assert.equal(deliberate.job.status, 'queued', 'with no earlier job a plain confirm still works');
  assert.equal(statusOf(db, id), 'approved');
});

test('a finished send never starts a new one', async (t) => {
  const { db, post } = rig();
  connect(db);
  stubFetch(t, () => json(200, { id: 'yt_reply_5' }));
  const id = approved(db);
  const first = await post(id);
  assert.equal((await runNext(db)).status, 'succeeded');
  const again = await post(id);
  assert.ok(again.error, 'refused');
  assert.match(again.error.message, /already sent/i);
  const forced = await post(id, { confirmNotPosted: true });
  assert.ok(forced.error, 'confirming does not override a sent reply');
  assert.equal(jobsOf(db, id).length, 1);
  assert.equal(jobsOf(db, id)[0].id, first.job.id);
});

test('a succeeded job on a comment that is still approved returns that job, not a new one', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const job = enqueue(db, { type: 'community.send_reply', payload: { commentId: id }, idempotencyKey: `reply:${id}`, maxAttempts: 1 });
  claimNext(db, 'test-worker', 60_000);
  complete(db, job.id, { skipped: true });
  const again = await post(id);
  assert.equal(again.job.id, job.id);
  assert.equal(jobsOf(db, id).length, 1);
});

test('a comment that is not approved, is sent, or is missing is refused with plain words', async () => {
  const { db, post } = rig();
  for (const status of ['new', 'drafted', 'ignored', 'flagged']) {
    const r = await post(approved(db, { status }));
    assert.equal(r.error?.message, 'Approve the reply first', status);
  }
  const sent = await post(approved(db, { status: 'sent' }));
  assert.match(sent.error.message, /already sent/i);
  assert.equal(sent.error.status, 409);
  const missing = await post('cmt_nope');
  assert.equal(missing.error.code, 'not_found');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'community.send_reply'").n, 0);
});

test('two sends pressed at the same moment make one job', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const [a, b, c] = await Promise.all([post(id), post(id), post(id)]);
  assert.equal(a.job.id, b.job.id);
  assert.equal(a.job.id, c.job.id);
  assert.equal(jobsOf(db, id).length, 1);
});

test('two sends pressed at the same moment after a not-delivered failure make exactly one new job', async () => {
  const { db, post } = rig();
  connect(db, [YOUTUBE_SCOPES.readonly]);
  const id = approved(db);
  await post(id);
  assert.equal((await runNext(db)).status, 'failed');
  connect(db);
  const both = await Promise.all([post(id), post(id)]);
  assert.equal(both[0].job.id, both[1].job.id);
  assert.equal(jobsOf(db, id).length, 2);
  assert.equal(jobsOf(db, id).filter((j) => j.status === 'queued').length, 1);
});

test('the body is checked strictly: only { confirmNotPosted: true|false|<the id of a send job> }', async () => {
  const { db, post } = rig();
  const id = approved(db);
  for (const body of [{ confirmNotPosted: 'yes' }, { confirmNotPosted: 'job_' }, { confirmNotPosted: `job_${'a'.repeat(80)}` }, { confirmNotPosted: ['job_abcdefghi'] }, { confirmNotPosted: 1 }, { confirmNotPosted: null }, { other: true }, { confirmNotPosted: true, extra: 1 }, [], 'x', 5, JSON.parse('{"__proto__":{"confirmNotPosted":true}}')]) {
    const r = await post(id, body);
    assert.equal(r.error?.code, 'validation_failed', JSON.stringify(body));
  }
  assert.equal(jobsOf(db, id).length, 0, 'a bad body starts nothing');
  assert.equal((await post(id, {})).job.status, 'queued');
  assert.equal((await post(id, { confirmNotPosted: false })).job.status, 'queued');
});

// ---------- the confirm names the try he checked (a stale page cannot confirm a newer try) ----------

test('a confirm that names an old try is refused again with the newest try named, and starts nothing', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const first = failedSend(db, id, 'ambiguous', 1);
  const second = failedSend(db, id, 'ambiguous', 2);
  const stale = await post(id, { confirmNotPosted: first });
  assert.equal(stale.error?.status, 409);
  assert.equal(stale.error.code, 'conflict');
  assert.deepEqual(stale.error.details, { lastJobId: second }, 'the fresh try is named so the page can ask again');
  assert.match(stale.error.message, /may already have gone out/i);
  assert.match(stale.error.message, /since you last looked/i, 'plain words: something changed');
  assert.doesNotMatch(stale.error.message, /job_|ambiguous|idempoten|HTTP/i);
  assert.equal(jobsOf(db, id).length, 2, 'no third try');
  const fresh = await post(id, { confirmNotPosted: second });
  assert.equal(fresh.job.status, 'queued');
  assert.equal(jobsOf(db, id).length, 3);
});

test('two pages show the check card for try 1; he confirms on the laptop, try 2 may have gone out; the phone page, still on try 1, cannot start try 3', async () => {
  const { db, post, list } = rig();
  const id = approved(db);
  const first = failedSend(db, id, 'ambiguous', 1);
  assert.equal(list().find((r) => r.id === id).lastSendJobId, first, 'both pages learn which try they are asking about');
  const laptop = await post(id, { confirmNotPosted: first }, { viaPhone: false });
  assert.equal(laptop.job.status, 'queued', 'the laptop confirm starts try 2');
  db.run("UPDATE jobs SET status = 'failed', attempts = 1, result_json = ? WHERE id = ?", JSON.stringify({ delivery: 'ambiguous' }), laptop.job.id); // try 2 timed out: it may have posted
  const phone = await post(id, { confirmNotPosted: first }, { viaPhone: true });
  assert.equal(phone.error?.status, 409, 'the stale phone page is refused');
  assert.equal(phone.error.details.lastJobId, laptop.job.id);
  assert.equal(jobsOf(db, id).length, 2, 'no possible second public reply from the stale page');
  assert.equal((await post(id, { confirmNotPosted: true }, { viaPhone: true })).error?.status, 409, 'a bare confirm cannot get round it');
  assert.equal(jobsOf(db, id).length, 2);
  assert.equal(list().find((r) => r.id === id).lastSendJobId, laptop.job.id, 'a page that reloads sees the newest try');
});

test('the id of another comment\'s send is refused', async () => {
  const { db, post } = rig();
  const a = approved(db);
  const b = approved(db);
  const jobA = failedSend(db, a, 'ambiguous');
  const jobB = failedSend(db, b, 'ambiguous');
  const wrong = await post(a, { confirmNotPosted: jobB });
  assert.equal(wrong.error?.status, 409);
  assert.deepEqual(wrong.error.details, { lastJobId: jobA }, 'the answer names this comment\'s own try, never the other one');
  assert.equal(jobsOf(db, a).length, 1);
  assert.equal(jobsOf(db, b).length, 1);
  assert.equal((await post(a, { confirmNotPosted: jobA })).job.status, 'queued');
  assert.equal(jobsOf(db, b).length, 1, 'the other comment is untouched');
});

test('an id that names no job at all is refused like any wrong id', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const real = failedSend(db, id, 'ambiguous');
  const refused = await post(id, { confirmNotPosted: 'job_000000000aaaaaaaaaa' });
  assert.equal(refused.error?.status, 409);
  assert.equal(refused.error.details.lastJobId, real);
  assert.equal(jobsOf(db, id).length, 1);
});

test('when no check is needed the confirm is not looked at: a first send and a safe retry go through with any valid confirm', async () => {
  const { db, post } = rig();
  const plain = approved(db);
  assert.equal((await post(plain, { confirmNotPosted: 'job_000000000aaaaaaaaaa' })).job.status, 'queued', 'a first send has nothing to check');
  const safe = approved(db);
  failedSend(db, safe, 'not_delivered');
  assert.equal((await post(safe, { confirmNotPosted: true })).job.status, 'queued', 'the platform never took the last try');
});

test('cancelled before it ever ran: a new send is allowed', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const first = await post(id);
  db.run("UPDATE jobs SET status = 'cancelled' WHERE id = ?", first.job.id); // a cancelled job that never started (attempts 0)
  const second = await post(id);
  assert.notEqual(second.job.id, first.job.id);
  assert.equal(second.job.status, 'queued');
});

// ---------- marking a reply as sent ----------

test('he can mark an approved reply as sent after checking the platform (and only that)', async () => {
  const { db, post } = rig();
  const id = approved(db);
  failedSend(db, id, 'ambiguous'); // the last try may have gone out: that is what he checked
  assert.equal(comments.updateComment(db, id, { status: 'sent' }).status, 'sent');
  assert.match((await post(id)).error.message, /already sent/i);
  for (const status of ['new', 'drafted', 'ignored', 'flagged']) {
    const other = approved(db, { status });
    assert.throws(() => comments.updateComment(db, other, { status: 'sent' }), (e) => e.code === 'conflict' && /approved/i.test(e.message), status);
    assert.equal(statusOf(db, other), status);
  }
});

test('an approved reply that was never tried, or whose last try provably posted nothing, cannot be marked as sent (plain 409, nothing changes)', async () => {
  const { db, put } = rig();
  const never = approved(db);
  const refused = await put(never, { status: 'sent' });
  assert.equal(refused.error?.status, 409);
  assert.equal(refused.error.code, 'conflict');
  assert.match(refused.error.message, /cannot be marked as sent/i);
  assert.doesNotMatch(refused.error.message, /job|ambiguous|needsCheck|HTTP/i, 'plain words');
  assert.equal(statusOf(db, never), 'approved');
  const safe = approved(db);
  failedSend(db, safe, 'not_delivered');
  assert.equal((await put(safe, { status: 'sent' })).error?.status, 409, 'the platform refused it: nothing can be there');
  assert.equal(statusOf(db, safe), 'approved');
  const queued = approved(db);
  await put(queued, { draft_reply: 'x' }); // an ordinary edit still works
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'comment.send_confirmed'").n, 0, 'a refused mark leaves no audit row');
});

test('an approved reply whose last try may have gone out can be marked as sent; so can a reply left "sending"', async () => {
  const { db, put } = rig();
  const unsure = approved(db);
  failedSend(db, unsure, 'ambiguous');
  assert.equal((await put(unsure, { status: 'sent' })).comment.status, 'sent');
  const noRecord = approved(db);
  failedSend(db, noRecord, null);
  assert.equal((await put(noRecord, { status: 'sent' })).comment.status, 'sent', 'an older job with no record counts as unsure');
  const sending = approved(db, { status: 'sending' });
  assert.equal((await put(sending, { status: 'sent' })).comment.status, 'sent');
});

test('sendReply records "not delivered" for a refusal before the platform was called, and nothing without a job id', async () => {
  const db = freshDb();
  connect(db, [YOUTUBE_SCOPES.readonly]);
  const id = approved(db);
  const job = enqueue(db, { type: 'community.send_reply', payload: { commentId: id }, idempotencyKey: `reply:${id}`, maxAttempts: 1 });
  await assert.rejects(comments.sendReply({ db, secrets, settings: settingsFor(db), commentId: id, jobId: job.id }), (e) => e instanceof MissingRequirementError);
  assert.deepEqual(getJob(db, job.id).result, { delivery: 'not_delivered' });
  updateOps(db, { emergencyStop: true });
  await assert.rejects(comments.sendReply({ db, secrets, settings: settingsFor(db), commentId: id }), (e) => e instanceof PausedError);
});

test('Instagram replies follow the same rule: sent on success; a refusal or a bad token is safe to send again; "unknown error", a rate-limit answer and a server error are not', async (t) => {
  const { db, post } = rig();
  saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_manage_comments'] });
  let answer = json(200, { id: 'ig_reply_1' });
  const calls = stubFetch(t, () => answer);
  const first = approved(db, { platform: 'instagram' });
  await post(first);
  assert.equal((await runNext(db)).status, 'succeeded');
  assert.equal(statusOf(db, first), 'sent');
  assert.match(calls[0], /\/replies$/);
  assert.equal(db.get('SELECT reply_remote_id FROM comments WHERE id = ?', first).reply_remote_id, 'ig_reply_1');

  const cases = [
    [400, { error: { code: 100, message: 'Invalid parameter' } }, 'not_delivered'],
    [400, { error: { code: 190, message: 'Invalid OAuth access token' } }, 'not_delivered'],
    [400, { error: { code: 1, message: 'An unknown error occurred' } }, 'ambiguous'],
    [400, { error: { code: 4, message: 'Application request limit reached' } }, 'ambiguous'],
    [400, { error: { code: 2, message: 'Service temporarily unavailable', is_transient: true } }, 'ambiguous'],
    [500, { error: { code: 2, message: 'Server error' } }, 'ambiguous'],
  ];
  for (const [status, body, delivery] of cases) {
    const id = approved(db, { platform: 'instagram' });
    answer = json(status, body);
    await post(id);
    const failed = await runNext(db);
    assert.equal(failed.status, 'failed', `${status} ${JSON.stringify(body.error)}`);
    assert.equal(failed.result.delivery, delivery, `${status} ${JSON.stringify(body.error)}`);
    assert.equal(statusOf(db, id), 'approved');
    const again = await post(id);
    assert.equal(Boolean(again.error), delivery === 'ambiguous', `${delivery}: a second send is ${delivery === 'ambiguous' ? 'refused' : 'queued'}`);
    if (!again.error) await runNext(db); // the new job runs (and is refused again by the same answer), so the next case starts from an empty queue
  }
});
