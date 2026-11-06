// R4-V2 P6-B1 fix round (Sonnet review H5, L6, L8, H4-style). Dependency-free: node built-ins only.
// - H5: with unsaved slide text or caption, Approve / Publish to Instagram / Publish to Facebook must not run (the server would act on the OLD text
//   while the screen shows the new one). The primary is switched off with a visible reason, and the controller refuses even if the click arrives.
// - L6: /api/image-posts is capped at 60 (src/web/api-imageposts.js); at the cap the page says "60 or more", never a plain 60.
// - L8: the post page goes h1 then h2, never straight to h3.
// - H4-style: every failure or result sentence is visible text on the page (or a toast), not only a screen-reader announcement.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const A = await import('../public/v2/features/posts/posts.api.js');
const { listHtml } = await import('../public/v2/features/posts/list.view.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { render } = await import('../public/v2/features/posts/posts.route.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');

const SLIDES = [
  { type: 'cover', badge: 'AI TRICK', hook: 'Use *Gmail* search like a pro', sub: 'Three operators that save an hour' },
  { type: 'point', heading: 'Find mail from one person', body: 'Type from:name in the search box.', teaser: 'Next: dates' },
  { type: 'steps', heading: 'Three steps', steps: ['Open Gmail', 'Type from:', 'Press Enter'] },
  { type: 'point', heading: 'Why it works', body: 'Search is faster than folders.' },
  { type: 'cta', headline: 'Which trick do you use?', sub: 'Tell me below' },
];
const detail = (state, extra = {}) => ({
  id: 'p9', kind: 'daily', template: 'chat', title: 'Post nine', state, createdAt: '2026-11-05T10:00:00Z', slides: SLIDES.length, lastError: null,
  spec: { kind: 'daily', template: 'chat', slides: SLIDES, caption: 'Three Gmail tricks that save time every week. Save this post for later.', hashtags: ['#AI'], hookOptions: [] },
  slideFiles: SLIDES.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })),
  slideText: SLIDES.map((s) => [s.hook ?? s.heading ?? s.headline]), renderIssues: [], evidence: [{ title: 'A source', publisher: 'Pub', url: 'https://example.com/a' }], igUrl: null, ytUrl: null, fbUrl: null, igState: null, fbState: null,
  instagram: { ready: true, missing: [], via: 'quick' }, facebook: { ready: true, missing: [], page: 'My Page' }, job: null, value: null, ...extra,
});
const OPTIONS = { templates: [] };
const model = (state, extra) => A.buildDetail(detail(state, extra), { options: OPTIONS });
const text = (m) => String(m);

// ---------- H5: unsaved edits ----------
test('unsavedChanges counts only text that differs from the saved post', () => {
  const m = model('review');
  assert.deepEqual(A.unsavedChanges(m, {}), { slides: 0, caption: false, count: 0 });
  assert.equal(A.unsavedChanges(m, { drafts: { 1: { heading: 'Find mail from one person' } } }).count, 0, 'typing the same text back is not a change');
  assert.deepEqual(A.unsavedChanges(m, { drafts: { 1: { heading: 'A better headline' }, 3: { body: 'Changed', heading: 'Why it works' } } }), { slides: 2, caption: false, count: 2 });
  assert.equal(A.unsavedChanges(m, { caption: { text: m.caption.text, tags: [...m.caption.tags] } }).count, 0);
  assert.equal(A.unsavedChanges(m, { caption: { text: 'New caption text that is long enough', tags: m.caption.tags } }).caption, true);
  assert.equal(A.unsavedChanges(m, { caption: { text: m.caption.text, tags: ['#AI', '#New'] } }).caption, true, 'a new hashtag is a change');
});

test('with unsaved text the primary button is switched off and a visible reason sits beside it (Approve, Publish and Facebook)', () => {
  const dirty = { drafts: { 1: { heading: 'A better headline' } } };
  const review = text(detailHtml(model('review'), dirty));
  assert.match(review, /data-action="approve"[^>]*aria-disabled="true"/);
  assert.ok(review.includes(S.posts.actions.unsaved), 'the reason is on the page');
  const approved = text(detailHtml(model('approved'), dirty));
  assert.match(approved, /data-action="publish"[^>]*aria-disabled="true"/);
  assert.match(approved, /data-action="publish-facebook"[^>]*aria-disabled="true"/);
  assert.ok(approved.includes(S.posts.actions.unsaved));
  const clean = text(detailHtml(model('approved'), {}));
  assert.doesNotMatch(clean, /data-action="publish"[^>]*aria-disabled/);
  assert.doesNotMatch(clean, /data-action="publish-facebook"[^>]*aria-disabled/);
  assert.ok(!clean.includes(S.posts.actions.unsaved));
});

