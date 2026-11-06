// R4-V2 P6-B1 real-data preview findings (private screenshots). Dependency-free: node built-ins only.
// 1. A failed post shows a plain one-line reason, never a raw provider error: the raw text (links removed, cut at a word) sits behind "Technical details".
// 2. A picture that does not load is replaced by a neutral box (a listener, not an inline handler: the CSP forbids onerror).
// 3. The slide-limit sentence has its own line, outside the narrow strip column.
// 4. Links on the post page are 44 px targets on a phone (class pp-link).
// 5. On a phone the list shows the first 6 posts and a "Show more" button; counts stay the totals.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const A = await import('../public/v2/features/posts/posts.api.js');
const { listHtml } = await import('../public/v2/features/posts/list.view.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { render } = await import('../public/v2/features/posts/posts.route.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');

const RAW_429 = 'Provider returned HTTP 429: You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/rate-limit. * Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash. The free fallback also failed: Provider returned HTTP 503: This model is currently experiencing high demand. Spikes in demand are usually temporary.';
const RAW_503 = 'Provider returned HTTP 503: This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.';
const row = (i, state = 'review', extra = {}) => ({ id: `p${i}`, kind: 'news', template: 'classic', title: `Post number ${i}`, state, createdAt: '2026-11-01T10:00:00Z', slides: 5, slideImages: ['/files/a.jpg', '/files/b.jpg'], ...extra });
const text = (m) => String(m);

// ---------- 1. plain reasons ----------
test('plainReason: known causes get one plain sentence, anything else a generic one, empty gets nothing', () => {
  assert.equal(A.plainReason(RAW_429).plain, S.posts.reasons.limit);
  assert.equal(A.plainReason(RAW_503).plain, S.posts.reasons.busy);
  assert.equal(A.plainReason('The request timed out after 60 s').plain, S.posts.reasons.slow);
  assert.equal(A.plainReason('ETIMEDOUT').plain, S.posts.reasons.slow);
  assert.equal(A.plainReason('Something odd: ENOENT x').plain, S.posts.reasons.other);
  assert.equal(A.plainReason(''), null);
  assert.equal(A.plainReason(null), null);
  assert.equal(A.plainReason('   '), null);
});

test('plainReason: the technical text has no link, is cut at a word and is never longer than the limit', () => {
  const { technical, plain } = A.plainReason(RAW_429);
  assert.ok(!/https?:\/\//i.test(technical), 'no URL');
  assert.ok(!/https?:\/\//i.test(plain));
  assert.ok(technical.length <= A.LIMITS.technicalMax + 1, `${technical.length} characters`);
  assert.ok(technical.endsWith('…'), 'cut text ends with an ellipsis');
  const words = new Set(RAW_429.replace(/https?:\/\/\S+/g, '[link]').split(/\s+/));
  const last = technical.slice(0, -1).trim().split(/\s+/).at(-1);
  assert.ok(words.has(last), `"${last}" is a whole word`);
  assert.equal(A.plainReason(RAW_503).technical, RAW_503, 'a short text is kept whole');
});

test('a Needs fix card says the plain reason and keeps the raw text behind Technical details, with no URL in the card', () => {
  const rows = [row(1, 'failed', { lastError: RAW_429, slides: 0, slideImages: [] }), row(2, 'review')];
  const markup = text(listHtml(A.buildList(rows), {}));
  assert.ok(markup.includes(S.posts.reasons.limit));
  assert.match(markup, /<details class="small pp-tech"><summary>Technical details<\/summary>/);
  assert.doesNotMatch(markup, /https?:\/\//i, 'no URL anywhere in the list');
  const outside = markup.replace(/<details[\s\S]*?<\/details>/g, '');
  assert.doesNotMatch(outside, /HTTP 429|quota/i, 'the raw words are only inside the details');
});

test('technical text is escaped', () => {
  const markup = text(listHtml(A.buildList([row(1, 'failed', { lastError: 'Bad <script>alert(1)</script> thing HTTP 500' })]), {}));
  assert.doesNotMatch(markup, /<script>/);
  assert.match(markup, /&lt;script&gt;/);
});

test('the post page shows the plain reason in the status box and the raw text behind Technical details', () => {
  const d = { id: 'p1', kind: 'news', template: 'classic', title: 'T', state: 'failed', lastError: RAW_503, createdAt: '2026-11-01T10:00:00Z', slides: 0, spec: null, slideFiles: [], slideText: [], instagram: {}, facebook: {}, job: null, value: null, evidence: [] };
  const m = A.buildDetail(d, { options: null });
  assert.equal(m.status.line, `Needs a fix. ${S.posts.reasons.busy}`);
  const markup = text(detailHtml(m, {}));
  assert.match(markup, /<details class="small pp-tech"><summary>Technical details<\/summary>/);
  assert.ok(markup.includes('Provider returned HTTP 503'));
  assert.ok(!markup.replace(/<details[\s\S]*?<\/details>/g, '').includes('HTTP 503'));
  const approved = A.buildDetail({ ...d, state: 'approved', lastError: RAW_429, spec: { slides: [], caption: 'x', hashtags: [] }, instagram: { ready: true } }, { options: null });
  assert.ok(approved.status.error.includes(S.posts.reasons.limit));
  assert.ok(!approved.status.error.includes('https'));
});

// ---------- 2. pictures that do not load ----------
function stubPage() {
  const listeners = {};
  const docStub = { activeElement: null, documentElement: { dataset: {} }, querySelector: () => null, addEventListener() {}, removeEventListener() {}, createElement: () => ({ className: '', textContent: '' }), defaultView: { location: { hash: '' }, history: null, matchMedia: () => ({ matches: false }) } };
  const page = { innerHTML: '', ownerDocument: docStub, contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener: (type, fn, capture) => { (listeners[type] ??= []).push({ fn, capture }); } };
  const control = (attrs) => ({ tagName: 'BUTTON', getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs, setAttribute() {}, removeAttribute() {} });
  return { page, listeners, click: (attrs) => listeners.click[0].fn({ target: { closest: () => control(attrs) }, preventDefault() {} }) };
}
const baseDeps = (over = {}) => ({ say() {}, toast() {}, go() {}, jobs: { subscribe: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout() {} }, phone: () => false, appData: { store: { get: () => ({ snapshot: null }) } }, ...over });

test('a picture that fails to load is removed and its box is marked missing (a capture listener, no inline handler)', async () => {
  const { page, listeners } = stubPage();
  await render(page, [], {}, baseDeps({ loadList: async () => ({ rows: [row(1)], options: null }) }));
  const err = listeners.error?.[0];
  assert.ok(err && err.capture === true, 'error events do not bubble: the listener captures');
  const calls = [];
  const wrapper = { setAttribute: (n) => calls.push(`mark ${n}`), classList: { contains: () => false }, append: () => calls.push('append') };
  err.fn({ target: { tagName: 'IMG', remove: () => calls.push('remove'), closest: () => wrapper } });
  assert.deepEqual(calls, ['remove', 'mark data-missing']);
  err.fn({ target: { tagName: 'DIV' } });
  assert.equal(calls.length, 2, 'only pictures are handled');
  assert.match(read('public/v2/css/features/posts.css'), /\.pp-stack\[data-missing\]/);
});

// ---------- 3 and 4. the limit sentence and the link targets ----------
const SL = [{ type: 'cover', badge: 'B', hook: 'Hook here', sub: 'Sub' }, { type: 'point', heading: 'H', body: 'B' }, { type: 'point', heading: 'H2', body: 'B2' }, { type: 'cta', headline: 'Q', sub: 'S' }];
const detail = (state, extra = {}) => ({
  id: 'p9', kind: 'news', template: 'classic', title: 'Post nine', state, createdAt: '2026-11-05T10:00:00Z', slides: 4, lastError: null,
  spec: { kind: 'news', template: 'classic', slides: SL, caption: 'A caption that is long enough to be valid here.', hashtags: ['#AI'], hookOptions: [] },
  slideFiles: SL.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })), slideText: SL.map((s) => [s.hook ?? s.heading ?? s.headline]), renderIssues: [],
  evidence: [{ title: 'A source', publisher: 'Pub', url: 'https://example.com/a' }], igUrl: 'https://www.instagram.com/p/x/', igPostedAt: '2026-11-05T10:00:00Z', ytUrl: null, fbUrl: null, igState: null, fbState: null,
  instagram: { ready: true, missing: [] }, facebook: { ready: false, missing: [] }, job: null, value: null, ...extra,
});

test('the slide limit sentence is its own paragraph below the status box, not inside the narrow strip column', () => {
  const markup = text(detailHtml(A.buildDetail(detail('published'), { options: null }), { selected: 0 }));
  const left = markup.slice(markup.indexOf('class="pp-pleft"'), markup.indexOf('class="pp-pstage"'));
  assert.ok(!left.includes('slides of'), 'the strip column holds only the strip');
  assert.match(markup, /<p class="small pp-muted pp-plimits">4 of 9 slides\. A post can have 4 to 9\.<\/p>/);
  assert.ok(markup.indexOf('pp-plimits') < markup.indexOf('pp-pgrid3'));
  assert.match(read('public/v2/css/features/posts.css'), /\.pp-plimits \{[^}]*margin/);
});

// Real-data preview of wave 4: at 9 slides the line read "9 of 9 slides · 4 to 9 allowed A post has at most 9 slides." (two sentences run together, the second saying the first again).
test('the slide limit line is clean sentences, also when the post is full (no run-on, nothing said twice)', () => {
  const full = Array.from({ length: 9 }, (_, i) => (i === 0 ? { type: 'cover', badge: 'B', hook: 'Hook here', sub: 'Sub' } : i === 8 ? { type: 'cta', headline: 'Q', sub: 'S' } : { type: 'point', heading: `Point ${i}`, body: `Body ${i}`, teaser: null }));
  const markup = text(detailHtml(A.buildDetail(detail('review', { slides: 9, spec: { ...detail('review').spec, slides: full } }), { options: null }), { selected: 0 }));
  const line = markup.match(/<p class="small pp-muted pp-plimits">([^<]*)<\/p>/)?.[1] ?? '';
  assert.equal(line, '9 of 9 slides. That is the most a post can have.');
  const normal = text(detailHtml(A.buildDetail(detail('review'), { options: null }), { selected: 0 })).match(/<p class="small pp-muted pp-plimits">([^<]*)<\/p>/)?.[1] ?? '';
  for (const l of [line, normal]) {
    assert.doesNotMatch(l, /allowed [A-Z]|·/, `no run-on and no dot between sentences: "${l}"`);
    assert.ok(l.split('. ').length <= 2 && l.endsWith('.'), `two short sentences: "${l}"`);
  }
});

test('source links, Download slide and Open the post are pp-link, and pp-link is a 44 px target on a phone', () => {
  const markup = text(detailHtml(A.buildDetail(detail('published'), { options: null }), { selected: 0 }));
  assert.match(markup, /<a class="pp-link" href="https:\/\/example\.com\/a"/);
  assert.match(markup, /<a class="pp-link" href="\/files\/a\/0\.jpg" download/);
  assert.match(markup, /<a class="pp-link" href="https:\/\/www\.instagram\.com\/p\/x\/"/);
  const css = read('public/v2/css/features/posts.css');
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.pp-link \{[^}]*min-height: var\(--pp-target\)/);
  const view = read('public/v2/features/posts/detail.view.js');
  for (const m of view.matchAll(/<a href="\$\{[^}]+\}"[^>]*target="_blank"/g)) assert.fail(`an external link without pp-link: ${m[0]}`);
});

