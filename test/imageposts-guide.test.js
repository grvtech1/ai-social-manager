// P09 D2 (step 3b): the short swipe guide. A guide is six authored slides (cover, question, examples, how to choose,
// caveat, call to action); the server alone marks it (`guide: true`) and checks its outline, hard: approve and all four
// publish routes (and the two handlers behind them) refuse a guide whose outline is broken. Phone size is advice only.
// Every case is labelled: "guard (green before and after)" passes on the code before step 3b; "RED" fails for the reason
// in its comment. Synthetic data only; the AI is a fake function; publishers and token fetches are spies; no network.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { approvedWorld, PAGE } from './fb-post-helpers.js';
import { freshDb, settingsFor } from './helpers.js';
import { GUIDE, NEWS_GUIDE, NOT_A_CAVEAT, SENTENCES, replaceAt, without, withSlides } from './imageposts-guide-helpers.js';
import { paths } from '../src/config.js';
import { canonicalJson, sha256 } from '../src/core/util.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { enqueue } from '../src/jobs/queue.js';
import { approveImagePost, createImagePost, getImagePost, setFbState, setRender, updateSpec } from '../src/imageposts/store.js';
import { makeImagePost, publishImagePostFacebook, publishImagePostInstagram } from '../src/imageposts/jobs.js';
import { prepareImagePost, writeImagePostSpec } from '../src/imageposts/generate.js';
import { slidesForPost } from '../src/imageposts/slides.js';
import { validateImagePost } from '../src/imageposts/spec.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';

const db = freshDb('imageposts-guide');
const secrets = { has: () => false, get: async () => null };
const guideModule = () => import('../src/imageposts/guide.js');

// ---- building rows: the make job's drawing is stood in for by fake slide files ----

function writeSlides(id, stamp, n) {
  const dir = path.join(paths.media, 'image-posts', id, stamp);
  fs.mkdirSync(dir, { recursive: true });
  return Array.from({ length: n }, (_, i) => {
    const png = path.join(dir, `0${i + 1}.png`);
    const jpg = path.join(dir, `0${i + 1}.jpg`);
    fs.writeFileSync(png, `png ${stamp} ${i}`);
    fs.writeFileSync(jpg, `jpg ${stamp} ${i}`);
    return { png, jpg, type: 'x' };
  });
}

/** Write `spec` straight into the row (what a restored or older row can hold): spec and hash, nothing else. */
function putSpec(database, id, spec) {
  database.run('UPDATE image_posts SET spec_json = ?, spec_hash = ? WHERE id = ?', JSON.stringify(spec), sha256(canonicalJson(spec)), id);
}

/** A post drawn from `spec` (fake pictures), in review. The marker is the app's own, so it is written straight into the row. */
async function drawn(database, spec, stamp) {
  const { guide, ...plain } = spec;
  const post = createImagePost(database, { kind: spec.kind, title: spec.title, origin: 'manual', template: 'classic' });
  await setRender(database, post.id, { spec: plain, files: writeSlides(post.id, stamp, slidesForPost(plain).length) });
  if (guide) putSpec(database, post.id, { ...getImagePost(database, post.id).spec, guide: true });
  return getImagePost(database, post.id);
}

/** A row whose spec was changed after it was drawn: a spec the validator would refuse (a restored row, a hand edit). */
const mutated = (database, id, spec) => putSpec(database, id, spec);

/** The same, for an APPROVED row: spec and approval hash moved together, so the approval is still valid for the row. */
function mutateApproved(database, id, change) {
  const row = database.get('SELECT spec_json, slides_json FROM image_posts WHERE id = ?', id);
  const spec = change(JSON.parse(row.spec_json));
  const specHash = sha256(canonicalJson(spec));
  const approvedHash = sha256(canonicalJson({ spec: specHash, slides: JSON.parse(row.slides_json).map((s) => s.sha256) }));
  database.run('UPDATE image_posts SET spec_json = ?, spec_hash = ?, approved_hash = ? WHERE id = ?', JSON.stringify(spec), specHash, approvedHash, id);
}

const IG_ACCOUNT = { status: 'connected', account_id: '17840000', account_name: 'aipop_up', scopes: ['instagram_business_basic', 'instagram_business_content_publish'], token_expires_at: null, last_error: null };
const SENT_AT = '2026-11-25T08:00:00.000Z';
const ORIGIN = 'https://laptop.example.test';

