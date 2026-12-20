// Phase 09 step 3a, D3 (the single-image creator): one approved 1080x1350 still made FROM a slide of an existing post,
// no AI call, exported locally, never in the carousel dispatch. Synthetic scratch data only; the one real render
// (test 3) draws a single picture with ffmpeg. Each test says RED (fails on 22091152 for the reason in its title) or
// "guard (green before and after)". The module this step adds (src/imageposts/single.js) is loaded on use, so a
// missing one fails only its own tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { canonicalJson, localDate, sha256, sha256File } from '../src/core/util.js';
import { enqueue } from '../src/jobs/queue.js';
import { absInMedia, approveImagePost, createImagePost, getImagePost, updateCaption } from '../src/imageposts/store.js';
import { makeImagePost } from '../src/imageposts/jobs.js';
import { imageInfo } from '../src/imageposts/media.js';
import { captionWithTags, validateImagePost } from '../src/imageposts/spec.js';
import { slideRefsForPost } from '../src/imageposts/slides.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';
import { NEWS, approvedSingle, parentPost, reviewSingle } from './imageposts-single-helpers.js';

const db = freshDb('imageposts-single');
const on = () => settingsFor(db, { imagePosts: { designTools: true } });
const off = () => settingsFor(db, { imagePosts: { designTools: false } });
const singleModule = () => import('../src/imageposts/single.js');
const secrets = { has: () => false, get: async () => null };
const SL_ID = /^sl_[0-9a-z]{6,40}$/;
const ALT_FIRST = 'Add a short description first.';
const rawOf = (id) => db.get('SELECT * FROM image_posts WHERE id = ?', id);
const postCount = () => db.get('SELECT COUNT(*) AS n FROM image_posts').n;

// The routes, in process (like imageposts-document): no server, no network.
const table = new Map();
registerImagePosts(
  Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)])),
  { db, getSettings: () => settingsFor(db), quickTunnel: null },
);
async function http(method, route, params, body) {
  const handler = table.get(`${method} ${route}`);
  if (!handler) return { status: 404, body: { ok: false, error: { code: 'not_found', message: 'No such route' } } }; // a route not built yet
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { headers: {} });
  const out = {};
  const res = { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} };
  try {
    await handler(req, res, params, new URL('http://127.0.0.1/x'));
  } catch (err) {
    fail(res, err);
  }
  return out;
}
const R = (suffix) => `/api/image-posts/:id${suffix}`;

/** What a refusal threw: the error, or null when the call went through. */
const outcome = (run) => Promise.resolve().then(run).then(() => null, (err) => err);

const SINGLE_SPEC = Object.freeze({
  kind: 'work', template: 'classic', language: 'hinglish', title: 'Meeting notes', format: 'single', altText: 'A meeting notes cover',
  slides: [{ type: 'cover', badge: 'OFFICE HACK', hook: 'Meeting ke *notes* 2 minute mein', sub: null }],
  caption: 'Meeting notes ka sabse aasaan tareeka, prompt slide 3 par.', hashtags: ['#AI'], sources: [],
});

// ---- D3 test 1: the validator ----

test('guard (green before and after) test 1: a 1-slide classic single is valid; 2 slides, a template look and a wrong slide type are refused in plain words', () => {
  assert.equal(validateImagePost(SINGLE_SPEC).ok, true);
  const two = validateImagePost({ ...SINGLE_SPEC, slides: [...SINGLE_SPEC.slides, { type: 'cta', headline: 'Save karo' }] });
  assert.ok(two.issues.includes('slides: A single picture has exactly one slide.'), two.issues.join('; '));
  const look = validateImagePost({ ...SINGLE_SPEC, kind: 'daily', template: 'top3' });
  assert.ok(look.issues.includes('template: A single picture uses the classic look.'), look.issues.join('; '));
  const steps = validateImagePost({ ...SINGLE_SPEC, slides: [{ type: 'steps', heading: 'Kaise', steps: ['Ek', 'Do'] }] });
  assert.ok(steps.issues.includes('slides.0: This kind of slide cannot be a single picture.'), steps.issues.join('; '));
});

