// Wave I item 1: regression — a cancelled content item never reaches the platform.
// The fix landed in commit 596df55 (fix/review-oct21); this test keeps it closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor, fakeRenderAndQc } from './helpers.js';
import { createContentItem, addVersion, approve } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { stoppedBeforeUpload, schedulePublishing } from '../src/publishing/publisher.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { newId, nowIso } from '../src/core/util.js';
import { transition } from '../src/content/states.js';

test('stoppedBeforeUpload returns true and marks post cancelled when content is cancelled', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', timezone: 'Asia/Kolkata' } });
  saveAccount(db, 'youtube', { status: 'connected', account_name: 'Test channel' });

  const item = createContentItem(db, { title: 'Cancel regression', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });

  schedulePublishing(db, settings, item.id, {
    platforms: ['youtube'],
    at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  });

  const post = db.get("SELECT * FROM posts WHERE content_id = ?", item.id);
  assert.ok(post, 'a post row should exist');

  // Simulate: the item is cancelled (e.g. user pressed Cancel while the publish job was queued).
  transition(db, item.id, 'cancelled', { reason: 'user cancelled', actor: 'owner' });

  const calls = [];
  const stopped = stoppedBeforeUpload(db, post, null, {
    finishAttempt: (status, msg) => calls.push({ status, msg }),
    log: () => {},
  });

  assert.equal(stopped, true, 'stoppedBeforeUpload must return true for a cancelled item');
  assert.equal(calls.length, 1, 'finishAttempt should be called exactly once');
  assert.equal(calls[0].status, 'cancelled');
  assert.match(calls[0].msg, /cancelled/i, 'message should mention cancellation');

  // The post row itself must also be marked cancelled.
  const postAfter = db.get('SELECT state FROM posts WHERE id = ?', post.id);
  assert.equal(postAfter.state, 'cancelled', 'post row state must be cancelled');
});

test('stoppedBeforeUpload returns false when content is approved (not cancelled)', async () => {
  const db = freshDb();
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', timezone: 'Asia/Kolkata' } });
  saveAccount(db, 'youtube', { status: 'connected', account_name: 'Test channel 2' });

  const item = createContentItem(db, { title: 'Not cancelled', series: 'ai-in-30', pillar: 'tutorial' });
  const v = addVersion(db, item.id, packageFromIdea(getIdea('agents-explained'), settings), { createdBy: 'test' });
  await fakeRenderAndQc(db, item.id, v.id);
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });

  schedulePublishing(db, settings, item.id, {
    platforms: ['youtube'],
    at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  });

  const post = db.get("SELECT * FROM posts WHERE content_id = ?", item.id);
  const calls = [];
  const stopped = stoppedBeforeUpload(db, post, null, {
    finishAttempt: (status, msg) => calls.push({ status, msg }),
    log: () => {},
  });

  assert.equal(stopped, false, 'stoppedBeforeUpload must return false when item is approved');
  assert.equal(calls.length, 0, 'finishAttempt should not be called');
});