/** A database with publishing on, Instagram and the Page connected, and one approved GUIDE. */
async function guideWorld(name, spec = GUIDE) {
  const w = await approvedWorld(name);
  saveAccount(w.db, 'instagram', IG_ACCOUNT);
  const review = await drawn(w.db, spec, name);
  const post = await approveImagePost(w.db, review.id);
  assert.equal(post.state, 'approved');
  assert.equal(post.spec.guide, true);
  return { ...w, post, base: { ...w.base, postId: post.id } };
}

/** The routes, in process (like imageposts-single-guard): Instagram is ready through a stand-in tunnel helper. */
function routesOf(database, getSettings, quickTunnel = { available: () => true }) {
  const table = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)]));
  registerImagePosts(router, { db: database, getSettings, quickTunnel });
  return async (name, id, body = {}) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: {} });
    const out = {};
    const res = { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} };
    try {
      await table.get(`POST /api/image-posts/:id/${name}`)(req, res, { id }, new URL('http://127.0.0.1/x'));
    } catch (err) {
      fail(res, err);
    }
    return out;
  };
}

const queuedPublishJobs = (database) => database.all("SELECT id FROM jobs WHERE type IN ('imagepost.publish', 'imagepost.publish_facebook')").length;
const outcome = (run) => run().then(() => null, (err) => err);

function spies() {
  const calls = { publish: 0, token: 0 };
  return {
    calls,
    facebook: { publish: async () => { calls.publish += 1; return { postId: '111_222', permalink: 'https://www.facebook.com/111/posts/222' }; }, getToken: async () => { calls.token += 1; return PAGE; } },
    instagram: { publish: async () => { calls.publish += 1; return { mediaId: 'media900', permalink: 'https://www.instagram.com/p/ABC/' }; }, getToken: async () => { calls.token += 1; return { access_token: 'tok', user_id: '17840000' }; } },
  };
}

// ======================================================================================================
// 1. The marker
// ======================================================================================================

test('guard (green before and after) 1: guide:true survives validate, store, read and updateSpec; a browser cannot add it to another post', async () => {
  assert.equal(validateImagePost(GUIDE).value.guide, true);
  const guide = await drawn(db, GUIDE, 'marker');
  assert.equal(getImagePost(db, guide.id).spec.guide, true, 'read back');
  const { guide: _asked, ...fromBrowser } = guide.spec;
  const edited = updateSpec(db, guide.id, { ...fromBrowser, title: 'ChatGPT ya Gemini: kaunsa kab' });
  assert.equal(edited.spec.guide, true, 'an edit that does not carry the marker keeps it');
  const { guide: _own, ...plainSpec } = GUIDE;
  const plain = await drawn(db, plainSpec, 'plain');
  assert.equal(plain.spec.guide, undefined);
  const forged = updateSpec(db, plain.id, { ...plain.spec, guide: true, title: 'Ek aur title' });
  assert.equal(forged.spec.guide, undefined, 'the browser cannot make a guide');
});

test('guard (green before and after) 1: a legacy post without the marker is never guide-checked', async () => {
  const legacy = await drawn(db, withSlides({ ...GUIDE, guide: undefined }, (s) => s.slice(0, 4).concat(s[5])), 'legacy');   // 5 slides, no caveat: fine, it is no guide
  assert.equal(legacy.spec.guide, undefined);
  const approved = await approveImagePost(db, legacy.id);
  assert.equal(approved.state, 'approved');
});

test('guard (green before and after) 1: an AI answer that carries guide:true makes no guide when none was asked for', async () => {
  const post = prepareImagePost(db, settingsFor(db), { kind: 'daily', theme: 'meeting notes' });
  const callAi = async () => ({ data: { title: 'Guide', slides: GUIDE.slides, caption: GUIDE.caption, hashtags: GUIDE.hashtags, guide: true }, provider: 'fake', model: 'f', usd: 0 });
  const { spec } = await writeImagePostSpec({ db, secrets, settings: settingsFor(db), post, callAi, aiReady: true });
  assert.equal(spec.guide, undefined);
});