// ---------- 5. Show more on a phone ----------
test('buildList can show the first N posts; the counts stay the totals and nothing is hidden without saying so', () => {
  const rows = Array.from({ length: 14 }, (_, i) => row(i));
  const all = A.buildList(rows);
  assert.equal(all.cards.length, 14);
  assert.equal(all.hidden, 0);
  const some = A.buildList(rows, { limit: 6 });
  assert.equal(some.cards.length, 6);
  assert.equal(some.hidden, 8);
  assert.equal(some.counts.all, 14, 'the count is the total');
  assert.equal(A.buildList(rows, { limit: 20 }).hidden, 0);
  const markup = text(listHtml(some, {}));
  assert.match(markup, /data-action="show-more"[^>]*>[^<]*Show 8 more</);
  assert.doesNotMatch(text(listHtml(all, {})), /show-more/);
});

test('controller: on a phone the list starts with 6 posts and Show more adds 6 more until none are left', async () => {
  const { page, click } = stubPage();
  const said = [];
  const rows = Array.from({ length: 14 }, (_, i) => row(i));
  await render(page, [], {}, baseDeps({ phone: () => true, say: (k, t) => said.push(t), loadList: async () => ({ rows, options: null }) }));
  const cards = () => (page.innerHTML.match(/<li class="pp-pcard[ "]/g) ?? []).length;
  assert.equal(cards(), 6);
  assert.ok(page.innerHTML.includes('Show 8 more'));
  await click({ 'data-action': 'show-more' });
  assert.equal(cards(), 12);
  assert.ok(page.innerHTML.includes('Show 2 more'));
  await click({ 'data-action': 'show-more' });
  assert.equal(cards(), 14);
  assert.ok(!page.innerHTML.includes('show-more'));
  assert.ok(said.includes('6 more posts shown') || said.some((t) => /more posts? shown/.test(t)));
});

test('controller: on a laptop every post is shown and there is no Show more', async () => {
  const { page } = stubPage();
  const rows = Array.from({ length: 14 }, (_, i) => row(i));
  await render(page, [], {}, baseDeps({ loadList: async () => ({ rows, options: null }) }));
  assert.equal((page.innerHTML.match(/<li class="pp-pcard[ "]/g) ?? []).length, 14);
  assert.ok(!page.innerHTML.includes('show-more'));
});

test('every details with a summary in the list view also has the 44 px summary rule', () => {
  const css = read('public/v2/css/features/posts.css');
  assert.match(css, /\.pp-tech > summary \{[^}]*min-height: var\(--pp-target\)/);
});
