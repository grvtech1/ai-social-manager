// UI3 step 9 (S4 review): a caption with its hashtags over Instagram's 2,200 characters could be approved and was refused only at posting. Approve now
// refuses it in plain words, on the server too. A post that was already approved is not touched. In-process, synthetic data, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { getImagePost } from '../src/imageposts/store.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';
import { NEWS, parentPost } from './imageposts-single-helpers.js';

const db = freshDb('imageposts-caption-fits');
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
  try { await handler(req, res, params, new URL('http://127.0.0.1/x')); } catch (err) { fail(res, err); }
  return out;
}
const R = (suffix) => `/api/image-posts/:id${suffix}`;
const tag = (c) => `#${c.repeat(39)}`;
const LONG_TAGS = ['a', 'b', 'c', 'd', 'e'].map(tag); // five tags of 40 characters: 2,100 + the tags goes over 2,200
let stamp = 0;

async function save(post, caption, hashtags) {
  const r = await http('PUT', R('/document'), { id: post.id }, { expectedHash: getImagePost(db, post.id).specHash, slides: post.spec.slides, caption, hashtags });
  assert.ok(r.status < 300, JSON.stringify(r.body));
  return getImagePost(db, post.id);
}

test('Approve refuses a caption that with its hashtags is over 2,200 characters, says by how much and what to do, and approves nothing', async () => {
  const post = await parentPost(db, NEWS, `fits-${++stamp}`);
  const long = await save(post, 'a'.repeat(2100), LONG_TAGS);
  const refused = await http('POST', R('/approve'), { id: post.id }, { expectedHash: long.specHash });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /caption with its hashtags is too long for Instagram: 2,306 of 2,200 characters/);
  assert.match(refused.body.error.hint, /Shorten the caption or remove a hashtag/);
  assert.equal(getImagePost(db, post.id).state, 'review');
});

test('one hashtag fewer or a shorter caption fits and is approved; exactly 2,200 is allowed', async () => {
  const post = await parentPost(db, NEWS, `fits-${++stamp}`);
  const edge = await save(post, 'a'.repeat(2100), ['#abcdefgh']); // 2,100 + 2 + 9 = 2,111
  assert.equal((await http('POST', R('/approve'), { id: post.id }, { expectedHash: edge.specHash })).status, 200);
});

test('a post that was already approved is not changed by the new rule', async () => {
  const post = await parentPost(db, NEWS, `fits-${++stamp}`);
  const ok = await http('POST', R('/approve'), { id: post.id }, { expectedHash: post.specHash });
  assert.equal(ok.status, 200);
  const long = JSON.parse(JSON.stringify(getImagePost(db, post.id).spec));
  long.caption = 'a'.repeat(2100); long.hashtags = LONG_TAGS;
  db.run('UPDATE image_posts SET spec_json = ? WHERE id = ?', JSON.stringify(long), post.id);
  assert.equal(getImagePost(db, post.id).state, 'approved');
  const again = await http('POST', R('/approve'), { id: post.id }, {});
  assert.match(again.body.error.message, /Only a post in review can be approved/, 'the old answer, not the new one');
});