test('guard (green before and after) 1: a single made from a guide slide is a single, never a guide', async () => {
  const on = freshDb('imageposts-guide-single');
  settingsFor(on, { imagePosts: { designTools: true } });
  const review = await drawn(on, GUIDE, 'single1');
  const { createSingleFrom } = await import('../src/imageposts/single.js');
  const { post } = createSingleFrom(on, review.id, { slideId: getImagePost(on, review.id).spec.slides[4].id });
  assert.equal(post.spec.format, 'single');
  assert.equal(post.spec.guide, undefined);
});

// ======================================================================================================
// 2. The outline (server-hard): one named failure each
// ======================================================================================================

const sentencesOf = (issues) => issues.map((i) => i.sentence);

test('RED 2: a good guide, plain or news, has no outline issue (guide.js does not exist yet)', async () => {
  const { guideHardIssues } = await guideModule();
  assert.deepEqual(guideHardIssues(GUIDE), []);
  assert.deepEqual(guideHardIssues(NEWS_GUIDE), []);
});

test('RED 2: the caveat is missing (slide 5 is not a point) -> that sentence only', async () => {
  const { guideHardIssues } = await guideModule();
  assert.deepEqual(sentencesOf(guideHardIssues(replaceAt(GUIDE, 4, NOT_A_CAVEAT))), [SENTENCES.caveat]);
});

test('RED 2: 5 or 7 authored slides -> "A guide has 6 slides. This one has N."', async () => {
  const { guideHardIssues } = await guideModule();
  assert.ok(sentencesOf(guideHardIssues(without(GUIDE, 3))).includes(SENTENCES.count(5)), 'five slides');
  const seven = withSlides(GUIDE, (s) => [...s.slice(0, 3), { type: 'point', heading: 'Ek aur baat', body: 'Ek chhoti si aur baat.' }, ...s.slice(3)]);
  assert.ok(sentencesOf(guideHardIssues(seven)).includes(SENTENCES.count(7)), 'seven slides');
});

test('RED 2: the examples (the list slide) come after the caveat, or there are none -> the examples sentence', async () => {
  const { guideHardIssues } = await guideModule();
  const [cover, question, list, compare, caveat, cta] = GUIDE.slides;
  assert.ok(sentencesOf(guideHardIssues({ ...GUIDE, slides: [cover, question, compare, caveat, list, cta] })).includes(SENTENCES.examples), 'list after the caveat');
  assert.ok(sentencesOf(guideHardIssues(replaceAt(GUIDE, 2, { type: 'steps', heading: 'Kaise', steps: ['Ek', 'Do'] }))).includes(SENTENCES.noExamples), 'no list slide: a sentence that does not speak of examples that are not there');
});

test('RED 2: the call to action is missing or not last -> the last-slide sentence', async () => {
  const { guideHardIssues } = await guideModule();
  assert.deepEqual(sentencesOf(guideHardIssues(replaceAt(GUIDE, 5, { type: 'point', heading: 'Bas itna', body: 'Yahi tha guide.' }))), [SENTENCES.cta], 'missing');
  const [cover, question, list, compare, caveat, cta] = GUIDE.slides;
  assert.ok(sentencesOf(guideHardIssues({ ...GUIDE, slides: [cover, question, list, compare, cta, caveat] })).includes(SENTENCES.cta), 'not last');
});

test('RED 2: a news guide that cites no source -> the source sentence; a guide that is not news needs none', async () => {
  const { guideHardIssues } = await guideModule();
  const uncited = { ...NEWS_GUIDE, slides: NEWS_GUIDE.slides.map(({ sourceIds: _s, ...slide }) => slide) };
  assert.deepEqual(sentencesOf(guideHardIssues(uncited)), [SENTENCES.source], 'sources listed but no slide cites one');
  assert.deepEqual(sentencesOf(guideHardIssues({ ...uncited, sources: [] })), [SENTENCES.source], 'no sources at all');
  assert.deepEqual(guideHardIssues({ ...GUIDE, sources: [] }), [], 'a daily guide needs no source');
});

// ======================================================================================================
// 3. HTTP: approve and the four publish routes (and the two handlers) refuse a broken outline
// ======================================================================================================

// RED today: nothing reads the outline, so the approve answers 200 (or the publish answers 409 for another reason).

