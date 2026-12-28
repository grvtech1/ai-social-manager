// Image post jobs: write + draw → review; Instagram publish only when everything is ready (mode, account, tunnel,
// approval) with share links that end with the step; the daily draft rotates kinds and never piles up.
// The AI and Instagram are fakes: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { makeImagePost, publishImagePostInstagram, instagramReadiness, autoDraftImagePosts } from '../src/imageposts/jobs.js';
import { createImagePost, getImagePost, approveImagePost, absInMedia, updateCaption, rejectImagePost, markPosted } from '../src/imageposts/store.js';

const secrets = { has: () => false, get: async () => null };
const workAi = async () => ({
  provider: 'fake', model: 'f', usd: 0,
  data: {
    title: 'Excel formula',
    slides: [
      { type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: 'Bas apni zarurat batao' },
      { type: 'steps', heading: 'Kaise', steps: ['Columns ke naam batao', 'Kya chahiye likho', 'Formula paste karo'] },
      { type: 'prompt', label: 'Copy karo', prompt: 'Column A mein naam, B mein sales hai. Har naam ka total nikalne ka Excel formula do.', note: null },
      { type: 'cta', headline: 'Save karo', sub: 'Follow karo' },
    ],
    caption: 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula sabse zyada use karte ho?',
    hashtags: ['#AI', '#Excel'],
  },
});

test('makeImagePost writes and draws a post; it waits for review with its slides on disk', async () => {
  const db = freshDb('ip-jobs-make');
  const settings = settingsFor(db);
  const post = createImagePost(db, { kind: 'work', title: 'Excel formula', theme: 'Excel formula likhwana' });
  const res = await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  assert.equal(res.slides, 4);
  const stored = getImagePost(db, post.id);
  assert.equal(stored.state, 'review');
  assert.ok(stored.slides.every((s) => fs.existsSync(absInMedia(s.jpg))));
  assert.equal(stored.generation.provider, 'fake');
  const again = await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  assert.deepEqual(again, { skipped: 'review' });

  const broken = createImagePost(db, { kind: 'work', title: 'x', theme: 'x' });
  await assert.rejects(makeImagePost({ db, secrets, settings, postId: broken.id, aiReady: false }), /Gemini/);
  assert.equal(getImagePost(db, broken.id).state, 'failed');
  assert.match(getImagePost(db, broken.id).lastError, /Gemini/);
});

