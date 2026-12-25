// Server hardening for saves (UI3 step 9, slice S3): a save made while the pictures are being drawn is never lost, a caption
// save cannot leave a post in review with no pictures, and the one-save document route checks the version he was looking at.
// The drawing is a held fake (the make job takes its drawing function), so the races are made on purpose. Synthetic data, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { makeImagePost } from '../src/imageposts/jobs.js';
import { absInMedia, approveImagePost, getImagePost, markPosted, rejectImagePost, setRender } from '../src/imageposts/store.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';
import { NEWS, parentPost } from './imageposts-single-helpers.js';
import { paths } from '../src/config.js';

const db = freshDb('imageposts-save-guards');
const settings = settingsFor(db);
const secrets = { has: () => false, get: async () => null };

const table = new Map();
registerImagePosts(
  Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)])),
  { db, getSettings: () => settingsFor(db), quickTunnel: null },
);
async function http(method, route, params, body) {
  const handler = table.get(`${method} ${route}`);
  assert.ok(handler, `route ${method} ${route} exists`);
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

const HOOK_A = '*Gemini* ab Gmail ka jawab likhega';
const HOOK_B = '*Gemini* ab Gmail mein reply draft karega';
const withHook = (post, hook) => post.spec.slides.map((s, i) => (i === 0 ? { ...s, hook } : s));

/** A post in review with fake pictures, a stamp of its own so every test has its own files. */
let stamp = 0;
const reviewPost = () => parentPost(db, NEWS, `guards-${++stamp}`);

function gate() {
  let go;
  let stop;
  let entered;
  const wait = new Promise((resolve, reject) => { go = resolve; stop = reject; });
  const seen = new Promise((resolve) => { entered = resolve; });
  return { wait, go, stop, entered, seen };
}

/** A drawing that can be held: call n waits for gates[n] when there is one. Each draw writes files of its own (named by the draw) saying whose words they show. */
function fakeRender(gates = []) {
  const calls = [];
  const render = async ({ post, dir }) => {
    const n = calls.length;
    calls.push({ hook: post.slides[0].hook, dir });
    const g = gates[n];
    if (g) { g.entered(); await g.wait; }
    fs.mkdirSync(dir, { recursive: true });
    const files = post.slides.map((s, i) => {
      const png = path.join(dir, `draw${n}-0${i + 1}.png`);
      const jpg = path.join(dir, `draw${n}-0${i + 1}.jpg`);
      fs.writeFileSync(png, `png ${post.slides[0].hook}`);
      fs.writeFileSync(jpg, `jpg ${post.slides[0].hook}`);
      return { png, jpg, type: s.type };
    });
    return { files, issues: [] };
  };
  return { render, calls };
}

const runJob = (post, render) => makeImagePost({ db, secrets, settings, postId: post.id, rewrite: false, render });
const putSlides = (post, slides) => http('PUT', R('/slides'), { id: post.id }, { slides });
const raw = (id) => db.get('SELECT * FROM image_posts WHERE id = ?', id);
const filesOf = (post) => fs.readdirSync(path.join(paths.media, 'image-posts', post.id)).flatMap((d) => fs.readdirSync(path.join(paths.media, 'image-posts', post.id, d)));

// ---- S3 item 1: a save during a draw is never overwritten by the old draw ----

test('two saves while the first draw is held: the newest words are stored and drawn, the first draw leaves nothing behind', async () => {
  const post = await reviewPost();
  const first = gate();
  const { render, calls } = fakeRender([first]);
  assert.equal((await putSlides(post, withHook(post, HOOK_A))).status, 202);
  const job = runJob(post, render);
  await first.seen;                                            // the draw of save 1 is under way
  assert.equal((await putSlides(post, withHook(post, HOOK_B))).status, 202, 'a second save during the draw is taken');
  first.go();
  const done = await job;

  const stored = getImagePost(db, post.id);
  assert.equal(stored.state, 'review');
  assert.equal(stored.spec.slides[0].hook, HOOK_B, 'the stored words are the second save');
  assert.equal(stored.slides.length, stored.spec.slides.length, 'the pictures are there');
  assert.ok(stored.slides.every((s) => fs.readFileSync(absInMedia(s.jpg), 'utf8') === `jpg ${HOOK_B}`), 'every picture shows the second save');
  assert.deepEqual(calls.map((c) => c.hook), [HOOK_A, HOOK_B], 'the newest words were drawn after the stale draw');
  assert.deepEqual(filesOf(post).filter((f) => f.startsWith('draw0-')), [], 'the stale draw removed its own files');
  assert.equal(done.slides, stored.slides.length);
});

test('a save made after a draw was already finished is drawn too (the loop ends only on a current post)', async () => {
  const post = await reviewPost();
  const { render } = fakeRender();
  await putSlides(post, withHook(post, HOOK_A));
  await runJob(post, render);
  assert.equal(getImagePost(db, post.id).spec.slides[0].hook, HOOK_A);
  await putSlides(post, withHook(post, HOOK_B));
  await runJob(post, render);
  const stored = getImagePost(db, post.id);
  assert.equal(stored.state, 'review');
  assert.equal(stored.spec.slides[0].hook, HOOK_B);
});

test('setRender reports whether it stored: a draw of an older spec is not stored and the newer words stay', async () => {
  const { writeRender } = await import('../src/imageposts/store.js');
  const post = await reviewPost();
  await putSlides(post, withHook(post, HOOK_A));
  const started = getImagePost(db, post.id);
  await putSlides(post, withHook(post, HOOK_B));
  const { render } = fakeRender();
  const { files } = await render({ post: started.spec, dir: path.join(paths.media, 'image-posts', post.id, 'unit-stale') });
  const result = await writeRender(db, post.id, { spec: started.spec, files, expectedSpecHash: started.specHash });
  assert.equal(result.stored, false);
  assert.equal(result.post.spec.slides[0].hook, HOOK_B);
  assert.equal(result.post.state, 'generating');
  assert.deepEqual(result.post.slides, [], 'no old pictures under the newer words');
  const fresh = await writeRender(db, post.id, { spec: result.post.spec, files, expectedSpecHash: result.post.specHash });
  assert.equal(fresh.stored, true);
  assert.equal(fresh.post.state, 'review');
});

test('the first write of a post (no spec yet) is stored; a draw with no hash to compare behaves as before', async () => {
  const { writeRender } = await import('../src/imageposts/store.js');
  const { createImagePost } = await import('../src/imageposts/store.js');
  const post = createImagePost(db, { kind: NEWS.kind, title: NEWS.title, origin: 'manual', template: 'classic', evidenceIds: ['ev_gmail01'] });
  assert.equal(post.specHash, null);
  const files = (await import('./imageposts-single-helpers.js')).writeSlides(post.id, 'first-write', 5);
  const result = await writeRender(db, post.id, { spec: NEWS, files, expectedSpecHash: null });
  assert.equal(result.stored, true);
  assert.equal(result.post.state, 'review');
  const legacy = createImagePost(db, { kind: NEWS.kind, title: NEWS.title, origin: 'manual', template: 'classic', evidenceIds: ['ev_gmail01'] });
  const stored = await setRender(db, legacy.id, { spec: NEWS, files: (await import('./imageposts-single-helpers.js')).writeSlides(legacy.id, 'legacy-call', 5) });
  assert.equal(stored.state, 'review', 'setRender without a hash still returns the post, as before');
});

// ---- S3 item 2: a caption save during a draw ----

test('a caption save while the post is being drawn is refused in plain words and changes nothing', async () => {
  const post = await reviewPost();
  const held = gate();
  const { render } = fakeRender([held]);
  await putSlides(post, withHook(post, HOOK_A));
  const before = raw(post.id);
  const job = runJob(post, render);
  await held.seen;
  const answer = await http('PUT', R('/caption'), { id: post.id }, { caption: 'Naya caption jo kho jayega', hashtags: ['#AI'] });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error.message, /still being drawn|being made/i);
  const during = raw(post.id);
  assert.equal(during.state, 'generating');
  assert.equal(during.slides_json, '[]');
  assert.equal(during.spec_json, before.spec_json);
  assert.equal(during.spec_hash, before.spec_hash);
  held.go();
  await job;
  const stored = getImagePost(db, post.id);
  assert.equal(stored.state, 'review');
  assert.ok(stored.slides.length > 0, 'the post ends in review with its pictures');
  assert.equal(stored.spec.caption, NEWS.caption);
});

