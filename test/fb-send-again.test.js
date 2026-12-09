// "Send to Facebook again": his own confirmation, and the only way to send a post whose earlier send Facebook never
// confirmed. The Page is searched once more first. The permission travels from that request into one job run: never
// from an ordinary Publish, publish-all, a retry, a resume, a restart or a second press. Runs the real worker.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addApprovedPost, approvedWorld, fakeFacebook, networkError, onPage, reply, timeout } from './fb-post-helpers.js';
import { settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { facebookPublishPhotos } from '../src/publishing/facebook.js';
import { publishImagePostAll, publishImagePostFacebook, requestFacebookSendAgain, takeSendAgain } from '../src/imageposts/jobs.js';
import { absInMedia, markPosted, setFbState } from '../src/imageposts/store.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { createWorker } from '../src/jobs/worker.js';
import { enqueue, getJob, listJobs, recoverExpiredLeases, resumePaused, retryJob } from '../src/jobs/queue.js';
import { updateOps } from '../src/core/settings.js';
import { summary } from '../src/web/api-imageposts.js';

const fb = fakeFacebook();
after(() => fb.restore());
beforeEach(() => fb.reset());

const FIRST = '2026-11-25T08:00:00.000Z';
const SENT = Object.freeze({ photoIds: ['1', '2', '3', '4'], postSent: true, sentAt: FIRST });
const OPEN_PAGE = /Check your Facebook Page: open it and look for the post/;

fs.mkdirSync(paths.media, { recursive: true });
const picture = path.join(paths.media, 'one.jpg');
fs.writeFileSync(picture, 'jpg');

// ---------- the publisher ----------
async function send(state = { photoIds: ['801'], postSent: true, sentAt: FIRST }) {
  const states = [];
  const run = facebookPublishPhotos({ token: 't', pageId: '111', version: 'v26.0', files: [picture], caption: 'Caption', state, sendAgain: true, onState: async (s) => { states.push(s); } });
  const outcome = await run.then((value) => ({ value }), (error) => ({ error }));
  return { ...outcome, states, saved: states.at(-1) ?? null };
}

test('send again looks for the post first and takes it when it is there', async () => {
  fb.script.search = onPage('Caption', '111_555', new Date('2026-11-25T08:00:05Z'));
  const r = await send();
  assert.equal(r.value.postId, '111_555');
  assert.equal(fb.count('feed'), 0);
});

test('send again, nothing found: one post is sent; the first send time is kept for later searches', async () => {
  const r = await send();
  assert.equal(r.value.postId, '111_222');
  assert.deepEqual([fb.count('search'), fb.count('feed')], [1, 1]);
  assert.equal(fb.calls.indexOf('search') < fb.calls.indexOf('feed'), true);
  assert.equal(r.saved.sentAt, FIRST);
  assert.ok(Date.parse(r.saved.lastSentAt) > Date.parse(FIRST));
});

for (const [name, answer] of [['a refused search', reply(400, { error: { code: 200 } })], ['a search that times out', timeout()], ['a search answer that is not JSON', reply(200, 'OK')], ['a match with a bad id', onPage('Caption', 'bad', new Date('2026-11-25T08:00:05Z'))]]) {
  test(`send again with ${name}: nothing is sent`, async () => {
    fb.script.search = answer;
    const r = await send();
    assert.equal(r.error?.details?.uncertain, true);
    assert.equal(fb.count('feed'), 0);
    assert.deepEqual(r.states, []);
  });
}

for (const [name, answer] of [['refused', reply(400, { error: { code: 100 } })], ['never left', networkError('ECONNREFUSED')]]) {
  test(`send again that Facebook certainly did not take (${name}): the earlier send is still unconfirmed`, async () => {
    const earlier = { photoIds: ['801'], postSent: true, sentAt: FIRST };
    fb.script.feed = answer;
    const r = await send(earlier);
    assert.ok(r.error);
    assert.deepEqual(r.saved, earlier, 'the first send may have made the post: Publish still must not send');
  });
}

test('send again that ends unknown keeps both send times', async () => {
  fb.script.feed = timeout();
  const r = await send();
  assert.ok(r.error);
  assert.equal(r.saved.postSent, true);
  assert.equal(r.saved.sentAt, FIRST);
  assert.notEqual(r.saved.lastSentAt, undefined);
});

// ---------- the request and the job ----------
const QUIET = { info() {}, warn() {}, error() {} };

/** An approved post whose first Facebook send was never confirmed, with the real handlers and worker. */
async function world(name) {
  const w = await approvedWorld(name);
  setFbState(w.db, w.post.id, SENT);
  const handlers = createHandlers({ db: w.db, secrets: w.secrets, getSettings: () => settingsFor(w.db) });
  return {
    ...w,
    again: (sentAt = FIRST) => requestFacebookSendAgain(w.db, settingsFor(w.db), w.post.id, { sentAt }),
    /** An ordinary Publish to Facebook press, as the API queues it. */
    publish: () => enqueue(w.db, { type: 'imagepost.publish_facebook', payload: { postId: w.post.id }, idempotencyKey: `imagepost-publish-facebook:${w.post.id}`, allowRepeat: true, maxAttempts: 1 }),
    jobs: () => listJobs(w.db).filter((j) => j.type === 'imagepost.publish_facebook'),
    view: (running = []) => summary(w.get(), running),
    async work() {
      const worker = createWorker({ db: w.db, handlers, log: QUIET, wait: () => new Promise((r) => setTimeout(r, 10)) });
      worker.start();
      const end = Date.now() + 30_000;
      while (w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running')").n) {
        assert.ok(Date.now() < end, 'the worker finished');
        await new Promise((r) => setTimeout(r, 10));
      }
      await worker.stop();
    },
  };
}

test('the posts API offers send again only while the send is unconfirmed and no Facebook job runs', async () => {
  const w = await world('again-view');
  assert.deepEqual(w.view().facebookSendAgain, { sentAt: FIRST });
  assert.deepEqual(w.view(['instagram']).facebookSendAgain, { sentAt: FIRST });
  assert.equal(w.view(['facebook']).facebookSendAgain, null, 'a publish job is running');
  setFbState(w.db, w.post.id, { ...SENT, lastSentAt: '2026-11-25T09:00:00.000Z' });
  assert.deepEqual(w.view().facebookSendAgain, { sentAt: '2026-11-25T09:00:00.000Z' }, 'the latest send');
  setFbState(w.db, w.post.id, { photoIds: ['1'], postSent: true });
  assert.deepEqual(w.view().facebookSendAgain, { sentAt: null }, 'saved before the send time was kept');
  for (const state of [{ photoIds: ['1'] }, { ...SENT, postId: '111_9' }]) {
    setFbState(w.db, w.post.id, state);
    assert.equal(w.view().facebookSendAgain, null, JSON.stringify(state));
  }
  setFbState(w.db, w.post.id, SENT);
  w.db.run("UPDATE image_posts SET state = 'review' WHERE id = ?", w.post.id);
  assert.equal(w.view().facebookSendAgain, null, 'approve it first');
  w.db.run("UPDATE image_posts SET state = 'approved' WHERE id = ?", w.post.id);
  markPosted(w.db, w.post.id, { platform: 'facebook' });
  assert.equal(w.view().facebookSendAgain, null, 'marked as posted');
  w.db.close();
});

test('send again queues one job with the permission, writes an audit line, sends once and uses the permission up', async () => {
  const w = await world('again-run');
  const job = w.again();
  assert.deepEqual(job.payload, { postId: w.post.id, sendAgain: { sentAt: FIRST } });
  const audit = w.db.get("SELECT actor, target, details_json FROM audit_log WHERE action = 'imagepost.facebook_send_again'");
  assert.deepEqual([audit.actor, audit.target], ['owner', w.post.id]);
  assert.match(audit.details_json, new RegExp(job.id));
  await w.work();
  assert.equal(fb.count('feed'), 1);
  assert.equal(getJob(w.db, job.id).status, 'succeeded');
  assert.deepEqual(getJob(w.db, job.id).payload, { postId: w.post.id }, 'used once');
  assert.ok(w.get().fbPostedAt);
  assert.throws(() => w.again(), /already on Facebook/);
  w.db.close();
});

test('a second press does not queue a second send', async () => {
  const w = await world('again-double');
  w.again();
  assert.throws(() => w.again(), (err) => err.code === 'conflict' && /already running/.test(err.message));
  assert.equal(w.jobs().length, 1);
  await w.work();
  assert.equal(fb.count('feed'), 1);
  w.db.close();
});

test('while an ordinary publish job waits, send again is refused out loud (never silently dropped)', async () => {
  const w = await world('again-behind');
  w.publish();
  assert.throws(() => w.again(), /already running/);
  await w.work();
  assert.equal(fb.count('feed'), 0);
  w.db.close();
});

test('an old page cannot send again: the confirmation names the send he looked at', async () => {
  const w = await world('again-stale');
  fb.script.feed = timeout();
  w.again();
  await w.work();
  assert.equal(fb.count('feed'), 1);
  const latest = w.view().facebookSendAgain.sentAt;
  assert.notEqual(latest, FIRST);
  assert.throws(() => w.again(FIRST), /sent to Facebook again since you looked/);
  assert.throws(() => w.again(null), /sent to Facebook again since you looked/);
  assert.equal(w.jobs().filter((j) => j.status === 'queued').length, 0);

  // An ordinary Publish, publish-all and a job retry after it: none of them carries the permission.
  delete fb.script.feed;
  const next = w.publish();
  assert.deepEqual(next.payload, { postId: w.post.id });
  assert.throws(() => retryJob(w.db, next.id), /cannot be retried/);
  await w.work();
  publishImagePostAll(w.db, settingsFor(w.db), w.post.id);
  await w.work();
  assert.equal(fb.count('feed'), 1, 'still only the one he confirmed');
  assert.throws(() => retryJob(w.db, next.id), /retried from the post/);
  w.db.close();
});

test('a permission queued for another send than the saved one is not used', async () => {
  const w = await world('again-mismatch');
  await assert.rejects(publishImagePostFacebook({ ...w.base, sendAgain: { sentAt: '2020-01-01T00:00:00.000Z' } }), OPEN_PAGE);
  assert.equal(fb.count('feed'), 0);
  w.db.close();
});

for (const [name, ops] of [['the emergency stop', { emergencyStop: true }], ['paused publishing', { paused: { publishing: true } }]]) {
  test(`with ${name} on nothing is sent, and a resumed job has no permission left`, async () => {
    const w = await world(`again-ops-${Object.keys(ops)[0]}`);
    const job = w.again();
    updateOps(w.db, ops, 'test');
    await w.work();
    assert.equal(getJob(w.db, job.id).status, 'paused');
    assert.equal(getJob(w.db, job.id).payload.sendAgain, undefined);
    assert.deepEqual(fb.calls, []);
    updateOps(w.db, { emergencyStop: false, paused: { publishing: false } }, 'test');
    resumePaused(w.db);
    await w.work();
    assert.equal(fb.count('feed'), 0, 'a resume is not a new confirmation');
    assert.match(getJob(w.db, job.id).last_error, OPEN_PAGE);
    w.db.close();
  });
}

test('a new press replaces a paused job: the new permission is not swallowed by the old job', async () => {
  const w = await world('again-paused');
  updateOps(w.db, { emergencyStop: true }, 'test');
  const old = w.again();
  await w.work();
  assert.equal(getJob(w.db, old.id).status, 'paused');
  updateOps(w.db, { emergencyStop: false }, 'test');
  const fresh = w.again();
  assert.notEqual(fresh.id, old.id);
  assert.deepEqual(fresh.payload.sendAgain, { sentAt: FIRST });
  assert.equal(getJob(w.db, old.id).status, 'cancelled');
  await w.work();
  assert.equal(fb.count('feed'), 1);
  w.db.close();
});

test('a job interrupted by a restart is not run again', async () => {
  const w = await world('again-restart');
  const job = w.again();
  w.db.run("UPDATE jobs SET status = 'running', attempts = 1, lease_owner = 'gone', lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", job.id);
  recoverExpiredLeases(w.db);
  assert.equal(getJob(w.db, job.id).status, 'failed');
  await w.work();
  assert.deepEqual(fb.calls, []);
  w.db.close();
});

test('the permission can be taken from a job only once', async () => {
  const w = await world('again-take');
  const job = w.again();
  assert.deepEqual(takeSendAgain(w.db, job.id), { sentAt: FIRST });
  assert.equal(takeSendAgain(w.db, job.id), null);
  assert.equal(takeSendAgain(w.db, 'job_missing'), null);
  w.db.close();
});

test('two runs at once send one post', async () => {
  const w = await world('again-inflight');
  const args = { ...w.base, sendAgain: { sentAt: FIRST } };
  const results = await Promise.allSettled([publishImagePostFacebook(args), publishImagePostFacebook(args)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(fb.count('feed'), 1);
  w.db.close();
});

test('send again keeps the approval check: changed pictures are not sent', async () => {
  const w = await world('again-hash');
  w.again();
  fs.writeFileSync(absInMedia(w.get().slides[0].jpg), 'another picture');
  await w.work();
  assert.deepEqual(fb.calls, []);
  assert.match(w.jobs()[0].last_error, /changed after it was made/);
  w.db.close();
});

test('send again checks a news post\'s sources like a first send', async () => {
  const w = await world('again-news');
  const spec = { ...w.get().spec, kind: 'news', sources: [{ id: 's1', url: 'https://blog.google/x/', publisher: 'Google', title: 'x', evidenceId: 'ev_1' }] };
  w.db.run("UPDATE image_posts SET kind = 'news', spec_json = ? WHERE id = ?", JSON.stringify(spec), w.post.id);
  const changed = async () => ({ ok: [], removed: [], changed: [{ id: 'ev_1' }], unverifiable: [] });
  await assert.rejects(publishImagePostFacebook({ ...w.base, sendAgain: { sentAt: FIRST }, recheck: changed }), /1 source page\(s\) changed/);
  assert.deepEqual(fb.calls, []);
  assert.equal(w.get().fbState.postSent, true);
  w.db.close();
});

test('the request is refused when there is nothing to send again, or publishing is not ready', async () => {
  const w = await world('again-refused');
  setFbState(w.db, w.post.id, { photoIds: ['1'] });
  assert.throws(() => w.again(null), /not needed/);
  setFbState(w.db, w.post.id, SENT);
  w.db.run("UPDATE image_posts SET state = 'review' WHERE id = ?", w.post.id);
  assert.throws(() => w.again(), /Approve the post first/);
  w.db.run("UPDATE image_posts SET state = 'approved' WHERE id = ?", w.post.id);
  settingsFor(w.db, { publishing: { mode: 'export_only' } });
  assert.throws(() => w.again(), /Facebook publishing is not ready/);
  settingsFor(w.db, { publishing: { mode: 'publish_approved' } });
  assert.throws(() => requestFacebookSendAgain(w.db, settingsFor(w.db), 'ip_missing', { sentAt: FIRST }), /not found/);
  assert.equal(w.jobs().length, 0);
  assert.equal(w.db.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'imagepost.facebook_send_again'").n, 0);
  const other = await addApprovedPost(w.db);
  setFbState(w.db, other.id, SENT);
  w.publish();
  assert.ok(requestFacebookSendAgain(w.db, settingsFor(w.db), other.id, { sentAt: FIRST }), 'another post\'s job does not block this one');
  w.db.close();
});