function stubPage() {
  const listeners = {};
  const docStub = { activeElement: null, documentElement: { dataset: {} }, querySelector: () => null, addEventListener() {}, removeEventListener() {}, defaultView: { location: { hash: '' }, history: null, matchMedia: () => ({ matches: false }) } };
  const page = { innerHTML: '', ownerDocument: docStub, contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } };
  const control = (attrs) => ({ tagName: 'BUTTON', getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs, setAttribute() {}, removeAttribute() {} });
  return {
    page,
    click: (attrs) => listeners.click[0]({ target: { closest: () => control(attrs) }, preventDefault() {} }),
    typeSlide: (key, value) => listeners.input[0]({ target: { getAttribute: (n) => (n === 'data-slide-field' ? key : null), hasAttribute: () => false, value } }),
    typeCaption: (value) => listeners.input[0]({ target: { getAttribute: () => null, hasAttribute: (n) => n === 'data-caption', dataset: {}, value } }),
  };
}

function deps(state, over = {}) {
  const log = { sent: [], said: [], toasts: [] };
  const jobs = { fns: [], subscribe(fn) { jobs.fns.push(fn); return () => {}; } };
  return {
    log, jobs,
    deps: {
      loadDetail: async () => ({ post: JSON.parse(JSON.stringify(detail(state))), options: OPTIONS }),
      send: async (name, id, body) => { log.sent.push([name, id, body]); return { post: { id: 'p10' } }; },
      say: (kind, t) => log.said.push([kind, t]), toast: (t) => log.toasts.push(t), go() {}, jobs,
      timers: { setTimeout: () => 0, clearTimeout() {} }, phone: () => false, appData: { store: { get: () => ({ snapshot: null }) } }, ...over,
    },
  };
}

for (const [state, action] of [['review', 'approve'], ['approved', 'publish'], ['approved', 'publish-facebook']]) {
  test(`controller: ${action} with unsaved slide text sends nothing and says why on the page`, async () => {
    const { page, click, typeSlide } = stubPage();
    const { deps: d, log } = deps(state);
    await render(page, ['p9'], {}, d);
    typeSlide('heading', 'A better headline');
    await click({ 'data-action': action });
    assert.equal(log.sent.length, 0, 'nothing was sent');
    assert.ok(page.innerHTML.includes(S.posts.actions.unsaved), 'the reason is visible on the page');
    assert.equal(log.said.at(-1)[0], 'assertive');
  });

  test(`controller: ${action} with an unsaved caption sends nothing; after the caption is saved it goes through`, async () => {
    const { page, click, typeCaption } = stubPage();
    const { deps: d, log } = deps(state);
    await render(page, ['p9'], {}, d);
    typeCaption('A new caption that is long enough to be valid.');
    await click({ 'data-action': action });
    assert.equal(log.sent.length, 0);
    assert.ok(page.innerHTML.includes(S.posts.actions.unsaved));
    await click({ 'data-action': 'caption-save' });
    assert.equal(log.sent[0][0], 'caption');
    await click({ 'data-action': action });
    assert.equal(log.sent.at(-1)[0], action === 'publish-facebook' ? 'publishFacebook' : action, 'with nothing unsaved the action runs');
  });
}

// ---------- L6: the 60 cap ----------
test('the list cap is the server\'s 60, and at the cap the page says "60 or more"', () => {
  assert.match(fs.readFileSync(path.join(root, 'src/web/api-imageposts.js'), 'utf8'), /limit: 60\b/);
  assert.equal(A.LIMITS.listCap, 60);
  const row = (i) => ({ id: `p${i}`, kind: 'daily', template: 'chat', title: `Post ${i}`, state: 'review', slides: 5, slideImages: [], createdAt: '2026-11-01T10:00:00Z' });
  const full = A.buildList(Array.from({ length: 60 }, (_, i) => row(i)));
  assert.equal(full.capped, true);
  const markup = text(listHtml(full, {}));
  assert.ok(markup.includes('60 or more posts in total'), 'the total is not a plain 60');
  assert.match(markup, /<span class="num">60\+<\/span>/, 'the All number says 60+');
  assert.ok(markup.includes(S.posts.summary.capNote), 'and a note says only the newest 60 are shown');
  const few = A.buildList(Array.from({ length: 59 }, (_, i) => row(i)));
  assert.equal(few.capped, false);
  const plain = text(listHtml(few, {}));
  assert.ok(plain.includes('59 posts in total'));
  assert.doesNotMatch(plain, /60 or more|60\+/);
});

