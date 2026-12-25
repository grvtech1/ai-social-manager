// Image posts on the Facebook Page: only when everything is ready, the approved pictures and caption as one post, never
// twice, alongside an Instagram post already live, unlocked again after a failure, and an edit drops pictures a
// platform took before the post itself was made. Facebook is a fake: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { setFacebookSwitch } from '../src/publishing/facebook-switch.js';
import { facebookReadiness, makeImagePost, publishImagePostFacebook } from '../src/imageposts/jobs.js';
import { approveImagePost, createImagePost, getImagePost, markPosted, setFbState, setIgState, updateCaption } from '../src/imageposts/store.js';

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
const PAGE = { page_token: 'EAApage', page_id: '111', page_name: 'AI PopUp' };
const connectFacebook = (db, scopes = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts']) =>
  saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes, token_expires_at: null, last_error: null });

async function approved(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectFacebook(db);
  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  await approveImagePost(db, post.id);
  return { db, settings, post, base: { db, secrets, settings, postId: post.id, getToken: async () => PAGE } };
}

test('Facebook readiness names every missing piece; no public link is needed', () => {
  const db = freshDb('ip-fb-ready');
  const off = facebookReadiness(db, settingsFor(db));
  assert.equal(off.ready, false);
  assert.equal(off.missing.length, 2);
  assert.match(off.missing.join(' '), /Posting from the app is off/);
  assert.match(off.missing.join(' '), /not connected/);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectFacebook(db, ['pages_show_list', 'pages_read_engagement']);
  assert.match(facebookReadiness(db, settings).missing.join(' '), /pages_manage_posts/);
  connectFacebook(db);
  assert.deepEqual(facebookReadiness(db, settings), { ready: true, missing: [] });
  db.close();
});

