// The two small server answers of the v5 Comments screen: the waiting list (never hidden behind answered ones) and the cheap count for Home.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig, approved, connect, json, stubFetch } from './comment-send-rig.mjs';
import { cancelJob } from '../src/jobs/queue.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { countWaiting, listComments, queueReplySend, importComments, fetchComments, draftReply, TEMPLATES } from '../src/community/comments.js';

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

// ---- from the review ----

test('14: flagged rows never push an older real question out of the 200', () => {
  const { db } = rig();
  add(db, 'old', 'question', 'new', { at: '2026-11-01T10:00:00.000Z' });
  for (let i = 0; i < 205; i += 1) add(db, `spam${i}`, 'spam', 'flagged');
  const rows = listComments(db, null, { waiting: true });
  assert.equal(rows[0].id, 'old');
  assert.equal(rows.length, 200);
});

test('7: a queued reply names its job, and after that job is cancelled the comment waits again', async () => {
  const { db, post } = rig();
  const id = approved(db);
  const { job } = await post(id);
  const queued = listComments(db, null, { waiting: true }).find((r) => r.id === id);
  assert.equal(queued.sendJobId, job.id);
  cancelJob(db, job.id);
  const after = listComments(db, null, { waiting: true }).find((r) => r.id === id);
  assert.deepEqual([after.sendJob, after.sendJobId, after.needsCheck], [null, null, false]);
});

test('20: a reply whose send job is waiting cannot be edited or ignored; after "Do not send" it can', async () => {
  const { db, post, put } = rig();
  const id = approved(db);
  const { job } = await post(id);
  assert.equal((await put(id, { draft_reply: 'Other words' })).error?.status, 409);
  assert.equal((await put(id, { status: 'ignored' })).error?.status, 409);
  cancelJob(db, job.id);
  assert.equal((await put(id, { status: 'ignored' })).error, undefined);
});

test('12: the list says which saved drafts are the standard text', () => {
  const { db } = rig();
  add(db, 'std', 'question', 'drafted');
  db.run("UPDATE comments SET draft_reply = ? WHERE id = 'std'", TEMPLATES.question);
  add(db, 'own', 'question', 'drafted');
  db.run("UPDATE comments SET draft_reply = 'My words' WHERE id = 'own'");
  const rows = Object.fromEntries(listComments(db, null, { waiting: true }).map((r) => [r.id, r.standardDraft]));
  assert.deepEqual(rows, { std: true, own: false });
});

test('13: pasted lines: what did not fit is counted, and a question with a colon is not a name', () => {
  const { db } = rig();
  const many = Array.from({ length: 503 }, (_, i) => `line ${i}`).join('\n');
  assert.deepEqual(importComments(db, { platform: 'youtube', text: many }), { added: 500, left: 3 });
  db.run('DELETE FROM comments');
  importComments(db, { platform: 'youtube', text: 'Which is better: A or B?\nRavi Teja: nice\nसुनीता: बहुत अच्छा\nneha: thanks' });
  const rows = db.all('SELECT author, text FROM comments ORDER BY rowid').map((r) => [r.author, r.text]);
  assert.deepEqual(rows, [['', 'Which is better: A or B?'], ['Ravi Teja', 'nice'], ['सुनीता', 'बहुत अच्छा'], ['neha', 'thanks']]);
});

test('15 and 19: a fetch says how many videos failed, and a standard draft says it needs the facts', async () => {
  const { db } = rig();
  connect(db);
  db.run('PRAGMA foreign_keys = OFF'); // only the post row matters here
  const now = new Date().toISOString();
  db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, attempts, remote_id, published_at, created_at, updated_at) VALUES ('p9', 'v1', 'youtube', 'ver1', 'ap1', 'published', 'auto', 1, 'abc', ?, ?, ?)", now, now, now);
  const broken = { getJson: async () => { throw new Error('token expired'); } };
  const found = await fetchComments({ db, secrets: broken, settings: { community: { fetchComments: true }, publishing: { instagram: {} } } });
  assert.deepEqual(found, { added: 0, failed: 1 });
  add(db, 'q', 'question', 'new');
  const made = await draftReply({ db, secrets: broken, settings: { brand: { name: 'x', tone: 'y' }, ai: {} }, commentId: 'q' });
  assert.deepEqual([made.method, made.needsHumanFacts], ['template', true]);
});

/** What one look at the comments does when these posts ({ platform, remoteId }) are out: { found, reads (tokens read), calls (addresses asked), stored }. */
async function look(t, posts, platforms = ['youtube', 'instagram', 'facebook']) {
  const { db } = rig();
  for (const platform of platforms) saveAccount(db, platform, { status: 'connected' });
  db.run('PRAGMA foreign_keys = OFF'); // only the post rows matter here
  const now = new Date().toISOString();
  posts.forEach(({ platform, remoteId }, i) => db.run("INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, attempts, remote_id, published_at, created_at, updated_at) VALUES (?, 'v1', ?, 'ver1', ?, 'published', 'auto', 1, ?, ?, ?, ?)", `p${i}`, platform, `ap${i}`, remoteId, now, now, now));
  const reads = [];
  const secrets = { getJson: async (name) => { reads.push(name); return { access_token: 'made-up', refresh_token: 'made-up', expires_at: Date.now() + 3_600_000 }; } };
  const calls = stubFetch(t, (url) => json(200, url.includes('commentThreads')
    ? { items: [{ id: 'yt1', snippet: { topLevelComment: { id: 'yt1', snippet: { authorDisplayName: 'viewer', textDisplay: 'nice' } } } }] }
    : { data: [{ id: 'ig1', username: 'viewer', text: 'which app is this?' }] }));
  const found = await fetchComments({ db, secrets, settings: { community: { fetchComments: true }, publishing: { instagram: { graphVersion: 'v25.0' } } } });
  return { found, reads, calls: calls.map((url) => new URL(url).pathname), stored: db.all('SELECT platform, post_id, remote_comment_id FROM comments ORDER BY post_id').map((c) => `${c.platform} ${c.post_id} ${c.remote_comment_id}`) };
}

test('a Facebook post is never read with the Instagram token, and is no failed video', async (t) => {
  assert.deepEqual(await look(t, [{ platform: 'facebook', remoteId: '1789' }]), { found: { added: 0, failed: 0 }, reads: [], calls: [], stored: [] });
});

test('Instagram and YouTube are read as before beside a Facebook post with the same number', async (t) => {
  const got = await look(t, [{ platform: 'facebook', remoteId: '1789' }, { platform: 'instagram', remoteId: '1789' }, { platform: 'youtube', remoteId: 'abc' }]);
  assert.deepEqual([got.found, got.stored], [{ added: 2, failed: 0 }, ['instagram p1 ig1', 'youtube p2 yt1']]);
  assert.deepEqual(got.calls, ['/v25.0/1789/comments', '/youtube/v3/commentThreads']);
});

test('Instagram is not connected: nothing is read, whatever the number', async (t) => {
  const got = await look(t, [{ platform: 'facebook', remoteId: '1789' }, { platform: 'instagram', remoteId: '1789' }], ['facebook']);
  assert.deepEqual([got.found, got.reads, got.calls], [{ added: 0, failed: 0 }, [], []]);
});
