// UI3 step 9 (S1): one picture post, the page model. Synthetic details in the shape of GET /api/image-posts/:id (src/web/api-imageposts.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureModel, slideKey } from '../public/v5/features/pictures/picture.model.js';

const files = (n, id = 'ip_t1') => Array.from({ length: n }, (_, i) => ({ n: i + 1, type: i === 0 ? 'cover' : 'point', png: `/files/image-posts/${id}/${i + 1}.png`, jpg: `/files/image-posts/${id}/${i + 1}.jpg` }));
const detail = (over = {}) => ({
  id: 'ip_t1', kind: 'news', template: 'classic', title: 'Three AI tools worth a try', state: 'review', slides: 3, lastError: null,
  spec: { caption: 'Short caption', hashtags: ['AI'], slides: [{ type: 'cover' }, { type: 'point' }, { type: 'point' }] },
  slideFiles: files(3), slideText: [['Cover **hook**', 'sub line'], ['First point', 'Because it is quick'], ['Second point']], renderIssues: [],
  caption: 'Short caption\n\n#AI', job: null, igUrl: null, fbUrl: null, ytUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null,
  instagram: { ready: true, missing: [] }, facebook: { ready: true, missing: [] }, publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {}, ...over,
});

test('the slides are the stored pictures (the JPG that is posted first), with alt text from the slide text', () => {
  const m = pictureModel(detail());
  assert.equal(m.total, 3);
  assert.equal(m.slides[0].src, '/files/image-posts/ip_t1/1.jpg');
  assert.equal(m.slides[0].n, 1);
  assert.equal(m.slides[0].alt, 'Slide 1 of 3: Cover hook. sub line', 'the asterisks of emphasis are not read out');
  assert.equal(m.slides[2].alt, 'Slide 3 of 3: Second point');
  assert.equal(m.dimmed, false);
  assert.equal(m.noSlides, false);
});

test('a slide the server gives no text for still has an alt text; a file outside the app\u2019s folder is no picture', () => {
  const m = pictureModel(detail({ slideText: [], slideFiles: [{ n: 1, jpg: '/files/a/1.jpg' }, { n: 2, jpg: 'https://example.com/x.jpg', png: null }, { n: 3, png: '/files/a/3.png' }] }));
  assert.equal(m.slides[0].alt, 'Slide 1 of 2');
  assert.deepEqual(m.slides.map((s) => s.src), ['/files/a/1.jpg', '/files/a/3.png']);
  assert.equal(m.total, 2);
});

test('being drawn: the last good slides stay, dimmed; with none kept there is only the drawing note', () => {
  const before = pictureModel(detail());
  const drawing = detail({ state: 'generating', slideFiles: [], slideText: [], job: { id: 'job_1', type: 'imagepost.make', status: 'running' } });
  const m = pictureModel(drawing, { keep: before.slides });
  assert.equal(m.key, 'making');
  assert.equal(m.making, true);
  assert.equal(m.dimmed, true);
  assert.equal(m.total, 3);
  assert.equal(m.slides[1].src, '/files/image-posts/ip_t1/2.jpg');
  const none = pictureModel(drawing);
  assert.equal(none.noSlides, true);
  assert.equal(none.total, 0);
  assert.equal(none.making, true);
  assert.equal(pictureModel(detail({ slideFiles: [] }), { keep: before.slides }).dimmed, false, 'only a post that is being drawn keeps old slides');
});

test('a post with no spec (caption null) and no slides opens without breaking', () => {
  const m = pictureModel({ id: 'ip_old', state: 'review', title: 'Old art', spec: null, caption: null, slideFiles: [], slideText: [] });
  assert.equal(m.caption, null);
  assert.equal(m.noSlides, true);
  assert.equal(m.key, 'review');
  assert.deepEqual(m.issues, []);
  const bare = pictureModel({ id: 'ip_bare', state: 'review' });
  assert.equal(bare.title, 'Picture post with no title');
  assert.equal(bare.caption, null);
});