test('the approved pictures and caption go to the Page as one post, once; the link is kept', async () => {
  const { db, post, base } = await approved('ip-fb-publish');
  let seen = null;
  const publish = async (args) => {
    seen = args;
    assert.equal(getImagePost(db, post.id).state, 'publishing', 'locked while Facebook takes it');
    await args.onState({ photoIds: ['P1', 'P2', 'P3'], postSent: true, postId: '111_9' });
    return { postId: '111_9', permalink: 'https://www.facebook.com/aipopup/posts/9' };
  };
  const res = await publishImagePostFacebook({ ...base, publish });
  assert.equal(res.url, 'https://www.facebook.com/aipopup/posts/9');
  assert.equal(seen.token, 'EAApage');
  assert.equal(seen.pageId, '111');
  assert.equal(seen.version, 'v26.0');
  assert.equal(seen.files.length, 4);
  assert.ok(seen.files.every((f) => /\.jpg$/.test(f)));
  assert.match(seen.caption, /#AI #Excel$/);
  const after = getImagePost(db, post.id);
  assert.equal(after.state, 'published');
  assert.equal(after.fbUrl, 'https://www.facebook.com/aipopup/posts/9');
  assert.ok(after.fbPostedAt);
  assert.equal(after.fbState.postId, '111_9');
  const twice = await publishImagePostFacebook({ ...base, publish: async () => { throw new Error('must not post again'); } });
  assert.equal(twice.already, true);
  db.close();
});

test('a post already live on Instagram still goes to Facebook (it stays published); a failure unlocks an approved one', async () => {
  const { db, post, base } = await approved('ip-fb-after-ig');
  markPosted(db, post.id, { platform: 'instagram', url: 'https://www.instagram.com/p/X/' });
  const res = await publishImagePostFacebook({ ...base, publish: async (args) => {
    assert.equal(getImagePost(db, post.id).state, 'published', 'not turned back into "publishing"');
    await args.onState({ photoIds: ['P1'], postSent: true, postId: '111_10' });
    return { postId: '111_10', permalink: 'https://www.facebook.com/aipopup/posts/10' };
  } });
  assert.equal(res.postId, '111_10');
  const live = getImagePost(db, post.id);
  assert.equal(live.state, 'published');
  assert.ok(live.igPostedAt && live.fbPostedAt);

  const other = await approved('ip-fb-fail');
  await assert.rejects(publishImagePostFacebook({ ...other.base, publish: async (args) => {
    await args.onState({ photoIds: ['P1', 'P2'] });
    throw new Error('network down');
  } }), /network down/);
  const back = getImagePost(other.db, other.post.id);
  assert.equal(back.state, 'approved', 'nothing went out: it can be published again');
  assert.deepEqual(back.fbState.photoIds, ['P1', 'P2'], 'progress kept for the next press');
  db.close();
  other.db.close();
});

test('an edit drops pictures a platform took before the post was made; once the post request went out, no edit', async () => {
  const { db, post } = await approved('ip-fb-edit');
  setFbState(db, post.id, { photoIds: ['P1', 'P2'] });
  setIgState(db, post.id, { items: ['C1'] });
  updateCaption(db, post.id, { caption: 'Naya caption: formula ab AI se likhwao, seedha.', hashtags: ['#AI'] });
  const edited = getImagePost(db, post.id);
  assert.equal(edited.fbState, null, 'the old Facebook pictures are not reused');
  assert.equal(edited.igState, null, 'nor the old Instagram pictures');
  assert.equal(edited.state, 'review');

  setFbState(db, post.id, { photoIds: ['P1'], postSent: true });
  assert.throws(() => updateCaption(db, post.id, { caption: 'Ek aur naya caption jo ab nahi chalega.', hashtags: [] }), /Facebook publishing has started/);
  db.close();
});

test('a news post whose source changed is not sent to Facebook; one already on Instagram stays as it is', async () => {
  const { db, post, base } = await approved('ip-fb-news');
  const p = getImagePost(db, post.id);
  db.run('UPDATE image_posts SET kind = ?, spec_json = ? WHERE id = ?', 'news', JSON.stringify({ ...p.spec, kind: 'news', sources: [{ id: 's1', url: 'https://blog.google/x/', publisher: 'Google', title: 'x', evidenceId: 'ev_1' }] }), post.id);
  markPosted(db, post.id, { platform: 'instagram', url: 'https://www.instagram.com/p/Y/' });
  let sent = false;
  const changed = async () => ({ ok: [], removed: [], changed: [{ id: 'ev_1' }], unverifiable: [] });
  await assert.rejects(publishImagePostFacebook({ ...base, recheck: changed, publish: async () => { sent = true; } }), /Not sent to Facebook: 1 source page\(s\) changed/);
  assert.equal(sent, false);
  assert.equal(getImagePost(db, post.id).state, 'published', 'the Instagram post is not pulled back to review');
  db.close();
});

// 24 Nov 2026, the Jensen carousel: one slow source sent the approved post back to review and this job failed with
// "This post is not approved (review)". Facebook uses the same check: a source that could not be checked is tried again.
async function approvedNews(name) {
  const ctx = await approved(name);
  const p = getImagePost(ctx.db, ctx.post.id);
  ctx.db.run('UPDATE image_posts SET kind = ?, spec_json = ? WHERE id = ?', 'news', JSON.stringify({ ...p.spec, kind: 'news', sources: [{ id: 's1', url: 'https://blog.google/x/', publisher: 'Google', title: 'x', evidenceId: 'ev_1' }] }), ctx.post.id);
  const waits = [];
  const publish = async (args) => {
    await args.onState({ photoIds: ['P1'], postSent: true, postId: '111_11' });
    return { postId: '111_11', permalink: 'https://www.facebook.com/aipopup/posts/11' };
  };
  return { ...ctx, waits, base: { ...ctx.base, publish, wait: async (ms) => { waits.push(ms); } } };
}
const answers = (reports) => {
  let n = 0;
  const recheck = async () => ({ ok: [], removed: [], changed: [], unverifiable: [], ...reports[n++] });
  return { recheck, count: () => n };
};
const DOWN = { unverifiable: [{ id: 'ev_1', reason: 'fetch failed' }] };

test('Facebook: a source that could not be checked once is tried again and the post goes out; a stale "Held:" note is cleared', async () => {
  const { db, post, base, waits } = await approvedNews('ip-fb-recheck-transient');
  db.run('UPDATE image_posts SET last_error = ? WHERE id = ?', 'Held: 0 source(s) removed, 0 changed, 1 could not be checked. Read the sources again before approving.', post.id);
  const { recheck, count } = answers([DOWN, { ok: [{ id: 'ev_1' }] }]);
  const res = await publishImagePostFacebook({ ...base, recheck });
  assert.equal(res.url, 'https://www.facebook.com/aipopup/posts/11');
  assert.equal(count(), 2);
  assert.deepEqual(waits, [2000]);
  const after = getImagePost(db, post.id);
  assert.equal(after.state, 'published');
  assert.equal(after.lastError, null);
  db.close();
});

test('Facebook: a source that cannot be checked three times holds the post; a changed one holds at once', async () => {
  const { db, post, base, waits } = await approvedNews('ip-fb-recheck-3x');
  const down = answers([DOWN, DOWN, DOWN]);
  await assert.rejects(publishImagePostFacebook({ ...base, recheck: down.recheck }),
    (err) => err.message === 'Held: 1 source(s) could not be checked. Nothing was sent.');
  assert.equal(down.count(), 3);
  assert.deepEqual(waits, [2000, 5000]);
  assert.equal(getImagePost(db, post.id).state, 'review');

  const other = await approvedNews('ip-fb-recheck-changed');
  const changed = answers([{ changed: [{ id: 'ev_1' }] }, { ok: [{ id: 'ev_1' }] }]);
  await assert.rejects(publishImagePostFacebook({ ...other.base, recheck: changed.recheck }), /Held: 1 source page\(s\) changed/);
  assert.equal(changed.count(), 1);
  assert.deepEqual(other.waits, []);
  db.close();
  other.db.close();
});

test('W0.5: with "Post to Facebook" off, a picture post is not sent to Facebook and stays approved; on again, it goes', async () => {
  const { db, post, base } = await approved('ip-fb-switch-off');
  setFacebookSwitch(db, false);
  const refused = async () => { throw new Error('Facebook must not be called while the switch is off'); };
  await assert.rejects(publishImagePostFacebook({ ...base, publish: refused }), /Post to Facebook is off/);
  assert.equal(getImagePost(db, post.id).state, 'approved');
  setFacebookSwitch(db, true);
  const res = await publishImagePostFacebook({ ...base, publish: async () => ({ postId: '111_5', permalink: 'https://www.facebook.com/aipopup/posts/5' }) });
  assert.equal(res.url, 'https://www.facebook.com/aipopup/posts/5');
  db.close();
});

test('W0.5: a flip to off while the Facebook token is fetched stops the picture post before anything is sent', async () => {
  const { db, post, base } = await approved('ip-fb-switch-race');
  const getToken = async () => { setFacebookSwitch(db, false); return PAGE; };
  const refused = async () => { throw new Error('Facebook must not be called while the switch is off'); };
  await assert.rejects(publishImagePostFacebook({ ...base, getToken, publish: refused }), /Post to Facebook is off/);
  assert.equal(getImagePost(db, post.id).state, 'approved', 'the post is unlocked again, not stuck "publishing"');
  db.close();
});