const BROKEN = [
  ['the caveat removed', GUIDE, (spec) => replaceAt(spec, 4, NOT_A_CAVEAT), SENTENCES.caveat],
  ['the source removed (news)', NEWS_GUIDE, (spec) => ({ ...spec, sources: [], slides: spec.slides.map(({ sourceIds: _s, ...slide }) => slide) }), SENTENCES.source],
  ['the call to action removed', GUIDE, (spec) => replaceAt(spec, 5, { type: 'point', heading: 'Bas itna', body: 'Yahi tha guide.' }), SENTENCES.cta],
];

for (const [label, spec, change, sentence] of BROKEN) {
  test(`RED 3: approving a guide with ${label} answers 409 with "${sentence}"; it stays in review`, async () => {
    const review = await drawn(db, spec, `appr-${label.length}`);
    mutated(db, review.id, { ...change(getImagePost(db, review.id).spec) });
    const out = await routesOf(db, () => settingsFor(db))('approve', review.id);
    assert.equal(out.status, 409, JSON.stringify(out.body));
    assert.equal(out.body.error.message, sentence);
    assert.equal(getImagePost(db, review.id).state, 'review');
  });
}

const PUBLISH_ROUTES = [
  ['publish', () => ({})],
  ['publish-facebook', () => ({})],
  ['send-facebook-again', () => ({ confirm: true, sentAt: SENT_AT })],
  ['publish-all', () => ({})],
];

for (const [name, body] of PUBLISH_ROUTES) {
  test(`RED 3: /${name} on an approved guide whose caveat was removed afterwards answers 409 with the guide sentence itself; no job is queued`, async () => {
    const w = await guideWorld(`g-route-${name}`);
    mutateApproved(w.db, w.post.id, (spec) => replaceAt(spec, 4, NOT_A_CAVEAT));
    if (name === 'send-facebook-again') setFbState(w.db, w.post.id, { photoIds: ['1'], postSent: true, sentAt: SENT_AT });   // a send Facebook never confirmed
    const out = await routesOf(w.db, () => w.settings)(name, w.post.id, body());
    assert.equal(out.status, 409, `${name}: ${JSON.stringify(out.body)}`);
    assert.equal(out.body.error.message, SENTENCES.caveat, `${name}: the guide sentence, not a readiness or send-again answer`);
    assert.equal(queuedPublishJobs(w.db), 0, 'nothing queued');
  });
}

test('RED 3: a job that got into the queue anyway: both handlers refuse a broken guide with the guide sentence, publisher and token spies 0', async () => {
  const w = await guideWorld('g-handlers');
  mutateApproved(w.db, w.post.id, (spec) => replaceAt(spec, 4, NOT_A_CAVEAT));
  enqueue(w.db, { type: 'imagepost.publish_facebook', payload: { postId: w.post.id }, idempotencyKey: `imagepost-publish-facebook:${w.post.id}`, allowRepeat: true, maxAttempts: 1 });
  const spy = spies();
  const fb = await outcome(() => publishImagePostFacebook({ ...w.base, ...spy.facebook }));
  const ig = await outcome(() => publishImagePostInstagram({ ...w.base, ...spy.instagram, origin: ORIGIN, wait: async () => {} }));
  assert.equal(fb?.message, SENTENCES.caveat, 'Facebook handler');
  assert.equal(ig?.message, SENTENCES.caveat, 'Instagram handler');
  assert.deepEqual(spy.calls, { publish: 0, token: 0 });
});

test('guard (green before and after) 3: an intact approved guide is queued by the Facebook route like any carousel', async () => {
  const w = await guideWorld('g-intact');
  const out = await routesOf(w.db, () => w.settings)('publish-facebook', w.post.id);
  assert.equal(out.status, 202, JSON.stringify(out.body));
  assert.equal(queuedPublishJobs(w.db), 1);
});

test('guard (green before and after) 3: the server ignores phone size: a guide with every part present approves with no phone check asked', async () => {
  const review = await drawn(db, GUIDE, 'small');
  const approved = await approveImagePost(db, review.id);   // its fake pictures could not even be read as pictures
  assert.equal(approved.state, 'approved');
});

// ======================================================================================================
// 3b. "Approve anyway": the small-text warning is kept only when the phone check found small text
// ======================================================================================================