test('guard (green before and after) test 1: a 1-slide CAROUSEL still fails with today\'s message', () => {
  const { format: _f, altText: _a, ...carousel } = SINGLE_SPEC;
  const r = validateImagePost(carousel);
  assert.equal(r.ok, false);
  assert.match(r.issues.join('; '), /^slides: .*4/, 'a carousel needs at least 4 slides');
});

// ---- D3 test 2: making a single from a slide ----

test('RED test 2: a single made from a news slide keeps the slide, its source ids, the sources and the parent caption byte for byte; the parent is untouched', async () => {
  on();
  const { createSingleFrom } = await singleModule();
  const parent = await parentPost(db, NEWS, 't2');
  const before = rawOf(parent.id);
  const point = parent.spec.slides[1];
  const { post, job } = createSingleFrom(db, parent.id, { slideId: point.id });
  assert.equal(post.state, 'generating');
  assert.equal(post.format, 'single');
  assert.equal(post.template, 'classic');
  assert.equal(post.kind, 'news');
  assert.equal(post.spec.slides.length, 1);
  const { id, ...rest } = post.spec.slides[0];
  const { id: _parentId, ...parentSlide } = point;
  assert.deepEqual(rest, parentSlide, 'the same slide, apart from its own id');
  assert.match(id, SL_ID);
  assert.notEqual(id, point.id, 'a new slide id: the picture is its own post');
  assert.deepEqual(post.spec.slides[0].sourceIds, ['s1']);
  assert.deepEqual(post.spec.sources, parent.spec.sources);
  assert.equal(post.spec.caption, parent.spec.caption);
  assert.deepEqual(post.spec.hashtags, parent.spec.hashtags);
  assert.equal(post.spec.altText, 'Kya badla?', 'alt text starts as the slide headline');
  assert.deepEqual(post.generation.madeFrom, { postId: parent.id, slideId: point.id });
  assert.deepEqual(post.evidenceIds, parent.evidenceIds);
  assert.equal(job.type, 'imagepost.make');
  assert.equal(job.payload.rewrite, false, 'the AI is not asked: the slide is drawn as it is');
  assert.deepEqual(rawOf(parent.id), before, 'the parent row is byte-equal');
  assert.equal(validateImagePost(post.spec).ok, true);
});

test('RED test 2: the alt text starts as the headline of each kind of slide (stars removed)', async () => {
  on();
  const { createSingleFrom } = await singleModule();
  const parent = await parentPost(db, NEWS, 't2alt');
  const [cover, , stat] = parent.spec.slides;
  assert.equal(createSingleFrom(db, parent.id, { slideId: cover.id }).post.spec.altText, 'Gemini ab email ka reply likhega');
  assert.equal(createSingleFrom(db, parent.id, { slideId: stat.id }).post.spec.altText, '30 min roz bachte hain');
});

test('RED test 2: a slide made before ids (legacy-<n>) can be taken too', async () => {
  off();
  const parent = await parentPost(db, NEWS, 't2legacy');
  on();
  const { createSingleFrom } = await singleModule();
  assert.equal(parent.spec.slides[1].id, undefined);
  const { post } = createSingleFrom(db, parent.id, { slideId: 'legacy-2' });
  assert.equal(post.spec.slides[0].type, 'point');
});

test('RED test 2: a kind of slide that cannot be a single, an unknown slide, a template look and an imported parent are refused with their reasons; nothing is made', async () => {
  on();
  const { createSingleFrom } = await singleModule();
  const parent = await parentPost(db, NEWS, 't2no');
  const count = postCount();
  const steps = await outcome(() => createSingleFrom(db, parent.id, { slideId: parent.spec.slides[3].id }));
  assert.equal(steps?.status, 409);
  assert.equal(steps.message, 'This kind of slide cannot be a single picture.');
  const cta = await outcome(() => createSingleFrom(db, parent.id, { slideId: parent.spec.slides[4].id }));
  assert.equal(cta?.message, 'This kind of slide cannot be a single picture.');
  const unknown = await outcome(() => createSingleFrom(db, parent.id, { slideId: 'sl_nothere1' }));
  assert.equal(unknown?.status, 422);
  assert.equal(unknown.message, 'That slide is not in this post.');

  db.run("UPDATE image_posts SET template = 'quiz' WHERE id = ?", parent.id);
  const look = await outcome(() => createSingleFrom(db, parent.id, { slideId: parent.spec.slides[1].id }));
  assert.equal(look?.status, 409);
  assert.equal(look.message, 'A single picture uses the classic look.');
  db.run("UPDATE image_posts SET template = 'classic' WHERE id = ?", parent.id);

  db.run("UPDATE image_posts SET generation_json = '{\"method\":\"import\"}' WHERE id = ?", parent.id);
  const imported = await outcome(() => createSingleFrom(db, parent.id, { slideId: parent.spec.slides[1].id }));
  assert.equal(imported?.status, 409);
  assert.equal(imported.message, "Imported designs can't be edited here.");
  assert.equal(imported.hint, 'Copy it to a template to change it.');
  assert.equal(postCount(), count, 'no post was made by any refusal');
});

