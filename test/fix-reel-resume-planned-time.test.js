// "Check platform" on a post planned for later whose upload can go on: it is continued at its planned time, never at
// once. These tests never contact YouTube, Instagram or Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakePlatforms, secrets, reelPost, failedTry, runPublishJob, postRow } from './reel-publish-world.js';
import { reconcilePost } from '../src/publishing/publisher.js';
import { claimNext } from '../src/jobs/queue.js';

const HOUR = 3600_000;
const FB_WAITING = Object.freeze({ video_status: 'upload_complete', publishing_phase: { status: 'not_started' } });
const queued = (ctx) => ctx.db.all("SELECT * FROM jobs WHERE type = 'publish.post' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?", ctx.postId);
const itemState = (ctx) => ctx.db.get('SELECT state FROM content_items WHERE id = ?', ctx.item.id).state;
const check = (ctx) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId });

/** A failed try with `session` saved, planned `inMs` from now, the video left `state`. */
async function planned(name, platform, session, inMs, state = 'uploading') {
  const ctx = await reelPost(name, platform);
  failedTry(ctx.db, ctx.postId, session);
  const at = new Date(Date.now() + inMs).toISOString();
  ctx.db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', at, ctx.postId);
  ctx.db.run('UPDATE content_items SET state = ? WHERE id = ?', state, ctx.item.id);
  return { ...ctx, at };
}

const CASES = [
  ['an Instagram container ready to publish', 'instagram', { containerId: 'ctr-new', uploaded: true }, (world) => { world.containers['ctr-new'] = 'FINISHED'; }],
  ['an Instagram container still without its video', 'instagram', { containerId: 'ctr-new' }, (world) => { world.containers['ctr-new'] = 'IN_PROGRESS'; }],
  ['a Facebook Reel not published yet', 'facebook', { videoId: '9001', uploaded: true }, (world) => { world.fbStatus = FB_WAITING; }],
];

for (const [what, platform, session, arrange] of CASES) {
  test(`${what}: continued at its planned time, not now`, async (t) => {
    const platforms = fakePlatforms(t);
    arrange(platforms);
    const ctx = await planned(`resume-${platform}-${Object.keys(session).length}`, platform, session, 6 * HOUR);

    const result = await check(ctx);
    await check(ctx);

    assert.equal(result.resumed, true, JSON.stringify(result));
    assert.deepEqual(queued(ctx).map((j) => j.run_after), [ctx.at], 'one job, at the planned time');
    assert.equal(claimNext(ctx.db, 'test-worker', 60_000, new Date(Date.now() + 60_000)), null, 'nothing runs before then');
    const post = postRow(ctx.db, ctx.postId);
    assert.deepEqual([post.state, post.scheduled_at, post.upload_session_json], ['scheduled', ctx.at, JSON.stringify(session)]);
    assert.match(post.recovery_hint, /It goes on at its planned time\.$/);
    assert.equal(itemState(ctx), 'scheduled');
    assert.deepEqual(platforms.sent(), []);
  });
}

test('an open YouTube upload session is resumed at its planned time, not now', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => { asked.push(String(url)); return new Response(null, { status: 308 }); });
  const session = { uri: 'https://upload.test.invalid/session', size: 10 };
  const ctx = await planned('resume-youtube', 'youtube', session, 6 * HOUR);

  const result = await check(ctx);

  assert.equal(result.resumed, true, JSON.stringify(result));
  assert.deepEqual(asked, [session.uri]);
  assert.deepEqual(queued(ctx).map((j) => j.run_after), [ctx.at]);
  assert.equal(postRow(ctx.db, ctx.postId).scheduled_at, ctx.at);
});

test('at its planned time the queued job continues the same container', async (t) => {
  const platforms = fakePlatforms(t);
  platforms.containers['ctr-new'] = 'FINISHED';
  const ctx = await planned('resume-runs', 'instagram', { containerId: 'ctr-new', uploaded: true }, 6 * HOUR);
  await check(ctx);
  ctx.db.run('UPDATE posts SET scheduled_at = ? WHERE id = ?', new Date().toISOString(), ctx.postId);

  const outcome = await runPublishJob(ctx); // claims as a worker a day later would

  assert.equal(outcome.result?.state, 'published', outcome.error?.message ?? JSON.stringify(outcome.result));
  assert.deepEqual(platforms.sent(), ['ig.publish']);
});

for (const [what, state, change, expected] of [
  ['another platform is already live', 'published', (ctx) => {
    const own = postRow(ctx.db, ctx.postId);
    ctx.db.run(`INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES ('post_yt', ?, 'youtube', ?, ?, 'published', 'publish', ?, ?)`,
      ctx.item.id, own.version_id, own.approval_id, own.created_at, own.updated_at);
  }, 'published'],
  ['its approval was replaced', 'approved', (ctx) => ctx.db.run("UPDATE posts SET approval_id = 'apr_earlier' WHERE id = ?", ctx.postId), 'approved'],
]) {
  test(`when ${what}, the video stays ${expected}`, async (t) => {
    fakePlatforms(t).containers['ctr-new'] = 'FINISHED';
    const ctx = await planned(`resume-state-${state}`, 'instagram', { containerId: 'ctr-new', uploaded: true }, 6 * HOUR, state);
    change(ctx);
    await check(ctx);
    assert.equal(itemState(ctx), expected);
    assert.deepEqual(queued(ctx).map((j) => j.run_after), [ctx.at]);
  });
}

test('a time already passed is continued at once, as before', async (t) => {
  fakePlatforms(t).containers['ctr-new'] = 'FINISHED';
  const ctx = await planned('resume-passed', 'instagram', { containerId: 'ctr-new', uploaded: true }, -60_000);
  const before = Date.now();
  await check(ctx);
  const [job] = queued(ctx);
  assert.ok(Date.parse(job.run_after) <= Date.now(), job.run_after);
  const post = postRow(ctx.db, ctx.postId);
  assert.ok(Date.parse(post.scheduled_at) >= before, post.scheduled_at);
  assert.doesNotMatch(post.recovery_hint, /planned time/);
  assert.equal(itemState(ctx), 'uploading');
});
