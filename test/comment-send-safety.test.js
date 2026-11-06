// Security review of the send-again rule (6 Nov 2026): a crashed send must never be sent again silently, a reply that is sending or sent cannot be approved
// again, the inbox can see which comments need a check, a send that fails never undoes a hand-marked "sent", and the decisions are written to the audit log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import * as comments from '../src/community/comments.js';
import { claimNext, enqueue, getJob, resumePaused, recoverExpiredLeases } from '../src/jobs/queue.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { updateOps } from '../src/core/settings.js';
import { rig, approved, statusOf, jobsOf, connect, runNext, startNext, stubFetch, json, networkError, tick, failedSend } from './comment-send-rig.mjs';

const CHECK_FIRST = /may already have gone out/i;
const auditOf = (db, action) => db.all('SELECT actor, action, target, details_json FROM audit_log WHERE action = ? ORDER BY id', action);

// ---------- MEDIUM-1: the record of a send is made before the request leaves, and a new claim starts clean ----------

for (const platform of ['youtube', 'instagram']) {
  test(`${platform}: the cautious record ("may have gone out") is written BEFORE the reply request leaves; success replaces it`, async (t) => {
    const { db, post } = rig();
    connect(db);
    saveAccount(db, 'instagram', { status: 'connected', scopes: ['instagram_business_manage_comments'] });
    let jobId = null;
    let seenWhenSent = null;
    stubFetch(t, () => { seenWhenSent = getJob(db, jobId).result; return json(200, { id: 'reply_1' }); });
    const id = approved(db, { platform });
    jobId = (await post(id)).job.id;
    const done = await runNext(db);
    assert.deepEqual(seenWhenSent, { delivery: 'ambiguous' }, 'at the moment the request leaves, a crash would be read as "may have gone out"');
    assert.equal(done.status, 'succeeded');
    assert.deepEqual(done.result, { sent: true });
  });
}

test('a send claimed again after a pause starts without its old record; other jobs keep theirs', async () => {
  const { db, post } = rig();
  connect(db);
  const id = approved(db);
  updateOps(db, { paused: { publishing: true } });
  const queued = await post(id);
  const parked = await runNext(db);
  assert.equal(parked.status, 'paused');
  assert.deepEqual(parked.result, { delivery: 'not_delivered' }, 'refused before the request: nothing went out');
  updateOps(db, { paused: { publishing: false } });
  resumePaused(db, ['community.send_reply']);
  const claimed = claimNext(db, 'w', 60_000);
  assert.equal(claimed.id, queued.job.id);
  assert.equal(claimed.result, null, 'the old "not delivered" is gone: this run has not said anything yet');
  const other = enqueue(db, { type: 'x.keep' });
  db.run('UPDATE jobs SET result_json = ? WHERE id = ?', '{"keep":1}', other.id);
  assert.deepEqual(claimNext(db, 'w', 60_000).result, { keep: 1 }, 'only reply sends are cleared at the claim');
});

test('pause, release, then the app dies while the reply is on its way: sending again needs the check and the confirm (never silent)', async (t) => {
  const { db, post, put } = rig();
  connect(db);
  const calls = stubFetch(t, () => new Promise(() => {})); // the request left; no answer ever comes back
  const id = approved(db);
  updateOps(db, { emergencyStop: true });
  const first = await post(id);
  assert.equal((await runNext(db)).status, 'paused');
  updateOps(db, { emergencyStop: false });
  resumePaused(db, ['community.send_reply']);
  const { job } = await startNext(db);
  assert.equal(job.id, first.job.id, 'the same job runs again');
  assert.equal(calls.length, 1, 'the request left');
  assert.equal(statusOf(db, id), 'sending');
  recoverExpiredLeases(db, new Date(Date.now() + 10 * 60_000)); // the app was killed: its lease ran out
  assert.equal(getJob(db, first.job.id).status, 'failed');
  assert.deepEqual(getJob(db, first.job.id).result, { delivery: 'ambiguous' }, 'the record from the pause is gone');

  assert.match((await post(id)).error.message, CHECK_FIRST);
  const approve = await put(id, { status: 'approved', draft_reply: 'Aise karo.' });
  assert.equal(approve.error.code, 'conflict', 'the page cannot re-approve it to get round the check');
  assert.equal(statusOf(db, id), 'sending');
  // Even if the comment were somehow back to approved, the job's own record still says "unsure".
  db.run("UPDATE comments SET status = 'approved' WHERE id = ?", id);
  assert.match((await post(id)).error.message, CHECK_FIRST);
  assert.equal(jobsOf(db, id).length, 1, 'no second job, so no second public reply');
  assert.equal((await post(id, { confirmNotPosted: true })).error?.status, 409, 'a bare confirm does not name the try he checked');
  assert.equal(jobsOf(db, id).length, 1);
  const confirmed = await post(id, { confirmNotPosted: first.job.id });
  assert.equal(confirmed.job.status, 'queued', 'only the deliberate confirm of that try sends again');
});

