// P09 step 4 review fix M5: the list answer says what a post is (a single picture or a short guide) and which post a single was made
// from, so the Image posts list can tag it. Only while imagePosts.designTools is on: with it off every row is today's, key for key.
// Synthetic data only: a fake database, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { registerImagePosts, summary } from '../src/web/api-imageposts.js';
import { createImagePost, getImagePost, setRender } from '../src/imageposts/store.js';
import { NEWS, reviewSingle, writeSlides } from './imageposts-single-helpers.js';

const db = freshDb('imageposts-list-tags');
const table = new Map();
registerImagePosts(
  Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)])),
  { db, getSettings: () => settingsFor(db), quickTunnel: null },
);
const list = async () => {
  const out = {};
  const res = { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} };
  await table.get('GET /api/image-posts')(Object.assign(Readable.from([]), { headers: {} }), res, {}, new URL('http://127.0.0.1/api/image-posts'));
  return out.body.data;
};
const keysOf = (rows) => rows.map((r) => Object.keys(r).sort().join(','));

settingsFor(db, { imagePosts: { designTools: true } });
const { parent, single } = await reviewSingle(db, { stamp: 'tags' });
const made = createImagePost(db, { kind: 'news', title: NEWS.title, origin: 'manual', template: 'classic' });
await setRender(db, made.id, { spec: NEWS, files: writeSlides(made.id, 'guide', NEWS.slides.length), guide: true }); // the app's own guide marker, as the make job writes it
const guide = getImagePost(db, made.id);

test('RED: the list row of a single says shape single and names the post it came from (design tools on)', () => {
  const row = summary(getImagePost(db, single.id), [], { design: true });
  assert.equal(row.shape, 'single');
  assert.deepEqual(row.madeFrom, { postId: parent.id, title: parent.title });
});

test('RED: a short guide says shape guide; an ordinary post has neither key', () => {
  assert.equal(summary(getImagePost(db, guide.id), [], { design: true }).shape, 'guide');
  const plain = summary(getImagePost(db, parent.id), [], { design: true });
  assert.ok(!('shape' in plain) && !('madeFrom' in plain));
});

test('RED: the list route adds them while the switch is on; with it off every row is exactly today\'s', async () => {
  const on = await list();
  const row = on.find((r) => r.id === single.id);
  assert.equal(row.shape, 'single');
  assert.equal(row.madeFrom.postId, parent.id);
  settingsFor(db, { imagePosts: { designTools: false } });
  const off = await list();
  assert.ok(off.every((r) => !('shape' in r) && !('madeFrom' in r)));
  assert.deepEqual(keysOf(off), keysOf(off.map((r) => summary(getImagePost(db, r.id)))), 'the same keys as summary() with no design flag');
  settingsFor(db, { imagePosts: { designTools: true } });
});

test('guard (green before and after): summary() without the flag is today\'s answer, whatever the post is', () => {
  for (const id of [single.id, guide.id, parent.id]) {
    const row = summary(getImagePost(db, id));
    assert.ok(!('shape' in row) && !('madeFrom' in row), id);
  }
});

test('guard (green before and after, must stay so): a madeFrom that does not name a post id is dropped (never a link to nowhere)', () => {
  const p = getImagePost(db, single.id);
  for (const bad of [{ postId: 5 }, { postId: '../x' }, { postId: '' }, null]) {
    const row = summary({ ...p, generation: { ...p.generation, madeFrom: bad } }, [], { design: true });
    assert.ok(!('madeFrom' in row), JSON.stringify(bad));
  }
});
