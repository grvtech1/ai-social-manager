// Release 10 review of Post and Check: a video that is out on one platform and failed on another, a sign-in that ran out, a post
// a few seconds past its time, and the reasons of a failed post. Made-up fixtures; nothing contacts a platform.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reelPost, failedTry, postRow } from './reel-publish-world.js';
import { retryPost, recordManualPost } from '../src/publishing/publisher.js';
import { failOf } from '../public/v5/features/post/fail.model.js';
import { postStates, rowLeads } from '../public/v5/features/post/states.model.js';
import { postHead, offLines } from '../public/v5/features/post/head.model.js';
import { planRows, outLocks } from '../public/v5/features/post/plan.model.js';
import { lockOf } from '../public/v5/features/post/details.model.js';
import { rowButtons } from '../public/v5/features/post/after-post.view.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-12-06T04:30:00Z');
const at = (ms) => new Date(NOW + ms).toISOString();
const failed = (error, platform = 'youtube') => ({ id: `p-${platform}`, platform, state: 'failed', version_id: 'v1', approval_id: 'a1', scheduled_at: at(-60_000), updated_at: at(-30_000), last_error: error, mode: 'api' });
const out = (platform) => ({ id: `p-${platform}`, platform, state: 'published', version_id: 'v1', approval_id: 'a1' });
const states = (posts, over = {}) => postStates({ posts, approvals: [{ id: 'a1', decision: 'approved' }], versionId: 'v1', currentApprovalId: 'a1', itemState: 'published', tz: TZ, now: NOW, ...over });
const yt = (error, over) => states([out('instagram'), failed(error)], over).find((s) => s.key === 'youtube');

const TITLE = 'YouTube upload init failed: invalidTitle — Title is not allowed';
const LONG = 'This video is 200 s long, longer than a YouTube Reel';
const TAGS = 'YouTube upload init failed: invalidTags — bad keywords';

test('out elsewhere: a refused title, tags or length says to upload it himself, never to change it here', () => {
  for (const error of [TITLE, LONG, TAGS]) {
    const entry = yt(error);
    assert.match(entry.why.help, /yourself.*"I posted it myself"/, error);
    assert.doesNotMatch(entry.why.help, /Caption|Edit|Before it goes out/, error);
    assert.equal(entry.act.more.some((a) => a.kind === 'postedMyself'), true, 'the button it names is offered');
    assert.equal(entry.act.primary?.kind, 'tryAgain', 'a plain retry stays possible');
  }
  assert.match(yt(TITLE, { itemState: 'approved' }).why.help, /Caption/, 'nothing out yet: the caption can still be changed');
  assert.equal(yt(TITLE, { currentApprovalId: null }).why.help, '', 'no approval: the button is not offered, so it is not named');
});

test('out elsewhere: the server takes a plain retry and his own link', async () => {
  for (const [name, press] of [
    ['r10-retry', (ctx) => { retryPost(ctx.db, ctx.postId, { settings: ctx.settings }); assert.equal(postRow(ctx.db, ctx.postId).state, 'scheduled'); }],
    ['r10-own', (ctx) => { recordManualPost(ctx.db, ctx.item.id, { platform: 'instagram', url: 'https://www.instagram.com/reel/Abc123xyz/' }); assert.equal(ctx.db.get("SELECT COUNT(*) AS n FROM posts WHERE content_id = ? AND state = 'published'", ctx.item.id).n, 1); }],
  ]) {
    const ctx = await reelPost(name);
    try {
      failedTry(ctx.db, ctx.postId, { uploaded: false });
      ctx.db.run("UPDATE content_items SET state = 'published' WHERE id = ?", ctx.item.id);
      press(ctx);
    } finally { ctx.db.close?.(); }
  }
});

test('out elsewhere with a post still to come: Caption and Cover are locked with a reason', () => {
  const list = states([out('instagram'), failed(TITLE)]);
  const locked = outLocks('published', list, []);
  assert.equal(locked.caption, 'This video is already out on Instagram, so its words stay as they are.');
  assert.equal(locked.cover, 'This video is already out on Instagram, so its cover stays as it is.');
  assert.equal(outLocks('approved', list, []), null);
  assert.equal(outLocks('published', states([out('youtube')]), []), null, 'nothing left to send: the cover of a live video stays changeable');
  assert.ok(outLocks('published', states([out('youtube')]), [{ key: 'facebook', canPost: true }]));
  const typed = { instagram: { caption: 'Words', hashtags: '' }, youtube: { title: 'T', description: '' } };
  const rows = planRows({ rows: [], choice: 'now', tz: TZ, now: NOW, covers: null, typed, unsaved: false, open: 'caption', locked });
  for (const key of ['caption', 'cover']) {
    const row = rows.find((r) => r.key === key);
    assert.equal(row.fixed, true, key);
    assert.equal(row.open, false, key);
    assert.equal(row.note, locked[key], key);
  }
});