// ---------- L8: heading levels ----------
test('the post page goes h1 then h2: no heading level is skipped', () => {
  for (const [state, extra, ui] of [['review', {}, {}], ['approved', {}, { open: true }], ['published', { igPostedAt: '2026-11-05T10:00:00Z' }, {}]]) {
    const levels = [...text(detailHtml(model(state, extra), ui)).matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
    assert.equal(levels[0], 1, state);
    let top = 1;
    for (const l of levels) { assert.ok(l <= top + 1, `${state}: h${l} after h${top} skips a level`); top = Math.max(top, l); }
  }
  const readonly = text(detailHtml(model('published'), {}));
  assert.match(readonly, /<h2[^>]*>Sources/, 'sources is an h2');
  assert.match(readonly, /<h2[^>]*>Caption and hashtags/);
});

// ---------- H4-style: everything he must know is visible text ----------
test('a list that cannot refresh shows the problem on the page even when posts are already there', async () => {
  const { page } = stubPage();
  let fail = false;
  const { deps: d, jobs } = deps('review', {
    loadList: async () => { if (fail) throw new Error('down'); return { rows: [{ id: 'p1', kind: 'daily', template: 'chat', title: 'One', state: 'review', slides: 5, slideImages: [], createdAt: '2026-11-01T10:00:00Z' }], options: null }; },
  });
  await render(page, [], {}, d);
  assert.ok(!page.innerHTML.includes(S.posts.list.loadFailed));
  fail = true;
  await jobs.fns[0]({ type: 'change', started: [{ type: 'imagepost.make' }], finished: [] });
  assert.ok(page.innerHTML.includes(S.posts.list.loadFailed), 'the sentence is on the page, not only announced');
  assert.match(page.innerHTML, /One/, 'the posts stay');
});

test('a post that cannot refresh shows the problem on the page and keeps the post', async () => {
  const { page } = stubPage();
  let fail = false;
  const { deps: d, jobs } = deps('review', { loadDetail: async () => { if (fail) throw new Error('down'); return { post: detail('review'), options: OPTIONS }; } });
  await render(page, ['p9'], {}, d);
  fail = true;
  await jobs.fns[0]({ type: 'change', started: [], finished: [{ type: 'imagepost.make' }] });
  assert.ok(page.innerHTML.includes(S.posts.detail.loadFailed));
  assert.match(page.innerHTML, /Post nine/);
});

test('"nothing to save" and a failed copy are visible, not only announced', async () => {
  const { page, click } = stubPage();
  const { deps: d, log } = deps('review', { copy: async () => false });
  await render(page, ['p9'], {}, d);
  await click({ 'data-action': 'slide-save' });
  assert.ok(log.toasts.includes(S.posts.slide.noChange), 'shown as a toast (which also announces it)');
  await click({ 'data-action': 'copy' });
  assert.ok(page.innerHTML.includes(S.posts.caption.copyFailed), 'the failed copy is on the page');
});

test('every sentence the route announces assertively is also drawn on the page', () => {
  const src = fs.readFileSync(path.join(root, 'public/v2/features/posts/posts.route.js'), 'utf8');
  const lines = src.split('\n');
  lines.forEach((line, i) => {
    if (!/say\('assertive'/.test(line)) return;
    const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
    assert.match(near, /patch\(\{ (error|tagError)|error = |innerHTML|loadFailed|\.say\('assertive', added\.error\)/, `line ${i + 1}: ${line.trim()}`);
  });
});

// ---------- browser finding: every <summary> is a 44 px target ----------
test('every summary in the posts files has a rule with min-height var(--pp-target)', () => {
  const css = fs.readFileSync(path.join(root, 'public/v2/css/features/posts.css'), 'utf8');
  const view = fs.readFileSync(path.join(root, 'public/v2/features/posts/detail.view.js'), 'utf8');
  const parents = [...view.matchAll(/<details class="([^"]+)"[^>]*><summary/g)].map((m) => m[1]);
  assert.ok(parents.length >= 2, 'the section summary and the missing-items summary');
  for (const cls of parents) {
    const main = cls.split(' ').find((c) => c.startsWith('pp-'));
    assert.ok(main, `${cls}: a details with a pp- class`);
    const rule = css.split('\n').find((l) => l.includes(`.${main} > summary {`));
    assert.ok(rule && /min-height: var\(--pp-target\)/.test(rule), `${main} > summary has the 44 px target`);
  }
});