test('the caption is the one the server builds for posting, shown as it is', () => {
  assert.equal(pictureModel(detail({ caption: 'Line one\n\nLine two #AI' })).caption, 'Line one\n\nLine two #AI');
  assert.equal(pictureModel(detail({ caption: '' })).caption, '');
});

test('an unknown state is shown as written and offers nothing', () => {
  const m = pictureModel(detail({ state: 'parked_for_legal' }));
  assert.equal(m.key, 'other');
  assert.equal(m.word, 'parked_for_legal');
});

test('failed shows the server\u2019s reason in plain words; rejected shows his own note', () => {
  assert.equal(pictureModel(detail({ state: 'failed', lastError: 'The AI did not answer in time' })).why, 'The AI did not answer in time');
  assert.match(pictureModel(detail({ state: 'failed', lastError: 'HTTP 429 quota exceeded' })).why, /limit/i);
  assert.equal(pictureModel(detail({ state: 'rejected', lastError: 'Too wordy' })).why, 'Too wordy');
  assert.equal(pictureModel(detail({ state: 'failed', lastError: null })).why, null);
});

test('a job on the post tells making from posting', () => {
  assert.equal(pictureModel(detail({ job: { type: 'imagepost.make', status: 'queued' } })).jobKind, 'make');
  assert.equal(pictureModel(detail({ state: 'publishing', job: { type: 'imagepost.publish', status: 'running' } })).jobKind, 'post');
  assert.equal(pictureModel(detail({ state: 'publishing', job: { type: 'imagepost.publish_facebook', status: 'running' } })).jobKind, 'post');
  assert.equal(pictureModel(detail()).jobKind, null);
});

test('links to the live posts are https only', () => {
  const m = pictureModel(detail({ state: 'published', igUrl: 'https://www.instagram.com/p/abc/', fbUrl: 'javascript:alert(1)', ytUrl: null }));
  assert.equal(m.links.instagram, 'https://www.instagram.com/p/abc/');
  assert.equal(m.links.facebook, null);
});

test('render notes from the app are listed as plain sentences', () => {
  assert.deepEqual(pictureModel(detail({ renderIssues: ['Slide 2: the heading was shortened', 7, ''] })).issues, ['Slide 2: the heading was shortened']);
});

test('arrow keys: left and right move one slide, Home and End jump, and nothing runs past the ends', () => {
  assert.equal(slideKey(1, 'ArrowRight', 5), 2);
  assert.equal(slideKey(1, 'ArrowLeft', 5), 0);
  assert.equal(slideKey(0, 'ArrowLeft', 5), 0);
  assert.equal(slideKey(4, 'ArrowRight', 5), 4);
  assert.equal(slideKey(2, 'Home', 5), 0);
  assert.equal(slideKey(2, 'End', 5), 4);
  assert.equal(slideKey(2, 'a', 5), 2, 'any other key keeps the slide');
  assert.equal(slideKey(0, 'ArrowRight', 0), 0);
});

test('a paused job (a limit or the emergency stop) is said to wait, and the page asks again slowly; no job means no asking', async () => {
  const { pollMs, pictureModel } = await import('../public/v5/features/pictures/picture.model.js');
  const d = (job) => ({ id: 'ip_p', title: 'T', state: 'generating', slideFiles: [], slideText: [], job });
  assert.equal(pollMs(d(null)), null);
  assert.equal(pollMs({ id: 'x' }), null);
  assert.equal(pollMs(d({ type: 'imagepost.make', status: 'running' })), 3000);
  assert.equal(pollMs(d({ type: 'imagepost.make', status: 'queued' })), 3000);
  assert.equal(pollMs(d({ type: 'imagepost.make', status: 'paused' })), 60_000);
  assert.equal(pictureModel(d({ type: 'imagepost.make', status: 'paused' })).paused, true);
  assert.equal(pictureModel(d({ type: 'imagepost.make', status: 'running' })).paused, false);
});