// ---- S3 item 3: the document route ----

const documentBody = (post, extra = {}) => ({ expectedHash: post.specHash, slides: post.spec.slides, caption: post.spec.caption, hashtags: post.spec.hashtags, ...extra });
const putDocument = (post, body) => http('PUT', R('/document'), { id: post.id }, body);

test('the detail answer carries the hash the document save needs', async () => {
  const post = await reviewPost();
  const detail = await http('GET', R(''), { id: post.id });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.specHash, post.specHash);
});

test('a document save with the wrong hash is refused and nothing is written', async () => {
  const post = await reviewPost();
  const before = raw(post.id);
  const answer = await putDocument(post, documentBody(post, { expectedHash: 'not-the-version-he-saw', caption: 'Ek aur caption jo likhna hai.' }));
  assert.equal(answer.status, 409);
  assert.match(answer.body.error.message, /changed/i);
  assert.deepEqual(raw(post.id), before);
});

test('a document save of an approved post needs takeBackApproval: without it the approval stays', async () => {
  const post = await reviewPost();
  await approveImagePost(db, post.id);
  const approved = getImagePost(db, post.id);
  const body = documentBody(approved, { caption: 'Naya caption, approval chali jayegi.' });
  const refused = await putDocument(approved, body);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /approved/i);
  const kept = getImagePost(db, post.id);
  assert.equal(kept.state, 'approved');
  assert.equal(kept.approvedHash, approved.approvedHash);
  assert.equal(kept.spec.caption, approved.spec.caption);

  const allowed = await putDocument(approved, { ...body, takeBackApproval: true });
  assert.equal(allowed.status, 200);
  const after = getImagePost(db, post.id);
  assert.equal(after.state, 'review');
  assert.equal(after.approvedHash, null);
  assert.equal(after.spec.caption, body.caption);
});