// ---- D3 test 3: one drawn picture, no counter ----

test('RED test 3: a news single draws exactly ONE file (no Sources page), 1080x1350, with no AI call', async () => {
  on();
  // The row is written straight in (like the make job finds it), so this test does not depend on the creator.
  const parent = await parentPost(db, NEWS, 't3');
  const slide = { ...parent.spec.slides[1] };
  const spec = { ...NEWS, format: 'single', altText: 'Kya badla?', slides: [slide], title: NEWS.title };
  const draft = createImagePost(db, { kind: 'news', title: NEWS.title, origin: 'manual', template: 'classic' });
  const checked = validateImagePost(spec);
  assert.equal(checked.ok, true, JSON.stringify(checked.issues));
  db.run('UPDATE image_posts SET spec_json = ?, spec_hash = ? WHERE id = ?', JSON.stringify(checked.value), sha256(canonicalJson(checked.value)), draft.id);
  let aiCalls = 0;
  const callAi = async () => { aiCalls += 1; throw new Error('the AI must not be asked for a single'); };
  const done = await makeImagePost({ db, secrets, settings: on(), postId: draft.id, rewrite: false, callAi, aiReady: true });
  assert.equal(aiCalls, 0);
  assert.equal(done.slides, 1, 'one picture was drawn');
  const stored = getImagePost(db, draft.id);
  assert.equal(stored.state, 'review');
  assert.equal(stored.slides.length, 1);
  assert.equal(stored.spec.format, 'single', 'the drawing keeps the post\'s own format');
  assert.equal(stored.spec.altText, 'Kya badla?');
  assert.deepEqual(slideRefsForPost(stored.spec), [stored.spec.slides[0].id], 'the picture is named by its slide, never "sources"');
  const jpg = absInMedia(stored.slides[0].jpg);
  assert.deepEqual(fs.readdirSync(path.dirname(jpg)).sort(), ['01.jpg', '01.png'], 'exactly one picture in its folder');
  const info = imageInfo(jpg);
  assert.deepEqual([info.width, info.height, info.mime], [1080, 1350, 'image/jpeg']);
});

// ---- D3 test 4: export ----

const exportsOf = (id) => (fs.existsSync(paths.exports) ? fs.readdirSync(paths.exports).filter((n) => n.includes(`_single_${id}`)).sort() : []);

test('RED test 4: export writes exactly image.jpg, caption.txt, alt.txt and manifest.json; the words and the picture are the approved ones', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'e1' });
  const out = await exportSingle(db, on(), single.id);
  assert.equal(out.reused, false);
  assert.ok(path.resolve(out.dir).startsWith(path.resolve(paths.exports)));
  assert.match(path.basename(out.dir), new RegExp(`^\\d{4}-\\d{2}-\\d{2}_single_${single.id}$`));
  assert.deepEqual(fs.readdirSync(out.dir).sort(), ['alt.txt', 'caption.txt', 'image.jpg', 'manifest.json']);
  assert.equal(fs.readFileSync(path.join(out.dir, 'caption.txt'), 'utf8'), captionWithTags(single.spec));
  assert.equal(fs.readFileSync(path.join(out.dir, 'alt.txt'), 'utf8'), single.spec.altText);
  const manifest = JSON.parse(fs.readFileSync(path.join(out.dir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'EXPORTED - NOT PUBLISHED');
  assert.equal(manifest.postId, single.id);
  assert.equal(manifest.approvedHash, single.approvedHash);
  assert.equal(manifest.imageSha256, single.slides[0].sha256, 'the manifest names the approved picture');
  assert.equal(await sha256File(path.join(out.dir, 'image.jpg')), single.slides[0].sha256, 'the copy is the approved picture, byte for byte');
  assert.equal(getImagePost(db, single.id).state, 'approved', 'exporting posts nothing and changes nothing');
});

