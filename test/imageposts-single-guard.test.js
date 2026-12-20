// P09 D0, the carousel-only guard: no build at or after this commit can send a single (or any one-picture post) to
// Instagram or Facebook. `assertCarousel(post)` refuses a post whose raw spec says `format: 'single'` or that has fewer
// than 2 pictures; it sits first in the four publish routes and the four handlers/helpers behind them.
// Rows are built by hand (a 1-picture row is not a valid post spec). Publishers and token fetches are SPIES, the routes
// run in-process, graph.facebook.com is never reached. Cases that pass on today's code are labelled "guard (green before
// and after)"; every other case is RED today for the reason in its comment.
// Step 3a (D3): every case runs twice, with the design tools switched OFF and ON ("[switch off]" / "[switch on]"): the guard
// is always on, so it must not matter. The last cases use a single made by the app itself (single.js).
import './helpers.js';
import baseTest from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { approvedWorld, PAGE } from './fb-post-helpers.js';
import { settingsFor } from './helpers.js';
import { approvedSingle } from './imageposts-single-helpers.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { canonicalJson, sha256 } from '../src/core/util.js';
import { enqueue } from '../src/jobs/queue.js';
import * as store from '../src/imageposts/store.js';
import { publishImagePostAll, publishImagePostFacebook, publishImagePostInstagram, requestFacebookSendAgain } from '../src/imageposts/jobs.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';

let SWITCH = false;   // the design tools in the case that is running (set by `test` below; the cases run one after the other)
function test(name, fn) {
  for (const designTools of [false, true]) baseTest(`${name} [switch ${designTools ? 'on' : 'off'}]`, async (t) => { SWITCH = designTools; await fn(t); });
}

const SENTENCE = 'A single picture is not a carousel';
// The plan names the sentence only; this hint is the proposal under test (the lead confirms or changes it before GREEN).
const HINT = 'Post it yourself, or make a carousel of 2 or more pictures.';
const ORIGIN = 'https://laptop.example.test';
const SENT_AT = '2026-11-25T08:00:00.000Z';
const IG_ACCOUNT = { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null };
const SINGLE = Object.freeze({ pictures: 1, format: 'single' });
const LEGACY_ONE = Object.freeze({ pictures: 1, format: null });   // an old 1-picture row: no `format` key at all

/**
 * Keep the first `pictures` rendered slides (and `specSlides` of the spec, default the same) of the approved post and
 * (re)write its hashes, so the row is approved with a valid hash.
 */
function reshape(db, id, { pictures, format, specSlides = pictures }) {
  const row = db.get('SELECT spec_json, slides_json FROM image_posts WHERE id = ?', id);
  const slides = JSON.parse(row.slides_json).slice(0, pictures);
  const old = JSON.parse(row.spec_json);
  const spec = { ...old, slides: old.slides.slice(0, specSlides), ...(format ? { format } : {}) };
  const specHash = sha256(canonicalJson(spec));
  const approvedHash = sha256(canonicalJson({ spec: specHash, slides: slides.map((s) => s.sha256) }));
  db.run('UPDATE image_posts SET spec_json = ?, spec_hash = ?, slides_json = ?, approved_hash = ? WHERE id = ?', JSON.stringify(spec), specHash, JSON.stringify(slides), approvedHash, id);
}

/** A database with publishing on, Instagram and the Page connected, and one approved post (4 pictures, or `shape`). */
async function world(name, shape = null) {
  const w = await approvedWorld(name);
  if (SWITCH) {
    w.settings = settingsFor(w.db, { imagePosts: { designTools: true } });
    w.base = { ...w.base, settings: w.settings };
  }
  saveAccount(w.db, 'instagram', IG_ACCOUNT);
  if (shape) reshape(w.db, w.post.id, shape);
  const post = await store.assertStillApproved(w.db, w.post.id);   // the approval hash is valid for the row as built
  assert.equal(post.state, 'approved');
  assert.equal(post.slides.length, shape?.pictures ?? 4);
  assert.equal(post.spec.format, shape?.format ?? undefined);
  return { ...w, post };
}