test('a document save of a posted post is refused', async () => {
  const post = await reviewPost();
  await approveImagePost(db, post.id);
  markPosted(db, post.id, { platform: 'youtube' });
  const posted = getImagePost(db, post.id);
  const answer = await putDocument(posted, documentBody(posted, { caption: 'Posted ke baad badalna manaa hai.', takeBackApproval: true }));
  assert.equal(answer.status, 409);
  assert.match(answer.body.error.message, /published/i);
  assert.equal(getImagePost(db, post.id).spec.caption, posted.spec.caption);
});

test('a caption-only document save keeps the pictures and queues no redraw; it answers with the new hash', async () => {
  const post = await reviewPost();
  const jobsBefore = db.get("SELECT count(*) AS n FROM jobs WHERE type = 'imagepost.make'").n;
  const answer = await putDocument(post, documentBody(post, { caption: 'Sirf caption badla, pictures wahi.', hashtags: ['#AI', '#Gmail', '#Naya'] }));
  assert.equal(answer.status, 200);
  assert.equal(answer.body.data.job, null);
  const after = getImagePost(db, post.id);
  assert.equal(after.state, 'review');
  assert.equal(after.spec.caption, 'Sirf caption badla, pictures wahi.');
  assert.deepEqual(after.spec.hashtags, ['#AI', '#Gmail', '#Naya']);
  assert.deepEqual(after.slides, post.slides, 'the same pictures');
  assert.equal(answer.body.data.specHash, after.specHash);
  assert.notEqual(after.specHash, post.specHash);
  assert.equal(db.get("SELECT count(*) AS n FROM jobs WHERE type = 'imagepost.make'").n, jobsBefore, 'no job was queued');
});