test('RED test 4: a post that is not approved, and a picture touched after approval, are refused and nothing is written', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single: waiting } = await reviewSingle(db, { stamp: 'e2a' });
  const notApproved = await outcome(() => exportSingle(db, on(), waiting.id));
  assert.equal(notApproved?.status, 409);
  assert.deepEqual(exportsOf(waiting.id), [], 'nothing written for a post waiting for review');

  const { single } = await approvedSingle(db, { stamp: 'e2b' });
  fs.writeFileSync(absInMedia(single.slides[0].jpg), 'touched after approval');
  const touched = await outcome(() => exportSingle(db, on(), single.id));
  assert.equal(touched?.status, 409);
  assert.deepEqual(exportsOf(single.id), [], 'nothing written for a touched picture');
});

test('RED test 4: a post that is not a single picture, and a single with no alt text, are refused', async () => {
  on();
  const { exportSingle } = await singleModule();
  const parent = await parentPost(db, NEWS, 'e3');
  const notSingle = await outcome(() => exportSingle(db, on(), parent.id));
  assert.equal(notSingle?.status, 409);
  assert.equal(notSingle.message, 'This is not a single picture.');
  assert.equal(notSingle.hint, 'Only a picture made from one slide can be exported here.');
  const { single } = await approvedSingle(db, { stamp: 'e3s' });
  db.run("UPDATE image_posts SET spec_json = json_remove(spec_json, '$.altText') WHERE id = ?", single.id);
  const noAlt = await outcome(() => exportSingle(db, on(), single.id));
  assert.equal(noAlt?.status, 409);
  assert.equal(noAlt.message, ALT_FIRST);
  assert.deepEqual(exportsOf(single.id), []);
});

test('RED test 4: exporting the same approval again gives the same folder; a damaged folder is made whole again; a changed approval gets a new folder', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'e4' });
  const first = await exportSingle(db, on(), single.id);
  const again = await exportSingle(db, on(), single.id);
  assert.equal(again.dir, first.dir);
  assert.equal(again.reused, true);
  assert.equal(exportsOf(single.id).length, 1);

  fs.rmSync(path.join(first.dir, 'image.jpg'));
  const mended = await exportSingle(db, on(), single.id);
  assert.equal(mended.dir, first.dir, 'a folder of the same approval is reused after its bytes are checked');
  assert.equal(mended.reused, false, 'the check found the picture missing, so it was written again');
  assert.equal(await sha256File(path.join(first.dir, 'image.jpg')), single.slides[0].sha256);
  assert.deepEqual(fs.readdirSync(first.dir).sort(), ['alt.txt', 'caption.txt', 'image.jpg', 'manifest.json']);

  // a new approval (the words changed): a folder of its own; the old one stays as it was
  updateCaption(db, single.id, { caption: 'Naya caption: Gmail ka Gemini button ab reply likhta hai.', hashtags: ['#AI'] });
  await approveImagePost(db, single.id);
  const next = await exportSingle(db, on(), single.id);
  assert.notEqual(next.dir, first.dir);
  assert.equal(exportsOf(single.id).length, 2);
  assert.equal(await sha256File(path.join(next.dir, 'image.jpg')), single.slides[0].sha256);
  assert.match(fs.readFileSync(path.join(first.dir, 'caption.txt'), 'utf8'), /^Gmail mein Gemini ab reply draft karta hai/, 'the first folder is untouched');
});

test('RED test 4: a torn copy never leaves a final image.jpg or a .part file, and nothing else of that export stays', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'e5' });
  const torn = (from, to) => fs.writeFileSync(to, fs.readFileSync(from).subarray(0, 4));   // the copy stops half way
  const err = await outcome(() => exportSingle(db, on(), single.id, { copy: torn }));
  assert.equal(err?.status, 409);
  assert.deepEqual(exportsOf(single.id), [], 'the folder made for this try is gone');
  // and the next, whole try works
  const good = await exportSingle(db, on(), single.id);
  assert.equal(await sha256File(path.join(good.dir, 'image.jpg')), single.slides[0].sha256);
});