test('Instagram publishing: every missing piece is named; when ready it sends the approved pictures and ends the links', async () => {
  const db = freshDb('ip-jobs-publish');
  let settings = settingsFor(db);
  const notReady = instagramReadiness(db, settings, { origin: null });
  assert.equal(notReady.ready, false);
  assert.equal(notReady.missing.length, 3);

  settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const origin = 'https://laptop.tail1234.ts.net';
  assert.equal(instagramReadiness(db, settings, { origin }).ready, true);

  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  const fakeToken = async () => ({ access_token: 'tok', user_id: '17840000' });
  let seen = null;
  const fakePublish = async (args) => {
    seen = args;
    const live = db.all("SELECT * FROM media_shares WHERE post_id = ? AND revoked = 0", `imagepost:${post.id}`);
    assert.equal(live.length, 4, 'one live link per slide while Instagram fetches');
    await args.onState({ items: ['i1', 'i2', 'i3', 'i4'], carouselId: 'c1', mediaId: 'm1' });
    return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/XYZ/' };
  };
  await assert.rejects(publishImagePostInstagram({ db, secrets, settings, postId: post.id, origin, publish: fakePublish, getToken: fakeToken }), /not approved/);
  await approveImagePost(db, post.id);
  const res = await publishImagePostInstagram({ db, secrets, settings, postId: post.id, origin, publish: fakePublish, getToken: fakeToken });
  assert.equal(res.url, 'https://www.instagram.com/p/XYZ/');
  assert.equal(seen.imageUrls.length, 4);
  assert.ok(seen.imageUrls.every((u) => u.startsWith(`${origin}/share/`)));
  assert.match(seen.caption, /#AI #Excel$/);
  const after = getImagePost(db, post.id);
  assert.equal(after.state, 'published');
  assert.equal(after.igUrl, 'https://www.instagram.com/p/XYZ/');
  assert.equal(after.igState.mediaId, 'm1');
  assert.equal(db.all("SELECT * FROM media_shares WHERE post_id = ? AND revoked = 0", `imagepost:${post.id}`).length, 0, 'links end with the step');
  const twice = await publishImagePostInstagram({ db, secrets, settings, postId: post.id, origin, publish: fakePublish, getToken: fakeToken });
  assert.equal(twice.already, true);
});

test('the daily draft rotates kinds, skips news when there is none, and stops when enough posts wait', async () => {
  const db = freshDb('ip-jobs-auto');
  const settings = settingsFor(db, { imagePosts: { autoDraftPerDay: 1, autoKinds: ['news', 'work', 'daily'], maxWaitingForReview: 2 } });
  const made = [];
  const make = async ({ postId }) => {   // stands in for queueing the imagepost.make job
    made.push(getImagePost(db, postId).kind);
    db.run("UPDATE image_posts SET state = 'review' WHERE id = ?", postId);
  };
  // a day whose rotation starts at "news": no news in this database → the next kind is used
  let r = null;
  for (let d = 0; d < 3 && !made.length; d += 1) {
    r = await autoDraftImagePosts({ db, secrets, settings, now: new Date(Date.UTC(2026, 9, 14 + d, 6)), make });
  }
  assert.equal(r.made, 1);
  assert.ok(['work', 'daily'].includes(made[0]));
  await autoDraftImagePosts({ db, secrets, settings, now: new Date(Date.UTC(2026, 9, 20, 6)), make });
  const capped = await autoDraftImagePosts({ db, secrets, settings, now: new Date(Date.UTC(2026, 9, 21, 6)), make });
  assert.equal(capped.made, 0);
  assert.match(capped.reason, /already wait/);
  const off = await autoDraftImagePosts({ db, secrets, settings: { ...settings, imagePosts: { ...settings.imagePosts, autoDraftPerDay: 0 } }, make });
  assert.equal(off.reason, 'off');
});

test('the daily draft never runs on a paid AI (the ₹0 rule); by default posts are written by the free AIs only', async () => {
  const db = freshDb('ip-jobs-auto-paid');
  let made = 0;
  const make = async ({ postId }) => { made += 1; db.run("UPDATE image_posts SET state = 'review' WHERE id = ?", postId); };
  const paidMain = settingsFor(db, { ai: { provider: 'anthropic' }, imagePosts: { ai: 'main' } });
  const r = await autoDraftImagePosts({ db, settings: paidMain, make });
  assert.equal(r.made, 0);
  assert.match(r.reason, /paid/);
  assert.equal(made, 0);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM image_posts').n, 0);

  const freeOnly = settingsFor(db, { imagePosts: { ai: 'free' } });   // the main AI is still the paid one
  assert.equal(freeOnly.ai.provider, 'anthropic');
  assert.equal((await autoDraftImagePosts({ db, settings: freeOnly, make })).made, 1);

  // …and the writer then calls the AI with only the free providers allowed.
  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  let seen = null;
  await makeImagePost({ db, secrets, settings: freeOnly, postId: post.id, aiReady: true, callAi: async (args) => { seen = args.settings.ai; return workAi(); } });
  assert.equal(seen.provider, 'template');
  assert.equal(seen.freeFallbacks, true);
});

/** A work post, made and approved, with Instagram ready: what each publishing test starts from. */
async function approvedPost(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  await approveImagePost(db, post.id);
  const base = { db, secrets, settings, postId: post.id, origin: 'https://laptop.tail1234.ts.net', getToken: async () => ({ access_token: 'tok', user_id: '17840000' }) };
  return { db, post, base };
}

test('publishing locks the post; a failure unlocks it; a post Instagram may already show stays locked until he checks', async () => {
  const { db, post, base } = await approvedPost('ip-jobs-lock');
  const failing = async () => {
    assert.equal(getImagePost(db, post.id).state, 'publishing');
    assert.throws(() => updateCaption(db, post.id, { caption: 'Naya caption jo publish ke beech mein aaya', hashtags: [] }), /publishing has started/);
    assert.throws(() => rejectImagePost(db, post.id), /publishing has started/);
    throw new Error('network down');
  };
  await assert.rejects(publishImagePostInstagram({ ...base, publish: failing }), /network down/);
  assert.equal(getImagePost(db, post.id).state, 'approved', 'nothing reached Instagram: it can be published again');

  const maybe = async () => {
    const err = new Error('Instagram says the carousel was published but it is not in the feed yet');
    err.details = { alreadyPublished: true, carouselId: 'c9' };
    throw err;
  };
  await assert.rejects(publishImagePostInstagram({ ...base, publish: maybe }), /not in the feed/);
  assert.equal(getImagePost(db, post.id).state, 'publishing', 'it may be live: no edit, no reject, no second post');
  markPosted(db, post.id, { platform: 'instagram', url: 'https://www.instagram.com/p/ABC/' });
  const done = getImagePost(db, post.id);
  assert.equal(done.state, 'published');
  assert.ok(done.igPostedAt);
});

test('a post already live on Facebook still goes to Instagram, from the picture where the first try stopped', async () => {
  // 17 Oct, the Tesla post: Instagram asked to wait at picture 6, then the Facebook post went out, and Publish to
  // Instagram was refused ("Only an approved post can be published (this one is published)").
  const { db, post, base } = await approvedPost('ip-jobs-after-fb');
  const stopped = async (args) => {
    await args.onState({ items: ['i1', 'i2'] });
    throw Object.assign(new Error('Instagram asked to wait (rate limit, code 4) during carousel picture 3'), { retryable: true });
  };
  await assert.rejects(publishImagePostInstagram({ ...base, publish: stopped }), /asked to wait/);
  assert.equal(getImagePost(db, post.id).state, 'approved');
  markPosted(db, post.id, { platform: 'facebook', url: 'https://www.facebook.com/1/posts/2' });
  assert.equal(getImagePost(db, post.id).state, 'published');

  // a failure while it is live elsewhere leaves it published, never "approved" again
  await assert.rejects(publishImagePostInstagram({ ...base, publish: async () => { throw new Error('network down'); } }), /network down/);
  assert.equal(getImagePost(db, post.id).state, 'published');
  assert.throws(() => updateCaption(db, post.id, { caption: 'Live post ka caption ab nahi badalta', hashtags: [] }), /already published/);

  let resumedFrom = null;
  const resume = async (args) => {
    resumedFrom = args.state;
    await args.onState({ ...args.state, items: [...args.state.items, 'i3', 'i4'], carouselId: 'c1', mediaId: 'm1' });
    return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/AFTERFB/' };
  };
  const res = await publishImagePostInstagram({ ...base, publish: resume });
  assert.equal(res.url, 'https://www.instagram.com/p/AFTERFB/');
  assert.deepEqual(resumedFrom.items, ['i1', 'i2'], 'the pictures Instagram already took are not sent again');
  const done = getImagePost(db, post.id);
  assert.equal(done.state, 'published');
  assert.ok(done.igPostedAt && done.fbPostedAt);
  assert.equal(done.igUrl, 'https://www.instagram.com/p/AFTERFB/');
  // and a second press never posts twice
  assert.equal((await publishImagePostInstagram({ ...base, publish: resume })).already, true);
});

test('a second publish of the same post while the first runs is refused (never two carousels)', async () => {
  const { db, post, base } = await approvedPost('ip-jobs-twice');
  let release;
  const gate = new Promise((r) => { release = r; });
  let calls = 0;
  const slow = async (args) => {
    calls += 1;
    await gate;
    await args.onState({ items: ['i1'], carouselId: 'c1', mediaId: 'm1' });
    return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/ONE/' };
  };
  const first = publishImagePostInstagram({ ...base, publish: slow });
  await assert.rejects(publishImagePostInstagram({ ...base, publish: slow }), /already being published/);
  release();
  assert.equal((await first).url, 'https://www.instagram.com/p/ONE/');
  assert.equal(calls, 1);
});

test('a news post whose source changed goes back to his review instead of out', async () => {
  const { db, post, base } = await approvedPost('ip-jobs-recheck');
  // Turn the approved post into a news post with one source (the approval covers the stored spec hash, not this column).
  const p = getImagePost(db, post.id);
  const sources = [{ id: 's1', url: 'https://blog.google/products/gemini/x/', publisher: 'Google', title: 'Gemini update', evidenceId: 'ev_1' }];
  db.run('UPDATE image_posts SET kind = ?, spec_json = ? WHERE id = ?', 'news', JSON.stringify({ ...p.spec, kind: 'news', sources }), post.id);

  let sent = false;
  const publish = async (args) => {
    sent = true;
    await args.onState({ items: ['i1'], carouselId: 'c1', mediaId: 'm1' });
    return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/NEWS/' };
  };
  let asked = null;
  const changed = async (_db, ids) => { asked = ids; return { ok: [], removed: [], changed: [{ id: 'ev_1' }], unverifiable: [] }; };
  await assert.rejects(publishImagePostInstagram({ ...base, publish, recheck: changed }), /1 source page\(s\) changed/);
  assert.deepEqual(asked, ['ev_1']);
  assert.equal(sent, false);
  const back = getImagePost(db, post.id);
  assert.equal(back.state, 'review');
  assert.equal(back.approvedHash, null);
  assert.match(back.lastError, /changed/);

  // Already marked posted on YouTube, not yet on Instagram: a changed source still sends it back (YouTube mark kept).
  await approveImagePost(db, post.id);
  markPosted(db, post.id, { platform: 'youtube', url: null });
  assert.equal(getImagePost(db, post.id).state, 'published');
  await assert.rejects(publishImagePostInstagram({ ...base, publish, recheck: changed }), /1 source page\(s\) changed/);
  const again = getImagePost(db, post.id);
  assert.equal(again.state, 'review');
  assert.ok(again.ytPostedAt);
  assert.equal(sent, false);

  await approveImagePost(db, post.id);
  const same = async () => ({ ok: [{ id: 'ev_1' }], removed: [], changed: [], unverifiable: [] });
  const res = await publishImagePostInstagram({ ...base, publish, recheck: same });
  assert.equal(sent, true);
  assert.equal(res.url, 'https://www.instagram.com/p/NEWS/');
});

// 24 Nov 2026, the Jensen carousel: one source timed out for a few seconds at publish, the approved post went back to
// review and the chained Facebook job failed; a second approve passed all three sources. A source that only could not be
// checked is now tried again (2 s, then 5 s) before the post is held; a removed or changed source still holds at once.
async function approvedNewsPost(name, evidenceIds) {
  const { db, post, base } = await approvedPost(name);
  const p = getImagePost(db, post.id);
  const sources = evidenceIds.map((evidenceId, i) => ({ id: `s${i + 1}`, url: `https://example.com/${i + 1}`, publisher: 'Example', title: `Page ${i + 1}`, evidenceId }));
  db.run('UPDATE image_posts SET kind = ?, spec_json = ? WHERE id = ?', 'news', JSON.stringify({ ...p.spec, kind: 'news', sources }), post.id);
  const waits = [];
  const lines = [];
  const publish = async (args) => {
    await args.onState({ items: ['i1'], carouselId: 'c1', mediaId: 'm1' });
    return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/NEWS/' };
  };
  return { db, post, waits, lines, base: { ...base, publish, wait: async (ms) => { waits.push(ms); }, log: (l) => lines.push(l) } };
}

/** A recheck fake that answers each call with the next report and remembers the ids and the post state it saw. */
function scriptedRecheck(db, postId, reports) {
  const calls = [];
  const recheck = async (_db, ids) => {
    calls.push({ ids, state: getImagePost(db, postId).state });
    return { ok: [], removed: [], changed: [], unverifiable: [], ...reports[calls.length - 1] };
  };
  return { recheck, calls };
}

const HELD_ONE_UNCHECKED = 'Held: 1 source(s) could not be checked. Nothing was sent.'; // 9 Dec: only the parts that happened

test('a source that could not be checked once is tried again, and the post goes out when it answers', async () => {
  const { db, post, base, waits, lines } = await approvedNewsPost('ip-jobs-recheck-transient', ['ev_1', 'ev_2']);
  const { recheck, calls } = scriptedRecheck(db, post.id, [
    { ok: [{ id: 'ev_1' }], unverifiable: [{ id: 'ev_2', reason: 'fetch failed' }] },
    { ok: [{ id: 'ev_2' }] },
  ]);
  const res = await publishImagePostInstagram({ ...base, recheck });
  assert.equal(res.url, 'https://www.instagram.com/p/NEWS/');
  assert.deepEqual(calls.map((c) => c.ids), [['ev_1', 'ev_2'], ['ev_2']], 'only the source that could not be checked is asked again');
  assert.deepEqual(waits, [2000]);
  assert.equal(lines.filter((l) => /could not be checked.*trying again/i.test(l)).length, 1);
  assert.equal(getImagePost(db, post.id).state, 'published');
});

test('a source that cannot be checked three times holds the post with the same message, sent back to review once', async () => {
  const { db, post, base, waits, lines } = await approvedNewsPost('ip-jobs-recheck-3x', ['ev_1', 'ev_2']);
  const down = { unverifiable: [{ id: 'ev_2', reason: 'fetch failed' }] };
  const { recheck, calls } = scriptedRecheck(db, post.id, [{ ok: [{ id: 'ev_1' }], ...down }, down, down]);
  let sent = false;
  await assert.rejects(publishImagePostInstagram({ ...base, recheck, publish: async () => { sent = true; } }),
    (err) => err.message === HELD_ONE_UNCHECKED && /If it still says what the slides say, approve again/.test(err.hint));
  assert.equal(sent, false);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((c) => c.state), ['approved', 'approved', 'approved'], 'not sent back before the last try');
  assert.deepEqual(waits, [2000, 5000]);
  assert.equal(lines.filter((l) => /trying again/i.test(l)).length, 2);
  const back = getImagePost(db, post.id);
  assert.equal(back.state, 'review');
  assert.equal(back.lastError, HELD_ONE_UNCHECKED);
});