test('a document save that changes slides clears the pictures and queues one redraw', async () => {
  const post = await reviewPost();
  const answer = await putDocument(post, documentBody(post, { slides: withHook(post, HOOK_A), caption: 'Slides aur caption dono badle.' }));
  assert.equal(answer.status, 202);
  assert.ok(answer.body.data.job.id);
  const after = getImagePost(db, post.id);
  assert.equal(after.state, 'generating');
  assert.deepEqual(after.slides, []);
  assert.equal(after.spec.slides[0].hook, HOOK_A);
  assert.equal(after.spec.caption, 'Slides aur caption dono badle.');
  const again = await putDocument(after, documentBody(after, { slides: withHook(after, HOOK_B) }));
  assert.equal(again.status, 202, 'a second save during the draw is taken');
  assert.equal(again.body.data.job.id, answer.body.data.job.id, 'still one job for the post');
  assert.equal(getImagePost(db, post.id).spec.slides[0].hook, HOOK_B);
});

test('a document save with nothing changed writes nothing and leaves an approval alone', async () => {
  const post = await reviewPost();
  await approveImagePost(db, post.id);
  const approved = getImagePost(db, post.id);
  const answer = await putDocument(approved, documentBody(approved));
  assert.equal(answer.status, 200);
  assert.equal(getImagePost(db, post.id).state, 'approved');
  assert.equal(getImagePost(db, post.id).approvedHash, approved.approvedHash);
});

test('a document save checks its input like the neighbours: unknown fields, too many hashtags, a long caption, no slides', async () => {
  const post = await reviewPost();
  for (const bad of [
    documentBody(post, { extra: 1 }),
    documentBody(post, { hashtags: Array.from({ length: 11 }, (_, i) => `#t${i}`) }),
    documentBody(post, { caption: 'x'.repeat(2201) }),
    documentBody(post, { slides: [] }),
    { slides: post.spec.slides, caption: 'x', hashtags: [] },
  ]) assert.equal((await putDocument(post, bad)).status, 422);
});

// ---- S3 item 1, failing job ----

test('a stale draw that fails does not fail the newer edit: the newer words are drawn', async () => {
  const post = await reviewPost();
  const first = gate();
  const { render, calls } = fakeRender([first]);
  await putSlides(post, withHook(post, HOOK_A));
  const job = runJob(post, render);
  await first.seen;
  await putSlides(post, withHook(post, HOOK_B));
  first.stop(new Error('the drawing of the old words broke'));
  await job;
  const stored = getImagePost(db, post.id);
  assert.equal(stored.state, 'review', 'not failed');
  assert.equal(stored.lastError, null);
  assert.equal(stored.spec.slides[0].hook, HOOK_B);
  assert.deepEqual(calls.map((c) => c.hook), [HOOK_A, HOOK_B]);
});

test('a draw that fails for the current words still fails the post, with the reason', async () => {
  const post = await reviewPost();
  const first = gate();
  const { render } = fakeRender([first]);
  await putSlides(post, withHook(post, HOOK_A));
  const job = runJob(post, render);
  await first.seen;
  first.stop(new Error('the drawing broke'));
  await assert.rejects(job, /the drawing broke/);
  assert.equal(getImagePost(db, post.id).state, 'failed');
  assert.match(getImagePost(db, post.id).lastError, /drawing broke/);
});

// ---- guard: rejecting during a draw works as before ----

test('rejecting a post during its draw: the draw is dropped, the post stays rejected, its files go', async () => {
  const post = await reviewPost();
  const held = gate();
  const { render } = fakeRender([held]);
  await putSlides(post, withHook(post, HOOK_A));
  const job = runJob(post, render);
  await held.seen;
  rejectImagePost(db, post.id, 'not wanted');
  held.go();
  assert.deepEqual(await job, { skipped: 'rejected' });
  const stored = getImagePost(db, post.id);
  assert.equal(stored.state, 'rejected');
  assert.deepEqual(stored.slides, []);
  assert.deepEqual(filesOf(post).filter((f) => f.startsWith('draw0-')), [], 'the draw left no files');
});