/** The four publish routes, in-process (like imageposts-slide-order): Instagram is ready through a stand-in tunnel helper. */
function routes(w) {
  const table = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)]));
  registerImagePosts(router, { db: w.db, getSettings: () => w.settings, quickTunnel: { available: () => true } });
  return async (name, body = {}) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: {} });
    const out = {};
    const res = { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} };
    try {
      await table.get(`POST /api/image-posts/:id/${name}`)(req, res, { id: w.post.id }, new URL('http://127.0.0.1/x'));
    } catch (err) {
      fail(res, err);
    }
    return out;
  };
}

const queuedPublishJobs = (db) => db.all("SELECT id FROM jobs WHERE type IN ('imagepost.publish', 'imagepost.publish_facebook')").length;

/** A publisher and a token fetch that only count; what they answer is what a successful platform would. */
function spies() {
  const calls = { publish: 0, token: 0 };
  return {
    calls,
    facebook: { publish: async () => { calls.publish += 1; return { postId: '111_222', permalink: 'https://www.facebook.com/111/posts/222' }; }, getToken: async () => { calls.token += 1; return PAGE; } },
    instagram: { publish: async () => { calls.publish += 1; return { mediaId: 'media900', permalink: 'https://www.instagram.com/p/ABC/' }; }, getToken: async () => { calls.token += 1; return { access_token: 'tok', user_id: '17840000' }; } },
  };
}

/** What a handler ended with: the error it threw, or null when it went through (so a spy count can be read first). */
const outcome = (run) => run().then(() => null, (err) => err);

function assertRefused(err) {
  assert.ok(err, 'a refusal was expected');
  assert.equal(err.status, 409);
  assert.equal(err.message, SENTENCE);
  assert.equal(err.hint, HINT);
}

function assertRefusedAnswer(out) {
  assert.equal(out.status, 409, 'the answer is a refusal');
  assert.equal(out.body.error.code, 'conflict');
  assert.equal(out.body.error.message, SENTENCE);
  assert.equal(out.body.error.hint, HINT);
}

// ---- assertCarousel (store.js): pure, always on ----
// RED today: the function is missing. The check sits outside assert.throws, so that is the failure shown.
const needsFunction = () => assert.equal(typeof store.assertCarousel, 'function', 'store.assertCarousel does not exist yet');
const refuses = (post) => {
  needsFunction();
  assert.throws(() => store.assertCarousel(post), (err) => { assertRefused(err); return true; });
};
const lets = (post, message) => {
  needsFunction();
  assert.doesNotThrow(() => store.assertCarousel(post), message);
};

test('assertCarousel refuses a legacy 1-picture row that has no format (the fewer-than-2-pictures branch)', async () => {
  const w = await world('d0-unit-legacy', LEGACY_ONE);
  refuses(w.post);
});

test('assertCarousel refuses a row whose spec says format single (the raw-format branch)', async () => {
  const w = await world('d0-unit-single', SINGLE);
  refuses(w.post);
});

test('assertCarousel refuses format single even when the row has 2 pictures (the format branch alone)', async () => {
  const w = await world('d0-unit-single-two', { pictures: 2, format: 'single' });
  refuses(w.post);
});

test('assertCarousel lets a 2-picture and a 4-picture carousel through (without a format, and with format carousel)', async () => {
  for (const shape of [{ pictures: 2, format: null }, { pictures: 4, format: null }, { pictures: 4, format: 'carousel' }]) {
    const w = await world('d0-unit-carousel', shape);
    lets(w.post, JSON.stringify(shape));
  }
});

test('assertCarousel lets a carousel that is still being drawn through (the spec has 4 slides, no picture is rendered yet)', async () => {
  const w = await world('d0-unit-drawing', { pictures: 0, specSlides: 4, format: null });
  assert.equal(w.post.spec.slides.length, 4);
  lets(w.post, 'a post still being drawn has its slides in the spec, not yet in post.slides');
});

// ---- the four routes: refused first (409, the sentence and the hint), nothing queued ----
// RED today: a ready single is queued (202), so the first assertion fails on the status.
const ROUTES = [
  ['publish', 'publish (Instagram), api-imageposts.js:345', () => ({})],
  ['publish-facebook', 'publish-facebook, :357', () => ({})],
  ['send-facebook-again', 'send-facebook-again, :368', () => ({ confirm: true, sentAt: SENT_AT })],
  ['publish-all', 'publish-all, :376', () => ({})],
];

