// Review 157: exercise the publisher and durable queue together. Providers and media are fixtures.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem, getItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { IntegrationError } from '../src/core/errors.js';
import { claimNext, complete, enqueue, fail, getJob, recoverExpiredLeases } from '../src/jobs/queue.js';
import { publishImagePostInstagram, publishImagePostFacebook } from '../src/imageposts/jobs.js';
import { createImagePost, setRender, approveImagePost, getImagePost } from '../src/imageposts/store.js';

async function videoFixture() {
  const db = freshDb('review157-retry');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected' });
  const item = createContentItem(db, { title: 'Retry fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const version = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, version.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: version.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['instagram'] });
  const job = claimNext(db, 'fixture-worker', 60000);
  assert.equal(job.type, 'publish.post');
  return { db, settings, item, postId, job };
}

test('still-processing publish persists a follow-up and leaves uploading; its saved session resumes successfully', async () => {
  const f = await videoFixture();
  try {
    const before = Date.now();
    const result = await publishPost({ ...f, secrets: null, adapters: { instagram: async ({ saveSession }) => {
      saveSession({ containerId: 'existing_container', uploaded: true });
      throw new IntegrationError('Instagram is still processing the video after 10 minutes', { retryable: true,
        details: { stillProcessing: true, retryAfterSec: 120 } });
    } } });
    complete(f.db, f.job.id, result); // what the worker does after the handler hands off
    assert.equal(result.retrying, true);
    const next = getJob(f.db, result.jobId);
    assert.equal(next.status, 'queued'); assert.equal(next.type, 'publish.post');
    assert.notEqual(next.id, f.job.id); assert.equal(next.max_attempts, 3, 'four total attempts, not a fresh unlimited budget');
    assert.ok(Date.parse(next.run_after) >= before + 120000, 'never before a valid provider Retry-After');
    assert.equal(f.db.get('SELECT state FROM posts WHERE id=?', f.postId).state, 'scheduled');
    assert.equal(getItem(f.db, f.item.id).state, 'scheduled', 'the editor does not see a permanently uploading video');
    assert.equal(f.db.get('SELECT outcome FROM publish_attempts WHERE post_id=?', f.postId).outcome, 'retry');
    const retry = claimNext(f.db, 'fixture-worker', 60000, new Date(Date.parse(next.run_after) + 1));
    let sent = 0;
    const published = await publishPost({ ...f, job: retry, secrets: null, adapters: { instagram: async ({ post }) => {
      sent++; assert.equal(JSON.parse(post.upload_session_json).containerId, 'existing_container');
      return { remoteId: 'reel_1', containerId: 'existing_container', state: 'published', url: 'https://www.instagram.com/p/FIXTURE/' };
    } } });
    complete(f.db, retry.id, published);
    assert.equal(sent, 1); assert.equal(published.state, 'published');
    assert.equal(getItem(f.db, f.item.id).state, 'published');
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='publish.post' AND status='queued'").n, 0);
  } finally { f.db.close(); }
});

test('the follow-up attempt budget ends after four known retry failures', async () => {
  const f = await videoFixture();
  try {
    let job = f.job;
    for (let i = 0; i < 4; i++) {
      const call = () => publishPost({ ...f, job, secrets: null, adapters: { instagram: async () => {
        throw new IntegrationError('Instagram rate limit', { retryable: true, status: 429 });
      } } });
      if (i === 3) {
        const error = await call().catch(err => err);
        assert.equal(error.retryable, true);
        assert.equal(fail(f.db, job.id, error, { retryable: error.retryable }).status, 'failed');
      } else {
        const result = await call(); complete(f.db, job.id, result);
        assert.equal(result.retrying, true);
        const next = getJob(f.db, result.jobId);
        assert.equal(next.max_attempts, 3 - i);
        job = claimNext(f.db, 'fixture-worker', 60000, new Date(Date.parse(next.run_after) + 1));
      }
    }
    assert.equal(f.db.get('SELECT attempts,state FROM posts WHERE id=?', f.postId).attempts, 4);
    assert.equal(f.db.get('SELECT state FROM posts WHERE id=?', f.postId).state, 'failed');
    assert.equal(getItem(f.db, f.item.id).state, 'failed');
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='publish.post' AND status='queued'").n, 0);
  } finally { f.db.close(); }
});

for (const hint of [Infinity, NaN, -30, 1e300]) {
  test(`malformed Retry-After ${hint} cannot strand the post while handling its error`, async () => {
    const f = await videoFixture();
    try {
      const before = Date.now();
      const result = await publishPost({ ...f, secrets: null, adapters: { instagram: async () => {
        throw new IntegrationError('Still processing', { retryable: true, details: { stillProcessing: true, retryAfterSec: hint } });
      } } });
      assert.equal(result.retrying, true);
      assert.equal(getJob(f.db, result.jobId).status, 'queued');
      assert.ok(Date.parse(result.retryAt) >= before + 24000 && Date.parse(result.retryAt) <= Date.now() + 36000);
      assert.equal(getItem(f.db, f.item.id).state, 'scheduled');
    } finally { f.db.close(); }
  });
}

test('an uncertain write queues reconciliation without a publish follow-up', async () => {
  const f = await videoFixture();
  try {
    const result = await publishPost({ ...f, secrets: null, adapters: { instagram: async () => {
      throw new IntegrationError('Connection lost after sending', { retryable: true, details: { uncertain: true } });
    } } });
    complete(f.db, f.job.id, result);
    assert.equal(result.reconciling, true);
    assert.equal(f.db.get('SELECT state FROM posts WHERE id=?', f.postId).state, 'needs_reconciliation');
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='publish.reconcile' AND status='queued'").n, 1);
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='publish.post' AND status='queued'").n, 0);
  } finally { f.db.close(); }
});

test('a crash after the retry handoff cannot reconcile alongside its already-running follow-up', async () => {
  const f = await videoFixture();
  try {
    const result = await publishPost({ ...f, secrets: null, adapters: { instagram: async () => {
      throw new IntegrationError('Still processing', { retryable: true, details: { stillProcessing: true } });
    } } });
    // Deliberately do not complete the parent. Its child starts before stale-lease recovery.
    const next = getJob(f.db, result.jobId);
    const child = claimNext(f.db, 'next-worker', 60000, new Date(Date.parse(next.run_after) + 1));
    assert.equal(child.id, next.id);
    f.db.run("UPDATE posts SET state='uploading' WHERE id=?", f.postId);
    f.db.run("UPDATE jobs SET lease_expires_at=? WHERE id=?", new Date(Date.now() - 1000).toISOString(), f.job.id);
    const recovered = recoverExpiredLeases(f.db, new Date(), { exclude: [child.id] });
    assert.equal(recovered.needsReconciliation.length, 0);
    assert.equal(recovered.requeued, 0);
    assert.equal(getJob(f.db, f.job.id).status, 'succeeded');
    assert.equal(getJob(f.db, child.id).status, 'running');
    assert.equal(f.db.get('SELECT state FROM posts WHERE id=?', f.postId).state, 'uploading', 'recovery does not overwrite the child upload state');
    assert.equal(f.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type='publish.reconcile'").n, 0);
    assert.equal(getItem(f.db, f.item.id).state, 'scheduled');
  } finally { f.db.close(); }
});

test('an uncommitted or unrelated handoff marker cannot bypass normal crash reconciliation', async () => {
  const f = await videoFixture();
  try {
    const unrelated = enqueue(f.db, { type: 'publish.post', payload: { postId: 'different_post', retryOfJobId: f.job.id },
      idempotencyKey: `publish:${f.postId}:retry:1` });
    f.db.run('UPDATE jobs SET result_json=?,lease_expires_at=? WHERE id=?', JSON.stringify({ publishRetryHandoff: {
      version: 1, postId: f.postId, attemptNo: 1, nextJobId: unrelated.id,
    } }), new Date(Date.now() - 1000).toISOString(), f.job.id);
    const recovered = recoverExpiredLeases(f.db);
    assert.equal(recovered.needsReconciliation.length, 1);
    assert.equal(recovered.needsReconciliation[0].id, f.job.id);
    assert.equal(getJob(f.db, f.job.id).status, 'failed');
  } finally { f.db.close(); }
});

test('unknown retryable external errors and crashed publish leases still cannot replay automatically', () => {
  const db = freshDb('review157-unknown');
  try {
    const j = enqueue(db, { type: 'publish.post', payload: { postId: 'fixture' }, maxAttempts: 4 });
    claimNext(db, 'worker', 1000);
    assert.equal(fail(db, j.id, new Error('Unknown timeout'), { retryable: true }).status, 'failed');
    const k = enqueue(db, { type: 'publish.post', payload: { postId: 'fixture2' }, maxAttempts: 4 });
    claimNext(db, 'worker', 1000);
    const recovered = recoverExpiredLeases(db, new Date(Date.now() + 5000));
    assert.equal(getJob(db, k.id).status, 'failed');
    assert.equal(recovered.needsReconciliation.length, 1);
    assert.equal(recovered.needsReconciliation[0].id, k.id);
    assert.equal(claimNext(db, 'worker', 1000, new Date(Date.now() + 3600000)), null);
  } finally { db.close(); }
});

const imageSpec = { kind: 'work', language: 'hinglish', title: 'Meeting notes', slides: [
  { type: 'cover', badge: 'OFFICE HACK', hook: 'Meeting ke notes 2 minute mein', sub: null },
  { type: 'steps', heading: 'Kaise', steps: ['Transcript copy karo', 'Prompt paste karo'] },
  { type: 'prompt', label: 'Copy karo', prompt: 'Is meeting ka 5 point summary banao.', note: null },
  { type: 'cta', headline: 'Save karo', sub: null },
], caption: 'Meeting notes ka aasaan tareeka, prompt slide 3 par.', hashtags: ['#AI'], sources: [] };

async function imageFixture(platform) {
  const db = freshDb(`review157-${platform}`);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, platform, { status: 'connected', account_id: '111', account_name: 'Fixture',
    scopes: platform === 'instagram' ? ['instagram_business_basic', 'instagram_business_content_publish'] : ['pages_manage_posts'] });
  const post = createImagePost(db, { kind: 'work', title: imageSpec.title });
  const dir = path.join(paths.media, 'image-posts', post.id); fs.mkdirSync(dir, { recursive: true });
  const files = imageSpec.slides.map((_, i) => {
    const png = path.join(dir, `${i}.png`), jpg = path.join(dir, `${i}.jpg`);
    fs.writeFileSync(png, `fixture png ${i}`); fs.writeFileSync(jpg, `fixture jpg ${i}`); return { png, jpg };
  });
  await setRender(db, post.id, { spec: imageSpec, files }); await approveImagePost(db, post.id);
  const type = platform === 'instagram' ? 'imagepost.publish' : 'imagepost.publish_facebook';
  const invoke = platform === 'instagram' ? publishImagePostInstagram : publishImagePostFacebook;
  const base = { db, settings, postId: post.id, secrets: null, origin: 'https://fixture.example.test', getToken: async () =>
    platform === 'instagram' ? { access_token: 'fixture', user_id: '111' } : { page_token: 'fixture', page_id: '111' } };
  return { db, post, type, invoke, base };
}

for (const platform of ['instagram', 'facebook']) {
  test(`${platform} image rate limits retain progress for an explicit Publish press, with no automatic follow-up`, async () => {
    const f = await imageFixture(platform);
    try {
      const job = enqueue(f.db, { type: f.type, payload: { postId: f.post.id }, maxAttempts: 4 });
      claimNext(f.db, 'worker', 1000);
      const progress = platform === 'instagram' ? { items: ['picture1', 'picture2'] } : { photoIds: ['picture1', 'picture2'], postSent: false };
      const error = await f.invoke({ ...f.base, publish: async args => {
        await args.onState(progress);
        throw new IntegrationError(`${platform} rate limit`, { retryable: true, status: 429 });
      } }).catch(err => err);
      assert.equal(error.retryable, true, error.stack);
      assert.equal(fail(f.db, job.id, error, { retryable: true }).status, 'failed', 'even spare attempts do not authorize automatic image replay');
      const waiting = getImagePost(f.db, f.post.id);
      assert.equal(waiting.state, 'approved');
      const { failure, ...saved } = platform === 'instagram' ? waiting.igState : waiting.fbState;
      assert.deepEqual(saved, progress);                             // the saved progress is untouched beside the failure record
      assert.equal(failure.note, waiting.lastError);
      assert.match(waiting.lastError, /Automatic retry is off.*press Publish/);
      assert.equal(claimNext(f.db, 'worker', 1000, new Date(Date.now() + 3600000)), null);
      // The creator presses Publish later. The wrapper resumes the exact saved pictures.
      const manual = enqueue(f.db, { type: f.type, payload: { postId: f.post.id }, maxAttempts: 1, idempotencyKey: `manual:${f.post.id}` });
      const claimed = claimNext(f.db, 'worker', 1000);
      assert.equal(claimed.id, manual.id);
      let resumed = 0;
      const result = await f.invoke({ ...f.base, publish: async args => {
        resumed++; assert.deepEqual(args.state, progress);
        return platform === 'instagram' ? { mediaId: 'fixture_media', permalink: 'https://www.instagram.com/p/FIXTURE/' }
          : { postId: '111_222', permalink: 'https://www.facebook.com/111/posts/222' };
      } });
      complete(f.db, claimed.id, result);
      assert.equal(resumed, 1); assert.equal(getImagePost(f.db, f.post.id).state, 'published');
      assert.equal((await f.invoke({ ...f.base, publish: async () => { throw new Error('must not send twice'); } })).already, true);
    } finally { f.db.close(); }
  });
}

test('Pause while a carousel waits for its link: the job fails plainly, so Publish can be pressed again (never parked)', async () => {
  const f = await imageFixture('instagram');
  try {
    const job = enqueue(f.db, { type: f.type, payload: { postId: f.post.id }, maxAttempts: 4 });
    claimNext(f.db, 'worker', 1000);
    const paused = Object.assign(new Error('Publishing was paused while the temporary link was not ready yet. Nothing was sent to Instagram'), { paused: true });
    const tunnel = { available: () => true, acquire: async () => { throw paused; } };
    const error = await f.invoke({ ...f.base, origin: null, tunnel, publish: async () => assert.fail('nothing may be sent') }).catch((err) => err);
    assert.match(error.message, /Nothing was sent/);
    assert.ok(!error.paused, 'a parked imagepost.publish has no way to be released');
    assert.match(error.hint, /press Publish again/);
    assert.equal(fail(f.db, job.id, error, { retryable: Boolean(error.retryable) }).status, 'failed');
    assert.equal(getImagePost(f.db, f.post.id).state, 'approved', 'unlocked');
  } finally { f.db.close(); }
});