test('a source whose evidence record is missing holds at once with the same message: one check, no wait, no retry line', async () => {
  const { db, post, base, waits, lines } = await approvedNewsPost('ip-jobs-recheck-missing', ['ev_1', 'ev_gone']);
  const { recheck, calls } = scriptedRecheck(db, post.id, [{ ok: [{ id: 'ev_1' }], unverifiable: [{ id: 'ev_gone', reason: 'Evidence record is missing' }] }]);
  await assert.rejects(publishImagePostInstagram({ ...base, recheck }), (err) => err.message === HELD_ONE_UNCHECKED);
  assert.equal(calls.length, 1);
  assert.deepEqual(waits, []);
  assert.equal(lines.filter((l) => /trying again/i.test(l)).length, 0);
  assert.equal(getImagePost(db, post.id).state, 'review');
});

test('a missing record next to a page that could not be fetched: only the fetch is tried again, and the missing record still holds the post', async () => {
  const { db, post, base, waits } = await approvedNewsPost('ip-jobs-recheck-mixed', ['ev_gone', 'ev_2']);
  const { recheck, calls } = scriptedRecheck(db, post.id, [
    { unverifiable: [{ id: 'ev_gone', reason: 'Evidence record is missing' }, { id: 'ev_2', reason: 'fetch failed' }] },
    { ok: [{ id: 'ev_2' }] },
  ]);
  await assert.rejects(publishImagePostInstagram({ ...base, recheck }), (err) => err.message === HELD_ONE_UNCHECKED);
  assert.deepEqual(calls.map((c) => c.ids), [['ev_gone', 'ev_2'], ['ev_2']]);
  assert.deepEqual(waits, [2000]);
});