const FOUND = async () => ({ issues: [{ kind: 'size', slide: 5, element: 'caveat' }], orphans: [], ocr: { state: 'not run' } });
const CLEAN = async () => ({ issues: [], orphans: [], ocr: { state: 'not run' } });
const FAINT = async () => ({ issues: [{ kind: 'contrast', slide: 6, element: 'call to action' }], orphans: [], ocr: { state: 'not run' } });
const warningOf = (database, id) => JSON.parse(database.get('SELECT generation_json FROM image_posts WHERE id = ?', id).generation_json)?.approval?.warning;

test('guard (green before and after) 3b: small text found -> the warning is recorded', async () => {
  const on = freshDb('imageposts-guide-warn');
  settingsFor(on, { imagePosts: { designTools: true } });
  const review = await drawn(on, GUIDE, 'warn1');
  await approveImagePost(on, review.id, { smallText: true, phoneCheck: FOUND });
  assert.equal(warningOf(on, review.id), 'small-text');
});

test('RED 3b: smallText asked but the phone check found nothing -> a plain approval, no warning (a warning needs its reason)', async () => {
  const on = freshDb('imageposts-guide-warn2');
  settingsFor(on, { imagePosts: { designTools: true } });
  const review = await drawn(on, GUIDE, 'warn2');
  const approved = await approveImagePost(on, review.id, { smallText: true, phoneCheck: CLEAN });
  assert.equal(approved.state, 'approved');
  assert.equal(warningOf(on, review.id), undefined);
});

test('RED 3b: a contrast finding is not small text: no warning either', async () => {
  const on = freshDb('imageposts-guide-warn3');
  settingsFor(on, { imagePosts: { designTools: true } });
  const review = await drawn(on, GUIDE, 'warn3');
  await approveImagePost(on, review.id, { smallText: true, phoneCheck: FAINT });
  assert.equal(warningOf(on, review.id), undefined);
});

test('RED 3b: a post that is not a guide has nothing to phone-check: smallText gives a plain approval (the real check, no stand-in)', async () => {
  const on = freshDb('imageposts-guide-warn4');
  settingsFor(on, { imagePosts: { designTools: true } });
  const { guide: _g, ...plain } = GUIDE;
  const review = await drawn(on, plain, 'warn4');
  await approveImagePost(on, review.id, { smallText: true });
  assert.equal(warningOf(on, review.id), undefined);
});

// ======================================================================================================
// 4. The draft path: a fake AI writes a guide; the server marks it
// ======================================================================================================

const aiGuide = (extra = {}) => ({ title: GUIDE.title, slides: GUIDE.slides, caption: GUIDE.caption, hashtags: GUIDE.hashtags, ...extra });
const answering = (...answers) => {
  const calls = [];
  const callAi = async (args) => { calls.push(args); return { data: answers[Math.min(calls.length, answers.length) - 1], provider: 'fake', model: 'f', usd: 0 }; };
  return { calls, callAi };
};

/** Every outbound call counts: the fake AI is the only thing that may answer. */
function noNetwork() {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); throw new Error(`test: no network (${url})`); };
  return { seen, restore: () => { globalThis.fetch = real; } };
}

test('RED 4: a guide is asked for with shape guide: the server sets guide:true after validation, the AI\'s own flag is stripped, the prompt carries the outline', async () => {
  const net = noNetwork();
  try {
    const settings = settingsFor(db);
    const post = prepareImagePost(db, settings, { kind: 'daily', theme: 'ai chunna', template: 'classic' });
    const { calls, callAi } = answering(aiGuide({ guide: false, slides: GUIDE.slides.map((s) => ({ ...s, guide: true })) }));
    const { spec } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true, shape: 'guide' });
    assert.equal(calls.length, 1);
    assert.match(calls[0].system, /SHORT GUIDE/);
    assert.equal(spec.guide, true);
    assert.equal(spec.slides.length, 6);
    assert.ok(spec.slides.every((s) => s.guide === undefined), 'a slide carries no flag');
    assert.deepEqual(net.seen, [], 'no network call');
  } finally {
    net.restore();
  }
});

test('RED 4: outline failures are flagged: a guide without its caveat goes back once with the sentence, and is kept with the miss named', async () => {
  const settings = settingsFor(db);
  const post = prepareImagePost(db, settings, { kind: 'daily', theme: 'ai chunna 2', template: 'classic' });
  const broken = aiGuide({ slides: replaceAt(GUIDE, 4, NOT_A_CAVEAT).slides });
  const { calls, callAi } = answering(broken, broken);
  const { spec, generation } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true, shape: 'guide' });
  assert.equal(calls.length, 2, 'asked again once');
  assert.ok(calls[1].user.includes(SENTENCES.caveat), 'the second ask names the problem');
  assert.equal(spec.guide, true);
  assert.ok(generation.valueMisses.includes('guide-caveat'), JSON.stringify(generation));
});

