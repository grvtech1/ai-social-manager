// The mark "it is being sent" (ig_state_json.sendingAt) stands from just before the one request that makes a carousel public until Instagram clearly
// refuses it. Whatever stops the app, and whatever Facebook does meanwhile, the next try knows whether the carousel may be live.
// Instagram is a fake in place of fetch: nothing here reaches the internet. A sudden stop is the saved post put back as it was at that moment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addApprovedPost, connectFacebook } from './fb-post-helpers.js';
import { withJobContext } from '../src/core/job-context.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { publishImagePostFacebook, publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { approveImagePost, getImagePost, markPosted, rejectImagePost, setIgState, updateCaption } from '../src/imageposts/store.js';

const CAROUSEL = Object.freeze({ items: ['i1', 'i2', 'i3', 'i4'], carouselId: 'car_old', createdAt: '2026-12-01T10:00:00.000Z' });
const NEVER_SENT = Object.freeze({ ...CAROUSEL, sendingAt: null });
const same = async () => ({ ok: [{ id: 'ev_1' }], removed: [], changed: [], unverifiable: [] });
const changed = async () => ({ ok: [], removed: [], changed: [{ id: 'ev_1' }], unverifiable: [] });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const refusal = (status, error) => () => json({ error }, status);

/** An approved news post with a carousel on Instagram; `ig.at(step)` is called at each step of a send. */
async function world(t, name, { state = NEVER_SENT, kind = 'news' } = {}) {
  const db = freshDb(name);
  t.after(() => db.close());
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  saveAccount(db, 'instagram', { status: 'connected', account_id: '17840000', account_name: 'test', scopes: ['instagram_business_content_publish'], token_expires_at: null, last_error: null });
  connectFacebook(db);
  const post = await addApprovedPost(db);
  const sources = [{ id: 's1', url: 'https://example.com/a', publisher: 'Example', title: 'A page', evidenceId: 'ev_1' }];
  db.run('UPDATE image_posts SET kind = ?, spec_json = ? WHERE id = ?', kind, JSON.stringify({ ...post.spec, kind, sources }), post.id);
  if (state) setIgState(db, post.id, state);
  const ig = { status: 'FINISHED', sent: [], made: 0, answer: () => json({ id: 'media1' }), search: () => json({ data: [] }), at: () => {} };
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { host, pathname } = new URL(url);
    if (host !== 'graph.instagram.com') throw new Error(`test: no network (${host})`);
    if (pathname.endsWith('/media_publish')) {
      ig.at('request');
      ig.sent.push(options.body.get('creation_id'));
      return ig.answer();
    }
    if (options.method === 'POST') return json({ id: options.body.get('media_type') === 'CAROUSEL' ? `car_new${ig.made += 1}` : 'item' });
    if (pathname.endsWith('/content_publishing_limit')) { ig.at('quota'); return json({ data: [] }); }
    if (pathname.endsWith('/media1')) { ig.at('answered'); return json({ id: 'media1', permalink: 'https://www.instagram.com/p/TEST1/' }); }
    if (pathname.endsWith('/media')) return ig.search();
    return json({ status_code: ig.status });
  });
  const base = { db, settings, postId: post.id, secrets: { has: () => false, get: async () => null }, wait: async () => {} };
  const get = () => getImagePost(db, post.id);
  const instagram = (recheck) => publishImagePostInstagram({ ...base, recheck, origin: 'https://laptop.example.net', getToken: async () => ({ access_token: 'tok', user_id: '17840000' }) });
  const facebook = (recheck, publish) => publishImagePostFacebook({ ...base, recheck, publish, getToken: async () => ({ page_token: 'tok', page_id: '111' }) });
  /** One try at Instagram during which the app dies at `step`. */
  const stopAt = async (step) => {
    let row = null;
    const keep = () => { row ??= db.get('SELECT state, ig_state_json, last_error, ig_posted_at, ig_url FROM image_posts WHERE id = ?', post.id); };
    ig.at = (now) => { if (now === step) keep(); };
    await instagram(async () => { if (step === 'sources') keep(); return same(); });
    ig.at = () => {};
    assert.equal(row.state, 'publishing', step);
    db.run('UPDATE image_posts SET state = ?, ig_state_json = ?, last_error = ?, ig_posted_at = ?, ig_url = ? WHERE id = ?', ...Object.values(row), post.id);
    // The request that was not made yet, or is made and not answered, look the same to the app; before it nothing went out.
    ig.sent.length = 0;
  };
  return { db, ig, id: post.id, get, instagram, facebook, stopAt };
}

const BETWEEN = {
  'nothing in between': async () => {},
  'a Facebook send that fails': async (w) => { await assert.rejects(w.facebook(same, async () => { throw new Error('no answer'); })); assert.equal(w.get().state, 'approved'); },
  'a Facebook hold and a new approval': async (w) => { await assert.rejects(w.facebook(changed), /Held:/); await approveImagePost(w.db, w.id); assert.equal(w.get().state, 'approved'); },
};