// ---------- MEDIUM-2: a reply that is sending or sent cannot be approved or drafted again ----------

test('a sent reply cannot be approved, edited, drafted or moved again (plain 409)', async () => {
  const { db, put } = rig();
  const id = approved(db, { status: 'sent' });
  for (const body of [{ status: 'approved' }, { status: 'approved', draft_reply: 'Again.' }, { draft_reply: 'Changed text.' }, { status: 'drafted' }, { status: 'new' }, { status: 'ignored' }, { status: 'flagged' }]) {
    const r = await put(id, body);
    assert.equal(r.error?.code, 'conflict', JSON.stringify(body));
    assert.equal(r.error.status, 409);
    assert.match(r.error.message, /already sent/i);
  }
  const row = db.get('SELECT status, draft_reply FROM comments WHERE id = ?', id);
  assert.deepEqual({ ...row }, { status: 'sent', draft_reply: 'Aise karo.' }, 'nothing changed');
  await assert.rejects(comments.draftReply({ db, secrets: null, settings: settingsFor(db), commentId: id }), (e) => e.code === 'conflict' && /already sent/i.test(e.message), 'no new draft for a sent reply');
  comments.saveReplyDraft(db, id, 'sneaked in');
  assert.deepEqual({ ...db.get('SELECT status, draft_reply FROM comments WHERE id = ?', id) }, { status: 'sent', draft_reply: 'Aise karo.' }, 'a draft that finishes late does not reopen a sent reply');
});

test('a reply that is sending (or was interrupted) cannot be approved, edited, drafted or moved either; the text says to check the platform', async () => {
  const { db, put } = rig();
  const id = approved(db, { status: 'sending' });
  for (const body of [{ status: 'approved' }, { status: 'approved', draft_reply: 'Again.' }, { draft_reply: 'Changed text.' }, { status: 'drafted' }, { status: 'ignored' }]) {
    const r = await put(id, body);
    assert.equal(r.error?.code, 'conflict', JSON.stringify(body));
    assert.match(r.error.message, CHECK_FIRST);
  }
  assert.equal(statusOf(db, id), 'sending');
  await assert.rejects(comments.draftReply({ db, secrets: null, settings: settingsFor(db), commentId: id }), (e) => e.code === 'conflict');
  comments.saveReplyDraft(db, id, 'sneaked in');
  assert.equal(db.get('SELECT draft_reply FROM comments WHERE id = ?', id).draft_reply, 'Aise karo.');
});

test('the ordinary steps still work: draft, edit the draft, approve, re-approve, put back to approved from ignored', async () => {
  const { db, put } = rig();
  const id = approved(db, { status: 'drafted' });
  assert.equal((await put(id, { status: 'approved' })).comment.status, 'approved');
  assert.equal((await put(id, { draft_reply: 'Better words.' })).comment.draft_reply, 'Better words.');
  assert.equal((await put(id, { status: 'approved', draft_reply: 'Best words.' })).comment.status, 'approved');
  assert.equal((await put(id, { status: 'ignored' })).comment.status, 'ignored');
  assert.equal((await put(id, { status: 'approved' })).comment.status, 'approved');
});