test('RED 4: a first bad answer and a good second one: two calls, no miss left', async () => {
  const settings = settingsFor(db);
  const post = prepareImagePost(db, settings, { kind: 'daily', theme: 'ai chunna 3', template: 'classic' });
  const { calls, callAi } = answering(aiGuide({ slides: replaceAt(GUIDE, 4, NOT_A_CAVEAT).slides }), aiGuide());
  const { generation } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true, shape: 'guide' });
  assert.equal(calls.length, 2);
  assert.equal(generation.valueMisses, undefined);
});

test('guard (green before and after) 4: a guide cannot be written without an AI', async () => {
  const settings = settingsFor(db);
  const post = prepareImagePost(db, settings, { kind: 'daily', theme: 'ai chunna 4', template: 'classic' });
  await assert.rejects(writeImagePostSpec({ db, secrets, settings, post, aiReady: false, shape: 'guide' }), /No AI/);
});

test('RED 4: the make job with shape guide stores guide:true on the new post and draws its six pictures', async () => {
  const settings = settingsFor(db);
  const post = prepareImagePost(db, settings, { kind: 'daily', theme: 'ai chunna 5', template: 'classic' });
  const { callAi } = answering(aiGuide());
  const result = await makeImagePost({ db, secrets, settings, postId: post.id, rewrite: true, shape: 'guide', callAi, aiReady: true });
  assert.equal(result.slides, 6, JSON.stringify(result));
  const made = getImagePost(db, post.id);
  assert.equal(made.state, 'review');
  assert.equal(made.spec.guide, true);
  assert.equal(JSON.parse(db.get('SELECT spec_json FROM image_posts WHERE id = ?', post.id).spec_json).guide, true);
});

// ---- /rewrite of a guide (R6-10) ----

test('RED 4 (R6-10): /rewrite of a guide with the switch ON queues a make job whose payload says shape guide; the fake AI then writes a guide', async () => {
  const on = freshDb('imageposts-guide-rewrite');
  const settings = settingsFor(on, { imagePosts: { designTools: true } });
  const old = await drawn(on, GUIDE, 'rw1');
  const out = await routesOf(on, () => settings)('rewrite', old.id, {});
  assert.equal(out.status, 202, JSON.stringify(out.body));
  assert.equal(out.body.data.job.payload.shape, 'guide', 'the payload names the shape (fails today: :310 sends none)');
  assert.equal(getImagePost(on, old.id).state, 'rejected', 'the old post is set aside');
  const { callAi } = answering(aiGuide());
  await makeImagePost({ db: on, secrets, settings, postId: out.body.data.post.id, ...out.body.data.job.payload, callAi, aiReady: true });
  assert.equal(getImagePost(on, out.body.data.post.id).spec.guide, true);
});

test('guard (green before and after) 4: a rewrite of an APPROVED guide sets it aside; the new post has no approval and no approved hash', async () => {
  const on = freshDb('imageposts-guide-rewrite2');
  const settings = settingsFor(on, { imagePosts: { designTools: true } });
  const review = await drawn(on, GUIDE, 'rw2');
  await approveImagePost(on, review.id);
  const out = await routesOf(on, () => settings)('rewrite', review.id, {});
  assert.equal(out.status, 202, JSON.stringify(out.body));
  assert.equal(getImagePost(on, review.id).state, 'rejected');
  const fresh = getImagePost(on, out.body.data.post.id);
  assert.equal(fresh.approvedHash, null);
  assert.equal(fresh.generation?.approval, undefined);
});

// ======================================================================================================
// 5. The phone check is run once, when a guide is drawn, and kept (generation.phoneCheck)
// ======================================================================================================

const rawGeneration = (database, id) => JSON.parse(database.get('SELECT generation_json FROM image_posts WHERE id = ?', id).generation_json ?? '{}');

/** A counting stand-in for the picture decoder: it calls the real one, so the check still reads real pictures. */
async function countingDecode() {
  const { decodeGray } = await import('../src/imageposts/phone-check.js');
  const spy = { calls: 0, decode: async (file) => { spy.calls += 1; return decodeGray(file); } };
  return spy;
}