test('a changed source on the first check holds at once, with no retry', async () => {
  const { db, post, base, waits } = await approvedNewsPost('ip-jobs-recheck-changed-first', ['ev_1', 'ev_2']);
  const { recheck, calls } = scriptedRecheck(db, post.id, [
    { changed: [{ id: 'ev_1' }], unverifiable: [{ id: 'ev_2', reason: 'fetch failed' }] },
    { ok: [{ id: 'ev_2' }] },
  ]);
  await assert.rejects(publishImagePostInstagram({ ...base, recheck }),
    (err) => err.message.startsWith('Held: 1 source page(s) changed, 1 source(s) could not be checked. Nothing was sent. ') && /fix the slides/.test(err.message)); // what to do is part of the saved note
  assert.equal(calls.length, 1);
  assert.deepEqual(waits, []);
  assert.equal(getImagePost(db, post.id).state, 'review');
});

test('a source found removed on the second try holds the post', async () => {
  const { db, post, base, waits } = await approvedNewsPost('ip-jobs-recheck-removed-second', ['ev_1', 'ev_2']);
  const { recheck, calls } = scriptedRecheck(db, post.id, [
    { ok: [{ id: 'ev_1' }], unverifiable: [{ id: 'ev_2', reason: 'fetch failed' }] },
    { removed: [{ id: 'ev_2', status: 404 }] },
    { ok: [{ id: 'ev_2' }] },
  ]);
  await assert.rejects(publishImagePostInstagram({ ...base, recheck }),
    (err) => err.message.startsWith('Held: 1 source page(s) no longer online. Nothing was sent. '));
  assert.equal(calls.length, 2, 'no third try once a source is gone');
  assert.deepEqual(waits, [2000]);
  assert.equal(getImagePost(db, post.id).state, 'review');
});