test('a send that may have gone out (server error), then marked sent by hand: approving and sending again cannot send a second reply', async (t) => {
  const { db, post, put } = rig();
  connect(db);
  const calls = stubFetch(t, () => json(500, { error: { message: 'Backend Error' } }));
  const id = approved(db);
  await post(id);
  assert.equal((await runNext(db)).status, 'failed');
  assert.equal(calls.length, 1);
  assert.equal((await put(id, { status: 'sent' })).comment.status, 'sent', 'he found the reply on the platform');
  assert.equal((await put(id, { status: 'approved', draft_reply: 'Aise karo.' })).error.code, 'conflict');
  assert.match((await post(id)).error.message, /already sent/i);
  assert.equal(calls.length, 1, 'only the first try ever left');
  assert.equal(jobsOf(db, id).length, 1);
});

// ---------- MEDIUM-3: the list tells the inbox which replies need a check ----------

test('GET /api/comments flags the replies that need a check (needsCheck) and keeps every old field', async () => {
  const { db, list } = rig();
  const unsure = approved(db);
  const unsureJob = failedSend(db, unsure, 'ambiguous');
  const oldFailure = approved(db);
  const oldJob = failedSend(db, oldFailure, null); // a job from before the record existed
  const safe = approved(db);
  failedSend(db, safe, 'not_delivered');
  const queued = approved(db);
  enqueue(db, { type: 'community.send_reply', payload: { commentId: queued }, idempotencyKey: `reply:${queued}`, maxAttempts: 1 });
  const live = approved(db, { status: 'sending' });
  enqueue(db, { type: 'community.send_reply', payload: { commentId: live }, idempotencyKey: `reply:${live}`, maxAttempts: 1 });
  const interrupted = approved(db, { status: 'sending' });
  const plain = approved(db, { status: 'drafted' });
  const fresh = approved(db);
  const sent = approved(db, { status: 'sent' });
  const manual = approved(db);
  db.run("UPDATE comments SET source = 'manual_import', remote_comment_id = NULL, status = 'sending' WHERE id = ?", manual);

  const rows = Object.fromEntries(list().map((r) => [r.id, r]));
  const flagged = Object.keys(rows).filter((id) => rows[id].needsCheck).sort();
  assert.deepEqual(flagged, [interrupted, oldFailure, unsure].sort(), 'sending with no live job, and approved with a send that may have gone out (or has no record)');
  for (const row of Object.values(rows)) assert.equal(typeof row.needsCheck, 'boolean', 'every row has the flag');
  assert.equal(rows[unsure].status, 'approved', 'the existing fields are unchanged');
  for (const col of ['id', 'platform', 'post_id', 'remote_comment_id', 'author', 'text', 'published_at', 'fetched_at', 'category', 'status', 'draft_reply', 'reply_remote_id', 'source']) assert.ok(col in rows[unsure], col);
  assert.equal(rows[safe].needsCheck && rows[queued].needsCheck && rows[live].needsCheck && rows[plain].needsCheck && rows[fresh].needsCheck && rows[sent].needsCheck && rows[manual].needsCheck, false);
  assert.equal(list('sending').every((r) => 'needsCheck' in r), true, 'the status filter keeps the flag');
  // The row also names the try the check card is about, so a page can send it back with the confirm.
  assert.equal(rows[unsure].lastSendJobId, unsureJob);
  assert.equal(rows[oldFailure].lastSendJobId, oldJob);
  assert.equal(rows[interrupted].lastSendJobId, null, 'interrupted with no job at all: nothing to name');
  for (const id of [safe, queued, live, plain, fresh, sent, manual]) assert.equal(rows[id].lastSendJobId, null, 'only a row that needs a check names a try');
  assert.equal(list('sending').find((r) => r.id === interrupted).lastSendJobId, null, 'the status filter keeps the field');
});