for (const [name, label, body] of ROUTES) {
  test(`route ${label}: a 1-slide format-single approved row is refused with 409, the sentence and the hint; no job is queued`, async () => {
    const w = await world(`d0-route-${name}`, SINGLE);
    if (name === 'send-facebook-again') store.setFbState(w.db, w.post.id, { photoIds: ['1'], postSent: true, sentAt: SENT_AT });   // a send Facebook never confirmed
    const out = await routes(w)(name, body());
    assert.equal(out.status, 409, `${name}: status (202 means the single was queued)`);
    assertRefusedAnswer(out);
    assert.equal(queuedPublishJobs(w.db), 0, 'nothing queued');
  });
}

// ---- the helpers behind two of the routes ----
test('publishImagePostAll refuses a single and queues nothing', async () => {
  const w = await world('d0-all', SINGLE);
  const err = await outcome(async () => publishImagePostAll(w.db, w.settings, w.post.id, { origin: ORIGIN }));
  assert.ok(err, `not refused: ${queuedPublishJobs(w.db)} publish job(s) queued for a single`);
  assertRefused(err);
  assert.equal(queuedPublishJobs(w.db), 0);
});

test('requestFacebookSendAgain refuses a single and queues nothing', async () => {
  const w = await world('d0-again', SINGLE);
  store.setFbState(w.db, w.post.id, { photoIds: ['1'], postSent: true, sentAt: SENT_AT });
  const err = await outcome(async () => requestFacebookSendAgain(w.db, w.settings, w.post.id, { sentAt: SENT_AT }));
  assert.ok(err, `not refused: ${queuedPublishJobs(w.db)} publish job(s) queued for a single`);
  assertRefused(err);
  assert.equal(queuedPublishJobs(w.db), 0);
});

// ---- the handlers: a job that got into the queue anyway still sends nothing ----
test('Facebook handler, a 1-slide format-single row: conflict, publish spy 0 calls, token fetch 0', async () => {
  const w = await world('d0-fb-single', SINGLE);
  const job = enqueue(w.db, { type: 'imagepost.publish_facebook', payload: { postId: w.post.id }, idempotencyKey: `imagepost-publish-facebook:${w.post.id}`, allowRepeat: true, maxAttempts: 1 });
  assert.equal(job.type, 'imagepost.publish_facebook');
  const spy = spies();
  const err = await outcome(() => publishImagePostFacebook({ ...w.base, ...spy.facebook }));
  assert.equal(spy.calls.publish, 0, 'the publish spy was called: the single would have gone to Facebook');
  assert.equal(spy.calls.token, 0, 'the token was fetched');
  assertRefused(err);
});

test('Facebook handler, a legacy 1-picture row WITHOUT format: conflict, publish spy 0 calls, token fetch 0', async () => {
  const w = await world('d0-fb-legacy', LEGACY_ONE);   // approvedWorld: the Page is connected, so readiness does not throw first
  const job = enqueue(w.db, { type: 'imagepost.publish_facebook', payload: { postId: w.post.id }, idempotencyKey: `imagepost-publish-facebook:${w.post.id}`, allowRepeat: true, maxAttempts: 1 });
  assert.equal(job.type, 'imagepost.publish_facebook');
  const spy = spies();
  const err = await outcome(() => publishImagePostFacebook({ ...w.base, ...spy.facebook }));
  assert.equal(spy.calls.publish, 0, 'the publish spy was called once: jobs.js:297 refuses only zero pictures');
  assert.equal(spy.calls.token, 0, 'the token was fetched');
  assertRefused(err);
});

test('Facebook handler, a spec of 2 slides with only 1 rendered picture: refused with the sentence and hint, publish spy 0 calls, token fetch 0', async () => {
  const w = await world('d0-fb-one-rendered', { pictures: 1, specSlides: 2, format: null });
  const spy = spies();
  const err = await outcome(() => publishImagePostFacebook({ ...w.base, ...spy.facebook }));
  assert.equal(spy.calls.publish, 0, 'the publish spy was called once: one rendered picture would have gone to Facebook');
  assert.equal(spy.calls.token, 0, 'the token was fetched');
  assertRefused(err);
});

