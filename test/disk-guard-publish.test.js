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
