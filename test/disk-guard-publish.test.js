// 9 Dec: publish.post crashed once with "ENOSPC: no space left on device, write" (12 Nov). Publishing now checks the
// disk first, with a smaller floor than a render (it writes logs, the database and saved progress, not video files),
// and on a nearly full disk the post waits and is tried again later; nothing is sent to the platform.
import './helpers.js';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { publishPost, schedulePublishing, PUBLISH_MIN_FREE_BYTES } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { claimNext, getJob } from '../src/jobs/queue.js';
import { assertDiskSpace, MIN_FREE_BYTES } from '../src/ops/prune.js';

const statfs = (freeBytes) => () => ({ bavail: freeBytes, bsize: 1 });

test('assertDiskSpace: a caller can give its own hint and ask for a retry; the render default is unchanged', () => {
  assert.throws(() => assertDiskSpace(paths.data, { statfs: statfs(1e8), minBytes: 5e8, hint: 'Free 1 GB.', retryable: true }),
    (err) => err.hint === 'Free 1 GB.' && err.retryable === true && err.code === 'missing_requirement');
  assert.throws(() => assertDiskSpace(paths.data, { statfs: statfs(1e8), minBytes: 5e8 }),
    (err) => /render/.test(err.hint) && err.retryable === false, 'renders keep their message and do not retry');
  assert.ok(PUBLISH_MIN_FREE_BYTES <= MIN_FREE_BYTES && PUBLISH_MIN_FREE_BYTES <= 500e6, 'publishing never needs more room than a render');
});

test('publishing on a nearly full disk sends nothing and tries again later with a clear message', async () => {
  const db = freshDb('disk-guard-publish');
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    saveAccount(db, 'youtube', { status: 'connected' });
    const item = createContentItem(db, { title: 'Disk guard', series: 'ai-in-30', pillar: 'tutorial' });
    const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
    await fakeRenderAndQc(db, item.id, v.id);
    await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
    const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
    const job = claimNext(db, 'fixture-worker', 60000);
    let sent = 0;
    const full = mock.method(fs, 'statfsSync', statfs(PUBLISH_MIN_FREE_BYTES - 1));
    let r;
    try {
      r = await publishPost({ db, secrets: null, settings, postId, job, adapters: { youtube: async () => { sent += 1; } } });
    } finally {
      full.mock.restore();
    }
    assert.equal(sent, 0, 'nothing reached the platform');
    assert.equal(r.retrying, true);
    const post = db.get('SELECT state, last_error, recovery_hint FROM posts WHERE id = ?', postId);
    assert.equal(post.state, 'scheduled');
    assert.match(post.last_error, /disk is nearly full/);
    assert.equal(getJob(db, r.jobId).status, 'queued', 'a later try is queued');
  } finally {
    db.close();
  }
});

// 9 Dec: the floor is min(500 MB, render floor) but the hint said "Free at least 1 GB". The hint now comes from the floor.
async function scheduledYoutubePost(db, settings, title) {
  saveAccount(db, 'youtube', { status: 'connected' });
  const item = createContentItem(db, { title, series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  const [postId] = schedulePublishing(db, settings, item.id, { platforms: ['youtube'] });
  return { postId, job: claimNext(db, 'fixture-worker', 60000) };
}

test('the disk hint names the real floor, so the hint and the check cannot disagree', async () => {
  const publisher = await import('../src/publishing/publisher.js');
  const mb = Math.round(PUBLISH_MIN_FREE_BYTES / 1e6);
  assert.match(publisher.PUBLISH_DISK_HINT, new RegExp(`Free at least ${mb} MB`));
  assert.doesNotMatch(publisher.PUBLISH_DISK_HINT, /1 GB/);
  const db = freshDb('disk-guard-hint');
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    const { postId, job } = await scheduledYoutubePost(db, settings, 'Disk hint');
    const full = mock.method(fs, 'statfsSync', statfs(PUBLISH_MIN_FREE_BYTES - 1));
    try {
      await publishPost({ db, secrets: null, settings, postId, job, adapters: { youtube: async () => {} } });
    } finally {
      full.mock.restore();
    }
    const post = db.get('SELECT last_error, recovery_hint FROM posts WHERE id = ?', postId);
    assert.ok(`${post.last_error} ${post.recovery_hint}`.includes('disk is nearly full'), JSON.stringify(post));
  } finally {
    db.close();
  }
});

test('a post that is only resuming an upload already started is not held back by the disk check', async () => {
  const db = freshDb('disk-guard-resume');
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    const { postId, job } = await scheduledYoutubePost(db, settings, 'Disk resume');
    db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', JSON.stringify({ uploadUrl: 'https://upload.example/session/1' }), postId);
    let sent = 0;
    const full = mock.method(fs, 'statfsSync', statfs(PUBLISH_MIN_FREE_BYTES - 1));
    try {
      await publishPost({ db, secrets: null, settings, postId, job, adapters: { youtube: async () => { sent += 1; return { remoteId: 'yt1', url: 'https://youtu.be/yt1', state: 'published' }; } } });
    } finally {
      full.mock.restore();
    }
    assert.equal(sent, 1, 'the upload went on');
    assert.doesNotMatch(String(db.get('SELECT last_error FROM posts WHERE id = ?', postId).last_error), /disk is nearly full/);
  } finally {
    db.close();
  }
});

test('a post whose saved upload record is unreadable goes straight to its hold, even on a nearly full disk', async () => {
  const db = freshDb('disk-guard-corrupt');
  try {
    const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
    const { postId, job } = await scheduledYoutubePost(db, settings, 'Disk corrupt');
    db.run('UPDATE posts SET upload_session_json = ? WHERE id = ?', 'null', postId);
    let sent = 0;
    const full = mock.method(fs, 'statfsSync', statfs(PUBLISH_MIN_FREE_BYTES - 1));
    let r;
    try {
      r = await publishPost({ db, secrets: null, settings, postId, job, adapters: { youtube: async () => { sent += 1; } } });
    } finally {
      full.mock.restore();
    }
    assert.equal(sent, 0);
    assert.equal(r.reconciling, true, JSON.stringify(r));
    const post = db.get('SELECT state, recovery_hint FROM posts WHERE id = ?', postId);
    assert.equal(post.state, 'needs_reconciliation');
    assert.match(post.recovery_hint, /cannot be read/);
  } finally {
    db.close();
  }
});
