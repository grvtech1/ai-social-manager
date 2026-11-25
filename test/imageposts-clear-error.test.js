// A platform that finally took the post clears its own old failure note (and a "Held:" note), so the post page does not
// keep saying "picture 2 failed" next to a live link. A failure that belongs to something else stays: another platform's
// failure, a render issue. Instagram and Facebook are fakes: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { makeImagePost, publishImagePostFacebook, publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { approveImagePost, createImagePost, getImagePost } from '../src/imageposts/store.js';
import { publishStatus } from '../src/imageposts/publish-status.js';
import { IntegrationError } from '../src/core/errors.js';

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
const ORIGIN = 'https://laptop.tail1234.ts.net';

async function approvedPost(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null });
  saveAccount(db, 'facebook', { status: 'connected', account_id: '111', account_name: 'AI PopUp', scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], token_expires_at: null, last_error: null });
  const post = createImagePost(db, { kind: 'work', title: 'Excel', theme: 'Excel' });
  await makeImagePost({ db, secrets, settings, postId: post.id, callAi: workAi, aiReady: true });
  await approveImagePost(db, post.id);
  return { db, settings, post };
}
const setError = (db, id, text) => db.run('UPDATE image_posts SET last_error = ? WHERE id = ?', text, id);
const errorOf = (db, id) => getImagePost(db, id).lastError;

const igOk = { getToken: async () => ({ access_token: 'tok', user_id: '17840000' }), publish: async (a) => { await a.onState({ items: ['1', '2', '3', '4'], carouselId: 'c', mediaId: 'm' }); return { mediaId: 'm', permalink: 'https://www.instagram.com/p/X/' }; } };
const fbOk = { getToken: async () => ({ page_token: 't', page_id: '111' }), publish: async (a) => { await a.onState({ photoIds: ['1', '2', '3', '4'], postSent: true, postId: 'f1' }); return { postId: 'f1', permalink: 'https://www.facebook.com/x/posts/1' }; } };

test('Instagram success clears its own old failure and a Held note, whatever the wording', async () => {
  for (const old of [
    'Instagram carousel picture 2 failed: टाइमआउट: मीडिया डाउनलोड करने में बहुत अधिक समय लगता है Automatic retry is off.',
    'Instagram could not download picture 2 in time, even after 3 tries. The pictures that were sent are saved. Automatic retry is off. Wait, then press Publish to resume the saved progress.',
    'Instagram asked to wait (rate limit, code 4) during carousel creation',
    'Held: 1 source(s) changed. Read the sources again before approving.',
  ]) {
    const { db, settings, post } = await approvedPost('ip-clear-ig');
    setError(db, post.id, old);
    await publishImagePostInstagram({ db, secrets, settings, postId: post.id, origin: ORIGIN, ...igOk });
    assert.equal(errorOf(db, post.id), null, old.slice(0, 40));
  }
});

test('Facebook success clears its own old failure and a Held note', async () => {
  for (const old of ['Facebook photo upload failed: nope', 'Facebook rate limit during post. Automatic retry is off.', 'Held: 1 source(s) removed, 0 changed, 0 could not be checked.']) {
    const { db, settings, post } = await approvedPost('ip-clear-fb');
    setError(db, post.id, old);
    await publishImagePostFacebook({ db, secrets, settings, postId: post.id, ...fbOk });
    assert.equal(errorOf(db, post.id), null, old.slice(0, 40));
  }
});

test('a failure that is not this platform\'s stays: a render issue, and the other platform\'s failure', async () => {
  const render = 'Render issue: slide 3 text is too long for the cover';
  const a = await approvedPost('ip-clear-keep-render');
  setError(a.db, a.post.id, render);
  await publishImagePostInstagram({ db: a.db, secrets, settings: a.settings, postId: a.post.id, origin: ORIGIN, ...igOk });
  assert.equal(errorOf(a.db, a.post.id), render);

  const b = await approvedPost('ip-clear-keep-ig-failure');
  setError(b.db, b.post.id, 'Instagram carousel picture 2 failed: Timeout Automatic retry is off.');
  await publishImagePostFacebook({ db: b.db, secrets, settings: b.settings, postId: b.post.id, ...fbOk });
  assert.match(errorOf(b.db, b.post.id), /^Instagram carousel picture 2 failed/, 'Facebook going live does not hide that Instagram is still missing');

  const c = await approvedPost('ip-clear-keep-fb-failure');
  setError(c.db, c.post.id, 'Facebook photo upload failed: nope');
  await publishImagePostInstagram({ db: c.db, secrets, settings: c.settings, postId: c.post.id, origin: ORIGIN, ...igOk });
  assert.match(errorOf(c.db, c.post.id), /^Facebook photo upload failed/);
});

// A network error or a stop does not name the platform: the saved note must, or the page would read "Posted" with
// Instagram missing (nothing was sent, so there is no saved progress either) and a later success could not clear it.
test('a failure whose words do not name the platform is saved with the name: it counts as missing, and success clears it', async () => {
  for (const [platform, publish, other, ok] of [
    ['Instagram', publishImagePostInstagram, publishImagePostFacebook, igOk],
    ['Facebook', publishImagePostFacebook, publishImagePostInstagram, fbOk],
  ]) {
    const { db, settings, post } = await approvedPost(`ip-clear-network-${platform}`);
    const base = { db, secrets, settings, postId: post.id, origin: ORIGIN };
    const fails = { ...ok, publish: async () => { throw new IntegrationError('Network error calling graph.example: timeout', { retryable: true, details: { uncertain: true } }); } };
    await other({ ...base, ...(platform === 'Instagram' ? fbOk : igOk) });          // the other platform is already live
    await assert.rejects(publish({ ...base, ...fails }), /^IntegrationError: Network error/);
    assert.match(errorOf(db, post.id), new RegExp(`^${platform} publishing failed: Network error calling graph\.example: timeout Automatic retry is off`));
    assert.deepEqual(publishStatus(getImagePost(db, post.id)).missing, [platform.toLowerCase()]);
    await publish({ ...base, ...ok });
    assert.equal(errorOf(db, post.id), null);
    assert.equal(publishStatus(getImagePost(db, post.id)).status, 'live');
  }
});