// ---- D3 test 5: the alt text gate (server) ----

test('RED test 5: approve without alt text -> 409 "Add a short description first."; with it, 200', async () => {
  on();
  const { single } = await reviewSingle(db, { stamp: 'a1' });
  db.run("UPDATE image_posts SET spec_json = json_remove(spec_json, '$.altText') WHERE id = ?", single.id);
  const refused = await http('POST', R('/approve'), { id: single.id });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.message, ALT_FIRST);
  assert.equal(getImagePost(db, single.id).state, 'review');
  const { single: ready } = await reviewSingle(db, { stamp: 'a1b' });
  assert.equal((await http('POST', R('/approve'), { id: ready.id })).status, 200);
});

test('RED test 5 (over HTTP): the alt text cleared directly in the database, then Export -> 409 with the same sentence, nothing written', async () => {
  on();
  const { single } = await approvedSingle(db, { stamp: 'a2' });
  db.run("UPDATE image_posts SET spec_json = json_remove(spec_json, '$.altText') WHERE id = ?", single.id);
  const r = await http('POST', R('/export-single'), { id: single.id }, {});
  assert.equal(r.status, 409);
  assert.equal(r.body.error.message, ALT_FIRST);
  assert.deepEqual(exportsOf(single.id), []);
});

test('RED test 5 (over HTTP): Export answers with the folder it wrote; a second press gives the same folder', async () => {
  on();
  const { single } = await approvedSingle(db, { stamp: 'a3' });
  const one = await http('POST', R('/export-single'), { id: single.id }, {});
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.ok(fs.existsSync(path.join(one.body.data.dir, 'image.jpg')));
  assert.equal(one.body.data.reused, false);
  const two = await http('POST', R('/export-single'), { id: single.id }, {});
  assert.equal(two.body.data.dir, one.body.data.dir);
  assert.equal(two.body.data.reused, true);
});

// ---- D3 test 6: a caption or alt edit after approval clears the approval ----

test('RED test 6: a caption edit after approval clears the approval (the picture stays)', async () => {
  on();
  const { single } = await approvedSingle(db, { stamp: 'c1' });
  assert.equal(single.state, 'approved');
  const edited = updateCaption(db, single.id, { caption: 'Naya caption: Gmail ka Gemini button ab reply likhta hai.', hashtags: ['#AI'] });
  assert.equal(edited.state, 'review');
  assert.equal(edited.approvedHash, null);
  assert.equal(edited.spec.format, 'single', 'it is still a single');
  assert.equal(edited.spec.altText, single.spec.altText);
});