test('the slip does not call a video posted while a platform is still to come', () => {
  const posts = [out('instagram'), failed(TITLE)];
  assert.equal(lockOf({ posts, itemState: 'published', left: true }), 'This video is already out on Instagram, so these stay as they are.');
  assert.equal(lockOf({ posts, itemState: 'published' }), 'This video is already posted, so these can no longer change it.');
});

const row = (key, over = {}) => ({ key, canPost: false, on: false, reason: '', fix: null, block: 'scheduled', ...over });
const gone = (key, name) => row(key, { block: 'account', reason: `${name} is not connected. Connect it in Settings, under Accounts.` });

test('a waiting post on a platform that is not connected is not said to go out, and the way to connect shows', () => {
  const list = [{ key: 'instagram', postId: 'p-instagram', state: 'scheduled', say: '' }, { key: 'youtube', postId: 'p-youtube', state: 'scheduled', say: '' }];
  const rows = [gone('instagram', 'Instagram'), gone('youtube', 'YouTube')];
  const posts = [{ id: 'p-instagram', scheduled_at: at(86_400_000) }, { id: 'p-youtube', scheduled_at: at(86_400_000) }];
  const head = postHead({ states: list, posts, rows, approvalId: 'a1', contentId: 'v1', tz: TZ, now: NOW });
  assert.doesNotMatch(`${head.title} ${head.line}`, /Goes out/);
  assert.equal(head.title, 'Instagram and YouTube cannot go out');
  assert.match(offLines(rows, list).join(' '), /Instagram and YouTube are not connected\. Connect them in Settings, under Accounts\./);
});

test('the first three minutes after its time a post is being sent, not late', () => {
  for (const [ago, say] of [[0, 'sending'], [179_000, 'sending'], [181_000, 'late']]) {
    const posts = [{ id: 'p-youtube', platform: 'youtube', state: 'scheduled', version_id: 'v1', approval_id: 'a1', scheduled_at: at(-ago) }];
    const list = states(posts, { itemState: 'scheduled' });
    assert.equal(list[0].say, say, `${ago} ms`);
    const head = postHead({ states: list, posts, rows: [row('youtube')], approvalId: 'a1', contentId: 'v1', tz: TZ, now: NOW });
    assert.equal(head.title, say === 'late' ? 'YouTube is late' : 'Posting now on YouTube', `${ago} ms`);
    if (say === 'sending') assert.equal(list[0].word, 'Sending');
  }
});

test('the reasons of a failed post read plainly', () => {
  const why = (error, platform = 'instagram') => failOf(failed(error, platform), { tz: TZ, now: NOW });
  const fb = why('This video is 120 s, longer than a Facebook Reel (90 s), and its Facebook version is not made yet', 'facebook');
  assert.equal(fb.help, 'Make the Facebook version under Where, then post it again.');
  assert.equal(why('Google token refresh failed (HTTP 503)', 'youtube').cause, 'down');
  assert.equal(why('Google token refresh failed (HTTP 400)', 'youtube').cause, 'signin');
  assert.match(why(TAGS, 'youtube').help, /under Before it goes out/);
  assert.equal(why('cloudflared could not start: spawn a file').cause, 'tunnel');
  assert.match(why('Instagram publishing failed: 2207026').say, /only the code 2207026/);
  assert.equal(why('database is locked').cause, 'own');
  for (const error of ['Facebook publishing failed: (#200) Permissions error', 'The stored Facebook Page record is not valid']) {
    assert.equal(why(error, 'facebook').connect, 'Connect again', error);
  }
});

test('"Try again" is black only where pressing it now can help', () => {
  const after = { state: {}, moreOpen: [] };
  const button = (error) => String(rowButtons(yt(error, { itemState: 'approved' }), after)).match(/<button[^>]*data-after="tryAgain"[^>]*>/)[0];
  for (const error of [TITLE, LONG, TAGS, 'YouTube upload init failed: quotaExceeded — no more today', 'Nothing sent: another post of this video is on YouTube']) {
    assert.doesNotMatch(button(error), /\bk\b/, error);
  }
  assert.match(button('Network error calling YouTube'), /btn sm k /);
  assert.equal(rowLeads([yt(TITLE)], [{ key: 'youtube', canPost: true }]), true, 'the bar below stays quiet all the same');
});

test('approved, but every platform is switched off: the button opens Posting rules', () => {
  const rows = ['instagram', 'youtube'].map((k) => row(k, { block: 'off', reason: 'Switched off for this video. Turn it on in Settings, under Posting rules.' }));
  assert.equal(postHead({ rows, approvalId: 'a1', contentId: 'v1', tz: TZ, now: NOW }).open.href, '#/settings/rules');
});
