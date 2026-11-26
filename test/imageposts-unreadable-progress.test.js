// Saved publish progress that cannot be read (broken JSON in ig_state_json / fb_state_json) may hold a post that went
// out. It is never read as "nothing sent": publishing refuses, the column is left as it is, the post says "not
// confirmed" for that platform, and editing fails with a plain sentence.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { approvedWorld, fakeFacebook } from './fb-post-helpers.js';
import { publishImagePostFacebook, publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { approveImagePost, getImagePost, listImagePosts, markPosted, rejectImagePost, updateCaption, updateSpec } from '../src/imageposts/store.js';
import { publishAttention, publishStatus } from '../src/imageposts/publish-status.js';
import { rememberPublishFailure } from '../src/imageposts/publish-notes.js';
import { summary } from '../src/web/api-imageposts.js';

const fb = fakeFacebook();
after(() => fb.restore());
beforeEach(() => fb.reset());

const PLATFORMS = [
  { key: 'instagram', name: 'Instagram', column: 'ig_state_json', where: 'Instagram profile', decoded: 'igState' },
  { key: 'facebook', name: 'Facebook', column: 'fb_state_json', where: 'Facebook Page', decoded: 'fbState' },
];
const BROKEN = '{"photoIds":["1"],"postSent":tr';
const NOT_PROGRESS = [BROKEN, 'not json', '[]', '5', '"sent"', 'null', 'true'];
const raw = (w, column) => w.db.get(`SELECT ${column} AS v FROM image_posts WHERE id = ?`, w.post.id).v;
const spoil = (w, column, value = BROKEN) => w.db.run(`UPDATE image_posts SET ${column} = ? WHERE id = ?`, value, w.post.id);

/** One publish try of a platform; `sent` says whether anything was handed to the platform's publish step. */
function publisher(w, key) {
  const log = { sent: 0 };
  if (key === 'facebook') return { log, run: () => publishImagePostFacebook(w.base) };
  saveAccount(w.db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
  const publish = async () => { log.sent += 1; return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/A/' }; };
  return { log, run: () => publishImagePostInstagram({ ...w.base, origin: 'https://x.trycloudflare.com', publish, getToken: async () => ({ access_token: 't', user_id: '1' }) }) };
}

for (const p of PLATFORMS) {
  const note = new RegExp(`Check your ${p.where}: if the post is there, mark it as posted`);

  test(`${p.name}: unreadable progress refuses the publish before anything is sent and is left as it is`, async () => {
    for (const value of NOT_PROGRESS) {
      fb.reset();
      const w = await approvedWorld(`unreadable-${p.key}`);
      spoil(w, p.column, value);
      const { log, run } = publisher(w, p.key);
      await assert.rejects(run(), (err) => note.test(err.message) && err.details?.uncertain === true, value);
      assert.equal(log.sent, 0, value);
      assert.deepEqual(fb.calls, [], value);
      assert.equal(raw(w, p.column), value, 'the column is untouched');
      const post = w.get();
      assert.equal(post.state, 'approved');
      assert.match(post.lastError, new RegExp(`^Not sent to ${p.name}: `));
      assert.match(post.lastError, note);
      assert.deepEqual(publishAttention(post).unconfirmed, [p.key]);
      assert.match(publishAttention(post).notes[p.key], note);
      w.db.close();
    }
  });

  test(`${p.name}: a post with unreadable progress shows as not confirmed even before a publish is tried`, async () => {
    const w = await approvedWorld(`unreadable-view-${p.key}`);
    spoil(w, p.column);
    const post = w.get();
    assert.equal(post[p.decoded], null);
    assert.deepEqual(post.unreadable, [p.key]);
    assert.deepEqual(publishStatus(post).missing, [p.key]);
    const view = summary(listImagePosts(w.db)[0]);
    assert.deepEqual(view.publishUnconfirmed, [p.key]);
    assert.match(view.publishNotes[p.key], note);
    assert.equal(view.facebookSendAgain ?? null, null);
    w.db.close();
  });

  test(`${p.name}: the check note replaces an older note about the same platform`, async () => {
    const w = await approvedWorld(`unreadable-note-${p.key}`);
    spoil(w, p.column);
    w.db.run('UPDATE image_posts SET last_error = ? WHERE id = ?', `${p.name} publishing failed: old words`, w.post.id);
    await assert.rejects(publisher(w, p.key).run());
    assert.match(w.get().lastError, note);
    w.db.close();
  });

  test(`${p.name}: editing or rejecting fails with a plain sentence and changes nothing`, async () => {
    const w = await approvedWorld(`unreadable-edit-${p.key}`);
    spoil(w, p.column);
    const before = w.get();
    const plain = (err) => err.code === 'conflict' && new RegExp(`saved ${p.name} publishing progress of this post cannot be read`).test(err.message) && !/JSON/i.test(err.message);
    assert.throws(() => updateCaption(w.db, w.post.id, { caption: 'A new caption that is long enough to be valid here.', hashtags: [] }), plain);
    assert.throws(() => updateSpec(w.db, w.post.id, before.spec), plain);
    assert.throws(() => rejectImagePost(w.db, w.post.id), plain);
    assert.equal(raw(w, p.column), BROKEN);
    assert.equal(w.get().state, 'approved');
    assert.equal(w.get().specHash, before.specHash);
    w.db.close();
  });

  test(`${p.name}: a new approval, a later failure note and "mark posted" leave the column alone`, async () => {
    const w = await approvedWorld(`unreadable-after-${p.key}`);
    spoil(w, p.column);
    await assert.rejects(publisher(w, p.key).run());
    rememberPublishFailure(w.db, w.post.id, p.name, new Error('later'));
    w.db.run("UPDATE image_posts SET state = 'review', approved_hash = NULL WHERE id = ?", w.post.id);
    await approveImagePost(w.db, w.post.id);
    assert.equal(raw(w, p.column), BROKEN);
    markPosted(w.db, w.post.id, { platform: p.key });
    assert.equal(raw(w, p.column), BROKEN);
    assert.deepEqual(publishAttention(getImagePost(w.db, w.post.id)).unconfirmed, [], 'live: nothing left to check');
    w.db.close();
  });
}

test('unreadable Instagram progress does not stop Facebook, and the other platform keeps its own note', async () => {
  const w = await approvedWorld('unreadable-other');
  spoil(w, 'ig_state_json');
  w.db.run('UPDATE image_posts SET last_error = ? WHERE id = ?', 'Facebook publishing failed: timeout Automatic retry is off. Check Facebook before resuming this post.', w.post.id);
  await assert.rejects(publisher(w, 'instagram').run());
  assert.match(w.get().lastError, /^Facebook publishing failed/, 'a Facebook "check" warning is not overwritten');
  assert.match(publishAttention(w.get()).notes.instagram, /Check your Instagram profile/, 'Instagram still says what to do');
  const res = await publishImagePostFacebook(w.base);
  assert.equal(res.postId, '111_222');
  assert.equal(raw(w, 'ig_state_json'), BROKEN);
  w.db.close();
});

test('empty and normal saved progress are read as before', async () => {
  const w = await approvedWorld('unreadable-none');
  assert.deepEqual(w.get().unreadable, []);
  w.db.run('UPDATE image_posts SET fb_state_json = ? WHERE id = ?', '{"photoIds":["1"]}', w.post.id);
  assert.deepEqual(w.get().unreadable, []);
  assert.deepEqual(w.get().fbState, { photoIds: ['1'] });
  w.db.close();
});