test('after a successful publish a stale "Held:" note is cleared; any other note is kept', async () => {
  const { db, post, base } = await approvedNewsPost('ip-jobs-held-note', ['ev_1']);
  const ok = async () => ({ ok: [{ id: 'ev_1' }], removed: [], changed: [], unverifiable: [] });
  db.run('UPDATE image_posts SET last_error = ? WHERE id = ?', HELD_ONE_UNCHECKED, post.id);
  await publishImagePostInstagram({ ...base, recheck: ok });
  assert.equal(getImagePost(db, post.id).lastError, null);

  const other = await approvedNewsPost('ip-jobs-other-note', ['ev_1']);
  const note = 'Render issue: slide 3 text is too long for the cover';   // not a publish failure of Instagram (those are cleared: imageposts-clear-error.test.js)
  other.db.run('UPDATE image_posts SET last_error = ? WHERE id = ?', note, other.post.id);
  await publishImagePostInstagram({ ...other.base, recheck: ok });
  assert.equal(getImagePost(other.db, other.post.id).lastError, note);
});

// 14 Nov 2026: a hand-made news post (sources typed in, no evidence record) was approved, then held 3 times at publish with
// "0 source(s) removed, 0 changed" (nothing to check), and the chained Facebook job failed on the bounce. It is now refused
// where he can still act: at Approve, and at publish for a post that was approved before this rule, with the real reason.
const NO_EVIDENCE = [{ id: 's1', url: 'https://example.com/a', publisher: 'Example', title: 'A page' }];