/** A database with the switch `on` or off, and a post of kind daily made by the make job from a fake AI (a guide, or not). */
async function madeBy(name, { on, shape }) {
  const database = freshDb(name);
  const settings = settingsFor(database, { imagePosts: { designTools: on } });
  const post = prepareImagePost(database, settings, { kind: 'daily', theme: `ai chunna ${name}`, template: 'classic' });
  const { callAi } = answering(shape === 'guide' ? aiGuide() : { ...aiGuide(), slides: [GUIDE.slides[0], GUIDE.slides[1], GUIDE.slides[3], GUIDE.slides[5]] });
  const spy = await countingDecode();
  await makeImagePost({ db: database, secrets, settings, postId: post.id, rewrite: true, shape, callAi, aiReady: true, phoneDecode: spy.decode });
  return { database, settings, id: post.id, spy };
}

async function detailOf(database, settings, id) {
  const table = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)]));
  registerImagePosts(router, { db: database, getSettings: () => settings, quickTunnel: null });
  const out = {};
  await table.get('GET /api/image-posts/:id')({ headers: {} }, { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} }, { id }, new URL('http://127.0.0.1/x'));
  return out.body.data;
}

test('RED 5 (a): the make job of a guide keeps the phone check in generation.phoneCheck; GET returns it and decodes nothing', async () => {
  const { database, settings, id, spy } = await madeBy('imageposts-guide-pc-a', { on: true, shape: 'guide' });
  const stored = getImagePost(database, id);
  const kept = rawGeneration(database, id).phoneCheck;
  assert.ok(kept, 'the result is kept');
  assert.deepEqual(kept.issues, [], 'a plain guide drawn as the app draws it has no miss');
  assert.equal(typeof kept.checkedAt, 'string');
  assert.deepEqual(kept.shas, stored.slides.map((s) => s.sha256), 'the pictures it read');
  assert.equal(spy.calls, 3, 'it read the three slides that hold a part to read, once');
  const detail = await detailOf(database, settings, id);
  assert.deepEqual(detail.phoneCheck, kept);
  assert.equal(detail.generation.phoneCheck, undefined, 'one place only, not also inside generation');
  assert.equal(spy.calls, 3, 'GET decoded nothing');
});

test('RED 5 (b): approve with smallText reads a fresh stored result without checking; a redraw makes it stale and approve checks again, once', async () => {
  const { database, id } = await madeBy('imageposts-guide-pc-b', { on: true, shape: 'guide' });
  const { savePhoneCheck } = await import('../src/imageposts/store.js');
  savePhoneCheck(database, getImagePost(database, id), { issues: [{ kind: 'size', slide: 5, element: 'caveat' }], orphans: [] });
  let asked = 0;
  const check = async () => { asked += 1; return CLEAN(); };
  await approveImagePost(database, id, { smallText: true, phoneCheck: check });
  assert.equal(asked, 0, 'the stored result is read, not made again');
  assert.equal(warningOf(database, id), 'small-text', 'it said small text, so the warning is kept');
  // the pictures change (a new drawing): the stored result no longer matches them
  const again = getImagePost(database, id);
  database.run("UPDATE image_posts SET state = 'generating', approved_hash = NULL WHERE id = ?", id);
  await setRender(database, id, { spec: again.spec, files: writeSlides(id, 'redrawn', 6) });
  await approveImagePost(database, id, { smallText: true, phoneCheck: check });
  assert.equal(asked, 1, 'stale: checked again');
  assert.equal(warningOf(database, id), undefined, 'the new check found nothing');
  assert.deepEqual(rawGeneration(database, id).phoneCheck.shas, getImagePost(database, id).slides.map((s) => s.sha256), 'and the new result is kept');
});

test('guard (green before and after) 5 (c): the make job of a post that is not a guide keeps no phone check and decodes nothing', async () => {
  const { database, id, spy } = await madeBy('imageposts-guide-pc-c', { on: true, shape: null });
  assert.equal(getImagePost(database, id).spec.guide, undefined);
  assert.equal(rawGeneration(database, id).phoneCheck, undefined);
  assert.equal(spy.calls, 0);
});

