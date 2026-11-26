// "Send to Facebook again" on both post pages: offered only when the API says the Facebook send was never confirmed,
// behind a confirm step that tells him to check his Page first; no other button ever sends the confirmation.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const A = await import('../public/v2/features/posts/posts.api.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { render } = await import('../public/v2/features/posts/posts.route.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');
const V1 = await import('../public/js/views/posts.js');

const SENT_AT = '2026-11-25T08:00:00.000Z';
const NEWER = '2026-11-25T09:00:00.000Z';
const SLIDES = [{ type: 'cover', badge: 'AI TRICK', hook: 'Use *Gmail* search like a pro', sub: 'Three operators' }, { type: 'cta', headline: 'Which trick?', sub: 'Tell me below' }];
const detail = (state = 'approved', extra = {}) => ({
  id: 'p9', kind: 'daily', template: 'chat', title: 'Post nine', state, createdAt: '2026-11-05T10:00:00Z', slides: 2, lastError: null,
  spec: { kind: 'daily', template: 'chat', slides: SLIDES, caption: 'Three Gmail tricks that save time every week.', hashtags: ['#AI'], hookOptions: [] },
  slideFiles: SLIDES.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })), slideText: SLIDES.map((s) => [s.hook ?? s.headline]),
  renderIssues: [], evidence: [], igUrl: null, ytUrl: null, fbUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null, igState: null,
  fbState: { pictures: 2, sent: true, published: false }, job: null, value: null,
  instagram: { ready: false, missing: [], via: null }, facebook: { ready: true, missing: [], page: 'My Page' },
  publishStatus: 'none', publishLive: [], publishMissing: ['facebook'], publishUnconfirmed: ['facebook'], publishNotes: { facebook: 'Facebook note' },
  facebookSendAgain: { sentAt: SENT_AT }, ...extra,
});
const BUTTON = /data-action="send-facebook-again"/;
const OPTIONS = { templates: [] };
const markup = (d) => String(detailHtml(A.buildDetail(d, { options: OPTIONS }), {}));

test('v2: the action shows only when the API offers it, Facebook is ready and the post may be published', () => {
  for (const state of ['approved', 'publishing', 'published']) assert.match(markup(detail(state)), BUTTON, state);
  assert.ok(markup(detail()).includes('Send to Facebook again'));
  assert.doesNotMatch(markup(detail('approved', { facebookSendAgain: null })), BUTTON);
  assert.doesNotMatch(markup(detail('approved', { facebookSendAgain: undefined })), BUTTON);
  assert.doesNotMatch(markup(detail('review')), BUTTON);
  assert.doesNotMatch(markup(detail('approved', { fbPostedAt: SENT_AT })), BUTTON);
  assert.doesNotMatch(markup(detail('approved', { facebook: { ready: false, missing: ['Connect your Page'] } })), BUTTON);
});

test('v2: a parked publish job does not grey the action out; unsaved text does', () => {
  const parked = markup(detail('approved', { job: { id: 'j1', type: 'imagepost.publish_facebook', status: 'paused' } }));
  assert.match(parked, BUTTON);
  assert.doesNotMatch(parked, /data-action="send-facebook-again"[^>]*aria-disabled/);
  const dirty = String(detailHtml(A.buildDetail(detail(), { options: OPTIONS }), { drafts: { 0: { sub: 'Changed' } } }));
  assert.match(dirty, /data-action="send-facebook-again"[^>]*aria-disabled="true"/);
});

test('v2: the old line no longer says that pressing Publish again posts it', () => {
  assert.doesNotMatch(S.posts.where.facebookAgain, /Press Publish again|never posts twice/);
  assert.match(S.posts.where.facebookAgain, /Send to Facebook again/);
});

