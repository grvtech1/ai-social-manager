// Cancel a scheduled post from the Posts list, then schedule it again: the second schedule must queue a NEW publish job.
// Bug (5 Nov 2026, Bijli): cancelPost cancels the job; schedulePublishing then reused the same idempotency key
// (publish:<post>:<attempts>), enqueue() handed back the cancelled job and queued nothing, so the post read "Scheduled"
// but nothing ever ran.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { cancelPost, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';

const PLATFORMS = ['instagram', 'youtube'];

async function approvedItem(db, settings) {
  const item = createContentItem(db, { title: 'Test video', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'template' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item;
}

function setup(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  for (const p of PLATFORMS) saveAccount(db, p, { status: 'connected', scopes: p === 'instagram' ? ['instagram_business_content_publish'] : [] });
  return { db, settings };
}

const queuedJobs = (db, postId) => db.all(
  "SELECT id, run_after FROM jobs WHERE type = 'publish.post' AND status = 'queued' AND json_extract(payload_json, '$.postId') = ?", postId);

test('schedule again after the Posts-list Cancel queues a fresh publish job for the new time', async () => {
  const { db, settings } = setup('sched-after-cancel');
  const item = await approvedItem(db, settings);
  const first = new Date(Date.now() + 3 * 3600_000).toISOString();
  const postIds = schedulePublishing(db, settings, item.id, { platforms: PLATFORMS, at: first });
  for (const id of postIds) assert.equal(queuedJobs(db, id).length, 1, 'one job queued after the first schedule');

  for (const id of postIds) cancelPost(db, id);
  for (const id of postIds) assert.equal(queuedJobs(db, id).length, 0, 'cancel leaves no queued job');

  const again = new Date(Date.now() + 2 * 3600_000).toISOString();
  const ids2 = schedulePublishing(db, settings, item.id, { platforms: PLATFORMS, at: again });
  assert.deepEqual([...ids2].sort(), [...postIds].sort(), 'the same posts are reused');
  for (const id of ids2) {
    const jobs = queuedJobs(db, id);
    assert.equal(jobs.length, 1, `post ${id}: exactly one queued publish job after scheduling again (was 0: nothing would ever run)`);
    assert.equal(jobs[0].run_after, again, 'the job runs at the new time');
    assert.equal(db.get('SELECT state FROM posts WHERE id = ?', id).state, 'scheduled');
  }
  db.close();
});

test('publish now after the Posts-list Cancel also queues a job (no time given)', async () => {
  const { db, settings } = setup('now-after-cancel');
  const item = await approvedItem(db, settings);
  const postIds = schedulePublishing(db, settings, item.id, { platforms: PLATFORMS, at: new Date(Date.now() + 3 * 3600_000).toISOString() });
  for (const id of postIds) cancelPost(db, id);

  const before = Date.now();
  const ids2 = schedulePublishing(db, settings, item.id, { platforms: PLATFORMS });
  for (const id of ids2) {
    const jobs = queuedJobs(db, id);
    assert.equal(jobs.length, 1, `post ${id}: a job is queued for "now"`);
    assert.ok(new Date(jobs[0].run_after).getTime() <= Date.now() + 1000 && new Date(jobs[0].run_after).getTime() >= before - 1000, 'it is due now');
  }
  db.close();
});

test('cancel and schedule again several times never leaves more than one queued job per post', async () => {
  const { db, settings } = setup('sched-cancel-loop');
  const item = await approvedItem(db, settings);
  let ids = schedulePublishing(db, settings, item.id, { platforms: PLATFORMS, at: new Date(Date.now() + 3 * 3600_000).toISOString() });
  for (let round = 0; round < 3; round += 1) {
    for (const id of ids) cancelPost(db, id);
    ids = schedulePublishing(db, settings, item.id, { platforms: PLATFORMS, at: new Date(Date.now() + (2 + round) * 3600_000).toISOString() });
    for (const id of ids) assert.equal(queuedJobs(db, id).length, 1, `round ${round}: exactly one queued job per post`);
  }
  db.close();
});

test('scheduling a post that is already scheduled is still refused and does not add a second job', async () => {
  const { db, settings } = setup('sched-twice');
  const item = await approvedItem(db, settings);
  const at = new Date(Date.now() + 3 * 3600_000).toISOString();
  const ids = schedulePublishing(db, settings, item.id, { platforms: PLATFORMS, at });
  assert.throws(() => schedulePublishing(db, settings, item.id, { platforms: PLATFORMS, at }), /already scheduled/i);
  for (const id of ids) assert.equal(queuedJobs(db, id).length, 1, 'still one job');
  db.close();
});
