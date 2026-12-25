// The two small server answers of the v5 Comments screen: the waiting list (never hidden behind answered ones) and the cheap count for Home.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, approved } from './comment-send-rig.mjs';
import { countWaiting, listComments, queueReplySend } from '../src/community/comments.js';

function add(db, id, category, status, { source = 'api', at = '2026-12-01T10:00:00.000Z', platform = 'youtube' } = {}) {
  db.run(
    `INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source, draft_reply)
     VALUES (?, ?, NULL, ?, 'viewer', 'hello', ?, ?, ?, ?, ?, ?)`,
    id, platform, `r_${id}`, at, at, category, status, source, status === 'approved' || status === 'sending' ? 'Thanks.' : null,
  );
}

test('the waiting list keeps an old waiting comment that 200 newer answered ones would push out', () => {
  const { db } = rig();
  add(db, 'old', 'question', 'new', { at: '2026-11-01T10:00:00.000Z' });
  for (let i = 0; i < 205; i += 1) add(db, `done${i}`, 'praise', 'sent');
  assert.equal(listComments(db).some((c) => c.id === 'old'), false, 'the plain list does lose it');
  const rows = listComments(db, null, { waiting: true });
  assert.deepEqual(rows.map((c) => c.id), ['old']);
  assert.equal(rows[0].replyLimit, 500);
  assert.equal(rows[0].sendJob, null);
});

test('the waiting list leaves out what is closed, and says which replies are queued', () => {
  const { db } = rig();
  add(db, 'fresh', 'question', 'new');
  add(db, 'flag', 'spam', 'flagged');
  add(db, 'sent', 'praise', 'sent');
  add(db, 'gone', 'praise', 'ignored');
  add(db, 'copied', 'praise', 'approved', { source: 'manual_import' });
  const queued = approved(db);
  queueReplySend(db, queued);
  const rows = listComments(db, null, { waiting: true });
  assert.deepEqual(rows.map((c) => c.id).sort(), [queued, 'flag', 'fresh'].sort());
  assert.equal(rows.find((c) => c.id === queued).sendJob, 'queued');
});

test('the count: waiting without the flagged and the queued ones, how many say something is wrong, held replies, the last look', () => {
  const { db } = rig();
  add(db, 'a', 'question', 'new');
  add(db, 'b', 'correction', 'drafted');
  add(db, 'c', 'spam', 'flagged');
  add(db, 'd', 'praise', 'ignored');
  add(db, 'e', 'question', 'sending');
  const queued = approved(db);
  queueReplySend(db, queued);
  assert.deepEqual(countWaiting(db), { waiting: 3, wrong: 1, lastLookedAt: null });
  db.run("UPDATE jobs SET status = 'paused' WHERE type = 'community.send_reply'");
  db.run("INSERT INTO jobs (id, type, status, run_after, created_at, updated_at, finished_at) VALUES ('job_look0001', 'community.fetch', 'succeeded', 'x', 'x', 'x', '2026-12-20T08:00:00.000Z')");
  assert.deepEqual(countWaiting(db), { waiting: 3, wrong: 1, lastLookedAt: '2026-12-20T08:00:00.000Z' });
});

test('the two routes answer, and the old list is as it was', () => {
  const { db, list } = rig();
  add(db, 'a', 'question', 'new');
  add(db, 's', 'praise', 'sent');
  assert.deepEqual(list().map((c) => c.id).sort(), ['a', 's']);
  assert.equal('sendJob' in list()[0], false);
});
