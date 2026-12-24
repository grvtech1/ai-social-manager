// The "Check the platform" button of the new Post screen only LOOKS. Against the real publisher code and a simulated platform: when
// nothing is found, or an upload could be resumed, the post stays as it was with a hint, and no publish job is queued. The same check
// without the option (the app's own recovery) still publishes. The route passes the flag. Nothing here contacts a platform.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { fakePlatforms, secrets, reelPost, failedTry, postRow } from './reel-publish-world.js';
import { reconcilePost } from '../src/publishing/publisher.js';
import { createRouter } from '../src/web/http.js';
import { registerGrowth } from '../src/web/api-growth.js';

const MIN = 60_000;
const queued = (ctx) => ctx.db.all("SELECT * FROM jobs WHERE type = 'publish.post' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?", ctx.postId);
const FB_WAITING = Object.freeze({ video_status: 'upload_complete', publishing_phase: { status: 'not_started' } });

/** A failed try with `session` saved, planned `agoMs` ago (inside the slot's grace, so an ordinary check would publish it again now). */
async function waiting(name, platform, session, agoMs = 10 * MIN) {
  const ctx = await reelPost(name, platform);
  failedTry(ctx.db, ctx.postId, session);
  ctx.db.run('UPDATE posts SET scheduled_at = ?, upload_session_json = ? WHERE id = ?', new Date(Date.now() - agoMs).toISOString(), session ? JSON.stringify(session) : null, ctx.postId);
  return ctx;
}
const look = (ctx, lookOnly) => reconcilePost({ db: ctx.db, secrets, settings: ctx.settings, postId: ctx.postId, ...(lookOnly ? { lookOnly: true } : {}) });

for (const platform of ['instagram', 'facebook']) {
  test(`${platform}: nothing found - a look leaves the post waiting for him and queues no publish; the app's own check still publishes`, async (t) => {
    const platforms = fakePlatforms(t);
    const ctx = await waiting(`look-nothing-${platform}`, platform, {});
    const before = postRow(ctx.db, ctx.postId);
    const result = await look(ctx, true);
    assert.equal(result.lookOnly, true, JSON.stringify(result));
    assert.equal(queued(ctx).length, 0, 'no publish job');
    const after = postRow(ctx.db, ctx.postId);
    assert.equal(after.state, before.state, 'the state is not changed');
    assert.equal(after.scheduled_at, before.scheduled_at);
    assert.match(after.recovery_hint, /Nothing was sent now\. Press Try again/);
    assert.deepEqual(platforms.sent(), []);
    // the same situation without the option: the app's own recovery queues the publish (today's behaviour is kept)
    await look(ctx, false);
    assert.equal(queued(ctx).length, 1);
  });
}

const RESUME = [
  ['an Instagram container ready to publish', 'instagram', { containerId: 'ctr-new', uploaded: true }, (w) => { w.containers['ctr-new'] = 'FINISHED'; }],
  ['an Instagram container still without its video', 'instagram', { containerId: 'ctr-new' }, (w) => { w.containers['ctr-new'] = 'IN_PROGRESS'; }],
  ['a Facebook Reel not published yet', 'facebook', { videoId: '9001', uploaded: true }, (w) => { w.fbStatus = FB_WAITING; }],
];
for (const [what, platform, session, arrange] of RESUME) {
  test(`${what}: a look does not resume it, and says so; nothing is sent`, async (t) => {
    const platforms = fakePlatforms(t);
    arrange(platforms);
    // far past the slot (no grace applies to a resume): an ordinary check queues the publish at once
    const ctx = await waiting(`look-resume-${platform}-${Object.keys(session).length}`, platform, session, 5 * 3600_000);
    const before = postRow(ctx.db, ctx.postId);
    const result = await look(ctx, true);
    assert.equal(result.lookOnly, true, JSON.stringify(result));
    assert.equal(result.resumable, true);
    assert.equal(queued(ctx).length, 0, 'no publish job');
    const after = postRow(ctx.db, ctx.postId);
    assert.equal(after.state, before.state);
    assert.equal(after.upload_session_json, JSON.stringify(session));
    assert.match(after.recovery_hint, /Nothing was sent now\. Press Try again if you want it to go on/);
    assert.deepEqual(platforms.sent(), []);
    await look(ctx, false);
    assert.equal(queued(ctx).length, 1, 'without the option the app resumes it, as before');
  });
}

test('the route queues the check with the look-only flag only when the page asked for it', async () => {
  const ctx = await reelPost('look-route', 'instagram');
  const router = createRouter();
  registerGrowth(router, { db: ctx.db, secrets, getSettings: () => ctx.settings, port: 0 });
  const press = async (body) => {
    await new Promise((r) => setTimeout(r, 5)); // the route's job key holds the clock
    const route = router.match('POST', `/api/posts/${ctx.postId}/reconcile`);
    assert.ok(route);
    let out;
    await route.handler(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { writeHead() {}, end(v) { out = JSON.parse(v); } }, route.params, new URL('http://x/'));
    return out;
  };
  await press({ lookOnly: true });
  await press();
  await press({ lookOnly: 'yes' });
  const jobs = ctx.db.all("SELECT payload_json FROM jobs WHERE type = 'publish.reconcile'").map((j) => JSON.parse(j.payload_json));
  assert.deepEqual(jobs.map((j) => j.lookOnly ?? false), [true, false, false]);
});

test('the job runner hands the flag to the check, and only a true flag counts', async () => {
  const { readFileSync } = await import('node:fs');
  const handlers = readFileSync(new URL('../src/jobs/handlers.js', import.meta.url), 'utf8');
  assert.match(handlers, /'publish\.reconcile': \(\{ postId, lookOnly \}, ctx\) => reconcilePost\(\{[^}]*lookOnly: lookOnly === true/);
});
