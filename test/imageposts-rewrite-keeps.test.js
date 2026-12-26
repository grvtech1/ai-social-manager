// "Write it again" sets the old post aside and makes a new one. Both happen, or neither: when the new one cannot be made (its news story is too old or was
// dropped meanwhile) the old post stays exactly as it was. It used to be set aside first, and then the new one was refused, so he had neither.
// In-process, synthetic data, no network, no AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { newId, nowIso } from '../src/core/util.js';
import { prepareImagePost } from '../src/imageposts/generate.js';
import { getImagePost, setRender } from '../src/imageposts/store.js';
import { slidesForPost } from '../src/imageposts/slides.js';
import { registerImagePosts } from '../src/web/api-imageposts.js';
import { fail } from '../src/web/http.js';
import { NEWS, writeSlides } from './imageposts-single-helpers.js';

const db = freshDb('imageposts-rewrite-keeps');
const daysAgo = (d) => new Date(Date.now() - d * 86400_000).toISOString();

const table = new Map();
registerImagePosts(
  Object.fromEntries(['get', 'post', 'put', 'patch', 'del'].map((m) => [m, (p, h) => table.set(`${m.toUpperCase()} ${p}`, h)])),
  { db, getSettings: () => settingsFor(db), quickTunnel: null },
);
async function rewrite(id, body = {}) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: {} });
  const out = {};
  const res = { writeHead(status) { out.status = status; }, end(text) { out.body = JSON.parse(text); }, setHeader() {} };
  try {
    await table.get('POST /api/image-posts/:id/rewrite')(req, res, { id }, new URL('http://127.0.0.1/x'));
  } catch (err) {
    fail(res, err);
  }
  return out;
}

db.run("INSERT INTO sources (id, name, kind, url, publisher, trust_tier, created_at) VALUES ('src_1', 'Example Blog', 'rss', 'https://blog.google/rss/', 'Google', 'primary', ?)", nowIso());
let made = 0;
/** A news story the app trusts, and a post about it that waits for his approval (its pictures are stand-in files). */
async function newsPost() {
  made += 1;
  const [ev, topic] = [newId('ev'), newId('tp')];
  const title = `Gemini can now draft Gmail replies ${made}`;
  db.run(`INSERT INTO evidence (id, source_id, url, publisher, title, summary, published_at, retrieved_at, what_changed, why_it_matters, trust_tier, status, claims_json)
    VALUES (?, 'src_1', ?, 'Google', ?, 'summary', ?, ?, 'Gemini in Gmail now drafts replies.', 'Email goes faster.', 'primary', 'active', '[]')`, ev, `https://blog.google/products/story-${made}/`, title, daysAgo(1), nowIso());
  db.run(`INSERT INTO topics (id, title, pillar, kind, status, score, label, evidence_ids_json, origin, expires_at, created_at, updated_at)
    VALUES (?, ?, 'news', 'time_sensitive', 'candidate', 0.6, 'trending', ?, 'research', ?, ?, ?)`, topic, title, JSON.stringify([ev]), daysAgo(-5), nowIso(), nowIso());
  const post = prepareImagePost(db, settingsFor(db), { kind: 'news', topicId: topic, template: 'classic' });
  await setRender(db, post.id, { spec: NEWS, files: writeSlides(post.id, `keep-${made}`, slidesForPost(NEWS).length) });
  return { post: getImagePost(db, post.id), topic, ev };
}
const posts = () => db.get('SELECT COUNT(*) AS n FROM image_posts').n;
const makes = () => db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'imagepost.make'").n;

test('the story is still usable: the old post is set aside, a new one about the same story is being made', async () => {
  const { post, topic } = await newsPost();
  const out = await rewrite(post.id, { instructions: 'Shorter words' });
  assert.equal(out.status, 202);
  assert.notEqual(out.body.data.post.id, post.id);
  assert.equal(getImagePost(db, post.id).state, 'rejected');
  const next = getImagePost(db, out.body.data.post.id);
  assert.deepEqual([next.state, next.topicId, next.template], ['generating', topic, 'classic']);
  assert.equal(out.body.data.job.payload.instructions, 'Shorter words');
});

for (const [name, spoil] of [
  ['the story got too old', ({ ev }) => db.run('UPDATE evidence SET published_at = ? WHERE id = ?', daysAgo(60), ev)],
  ['the story was dropped', ({ topic }) => db.run("UPDATE topics SET status = 'rejected' WHERE id = ?", topic)],
]) {
  test(`${name}: the rewrite is refused in words and the old post stays exactly as it was; no new post, no job`, async () => {
    const story = await newsPost();
    spoil(story);
    const before = { post: getImagePost(db, story.post.id), posts: posts(), makes: makes() };
    const out = await rewrite(story.post.id);
    assert.equal(out.status, 409);
    assert.match(out.body.error.message, /cannot be used for an image post/);
    assert.deepEqual(getImagePost(db, story.post.id), before.post, 'the old post still waits for his approval');
    assert.deepEqual([posts(), makes()], [before.posts, before.makes]);
  });
}