test('a sending comment whose job is still alive is not flagged (the send is in progress)', async (t) => {
  const { db, post, list } = rig();
  connect(db);
  stubFetch(t, () => new Promise(() => {}));
  const id = approved(db);
  await post(id);
  await startNext(db);
  assert.equal(statusOf(db, id), 'sending');
  assert.equal(list().find((r) => r.id === id).needsCheck, false);
  recoverExpiredLeases(db, new Date(Date.now() + 10 * 60_000));
  assert.equal(list().find((r) => r.id === id).needsCheck, true, 'once the job is dead the page must ask');
});

// ---------- LOW-4: a failed send does not undo a hand-marked "sent" ----------

test('a reply marked sent by hand while its send is in flight stays sent when that send then fails', async (t) => {
  const { db, post } = rig();
  connect(db);
  let failIt = null;
  stubFetch(t, () => new Promise((_, reject) => { failIt = () => reject(networkError('ECONNRESET')); }));
  const id = approved(db);
  await post(id);
  const { running } = await startNext(db);
  assert.equal(statusOf(db, id), 'sending');
  comments.updateComment(db, id, { status: 'sent' }); // he found the reply on the platform
  failIt();
  await assert.rejects(running);
  await tick();
  assert.equal(statusOf(db, id), 'sent', 'the failed send does not put it back to approved');
});

// ---------- LOW-7: the decisions are in the audit log ----------

test('confirming a send ("I checked, it is not there") is audited with who did it; an unneeded or refused confirm is not', async (t) => {
  const { db, post } = rig();
  connect(db);
  let answer = json(500, { error: { message: 'Backend Error' } });
  stubFetch(t, () => answer);
  const id = approved(db);
  assert.equal((await post(id, { confirmNotPosted: true }, { viaPhone: false })).job.status, 'queued', 'nothing to confirm: no row');
  assert.equal((await runNext(db)).result.delivery, 'ambiguous');
  assert.equal(auditOf(db, 'comment.send_confirmed').length, 0);

  const refused = await post(id, {}, { viaPhone: true });
  assert.ok(refused.error, 'refused without the confirm');
  assert.equal((await post(id, { confirmNotPosted: true }, { viaPhone: true })).error?.status, 409, 'a bare confirm is refused too');
  assert.equal(auditOf(db, 'comment.send_confirmed').length, 0, 'a refusal is not a decision');
  assert.equal((await post(id, { confirmNotPosted: refused.error.details.lastJobId }, { viaPhone: false })).job.status, 'queued');
  const [row] = auditOf(db, 'comment.send_confirmed');
  assert.equal(row.actor, 'laptop');
  assert.equal(row.target, id);
  assert.deepEqual(JSON.parse(row.details_json), { via: 'confirmNotPosted', platform: 'youtube' });

  answer = json(500, { error: { message: 'Backend Error' } });
  assert.equal((await runNext(db)).status, 'failed');
  const again = await post(id, {}, { viaPhone: true });
  assert.equal((await post(id, { confirmNotPosted: again.error.details.lastJobId }, { viaPhone: true })).job.status, 'queued');
  assert.deepEqual(auditOf(db, 'comment.send_confirmed').map((r) => r.actor), ['laptop', 'phone']);
});

test('marking a reply sent by hand is audited with who did it', async () => {
  const { db, put } = rig();
  const a = approved(db);
  failedSend(db, a, 'ambiguous'); // the last try may have gone out: that is what he checked
  const b = approved(db, { status: 'sending' });
  await put(a, { status: 'sent' }, { viaPhone: false });
  await put(b, { status: 'sent' }, { viaPhone: true });
  const rows = auditOf(db, 'comment.send_confirmed');
  assert.deepEqual(rows.map((r) => [r.actor, r.target]), [['laptop', a], ['phone', b]]);
  assert.deepEqual(rows.map((r) => JSON.parse(r.details_json)), [{ via: 'marked_sent', platform: 'youtube' }, { via: 'marked_sent', platform: 'youtube' }]);
  const c = approved(db, { status: 'drafted' });
  await put(c, { status: 'sent' }); // refused: not an approved reply
  assert.equal(auditOf(db, 'comment.send_confirmed').length, 2, 'a refused mark leaves no row');
});