test('RED test 6: an alt text edit after approval clears the approval and is stored (design tools on)', async () => {
  on();
  const { single } = await approvedSingle(db, { stamp: 'c2' });
  const r = await http('PUT', R('/caption'), { id: single.id }, { caption: single.spec.caption, hashtags: single.spec.hashtags, altText: 'A phone showing the Gmail reply button' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after = getImagePost(db, single.id);
  assert.equal(after.spec.altText, 'A phone showing the Gmail reply button');
  assert.equal(after.state, 'review');
  assert.equal(after.approvedHash, null);
  assert.notEqual(after.specHash, single.specHash);
});

test('RED test 6: with the design tools off an alt text edit gets the off answer and changes nothing', async () => {
  on();
  const { single } = await approvedSingle(db, { stamp: 'c3' });
  off();
  const before = rawOf(single.id);
  const r = await http('PUT', R('/caption'), { id: single.id }, { caption: single.spec.caption, hashtags: single.spec.hashtags, altText: 'Sneaked in' });
  assert.equal(r.status, 404);
  assert.equal(r.body.error.message, 'Design tools for image posts are switched off.');
  assert.equal(r.body.error.hint, 'Turn them on in Settings, AI.');
  assert.deepEqual(rawOf(single.id), before);
  on();
});

test('RED test 6: a carousel has no alt text to edit (422), and a plain caption edit is unchanged', async () => {
  on();
  const parent = await parentPost(db, NEWS, 'c4');
  const refused = await http('PUT', R('/caption'), { id: parent.id }, { caption: parent.spec.caption, hashtags: parent.spec.hashtags, altText: 'Not for a carousel' });
  assert.equal(refused.status, 422);
  assert.equal(refused.body.error.message, 'Only a single picture has a short description.');
  assert.equal(getImagePost(db, parent.id).spec.altText, undefined);
  const plain = await http('PUT', R('/caption'), { id: parent.id }, { caption: 'Naya caption: Gmail ka Gemini button ab reply likhta hai.', hashtags: ['#AI'] });
  assert.equal(plain.status, 200);
});

// ---- the approval gate and the switch ----

test('RED test 5: a single with alt text approves with the design tools off, and the gate still holds there', async () => {
  on();
  const { single } = await reviewSingle(db, { stamp: 'g1' });
  off();
  const approved = await approveImagePost(db, single.id);
  assert.equal(approved.state, 'approved');
  on();
  const { single: bare } = await reviewSingle(db, { stamp: 'g1b' });
  off();
  db.run("UPDATE image_posts SET spec_json = json_remove(spec_json, '$.altText') WHERE id = ?", bare.id);
  const err = await outcome(() => approveImagePost(db, bare.id));
  assert.equal(err?.message, ALT_FIRST);
  on();
});

// ---- Review fixes (after 3a) ----
const jobCount = () => db.get('SELECT COUNT(*) AS n FROM jobs').n;
const NOT_READY = 'This post is not ready. Wait for it to finish, or pick a ready post.';

// F1: the AI never rewrites a single

test('RED F1: an AI rewrite of a single is refused (409); the single stays, no post is made, no job is queued (design tools on or off)', async () => {
  for (const switchState of [on, off]) {
    on();
    const { single } = await approvedSingle(db, { stamp: `f1${switchState === on ? 'a' : 'b'}` });
    switchState();
    const before = { raw: rawOf(single.id), posts: postCount(), jobs: jobCount() };
    const r = await http('POST', R('/rewrite'), { id: single.id }, {});
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error.message, 'This picture was made from a post. Make a new one from that post.');
    assert.deepEqual(rawOf(single.id), before.raw, 'the single is untouched (not set aside)');
    assert.equal(postCount(), before.posts);
    assert.equal(jobCount(), before.jobs);
  }
  on();
});

test('guard (green before and after) F1: a redraw without the AI keeps the single, its alt text and its format', async () => {
  on();
  const { single } = await approvedSingle(db, { stamp: 'f1c' });
  const r = await http('PUT', R('/slides'), { id: single.id }, { slides: single.spec.slides });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.data.job.payload.rewrite, false);
  const after = getImagePost(db, single.id);
  assert.equal(after.spec.format, 'single');
  assert.equal(after.spec.altText, single.spec.altText);
  assert.equal(after.state, 'generating');
});

// F3: a parent that is not ready

test('RED F3: a post that is rejected, failed or still being made, or has a job running, cannot be the parent of a single (409); nothing is made', async () => {
  const { createSingleFrom } = await singleModule();
  on();
  for (const state of ['rejected', 'failed', 'generating']) {
    const parent = await parentPost(db, NEWS, `f3-${state}`);
    db.run('UPDATE image_posts SET state = ? WHERE id = ?', state, parent.id);
    const count = postCount();
    const err = await outcome(() => createSingleFrom(db, parent.id, { slideId: parent.spec.slides[1].id }));
    assert.equal(err?.status, 409, state);
    assert.equal(err.message, NOT_READY, state);
    assert.equal(postCount(), count, state);
  }
  const busy = await parentPost(db, NEWS, 'f3-job');
  enqueue(db, { type: 'imagepost.make', payload: { postId: busy.id, rewrite: false }, idempotencyKey: `imagepost-make:${busy.id}`, maxAttempts: 1 });
  const err = await outcome(() => createSingleFrom(db, busy.id, { slideId: busy.spec.slides[1].id }));
  assert.equal(err?.message, NOT_READY, 'a job is running for it');
});

test('guard (green before and after) F3: an approved post can still be the parent of a single', async () => {
  const { createSingleFrom } = await singleModule();
  on();
  const parent = await parentPost(db, NEWS, 'f3-ok');
  await approveImagePost(db, parent.id);
  assert.equal(createSingleFrom(db, parent.id, { slideId: parent.spec.slides[1].id }).post.state, 'generating');
});