async function page({ answer = true, state = 'approved', during = null } = {}) {
  const listeners = {};
  const docStub = { activeElement: null, documentElement: { dataset: {} }, querySelector: () => null, addEventListener() {}, removeEventListener() {}, defaultView: { location: { hash: '' }, history: null, matchMedia: () => ({ matches: false }) } };
  const el = { innerHTML: '', ownerDocument: docStub, contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } };
  const control = (attrs) => ({ tagName: 'BUTTON', getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs, setAttribute() {}, removeAttribute() {} });
  const log = { sent: [], asked: [] };
  let post = detail(state);
  const click = (action) => listeners.click[0]({ target: { closest: () => control({ 'data-action': action }) }, preventDefault() {} });
  await render(el, ['p9'], {}, {
    loadDetail: async () => ({ post: structuredClone(post), options: OPTIONS }),
    send: async (name, id, body) => { log.sent.push([name, id, body]); return {}; },
    sure: async (question) => { log.asked.push(question); if (during) { post = { ...post, ...during }; await click('retry'); } return answer; },
    say() {}, toast() {}, go() {}, jobs: { subscribe: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout() {} }, phone: () => false, appData: { store: { get: () => ({ snapshot: null }) } },
  });
  return { click, log, el };
}

test('v2: pressing it asks first, in plain words, and sends nothing when he cancels', async () => {
  const { click, log } = await page({ answer: false });
  await click('send-facebook-again');
  assert.equal(log.asked.length, 1);
  assert.match(log.asked[0].body, /Check your Facebook Page first/);
  assert.match(log.asked[0].body, /can create a second post/);
  assert.equal(log.asked[0].danger, true);
  assert.deepEqual(log.sent, []);
});

test('v2: after he confirms, one request goes with the yes and the send he looked at', async () => {
  const { click, log } = await page();
  await click('send-facebook-again');
  assert.deepEqual(log.sent, [['sendFacebookAgain', 'p9', { confirm: true, sentAt: SENT_AT }]]);
  assert.deepEqual(A.endpoint('sendFacebookAgain', 'p9'), { method: 'POST', path: '/api/image-posts/p9/send-facebook-again' });
});

test('v2: a page that refreshed while the question was open still names the send he was asked about', async () => {
  const { click, log } = await page({ during: { facebookSendAgain: { sentAt: NEWER } } });
  await click('send-facebook-again');
  assert.deepEqual(log.sent, [['sendFacebookAgain', 'p9', { confirm: true, sentAt: SENT_AT }]]);
});

test('v2: the ordinary Publish buttons never send the confirmation', async () => {
  const { click, log } = await page();
  await click('publish-facebook');
  await click('publish-all');
  assert.deepEqual(log.sent.map(([name, , body]) => [name, body]), [['publishFacebook', undefined], ['publishAll', undefined]]);
});

const v1 = (extra) => String(V1.detailView({ ...detail('approved', extra), spec: null, slideFiles: [] }));

test('v1: the action shows only when the API offers it and Facebook is ready', () => {
  assert.match(v1(), /data-send-fb-again/);
  assert.ok(v1().includes('Send to Facebook again'));
  assert.doesNotMatch(v1({ facebookSendAgain: null }), /data-send-fb-again/);
  assert.doesNotMatch(v1({ fbPostedAt: SENT_AT }), /data-send-fb-again/);
  assert.doesNotMatch(v1({ facebook: { ready: false, missing: ['Connect your Page'] } }), /data-send-fb-again/);
  assert.doesNotMatch(v1({ state: 'review' }), /data-send-fb-again/);
  assert.doesNotMatch(v1({ job: { id: 'j1', type: 'imagepost.publish_facebook', status: 'paused' } }), /data-send-fb-again[^>]*disabled/);
});

test('v1: the old line no longer says that pressing Publish again posts it', () => {
  const running = v1({ publishUnconfirmed: [], publishNotes: {}, facebookSendAgain: null, job: { id: 'j1', type: 'imagepost.publish_facebook', status: 'running' } });
  assert.match(running, /The post request already went to Facebook once/);
  assert.doesNotMatch(running, /Press Publish again: it first looks/);
});