test('guard (green before and after) 5 (d): with the switch off nothing is computed or kept, and GET has no phoneCheck', async () => {
  const { database, settings, id, spy } = await madeBy('imageposts-guide-pc-d', { on: false, shape: 'guide' });
  assert.equal(getImagePost(database, id).spec.guide, true);
  assert.equal(rawGeneration(database, id).phoneCheck, undefined);
  assert.equal(spy.calls, 0);
  assert.equal('phoneCheck' in (await detailOf(database, settings, id)), false);
});

test('guard (green before and after) 5: GET of a post that is not a guide has no phoneCheck, switch on', async () => {
  const { database, settings, id } = await madeBy('imageposts-guide-pc-e', { on: true, shape: null });
  assert.equal('phoneCheck' in (await detailOf(database, settings, id)), false);
});

test('guard (green before and after) 5 (d): a result kept while the switch was on is not shown after it is turned off', async () => {
  const { database, id } = await madeBy('imageposts-guide-pc-f', { on: true, shape: 'guide' });
  const off = settingsFor(database, { imagePosts: { designTools: false } });
  const detail = await detailOf(database, off, id);
  assert.equal('phoneCheck' in detail, false);
  assert.equal(detail.generation?.phoneCheck, undefined);
});

test('lead fix 5 (f): a check made for older pictures is dropped, and an edit that landed meanwhile is kept', async () => {
  const { database, id } = await madeBy('imageposts-guide-pc-f', { on: true, shape: 'guide' });
  const { savePhoneCheck } = await import('../src/imageposts/store.js');
  const before = getImagePost(database, id);                       // the pictures the slow check read
  const keptBefore = rawGeneration(database, id).phoneCheck;
  // while it ran, the post was drawn again: its pictures are new
  database.run("UPDATE image_posts SET state = 'generating', approved_hash = NULL WHERE id = ?", id);
  await setRender(database, id, { spec: before.spec, files: writeSlides(id, 'meanwhile', 6) });
  savePhoneCheck(database, before, { issues: [{ kind: 'size', slide: 2, element: 'tag' }] });
  assert.deepEqual(rawGeneration(database, id).phoneCheck, keptBefore, 'the late result for old pictures is not written');
  // an undo entry written while the check ran survives the save
  const now = getImagePost(database, id);
  const gen = { ...rawGeneration(database, id), undo: [{ marker: 'meanwhile' }] };
  database.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify(gen), id);
  savePhoneCheck(database, now, { issues: [] });
  const after = rawGeneration(database, id);
  assert.deepEqual(after.undo, [{ marker: 'meanwhile' }], 'the edit made while it ran is kept');
  assert.deepEqual(after.phoneCheck.shas, now.slides.map((s) => s.sha256));
});

test('lead fix 5 (g): GET shows a kept phone check only while it describes the pictures now', async () => {
  const { database, settings, id } = await madeBy('imageposts-guide-pc-g', { on: true, shape: 'guide' });
  const gen = rawGeneration(database, id);
  database.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify({ ...gen, phoneCheck: { ...gen.phoneCheck, shas: ['old'] } }), id);
  assert.equal((await detailOf(database, settings, id)).phoneCheck, null, 'a result for other pictures is not shown');
});

test('lead fix 5 (h): a kept result made with another size floor is stale, so approve checks again', async () => {
  const { database, id } = await madeBy('imageposts-guide-pc-h', { on: true, shape: 'guide' });
  const gen = rawGeneration(database, id);
  database.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify({ ...gen, phoneCheck: { ...gen.phoneCheck, minPx: 7 } }), id);
  let asked = 0;
  await approveImagePost(database, id, { smallText: true, phoneCheck: async () => { asked += 1; return CLEAN(); } });
  assert.equal(asked, 1);
});

test('lead fix 5 (i): a phone check that breaks during approve does not stop the approval (advice only)', async () => {
  const { database, id } = await madeBy('imageposts-guide-pc-i', { on: true, shape: 'guide' });
  const gen = rawGeneration(database, id);
  database.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify({ ...gen, phoneCheck: undefined }), id);
  await approveImagePost(database, id, { smallText: true, phoneCheck: async () => { throw new Error('decoder gone'); } });
  assert.equal(getImagePost(database, id).state, 'approved');
  assert.equal(warningOf(database, id), undefined, 'nothing was found, so no warning');
});