// F2: the export folder appears whole or not at all

const day = () => localDate(new Date(), on().publishing.timezone);

test('RED F2: while the picture is being copied no folder with the final name exists (a crash then leaves none)', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'f2a' });
  let seen = null;
  const crash = (from, to) => {
    seen = exportsOf(single.id);
    fs.copyFileSync(from, to);
    throw new Error('the app stopped');
  };
  const err = await outcome(() => exportSingle(db, on(), single.id, { copy: crash }));
  assert.equal(err?.message, 'the app stopped');
  assert.ok(seen.every((name) => name.includes('.part-')), `a named folder showed up too early: ${seen}`);
  assert.deepEqual(exportsOf(single.id), [], 'nothing stays');
});

test('RED F2: two exports at the same time give ONE folder for one approval', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'f2b' });
  const [one, two] = await Promise.all([exportSingle(db, on(), single.id), exportSingle(db, on(), single.id)]);
  assert.equal(one.dir, two.dir);
  assert.deepEqual([one.reused, two.reused].sort(), [false, true]);
  assert.equal(exportsOf(single.id).length, 1);
});

test('guard (green before and after) F2: a torn copy while a damaged folder is made whole leaves that folder exactly as it was; the next try repairs it', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'f2c' });
  const first = await exportSingle(db, on(), single.id);
  fs.writeFileSync(path.join(first.dir, 'image.jpg'), 'damaged');
  const snapshot = () => fs.readdirSync(first.dir).sort().map((n) => [n, fs.readFileSync(path.join(first.dir, n), 'utf8')]);
  const before = snapshot();
  const torn = (from, to) => fs.writeFileSync(to, fs.readFileSync(from).subarray(0, 4));
  const err = await outcome(() => exportSingle(db, on(), single.id, { copy: torn }));
  assert.equal(err?.status, 409);
  assert.deepEqual(snapshot(), before, 'the old folder is as it was');
  assert.equal(exportsOf(single.id).length, 1, 'no temporary folder stays');
  const mended = await exportSingle(db, on(), single.id);
  assert.equal(mended.dir, first.dir);
  assert.equal(await sha256File(path.join(first.dir, 'image.jpg')), single.slides[0].sha256);
  assert.equal(exportsOf(single.id).length, 1, 'the old copy was removed after the swap');
});

test('RED F2: a leftover .part folder of this post (a crash) is ignored and removed by the next export; another post\'s is left alone', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'f2d' });
  const mine = path.join(paths.exports, `${day()}_single_${single.id}.part-crash1`);
  const other = path.join(paths.exports, `${day()}_single_ip_other0.part-crash1`);
  for (const dir of [mine, other]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'image.jpg'), 'half');
  }
  const out = await exportSingle(db, on(), single.id);
  assert.equal(path.basename(out.dir), `${day()}_single_${single.id}`, 'the leftover did not count as an earlier folder');
  assert.equal(fs.existsSync(mine), false, 'the leftover was removed');
  assert.equal(fs.existsSync(other), true, 'another post\'s was not touched');
  fs.rmSync(other, { recursive: true, force: true });
});

// F4: a folder with a file of his own is never reused or cleaned

test('RED F4: a folder holding an extra file is not reused; a new folder is made and his file stays', async () => {
  on();
  const { exportSingle } = await singleModule();
  const { single } = await approvedSingle(db, { stamp: 'f4' });
  const first = await exportSingle(db, on(), single.id);
  const mine = path.join(first.dir, 'my-notes.txt');
  fs.writeFileSync(mine, 'keep me');
  const next = await exportSingle(db, on(), single.id);
  assert.notEqual(next.dir, first.dir);
  assert.equal(next.reused, false);
  assert.match(path.basename(next.dir), /_2$/);
  assert.equal(fs.readFileSync(mine, 'utf8'), 'keep me', 'his file is still there');
  assert.deepEqual(fs.readdirSync(next.dir).sort(), ['alt.txt', 'caption.txt', 'image.jpg', 'manifest.json']);
  const again = await exportSingle(db, on(), single.id);
  assert.equal(again.dir, next.dir, 'the whole folder is used again');
  assert.equal(again.reused, true);
});
