// Image post publish path: scenarios A (network drop + safe retry), E (code 190 token error),
// G (crash resume from partial igState/fbState), J (cancel while in-flight).
// Real publishImagePostInstagram / publishImagePostFacebook + injected publish/getToken.
// Nothing here reaches Instagram or Facebook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { publishImagePostInstagram, publishImagePostFacebook } from '../src/imageposts/jobs.js';
import { getImagePost, setIgState, setFbState } from '../src/imageposts/store.js';
import { addApprovedPost, PAGE, connectFacebook } from './fb-post-helpers.js';
import { MissingRequirementError, AppError } from '../src/core/errors.js';
import { updateOps } from '../src/core/settings.js';

// IG token that passes the instagramToken local expiry check (injected via getToken)
const IG_TOKEN = Object.freeze({
  access_token: 'ig-tok', user_id: '17840000', expires_at: Date.now() + 3_600_000,
});

// A named origin so instagramReadiness passes without a tunnel
const ORIGIN = 'https://laptop.ts.net';

function connectInstagram(db) {
  saveAccount(db, 'instagram', {
    status: 'connected', account_id: '17840000', account_name: 'AI PopUp',
    scopes: ['instagram_business_content_publish'], token_expires_at: null, last_error: null,
  });
}

/** DB with mode=publish_approved, Instagram connected, one approved post (4 slides). */
async function igApprovedWorld(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectInstagram(db);
  const post = await addApprovedPost(db);
  const secrets = { has: () => false, get: async () => null, getJson: async () => null, setJson: async () => {} };
  // getToken bypasses the real instagramToken DB check; origin bypasses the tunnel check.
  const base = { db, secrets, settings, postId: post.id, getToken: async () => IG_TOKEN, origin: ORIGIN };
  return { db, settings, post, secrets, base, get: () => getImagePost(db, post.id) };
}

/** DB with mode=publish_approved, Facebook connected, one approved post. */
async function fbApprovedWorld(name) {
  const db = freshDb(name);
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved' } });
  connectFacebook(db);
  const post = await addApprovedPost(db);
  const secrets = {
    has: () => false, get: async () => null,
    getJson: async (k) => (k === 'facebook_tokens' ? PAGE : null), setJson: async () => {},
  };
  const base = { db, secrets, settings, postId: post.id, getToken: async () => PAGE };
  return { db, settings, post, secrets, base, get: () => getImagePost(db, post.id) };
}

/** Simulates a mid-flight network drop (TypeError from fetch). */
const networkDrop = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });

// ---------------------------------------------------------------------------
// A: network drop before upload → safe retry, published exactly once (I5+I1)
// ---------------------------------------------------------------------------

test('A IG: network drop before upload → state approved, error saved → retry publishes once (I5+I1)', async () => {
  const ctx = await igApprovedWorld('swip-a-ig');
  try {
    // RED: publish throws network error — the post must NOT end up published
    await assert.rejects(
      publishImagePostInstagram({ ...ctx.base, publish: async () => { throw networkDrop(); } }),
      /fetch failed/,
    );
    const after = ctx.get();
    assert.equal(after.state, 'approved', 'endPublishing must return state to approved after network drop');
    assert.ok(after.lastError, 'error note must be saved');
    assert.equal(after.igPostedAt, null, 'NOT posted after network drop (I5: nothing on the platform)');

    // GREEN: retry with working publish → published exactly once
    let publishedCallCount = 0;
    const goodPublish = async ({ onState }) => {
      publishedCallCount += 1;
      await onState({ items: ['i1', 'i2', 'i3', 'i4'], carouselId: 'car1', mediaId: 'media9' });
      return { mediaId: 'media9', permalink: 'https://www.instagram.com/p/RETRY1/' };
    };
    const res = await publishImagePostInstagram({ ...ctx.base, publish: goodPublish });
    assert.equal(res.url, 'https://www.instagram.com/p/RETRY1/');
    assert.equal(publishedCallCount, 1, 'publish called exactly once on retry');

    const published = ctx.get();
    assert.equal(published.state, 'published');
    assert.ok(published.igPostedAt);

    // I1: a second press must never post again
    const again = await publishImagePostInstagram({
      ...ctx.base, publish: async () => { throw new Error('must not post again'); },
    });
    assert.equal(again.already, true, 'second press returns already=true (I1)');
  } finally {
    ctx.db.close();
  }
});

