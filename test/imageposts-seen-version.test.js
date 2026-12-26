// The version he looked at (UI3 step 9 review): Approve, Post and Send to Facebook again can carry the specHash of the detail he was looking at.
// A post that changed since (another tab, another tool) answers 409 with a plain sentence and nothing is approved or queued. Without the
// field the older screens behave as before. In-process, synthetic data, no network.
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

const db = freshDb('imageposts-seen-version');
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
const SAYS = /changed since you looked/i;
const jobs = (type) => db.all('SELECT id FROM jobs WHERE type = ?', type).length;
let stamp = 0;
const reviewPost = () => parentPost(db, NEWS, `seen-${++stamp}`);
/** A post that moved on after he looked: its specHash differs from the one he holds. */
const staleHash = (post) => `${post.specHash}-older`;

test('approve with the version he saw approves; with an older one it answers 409 in plain words and approves nothing', async () => {
  const post = await reviewPost();
  const refused = await http('POST', R('/approve'), { id: post.id }, { expectedHash: staleHash(post) });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, SAYS);
  assert.equal(getImagePost(db, post.id).state, 'review');
  const ok = await http('POST', R('/approve'), { id: post.id }, { expectedHash: post.specHash });
  assert.equal(ok.status, 200);
  assert.equal(getImagePost(db, post.id).state, 'approved');
});

test('approve without the field behaves as before (older screens)', async () => {
  const post = await reviewPost();
  assert.equal((await http('POST', R('/approve'), { id: post.id }, {})).status, 200);
  assert.equal(getImagePost(db, (await reviewPost()).id).state, 'review');
});

test('approve compares the version inside the same write: a change that lands during the checks is refused', async () => {
  const post = await reviewPost();
  const slow = approveImagePost(db, post.id, { expectedHash: post.specHash });
  db.run('UPDATE image_posts SET spec_hash = ? WHERE id = ?', 'changed-during-the-checks', post.id);
  await assert.rejects(slow, (err) => err.status === 409);
  assert.equal(getImagePost(db, post.id).state, 'review');
});

async function approved() {
  const post = await reviewPost();
  await approveImagePost(db, post.id);
  return getImagePost(db, post.id);
}

for (const [name, route, type] of [['publish', '/publish', 'imagepost.publish'], ['publish-facebook', '/publish-facebook', 'imagepost.publish_facebook'], ['publish-all', '/publish-all', 'imagepost.publish']]) {
  test(`${name}: an older version is refused before anything is queued; the right one gets past the check (and then meets readiness)`, async () => {
    const post = await approved();
    const before = jobs(type);
    const refused = await http('POST', R(route), { id: post.id }, { expectedHash: staleHash(post) });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error.message, SAYS);
    assert.equal(jobs(type), before, 'no job was queued');
    const next = await http('POST', R(route), { id: post.id }, { expectedHash: post.specHash });
    assert.doesNotMatch(next.body?.error?.message ?? '', SAYS, 'the version check passed; what comes next is not about the version');
  });
}

test('publish, publish-facebook and publish-all still take no body at all', async () => {
  const post = await approved();
  for (const route of ['/publish', '/publish-facebook', '/publish-all']) {
    const out = await http('POST', R(route), { id: post.id });
    assert.doesNotMatch(out.body?.error?.message ?? '', SAYS, route);
    assert.notEqual(out.body?.error?.code, 'validation_error', route);
  }
});

test('send Facebook again: an older version is refused first', async () => {
  const post = await approved();
  const out = await http('POST', R('/send-facebook-again'), { id: post.id }, { confirm: true, sentAt: null, expectedHash: staleHash(post) });
  assert.equal(out.status, 409);
  assert.match(out.body.error.message, SAYS);
});

test('a version that is not text is refused as bad input', async () => {
  const post = await reviewPost();
  assert.equal((await http('POST', R('/approve'), { id: post.id }, { expectedHash: 12 })).status, 422);
});

test('another cover line: an older version is refused and the cover stays; the right one, or none (older screens), is taken', async () => {
  const lineOf = (id) => getImagePost(db, id).spec.slides[0].hook;
  const withLines = async () => {
    const post = await reviewPost();
    db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify({ ...post.spec, hookOptions: ['A second made up line', 'A third made up line'] }), post.id);
    return getImagePost(db, post.id);
  };
  const post = await withLines();
  const old = lineOf(post.id);
  const refused = await http('POST', R('/hook'), { id: post.id }, { hook: 'A second made up line', expectedHash: staleHash(post) });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, SAYS);
  assert.equal(lineOf(post.id), old);
  assert.equal(getImagePost(db, post.id).state, 'review', 'nothing is drawn again');
  const taken = await http('POST', R('/hook'), { id: post.id }, { hook: 'A second made up line', expectedHash: post.specHash });
  assert.equal(taken.status, 202);
  assert.equal(lineOf(post.id), 'A second made up line');
  assert.equal(getImagePost(db, post.id).spec.hookOptions[0], old, 'the line it had stays to go back to');
  const other = await withLines();
  assert.equal((await http('POST', R('/hook'), { id: other.id }, { hook: 'A third made up line' })).status, 202);
});