test('a news post whose sources are not saved as evidence cannot be approved, and says why', async () => {
  const { db, post } = await approvedPost('ip-jobs-noev-approve');
  const p = getImagePost(db, post.id);
  db.run("UPDATE image_posts SET kind = 'news', state = 'review', approved_hash = NULL, approved_at = NULL, spec_json = ? WHERE id = ?", JSON.stringify({ ...p.spec, kind: 'news', sources: NO_EVIDENCE }), post.id);
  await assert.rejects(approveImagePost(db, post.id), /no saved source/);
  assert.equal(getImagePost(db, post.id).state, 'review');
  // one linked source is enough to approve
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify({ ...p.spec, kind: 'news', sources: [{ ...NO_EVIDENCE[0], evidenceId: 'ev_1' }] }), post.id);
  assert.equal((await approveImagePost(db, post.id)).state, 'approved');
});

test('an already approved news post with no saved evidence is refused at publish with the real reason, and stays approved (no bounce to review)', async () => {
  const { db, post, base } = await approvedPost('ip-jobs-noev-publish');
  const p = getImagePost(db, post.id);
  db.run('UPDATE image_posts SET kind = ?, spec_json = ? WHERE id = ?', 'news', JSON.stringify({ ...p.spec, kind: 'news', sources: NO_EVIDENCE }), post.id);
  let sent = false;
  const publish = async () => { sent = true; return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/X/' }; };
  let asked = false;
  const recheck = async () => { asked = true; return { ok: [], removed: [], changed: [], unverifiable: [] }; };
  await assert.rejects(publishImagePostInstagram({ ...base, publish, recheck }), /no saved source/);
  assert.equal(sent, false);
  assert.equal(asked, false, 'nothing to re-check: no fetch is made');
  assert.equal(getImagePost(db, post.id).state, 'approved', 'nothing changed, so it is not sent back to review');
});

test('with no tunnel named, Publish opens the temporary link for the step, sends .jpg links through it, and always closes it', async () => {
  const { db, post, base } = await approvedPost('ip-jobs-quick');
  const settings = base.settings;
  const calls = [];
  const tunnel = {
    available: () => true,
    acquire: async () => {
      calls.push('open');
      return { origin: 'https://able-baker-charlie-delta.trycloudflare.com', release: () => calls.push('close') };
    },
  };
  const ready = instagramReadiness(db, settings, { origin: null, tunnel });
  assert.equal(ready.ready, true);
  assert.equal(ready.via, 'quick');
  assert.equal(instagramReadiness(db, settings, { origin: base.origin, tunnel }).via, 'named');
  const noHelper = instagramReadiness(db, settings, { origin: null, tunnel: { available: () => false } });
  assert.equal(noHelper.ready, false);
  assert.match(noHelper.missing.join(' '), /get-cloudflared\.ps1/);

  const quick = { ...base, origin: null, tunnel };
  await assert.rejects(publishImagePostInstagram({ ...quick, publish: async () => { throw new Error('Instagram could not fetch picture 1'); } }), /could not fetch/);
  assert.deepEqual(calls, ['open', 'close'], 'closed after a failure too');
  assert.equal(getImagePost(db, post.id).state, 'approved');

  let seen = null;
  const res = await publishImagePostInstagram({
    ...quick,
    publish: async (args) => {
      seen = args;
      assert.deepEqual(calls, ['open', 'close', 'open'], 'open while Instagram fetches');
      await args.onState({ items: ['i1', 'i2', 'i3', 'i4'], carouselId: 'c1', mediaId: 'm1' });
      return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/QUICK/' };
    },
  });
  assert.equal(res.url, 'https://www.instagram.com/p/QUICK/');
  assert.equal(seen.imageUrls.length, 4);
  assert.ok(seen.imageUrls.every((u) => /^https:\/\/able-baker-charlie-delta\.trycloudflare\.com\/share\/[A-Za-z0-9_-]{40,}\.jpg$/.test(u)), seen.imageUrls.join(' '));
  assert.deepEqual(calls, ['open', 'close', 'open', 'close']);
  assert.equal(db.all('SELECT * FROM media_shares WHERE post_id = ? AND revoked = 0', `imagepost:${post.id}`).length, 0, 'links end with the step');

  // A tunnel named on this PC is used as before: no temporary link is opened.
  const named = await approvedPost('ip-jobs-quick-named');
  const before = calls.length;
  await publishImagePostInstagram({ ...named.base, tunnel, publish: async (args) => ({ mediaId: 'm2', permalink: 'https://www.instagram.com/p/NAMED/' }) });
  assert.equal(calls.length, before);

  // The helper missing at publish time: a clear reason, and the post stays approved.
  const gone = await approvedPost('ip-jobs-quick-gone');
  await assert.rejects(publishImagePostInstagram({ ...gone.base, origin: null, tunnel: { available: () => false, acquire: async () => { throw new Error('never'); } } }), /get-cloudflared\.ps1/);
  assert.equal(getImagePost(gone.db, gone.post.id).state, 'approved');
});

// ── E: stale approval not published (fix/review-batch-b #5) ─────────────────────────────────────

test('publishImagePostInstagram: #5 if the post is re-approved with a new hash between read and lock, nothing is published', async () => {
  // The race: assertStillApproved reads hash H1; before beginPublishing can lock it, a concurrent
  // session re-renders and re-approves the post (hash becomes H2). The fix: beginPublishing requires
  // the hash it was given (H1); it finds H2 in the DB → 0 rows → stop, clear message, no publish.
  const { db, post, base } = await approvedPost('ip-jobs-stale-ap');
  const publishCalls = [];
  const fakeToken = async () => {
    // Simulate the concurrent re-approval happening while the token is fetched
    db.run("UPDATE image_posts SET approved_hash = 'new_hash_from_re_approval' WHERE id = ?", post.id);
    return { access_token: 'tok', user_id: '17840000' };
  };
  const fakePublish = async (args) => {
    publishCalls.push(args);
    return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/XYZ/' };
  };
  await assert.rejects(
    publishImagePostInstagram({ ...base, publish: fakePublish, getToken: fakeToken }),
    /changed|approval/i,
    'must reject when the approval hash changed between read and lock'
  );
  assert.equal(publishCalls.length, 0, 'publish was not called — nothing sent to Instagram');
  const after = getImagePost(db, post.id);
  assert.notEqual(after.state, 'published', 'post is not marked published');
  db.close();
});

test('a carousel Instagram published WITHOUT its caption (config_issue): it stays published and its page says so', async () => {
  const db = freshDb('ip-jobs-config-issue');
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const origin = 'https://laptop.tail1234.ts.net';
  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  await approveImagePost(db, post.id);
  const fakeToken = async () => ({ access_token: 'tok', user_id: '17840000' });
  const fakePublish = async (args) => {
    await args.onState({ items: ['i1', 'i2', 'i3', 'i4'], carouselId: 'c1', mediaId: 'm1', configIssue: 'CAPTION_NOT_ATTACHED' });
    return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/XYZ/', configIssue: 'CAPTION_NOT_ATTACHED' };
  };
  const res = await publishImagePostInstagram({ db, secrets, settings, postId: post.id, origin, publish: fakePublish, getToken: fakeToken });
  assert.equal(res.configIssue, 'CAPTION_NOT_ATTACHED');
  const after = getImagePost(db, post.id);
  assert.equal(after.state, 'published', 'the post is live: never marked failed');
  assert.match(after.lastError, /without its caption/);
  assert.match(after.lastError, /Instagram app/);
});

// ---- Phase 09 step 3a (D3): the make job draws a single from its stored slide, never asks the AI ----

test('guard (green before and after) 3a: the make job draws a stored single as one picture and keeps its format and alt text (design tools off, no AI call)', async () => {
  const db = freshDb('ip-jobs-single-off');
  const settings = settingsFor(db, { imagePosts: { designTools: false } });
  const single = { kind: 'work', template: 'classic', language: 'hinglish', title: 'Excel formula', format: 'single', altText: 'An Excel formula cover',
    slides: [{ type: 'cover', badge: 'OFFICE HACK', hook: '*Excel* formula ab AI likhega', sub: 'Bas apni zarurat batao' }],
    caption: 'Excel formula yaad rakhne ki zarurat nahi. Aap kaunsa formula sabse zyada use karte ho?', hashtags: ['#AI'], sources: [] };
  const post = createImagePost(db, { kind: 'work', title: 'Excel formula', origin: 'manual' });
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify(single), post.id);
  let aiCalls = 0;
  const res = await makeImagePost({ db, secrets, settings, postId: post.id, rewrite: false, callAi: async () => { aiCalls += 1; return workAi(); }, aiReady: true });
  assert.equal(aiCalls, 0);
  assert.equal(res.slides, 1);
  const stored = getImagePost(db, post.id);
  assert.equal(stored.state, 'review');
  assert.equal(stored.spec.format, 'single');
  assert.equal(stored.spec.altText, 'An Excel formula cover');
  assert.equal(stored.slides.length, 1);
});

test('RED 3a: the make job draws a single made by the app and leaves where it came from (madeFrom) in place', async () => {
  const db = freshDb('ip-jobs-single-on');
  const settings = settingsFor(db, { imagePosts: { designTools: true } });
  const { parentPost } = await import('./imageposts-single-helpers.js');
  const { createSingleFrom } = await import('../src/imageposts/single.js');
  const parent = await parentPost(db);
  const { post } = createSingleFrom(db, parent.id, { slideId: parent.spec.slides[1].id });
  const res = await makeImagePost({ db, secrets, settings, postId: post.id, rewrite: false, callAi: async () => { throw new Error('no AI'); }, aiReady: true });
  assert.equal(res.slides, 1);
  const stored = getImagePost(db, post.id);
  assert.deepEqual(stored.generation.madeFrom, { postId: parent.id, slideId: parent.spec.slides[1].id });
  assert.equal(stored.spec.slides[0].id, post.spec.slides[0].id, 'the slide keeps its id through the drawing');
});