test('A FB: network drop before upload → state approved, error saved → retry publishes once (I5+I1)', async () => {
  const ctx = await fbApprovedWorld('swip-a-fb');
  try {
    await assert.rejects(
      publishImagePostFacebook({ ...ctx.base, publish: async () => { throw networkDrop(); } }),
      /fetch failed/,
    );
    assert.equal(ctx.get().state, 'approved', 'endPublishing after network drop');
    assert.ok(ctx.get().lastError);
    assert.equal(ctx.get().fbPostedAt, null);

    let goodCalls = 0;
    const goodPublish = async ({ onState }) => {
      goodCalls += 1;
      await onState({ photoIds: ['p1', 'p2', 'p3', 'p4'], postSent: true, postId: '111_ret' });
      return { postId: '111_ret', permalink: 'https://www.facebook.com/page/posts/ret' };
    };
    const res = await publishImagePostFacebook({ ...ctx.base, publish: goodPublish });
    assert.equal(res.url, 'https://www.facebook.com/page/posts/ret');
    assert.equal(goodCalls, 1, 'published exactly once on retry');

    const published = ctx.get();
    assert.equal(published.state, 'published');
    assert.ok(published.fbPostedAt);

    // I1
    const again = await publishImagePostFacebook({
      ...ctx.base, publish: async () => { throw new Error('must not post again'); },
    });
    assert.equal(again.already, true);
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// E: Meta OAuthException code 190 during publish → honest end state, no retry (I6)
// ---------------------------------------------------------------------------

test('E IG: code 190 (OAuthException) during publish → state approved, reconnect note, not published (I6)', async () => {
  const ctx = await igApprovedWorld('swip-e-ig');
  try {
    // The real graphError in instagram.js converts HTTP code 190 → MissingRequirementError;
    // inject it here to test that publishImagePostInstagram handles it correctly.
    const auth190 = new MissingRequirementError(
      'Instagram access token is invalid or expired',
      'Reconnect Instagram in Publishing → Accounts.',
    );
    await assert.rejects(
      publishImagePostInstagram({ ...ctx.base, publish: async () => { throw auth190; } }),
      /access token/,
    );
    const after = ctx.get();
    assert.equal(after.state, 'approved', 'endPublishing must run on auth error (I6: not stuck)');
    assert.equal(after.igPostedAt, null, 'must NOT be marked published (I6)');
    assert.ok(after.lastError, 'reconnect note must be saved');
    assert.match(after.lastError, /Instagram/, 'note must name the platform');
  } finally {
    ctx.db.close();
  }
});

test('E FB: code 190 (OAuthException) during publish → state approved, error note, not published (I6)', async () => {
  const ctx = await fbApprovedWorld('swip-e-fb');
  try {
    const auth190 = new MissingRequirementError(
      'Facebook refused the Page token (expired or revoked)',
      'Connect the Facebook Page again in Publishing → Facebook.',
    );
    await assert.rejects(
      publishImagePostFacebook({ ...ctx.base, publish: async () => { throw auth190; } }),
      /Page token/,
    );
    const after = ctx.get();
    assert.equal(after.state, 'approved', 'endPublishing must run');
    assert.equal(after.fbPostedAt, null, 'NOT published (I6)');
    assert.ok(after.lastError, 'error note must be saved');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// G: crash resume — partial igState/fbState → state passed to publish, published once (I1+I4)
// ---------------------------------------------------------------------------

test('G IG: partial igState (carousel children + carouselId saved) → resume state passed to publish → published once (I1+I4)', async () => {
  const ctx = await igApprovedWorld('swip-g-ig');
  try {
    // Simulate: worker crashed after creating 2 of 4 items and the carousel container
    setIgState(ctx.db, ctx.post.id, { items: ['i1', 'i2'], carouselId: 'car1' });

    let seenState = null;
    const publish = async ({ state, onState }) => {
      seenState = state;
      // Resume path: carouselId exists, so only the publish step runs
      await onState({ items: ['i1', 'i2'], carouselId: 'car1', mediaId: 'media9' });
      return { mediaId: 'media9', permalink: 'https://www.instagram.com/p/RESUME1/' };
    };
    const res = await publishImagePostInstagram({ ...ctx.base, publish });
    assert.equal(res.url, 'https://www.instagram.com/p/RESUME1/');
    assert.equal(seenState?.carouselId, 'car1', 'carouselId from earlier attempt must be in resume state (I4: no stuck state)');
    assert.deepEqual(seenState?.items, ['i1', 'i2'], 'earlier items must be passed for resume');

    const after = ctx.get();
    assert.equal(after.state, 'published');
    assert.ok(after.igPostedAt);

    // I1: second press must return already, never re-publish
    const again = await publishImagePostInstagram({
      ...ctx.base, publish: async () => { throw new Error('must not post again'); },
    });
    assert.equal(again.already, true, 'I1: second press is refused after publish');
  } finally {
    ctx.db.close();
  }
});

test('G FB: partial fbState (photos sent + postSent) → resume state passed to publish → published once (I1+I4)', async () => {
  const ctx = await fbApprovedWorld('swip-g-fb');
  try {
    // Simulate: worker crashed after uploading photos and sending the post request
    setFbState(ctx.db, ctx.post.id, { photoIds: ['p1', 'p2'], postSent: true });

    let seenState = null;
    const publish = async ({ state, onState }) => {
      seenState = state;
      await onState({ photoIds: ['p1', 'p2'], postSent: true, postId: '111_res' });
      return { postId: '111_res', permalink: 'https://www.facebook.com/page/posts/res' };
    };
    const res = await publishImagePostFacebook({ ...ctx.base, publish });
    assert.equal(res.url, 'https://www.facebook.com/page/posts/res');
    assert.equal(seenState?.postSent, true, 'postSent from earlier attempt must be in resume state (I4)');
    assert.deepEqual(seenState?.photoIds, ['p1', 'p2'], 'earlier photo IDs must be passed');

    const after = ctx.get();
    assert.equal(after.state, 'published');
    assert.ok(after.fbPostedAt);

    // I1: second press is a no-op
    const again = await publishImagePostFacebook({
      ...ctx.base, publish: async () => { throw new Error('must not post again'); },
    });
    assert.equal(again.already, true, 'I1: second press refused after publish');
  } finally {
    ctx.db.close();
  }
});

// ---------------------------------------------------------------------------
// J: cancel while publish is in-flight → not published, state restored (I1)
// ---------------------------------------------------------------------------

test('J IG: emergencyStop set while publish in-flight → shouldAbort fires → not published, state approved (I1)', async () => {
  const ctx = await igApprovedWorld('swip-j-ig');
  try {
    // The publish function uses the passed shouldAbort (= abortCheck(db)) to simulate a cancel
    // that arrives mid-flight: it sets emergency stop, then checks shouldAbort.
    const publish = async ({ shouldAbort, onState }) => {
      // Some progress recorded (e.g. first items created)
      await onState({ items: [], carouselId: null });
      // Cancel lands here (emergency stop pressed while upload in progress)
      updateOps(ctx.db, { emergencyStop: true }, 'test');
      if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publish stopped mid-flight');
      // Should never reach here
      return { mediaId: 'm1', permalink: 'https://www.instagram.com/p/CANCEL/' };
    };
    await assert.rejects(publishImagePostInstagram({ ...ctx.base, publish }));

    const after = ctx.get();
    assert.equal(after.igPostedAt, null, 'must NOT be marked published after cancel (I1)');
    assert.equal(after.state, 'approved', 'endPublishing must restore approved state so user can retry');
  } finally {
    ctx.db.close();
  }
});

test('J FB: emergencyStop set while publish in-flight → shouldAbort fires → not published, state approved (I1)', async () => {
  const ctx = await fbApprovedWorld('swip-j-fb');
  try {
    const publish = async ({ shouldAbort, onState }) => {
      await onState({ photoIds: [] });
      updateOps(ctx.db, { emergencyStop: true }, 'test');
      if (shouldAbort?.()) throw new AppError('publishing_stopped', 'Publish stopped mid-flight');
      return { postId: '111_cancel', permalink: 'https://www.facebook.com/page/posts/cancel' };
    };
    await assert.rejects(publishImagePostFacebook({ ...ctx.base, publish }));

    const after = ctx.get();
    assert.equal(after.fbPostedAt, null, 'must NOT be marked published after cancel (I1)');
    assert.equal(after.state, 'approved', 'endPublishing must restore approved state');
  } finally {
    ctx.db.close();
  }
});
