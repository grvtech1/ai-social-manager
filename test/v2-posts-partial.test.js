// A post whose state reads 'published' but that is missing a platform it was tried on (Facebook live, Instagram not) must
// not look finished. The API adds publishStatus / publishLive / publishMissing (src/imageposts/publish-status.js); the
// pages say "Partly published: Facebook is live, Instagram is not yet" in simple English. Everything attempted live: the
// old "Published" words stay. The v1 and the v2 Posts pages are both covered. Nothing here talks to a platform.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const A = await import('../public/v2/features/posts/posts.api.js');
const { listHtml } = await import('../public/v2/features/posts/list.view.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');
const V1 = await import('../public/js/views/posts.js');

const SENTENCE = 'Partly published: Facebook is live, Instagram is not yet';
const PARTIAL = { publishStatus: 'partial', publishLive: ['facebook'], publishMissing: ['instagram'], fbPostedAt: '2026-11-24T10:00:00.000Z' };
const LIVE = { publishStatus: 'live', publishLive: ['instagram', 'facebook'], publishMissing: [], igPostedAt: '2026-11-24T10:00:00.000Z', fbPostedAt: '2026-11-24T10:00:00.000Z' };
const row = (extra = {}) => ({
  id: 'p1', kind: 'news', template: 'newsroom', title: 'Gemini ab reply likhega', state: 'published', origin: 'manual', createdAt: '2026-11-24T09:00:00.000Z', updatedAt: '2026-11-24T10:00:00.000Z',
  cover: '/files/a/0.png', slides: 10, slideImages: ['/files/a/0.jpg', '/files/a/1.jpg'], igPostedAt: null, ytPostedAt: null, fbPostedAt: null, lastError: null, ...extra,
});
const SLIDES = [{ type: 'cover', badge: 'NEWS', hook: 'Gemini ab reply likhega', sub: 'Naya feature' }, { type: 'cta', headline: 'Follow karo', sub: 'Roz ek update' }];
const detail = (extra = {}) => ({
  ...row(extra), theme: null, spec: { kind: 'news', template: 'newsroom', slides: SLIDES, caption: 'Caption', hashtags: [] },
  slideFiles: SLIDES.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })), slideText: SLIDES.map((s) => [s.hook ?? s.headline, s.sub]),
  renderIssues: [], caption: 'x', evidence: [], generation: { method: 'ai', model: 'm' }, igUrl: null, ytUrl: null, fbUrl: null, igState: null, fbState: null,
  instagram: { ready: true, missing: [], mode: 'live', via: 'quick' }, facebook: { ready: true, missing: [], connected: true, page: 'AI PopUp' }, job: null, value: null, coverPhoto: false,
});

test('v2 list model: a partly published post keeps its Published filter but its tag and its line say it is partial', () => {
  const model = A.buildList([row(PARTIAL), row({ ...LIVE, id: 'p2' })]);
  assert.equal(model.counts.published, 2, 'the filter and its count are unchanged');
  const [partial, live] = model.cards;
  assert.equal(partial.key, 'published');
  assert.equal(partial.tag, 'partial');
  assert.equal(partial.partial, SENTENCE);
  assert.equal(live.tag, 'published');
  assert.equal(live.partial, null);
});

test('v2 list markup: the partial card shows the sentence and the "Partly published" tag; a fully live card keeps "Published"', () => {
  const markup = String(listHtml(A.buildList([row(PARTIAL), row({ ...LIVE, id: 'p2' })]), { strip: '' }));
  const [first, second] = markup.split('<li class="pp-pcard').slice(1);
  assert.match(first, new RegExp(S.posts.states.partial));
  assert.match(first, new RegExp(SENTENCE));
  assert.doesNotMatch(first, />Published</);
  assert.match(second, />Published</);
  assert.doesNotMatch(second, /Partly published/);
});

test('v2 detail status: published + Instagram missing says so, with the same tag; fully live keeps "Published on ..."', () => {
  const partial = A.buildDetail(detail(PARTIAL));
  assert.equal(partial.status.tag, 'partial');
  assert.equal(partial.status.line, `${SENTENCE}.`);
  assert.equal(partial.stateKey, 'published');
  assert.match(String(detailHtml(partial, { selected: 0 })), new RegExp(SENTENCE));
  const live = A.buildDetail(detail(LIVE));
  assert.equal(live.status.tag, 'published');
  assert.equal(live.status.line, 'Published on Instagram and Facebook.');
});

test('v2: a post from an older server (no publishStatus) and a YouTube-only post read as before', () => {
  assert.equal(A.buildList([row({ fbPostedAt: '2026-11-24T10:00:00.000Z' })]).cards[0].tag, 'published');
  const yt = A.buildDetail(detail({ ytPostedAt: '2026-11-24T10:00:00.000Z', publishStatus: 'live', publishLive: ['youtube'], publishMissing: [] }));
  assert.equal(yt.status.tag, 'published');
  assert.equal(yt.status.line, 'Published on YouTube.');
});

test('v2: only a published post is rewritten; another state with a missing platform keeps its own words', () => {
  const approved = A.buildDetail(detail({ ...PARTIAL, state: 'approved' }));
  assert.equal(approved.status.tag, 'approved');
  assert.doesNotMatch(approved.status.line, /Partly/);
});

test('v1 state label: partly published says which platform is live and which is not yet; live keeps "Posted"', () => {
  assert.deepEqual(V1.stateLabel(row(PARTIAL)), [SENTENCE, 'warn']);
  assert.deepEqual(V1.stateLabel(row(LIVE)), ['Posted', 'good']);
  assert.deepEqual(V1.stateLabel(row({ ...PARTIAL, state: 'approved' })), ['Approved', 'good']);
  assert.deepEqual(V1.stateLabel({ state: 'published' }), ['Posted', 'good'], 'older server: no publishStatus');
  assert.deepEqual(V1.stateLabel(row({ publishStatus: 'partial', publishLive: ['youtube'], publishMissing: ['instagram', 'facebook'] }))[0], 'Partly published: YouTube is live, Instagram and Facebook are not yet');
});