const instagramHandler = (w, spy) => publishImagePostInstagram({ ...w.base, ...spy.instagram, origin: ORIGIN, wait: async () => {} });

test('guard (green before and after): Instagram handler, a 1-slide format-single row: refused, publish spy 0 calls, token fetch 0', async () => {
  const w = await world('d0-ig-single-guard', SINGLE);
  const job = enqueue(w.db, { type: 'imagepost.publish', payload: { postId: w.post.id }, idempotencyKey: `imagepost-publish:${w.post.id}`, allowRepeat: true, maxAttempts: 1 });
  assert.equal(job.type, 'imagepost.publish');
  const spy = spies();
  const err = await outcome(() => instagramHandler(w, spy));
  assert.equal(spy.calls.publish, 0);
  assert.equal(spy.calls.token, 0);
  assert.equal(err?.status, 409, 'jobs.js:128 already refuses fewer than 2 slides, after readiness');
});

test('Instagram handler, a 1-slide format-single row: the refusal is the carousel sentence with its hint', async () => {
  // RED today: the refusal is "An Instagram carousel needs at least 2 slides", with no hint.
  const w = await world('d0-ig-single-words', SINGLE);
  const spy = spies();
  const err = await outcome(() => instagramHandler(w, spy));
  assertRefused(err);
});

// ---- controls: a real carousel is untouched ----
test('guard (green before and after): a 4-picture carousel is still queued by the Facebook route', async () => {
  const w = await world('d0-ctl-route');
  const out = await routes(w)('publish-facebook');
  assert.equal(out.status, 202);
  assert.equal(queuedPublishJobs(w.db), 1);
});

test('guard (green before and after): a 4-picture carousel still reaches the Facebook publisher once, with one token fetch', async () => {
  const w = await world('d0-ctl-handler');
  const spy = spies();
  const err = await outcome(() => publishImagePostFacebook({ ...w.base, ...spy.facebook }));
  assert.equal(err, null);
  assert.equal(spy.calls.publish, 1);
  assert.equal(spy.calls.token, 1);
});

// ---- a single made by the app (D3): the same refusals, the design tools off or on ----
// RED today: single.js does not exist, so no single can be made. The single is made while the tools are ON, then the switch is set.

async function singleWorld(name) {
  const w = await world(name);
  settingsFor(w.db, { imagePosts: { designTools: true } });
  const { single } = await approvedSingle(w.db, { stamp: name });
  const settings = settingsFor(w.db, { imagePosts: { designTools: SWITCH } });
  return { ...w, settings, base: { ...w.base, settings, postId: single.id }, post: single };
}

for (const [name, label, body] of ROUTES) {
  test(`RED D3: a single made by the app is refused by the ${label} route (409, the sentence and the hint); no job is queued`, async () => {
    const w = await singleWorld(`d3-route-${name}`);
    assert.equal(w.post.spec.format, 'single');
    assert.equal(w.post.state, 'approved');
    if (name === 'send-facebook-again') store.setFbState(w.db, w.post.id, { photoIds: ['1'], postSent: true, sentAt: SENT_AT });
    const out = await routes(w)(name, body());
    assert.equal(out.status, 409, `${name}: status`);
    assertRefusedAnswer(out);
    assert.equal(queuedPublishJobs(w.db), 0, 'nothing queued');
  });
}

test('RED D3: a single made by the app never reaches a handler\'s publisher or token fetch, nor the publish-everywhere helper', async () => {
  const w = await singleWorld('d3-handlers');
  const spy = spies();
  assertRefused(await outcome(() => publishImagePostFacebook({ ...w.base, ...spy.facebook })));
  assertRefused(await outcome(() => instagramHandler(w, spy)));
  assertRefused(await outcome(async () => publishImagePostAll(w.db, w.settings, w.post.id, { origin: ORIGIN })));
  assert.deepEqual(spy.calls, { publish: 0, token: 0 });
  assert.equal(queuedPublishJobs(w.db), 0);
});