for (const [what, between] of Object.entries(BETWEEN)) {
  test(`stopped before the request, ${what}: a changed source frees the post, and the next Publish makes a new carousel`, async (t) => {
    for (const step of ['quota', 'sources']) {
      const w = await world(t, `mark-free-${step}`);
      await w.stopAt(step);
      await between(w);
      await assert.rejects(w.instagram(changed), /^AppError: Held:/, step);
      assert.equal(w.get().state, 'review');
      assert.equal(w.get().igState?.carouselId, undefined);
      updateCaption(w.db, w.id, { caption: 'Naye facts ke saath likha hua caption. Aap kya sochte ho?', hashtags: ['#AI'] });
      await approveImagePost(w.db, w.id);
      await w.instagram(same);
      assert.deepEqual(w.ig.sent, ['car_new1'], step);
      t.mock.restoreAll();
    }
  });

  test(`stopped at the request or before its answer, ${what}: it may be live, so no new carousel is ever sent`, async (t) => {
    const w = await world(t, 'mark-unsure');
    await w.stopAt('request');
    await between(w);
    for (let press = 1; press <= 2; press += 1) await assert.rejects(w.instagram(changed), /an earlier try may have posted it.*Check your Instagram profile/);
    assert.deepEqual(w.ig.sent, []);
    assert.equal(w.get().igState.carouselId, 'car_old');
    assert.throws(() => rejectImagePost(w.db, w.id), /publishing has started/);
    assert.equal(markPosted(w.db, w.id, { platform: 'instagram' }).state, 'published');
  });

  test(`stopped after the answer, ${what}: only the link is fetched`, async (t) => {
    const w = await world(t, 'mark-answered');
    await w.stopAt('answered');
    await between(w);
    await w.instagram(same);
    assert.deepEqual(w.ig.sent, []);
    assert.equal(w.get().igUrl, 'https://www.instagram.com/p/TEST1/');
  });
}

test('a first send, stopped before or at the request: the mark is there from the start', async (t) => {
  const free = await world(t, 'mark-first-free', { state: null });
  await free.stopAt('quota');
  await assert.rejects(free.instagram(changed), /Held:/);
  assert.equal(free.get().igState?.carouselId, undefined);
  t.mock.restoreAll();
  const unsure = await world(t, 'mark-first-unsure', { state: null });
  await unsure.stopAt('request');
  await assert.rejects(unsure.instagram(changed), /earlier try may have posted it/);
  assert.equal(unsure.get().igState.carouselId, 'car_new1');
  assert.deepEqual(unsure.ig.sent, []);
});

test('an answer that is no clear no keeps the doubt; a clear no takes it away', async (t) => {
  const unclear = {
    'a passing problem, said with a 400': refusal(400, { message: 'An unexpected error has occurred', code: 2, is_transient: true }),
    'the same without the word "transient"': refusal(400, { message: 'An unexpected error has occurred', code: 2 }),
    'a rate limit that may pass': refusal(400, { message: 'Application request limit reached', code: 4, is_transient: true }),
    'a page instead of an answer': () => new Response('<html>Bad request</html>', { status: 400 }),
    'a 502': () => new Response('', { status: 502 }),
    'a lost answer': () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); },
  };
  for (const [what, answer] of Object.entries(unclear)) {
    const w = await world(t, 'mark-unclear');
    w.ig.answer = answer;
    await assert.rejects(w.instagram(same));
    assert.match(w.get().lastError, /Check Instagram|Check your Instagram/, what);
    await assert.rejects(w.instagram(changed), /earlier try may have posted it/, what);
    assert.equal(w.get().igState.carouselId, 'car_old', what);
    // A later clear no is about that later request only.
    w.ig.answer = refusal(400, { message: 'Invalid parameter', code: 100 });
    await assert.rejects(w.instagram(same));
    await assert.rejects(w.instagram(changed), /earlier try may have posted it/, `${what}, then a clear no`);
    t.mock.restoreAll();
  }
  const w = await world(t, 'mark-clear');
  w.ig.answer = refusal(400, { message: 'Invalid parameter', code: 100 });
  await assert.rejects(w.instagram(same), /Invalid parameter/);
  assert.equal(w.get().igState.sendingAt, null);
  await assert.rejects(w.instagram(changed), /Held:/);
  assert.equal(w.get().igState?.carouselId, undefined);
});

test('no internet at the very send: nothing left the laptop, so there is no doubt; an earlier doubt stays', async (t) => {
  const offline = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  const w = await world(t, 'mark-offline');
  w.ig.answer = offline;
  await assert.rejects(w.instagram(same), /Network error/);
  assert.equal(w.get().igState.sendingAt, null);
  assert.doesNotMatch(w.get().lastError, /Check/);
  await assert.rejects(w.instagram(changed), /Held:/);
  assert.equal(w.get().igState?.carouselId, undefined);
  t.mock.restoreAll();
  const unsure = await world(t, 'mark-offline-unsure', { state: { ...CAROUSEL, sendingAt: '2026-12-01T10:01:00.000Z' } });
  unsure.ig.answer = offline;
  await assert.rejects(unsure.instagram(same), /Network error/);
  assert.equal(unsure.get().igState.sendingAt, '2026-12-01T10:01:00.000Z');
  await assert.rejects(unsure.instagram(changed), /earlier try may have posted it/);
});

test('a job cancelled before the send: no mark, nothing sent, and a changed source frees the post', async (t) => {
  for (const step of ['quota', 'sources']) {
    const w = await world(t, `mark-cancelled-${step}`);
    const stop = new AbortController();
    const cancel = () => stop.abort(new Error('cancelled'));
    w.ig.at = (now) => { if (now === step) cancel(); };
    await assert.rejects(withJobContext({ signal: stop.signal, active: true, ownsLease: () => true }, () => w.instagram(async () => { if (step === 'sources') cancel(); return same(); })));
    assert.deepEqual(w.ig.sent, []);
    assert.equal(w.get().igState.sendingAt, null, step);
    await assert.rejects(w.instagram(changed), /Held:/, step);
    assert.equal(w.get().igState?.carouselId, undefined);
    t.mock.restoreAll();
  }
});

test('Instagram says it is published but the search for it fails: the mark stands, also when the carousel expires later', async (t) => {
  const w = await world(t, 'mark-published-search');
  w.ig.status = 'PUBLISHED';
  w.ig.search = refusal(500, { message: 'An unexpected error has occurred', code: 2 });
  await assert.rejects(w.instagram(same));
  assert.ok(w.get().igState.sendingAt);
  w.ig.status = 'EXPIRED';
  await assert.rejects(w.instagram(same), /expired/);
  assert.equal(w.get().igState.carouselId, 'car_old');
  assert.deepEqual([w.ig.sent, w.ig.made], [[], 0]);
});

test('a carousel of an older version, which kept no mark: only one that clearly failed before is let go', async (t) => {
  const note = 'Instagram publishing failed: x';
  const cases = [
    ['stopped in the middle', { ...CAROUSEL }, 'publishing', true],
    ['its answer was lost', { ...CAROUSEL, failure: { note, check: true } }, 'approved', true],
    ['nothing says how it ended', { ...CAROUSEL }, 'approved', true],
    ['a clear failure', { ...CAROUSEL, failure: { note, check: false } }, 'approved', false],
  ];
  for (const [what, state, at, doubt] of cases) {
    for (const [name, between] of Object.entries(BETWEEN)) {
      const w = await world(t, 'mark-older', { state });
      w.db.run('UPDATE image_posts SET state = ? WHERE id = ?', at, w.id);
      await between(w);
      await assert.rejects(w.instagram(changed), doubt ? /earlier try may have posted it/ : /Held:/, `${what}, ${name}`);
      assert.equal(w.get().igState?.carouselId, doubt ? 'car_old' : undefined, `${what}, ${name}`);
      assert.deepEqual(w.ig.sent, []);
      t.mock.restoreAll();
    }
  }
  const w = await world(t, 'mark-older-youtube', { state: { ...CAROUSEL, failure: { note, check: false } } });
  w.db.run("UPDATE image_posts SET state = 'publishing' WHERE id = ?", w.id);
  markPosted(w.db, w.id, { platform: 'youtube' });
  await assert.rejects(w.instagram(changed), /earlier try may have posted it/, 'marked as posted on YouTube meanwhile');
});

test('an expired carousel that was never sent is let go: the post can be edited, and Publish makes a new one', async (t) => {
  const w = await world(t, 'mark-expired', { kind: 'work' });
  w.ig.status = 'EXPIRED';
  await assert.rejects(w.instagram(same), /expired \(24 h\)/);
  assert.equal(w.get().state, 'approved');
  assert.equal(w.get().igState?.carouselId, undefined);
  assert.match(w.get().lastError, /^Instagram publishing failed: .*expired/);
  w.ig.status = 'FINISHED';
  await w.instagram(same);
  assert.deepEqual(w.ig.sent, ['car_new1']);
  t.mock.restoreAll();
  const unsure = await world(t, 'mark-expired-unsure', { kind: 'work', state: { ...CAROUSEL, sendingAt: '2026-12-01T10:01:00.000Z' } });
  unsure.ig.status = 'EXPIRED';
  await assert.rejects(unsure.instagram(same), /expired/);
  assert.equal(unsure.get().igState.carouselId, 'car_old', 'one that may be live stays');
  assert.match(unsure.get().lastError, /expired.* Check your Instagram profile: if the post is there, mark it as posted\. If it is not there, make a new post\.$/);
  assert.doesNotMatch(unsure.get().lastError, /resum/, 'resuming can never work');
});
