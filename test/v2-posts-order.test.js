// Wave 4, parity row 1: reorder and duplicate slides on an Image post in v2. Dependency-free: node built-ins only.
// - the rules the page shows before it asks (cover first, last stays last, 4 to 9, the look's order) mirror the server's words (src/imageposts/edits.js)
// - Move slide N up / down and Duplicate slide N are 44 px labelled buttons, off with a visible reason when they cannot work, and off while text is unsaved
// - the result is a visible line, the selection and the focus follow the moved slide, a refusal is visible text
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
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');
const { render } = await import('../public/v2/features/posts/posts.route.js');
const { STRINGS: S } = await import('../public/v2/strings/en.js');
const T = S.posts;

const point = (n) => ({ type: 'point', heading: `Point ${n}`, body: `Body ${n}`, teaser: null });
const CLASSIC = [{ type: 'cover', badge: 'B', hook: 'Hook here', sub: 'Sub' }, point(1), point(2), point(3), point(4), { type: 'cta', headline: 'Q', sub: 'S' }];
const QUIZ = [{ type: 'cover', badge: 'B', hook: 'H', options: ['A', 'B'] }, { type: 'answer', answer: 'A', word: 'W', body: 'B' }, { type: 'list', heading: 'L', items: ['a', 'b'] }, { type: 'cta', headline: 'Q', sub: null }];
const TOP3 = [{ type: 'cover', badge: 'B', hook: 'H' }, { type: 'rank', rank: 3, name: 'x' }, { type: 'rank', rank: 2, name: 'y' }, { type: 'rank', rank: 1, name: 'z' }, { type: 'list', heading: 'L', items: ['a', 'b'] }, { type: 'cta', headline: 'Q', sub: null }];
const MISTAKE = [{ type: 'cover', badge: 'B', hook: 'H' }, { type: 'example', tone: 'bad', label: 'a', text: 'b' }, { type: 'example', tone: 'good', label: 'c', text: 'd' }, { type: 'prompt', label: 'p', prompt: 'q' }, { type: 'cta', headline: 'Q', sub: null }];

const detail = (state, slides = CLASSIC, template = 'classic', extra = {}) => ({
  id: 'p9', kind: 'work', template, title: 'Post nine', state, createdAt: '2026-11-05T10:00:00Z', slides: slides.length, lastError: null,
  spec: { kind: 'work', template, slides, caption: 'A caption that is long enough to be valid here.', hashtags: ['#AI'], hookOptions: [] },
  slideFiles: slides.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })), slideText: slides.map((s) => [s.hook ?? s.heading ?? s.headline ?? s.type]),
  renderIssues: [], evidence: [], igUrl: null, ytUrl: null, fbUrl: null, igState: null, fbState: null, instagram: { ready: true, missing: [] }, facebook: { ready: false, missing: [] }, job: null, value: null, ...extra,
});
const model = (state, slides, template, extra) => A.buildDetail(detail(state, slides, template, extra), { options: null });
const text = (m) => String(m);

// ---------- the rules ----------
test('slideRules: Move up, Move down and Duplicate for each slide, with the reason when not', () => {
  const r = A.slideRules(CLASSIC, 'classic');
  assert.deepEqual([r[0].up.ok, r[0].down.ok, r[0].copy.ok], [false, false, false], 'the cover');
  assert.equal(r[0].up.reason, T.slide.locked);
  assert.deepEqual([r[5].up.ok, r[5].down.ok, r[5].copy.ok], [false, false, false], 'the last slide');
  assert.deepEqual([r[1].up.ok, r[1].down.ok, r[1].copy.ok], [false, true, true]);
  assert.equal(r[1].up.reason, T.slide.firstStays);
  assert.deepEqual([r[4].up.ok, r[4].down.ok], [true, false]);
  assert.equal(r[4].down.reason, T.slide.lastStays);
  assert.deepEqual([r[2].up.ok, r[2].down.ok, r[2].copy.ok], [true, true, true]);
  assert.equal(r[2].up.reason, null);
});

test('slideRules: nine slides cannot be copied, and the reason says why', () => {
  const nine = [CLASSIC[0], ...Array.from({ length: 7 }, (_, i) => point(i + 1)), CLASSIC.at(-1)];
  const r = A.slideRules(nine, 'classic');
  assert.equal(r[3].copy.ok, false);
  assert.equal(r[3].copy.reason, 'A post has at most 9 slides.');
  assert.equal(r[3].up.ok, true, 'moving is still fine at nine');
});

test('slideRules: a look that needs an order says so (answer second, rank slides, wrong example first)', () => {
  const quiz = A.slideRules(QUIZ, 'quiz');
  assert.deepEqual([quiz[1].up.ok, quiz[1].down.ok, quiz[1].copy.ok], [false, false, false], 'the answer');
  assert.equal(quiz[2].up.ok, false, 'nothing moves in front of the answer');
  assert.equal(quiz[2].up.reason, T.slide.pins.move.quiz);
  assert.equal(quiz[1].copy.reason, T.slide.pins.copy.quiz);
  const top3 = A.slideRules(TOP3, 'top3');
  assert.equal(top3[2].down.ok, false);
  assert.equal(top3[4].up.ok, false, 'the list cannot move in front of rank 1');
  assert.equal(top3[4].up.reason, T.slide.pins.move.top3);
  assert.equal(top3[3].copy.reason, T.slide.pins.copy.top3);
  const mistake = A.slideRules(MISTAKE, 'mistake');
  assert.equal(mistake[1].down.ok, false, 'the examples do not swap');
  assert.equal(mistake[3].up.ok, true, 'the prompt can move up');
  assert.equal(mistake[2].copy.reason, T.slide.pins.copy.mistake);
  assert.equal(A.slideRules(MISTAKE, 'classic')[1].down.ok, true, 'without that look there is no such rule');
});

test('the words the page shows for those rules are the words the server says', () => {
  const server = read('src/imageposts/edits.js');
  const all = [T.slide.locked, T.slide.copyEnds, ...Object.values(T.slide.pins.move), ...Object.values(T.slide.pins.copy)];
  for (const sentence of all) assert.ok(server.includes(sentence), `edits.js says: ${sentence}`);
  assert.ok(server.includes('A post has at most ${MAX_SLIDES} slides.') && T.slide.atMax === 'A post has at most {max} slides.');
});

test('the model carries the rules for every slide', () => {
  const m = model('review', QUIZ, 'quiz');
  assert.equal(m.slides[2].moves.up.ok, false);
  assert.equal(m.slides[2].moves.down.ok, false, "slide 3 of 4 is the last one before the call to action");
  assert.equal(model('review').slides[2].moves.copy.ok, true);
});

// ---------- the buttons ----------
const buttons = (markup) => ({
  up: /<button[^>]*data-action="slide-up"[^>]*>/.exec(markup)?.[0],
  down: /<button[^>]*data-action="slide-down"[^>]*>/.exec(markup)?.[0],
  copy: /<button[^>]*data-action="slide-copy"[^>]*>/.exec(markup)?.[0],
});

test('the slide actions: Move slide 3 up, Move slide 3 down, Duplicate slide 3, as visible labels', () => {
  const markup = text(detailHtml(model('review'), { selected: 2 }));
  assert.match(markup, /data-action="slide-up"[^>]*>Move slide 3 up</);
  assert.match(markup, /data-action="slide-down"[^>]*>Move slide 3 down</);
  assert.match(markup, /data-action="slide-copy"[^>]*>Duplicate slide 3</);
  const b = buttons(markup);
  for (const tag of Object.values(b)) assert.doesNotMatch(tag, /aria-disabled/, 'all three work on slide 3');
  assert.equal((markup.match(/btn-neo|btn-primary/g) ?? []).length, 1, 'still one primary');
});

test('a button that cannot work is aria-disabled and its reason is visible text it points to', () => {
  const cover = text(detailHtml(model('review'), { selected: 0 }));
  const b = buttons(cover);
  for (const tag of Object.values(b)) {
    assert.match(tag, /aria-disabled="true"/);
    assert.match(tag, /aria-describedby="pp-ptool-why"/);
  }
  assert.match(cover, /<p[^>]*id="pp-ptool-why"[^>]*>[^<]*The cover stays first and the last slide stays last\./);
  const second = text(detailHtml(model('review'), { selected: 1 }));
  assert.match(buttons(second).up, /aria-disabled="true"/);
  assert.doesNotMatch(buttons(second).down, /aria-disabled/);
  assert.match(second, /id="pp-ptool-why"[^>]*>[^<]*The cover stays first\./);
});

test('a post that cannot be edited has no slide actions; with unsaved text they are off with the reason (the earlier guard still holds)', () => {
  assert.doesNotMatch(text(detailHtml(model('published'), { selected: 2 })), /slide-up|slide-down|slide-copy/);
  const dirty = text(detailHtml(model('review'), { selected: 2, drafts: { 2: { heading: 'A better one' } } }));
  for (const tag of Object.values(buttons(dirty))) assert.match(tag, /aria-disabled="true"/);
  assert.ok(dirty.includes(T.actions.unsaved));
  const busy = text(detailHtml(model('review', CLASSIC, 'classic', { job: { id: 'j', type: 'imagepost.make', status: 'running' } }), { selected: 2 }));
  assert.doesNotMatch(busy, /slide-up/);
});

test('the shot slide keeps its Remove button next to the new ones', () => {
  const withShot = [CLASSIC[0], point(1), { type: 'shot', assetId: 'ast_abc123', heading: 'S', caption: 'c' }, point(2), CLASSIC.at(-1)];
  const markup = text(detailHtml(model('review', withShot), { selected: 2 }));
  assert.match(markup, /data-action="slide-remove"/);
  assert.match(markup, /data-action="slide-up"/);
  assert.match(text(detailHtml(model('review'), { selected: 2 })), /^(?!.*slide-remove)/s, 'a written slide has no Remove');
});

test('a visible result line sits with the slide actions', () => {
  const markup = text(detailHtml(model('review'), { selected: 1, result: 'Slide 3 moved up. It is now slide 2 of 6.' }));
  assert.match(markup, /<p class="small pp-result">Slide 3 moved up\. It is now slide 2 of 6\.<\/p>/);
  assert.doesNotMatch(text(detailHtml(model('review'), { selected: 1 })), /pp-result/);
});

// ---------- the controller ----------
function stubPage(focused) {
  const listeners = {};
  const button = { getAttribute: (n) => ({ 'data-action': 'slide-up' })[n] ?? null, hasAttribute: (n) => n === 'data-action', id: '' };
  const docStub = { activeElement: button, documentElement: { dataset: {} }, body: {}, querySelector: () => null, addEventListener() {}, removeEventListener() {}, createElement: () => ({}), defaultView: { location: { hash: '' }, history: null, matchMedia: () => ({ matches: false }) } };
  const page = {
    innerHTML: '', ownerDocument: docStub, contains: () => true, setAttribute() {}, querySelectorAll: () => [],
    querySelector: (sel) => (sel.startsWith('.pp-pthumb') ? { focus: () => focused.push(sel) } : null),
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
  };
  const control = (attrs) => ({ tagName: 'BUTTON', getAttribute: (n) => attrs[n] ?? null, hasAttribute: (n) => n in attrs, setAttribute() {}, removeAttribute() {} });
  return {
    page,
    click: (attrs) => listeners.click[0]({ target: { closest: () => control(attrs) }, preventDefault() {} }),
    type: (key, value) => listeners.input[0]({ target: { getAttribute: (n) => (n === 'data-slide-field' ? key : null), hasAttribute: () => false, value } }),
  };
}

function deps(over = {}) {
  const log = { sent: [], said: [], toasts: [], toastOpts: [], focused: [] };
  let slides = CLASSIC;
  const d = {
    loadDetail: async () => ({ post: JSON.parse(JSON.stringify(detail('generating', slides, 'classic', { job: { id: 'j', type: 'imagepost.make', status: 'running' } }))), options: null }),
    send: async (name, id, body) => { log.sent.push([name, id, body]); return { post: { id } }; },
    say: (kind, t) => log.said.push([kind, t]), toast: (t, o) => { log.toasts.push(t); log.toastOpts.push(o); }, go() {}, jobs: { subscribe: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout() {} },
    phone: () => false, appData: { store: { get: () => ({ snapshot: null }) } }, ...over,
  };
  return { d, log, setSlides: (s) => { slides = s; } };
}

async function opened(over) {
  const focused = [];
  const { page, click, type } = stubPage(focused);
  const { d, log } = deps({ loadDetail: async () => ({ post: detail('review'), options: null }), ...over });
  await render(page, ['p9'], {}, d);
  await click({ 'data-action': 'pslide', 'data-i': '2' });
  return { page, click, type, log, focused };
}

test('controller: Move slide 3 up asks the server for index 2 to 1, selects slide 2, shows the result and focuses the moved slide', async () => {
  const { page, click, log, focused } = await opened();
  await click({ 'data-action': 'slide-up' });
  assert.deepEqual(log.sent[0], ['moveSlide', 'p9', { index: 2, to: 1 }]);
  assert.match(page.innerHTML, /Slide 3 moved up\. It is now slide 2 of 6\./);
  assert.match(page.innerHTML, /<button class="pp-pthumb"[^>]*data-i="1"[^>]*aria-current="true"/, 'the moved slide is the selected one');
  assert.ok(focused.at(-1).startsWith('.pp-pthumb'), 'focus follows the moved slide');
  assert.ok(log.toasts.some((t) => /moved up/.test(t)), 'and it is announced');
});

test('controller: Move slide 3 down and Duplicate slide 3 send the right numbers and select the slide where it is now', async () => {
  const down = await opened();
  await down.click({ 'data-action': 'slide-down' });
  assert.deepEqual(down.log.sent[0], ['moveSlide', 'p9', { index: 2, to: 3 }]);
  assert.match(down.page.innerHTML, /Slide 3 moved down\. It is now slide 4 of 6\./);
  assert.match(down.page.innerHTML, /data-i="3"[^>]*aria-current="true"/);
  const copy = await opened();
  await copy.click({ 'data-action': 'slide-copy' });
  assert.deepEqual(copy.log.sent[0], ['duplicateSlide', 'p9', { index: 2 }]);
  assert.match(copy.page.innerHTML, /Slide 3 copied\. The copy is slide 4 of 7\./);
  assert.match(copy.page.innerHTML, /data-i="3"[^>]*aria-current="true"/, 'the copy is selected');
});

test('controller: with unsaved text nothing is moved or copied, and the page says why', async () => {
  for (const action of ['slide-up', 'slide-down', 'slide-copy']) {
    const { page, click, type, log } = await opened();
    type('heading', 'A better headline');
    await click({ 'data-action': action });
    assert.equal(log.sent.length, 0, action);
    assert.ok(page.innerHTML.includes(T.actions.unsaved), `${action}: the reason is visible`);
  }
});

test('controller: a refusal from the server is plain visible text and the selection stays', async () => {
  const { page, click, log } = await opened({ send: async () => { throw Object.assign(new Error('In a Quiz post the answer slide stays second.'), { hint: null }); } });
  await click({ 'data-action': 'slide-up' });
  assert.ok(page.innerHTML.includes('In a Quiz post the answer slide stays second.'));
  assert.doesNotMatch(page.innerHTML, /moved up/);
  assert.equal(log.said.at(-1)[0], 'assertive');
  assert.match(page.innerHTML, /data-i="2"[^>]*aria-current="true"/, 'nothing moved, so slide 3 is still the one selected');
});

test('controller: a button that cannot work does nothing even if the click arrives', async () => {
  const focused = [];
  const { page, click } = stubPage(focused);
  const { d, log } = deps({ loadDetail: async () => ({ post: detail('review'), options: null }) });
  await render(page, ['p9'], {}, d);
  await click({ 'data-action': 'slide-up', 'aria-disabled': 'true' });
  assert.equal(log.sent.length, 0);
});

// ---------- Undo of a copy (wave 4 review): Duplicate slide N must be reversible ----------
test('controller: Duplicate slide 3 raises a toast with Undo; Undo takes exactly that copy back (slide 4), selects slide 3 again and says so', async () => {
  const { page, click, log } = await opened();
  await click({ 'data-action': 'slide-copy' });
  const opts = log.toastOpts.at(-1);
  assert.equal(opts.undo.label, 'Undo');
  assert.equal(opts.announce, 'Slide 3 copied. The copy is slide 4 of 7.', 'the words are announced');
  await opts.undo.onUndo();
  assert.deepEqual(log.sent.at(-1), ['removeCopy', 'p9', { index: 3 }], 'the copy that was just made (0-based 3), nothing else');
  assert.match(page.innerHTML, /The copy of slide 3 was removed\./);
  assert.match(page.innerHTML, /data-i="2"[^>]*aria-current="true"/, 'the original is the selected slide again');
  assert.ok(log.toasts.includes('The copy of slide 3 was removed.'));
});

test('controller: only a copy gets an Undo: moving a slide raises no Undo', async () => {
  const { click, log } = await opened();
  await click({ 'data-action': 'slide-up' });
  assert.equal(log.toastOpts.at(-1)?.undo, undefined);
});

test('controller: Undo with unsaved text sends nothing and says to save first', async () => {
  const { page, click, type, log } = await opened();
  await click({ 'data-action': 'slide-copy' });
  const { undo } = log.toastOpts.at(-1);
  type('heading', 'A better headline');
  await undo.onUndo();
  assert.equal(log.sent.filter(([name]) => name === 'removeCopy').length, 0);
  assert.ok(page.innerHTML.includes(T.actions.unsaved));
});

test('controller: Undo pressed while the pictures are still being drawn waits for them (one change at a time), then takes the copy back', async () => {
  let state = 'review';
  const running = { id: 'j', type: 'imagepost.make', status: 'running' };
  const { page, click, log } = await opened({ loadDetail: async () => ({ post: detail(state, CLASSIC, 'classic', state === 'generating' ? { job: running } : {}), options: null }) });
  state = 'generating'; // the redraw after the copy
  await click({ 'data-action': 'slide-copy' });
  const { undo } = log.toastOpts.at(-1);
  await undo.onUndo();
  assert.equal(log.sent.filter(([name]) => name === 'removeCopy').length, 0, 'not yet: the server would say it is still being made');
  assert.equal(log.said.at(-1)[0], 'polite');
  assert.match(log.said.at(-1)[1], /being drawn/);
  state = 'review'; // the redraw finished; the page reads the post again
  await click({ 'data-action': 'retry' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(log.sent.filter(([name]) => name === 'removeCopy'), [['removeCopy', 'p9', { index: 3 }]], 'now it goes, once');
  assert.match(page.innerHTML, /The copy of slide 3 was removed\./);
});

test('controller: if the server refuses the Undo (the copy was changed) the refusal is visible text and nothing else changes', async () => {
  const refuse = 'Only an unchanged copy of a slide can be taken back. This slide has no copy next to it, or it was changed after it was copied.';
  const { page, click, log } = await opened({ send: async (name, id, body) => { if (name === 'removeCopy') throw Object.assign(new Error(refuse), { hint: null }); return { post: { id } }; } });
  await click({ 'data-action': 'slide-copy' });
  await log.toastOpts.at(-1).undo.onUndo();
  assert.ok(page.innerHTML.includes(refuse));
  assert.equal(log.said.at(-1)[0], 'assertive');
});

// ---------- css, strings, files ----------
test('the slide actions are 44 px targets on a phone and the result line has a style', () => {
  const css = read('public/v2/css/features/posts.css');
  assert.match(css, /\.pp-ptools \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.pp-result \{/);
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.pp-ptools \.btn \{[^}]*min-height: var\(--pp-target\)/);
});

test('every word of the new buttons and lines is in the posts block, in simple English', () => {
  for (const key of ['up', 'down', 'copy', 'firstStays', 'lastStays', 'copyEnds', 'movedUp', 'movedDown', 'copied']) assert.equal(typeof T.slide[key], 'string', key);
  assert.equal(T.slide.up, 'Move slide {n} up');
  assert.deepEqual(Object.keys(T.slide.pins.move).sort(), ['mistake', 'quiz', 'top3']);
  assert.deepEqual(Object.keys(T.slide.pins.copy).sort(), ['mistake', 'quiz', 'top3']);
});

// ---------- phone pass (R4-PHONE-PASS-PLAN: list rows, thumb reach of the primary, the keyboard over the caption) ----------
test('phone: the list is one column of compact rows (a small stack beside the text)', () => {
  const css = read('public/v2/css/features/posts.css');
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.pp-pgrid \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(phone, /\.pp-pcard-link \{[^}]*grid-template-columns: [\d.]+rem minmax\(0, 1fr\)/);
  assert.match(phone, /\.pp-pcard-link \.pp-stack \{[^}]*grid-row: 1 \/ span 3/);
});

test('phone: the one primary (Approve, Publish) sits in the thumb zone above the bottom bar, and steps aside while a field is being typed in', () => {
  const css = read('public/v2/css/features/posts.css');
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.pp-pdetail \.statusbox:has\(\.btn-neo\) \.btn-neo \{[^}]*position: fixed[^}]*bottom: calc\(var\(--pp-bottomnav-h\)/);
  assert.match(phone, /\.pp-pdetail:has\(\.statusbox \.btn-neo\) \{[^}]*padding-bottom/);
  assert.match(phone, /\.pp-pdetail:has\(\.pp-pform :is\(input, textarea\):focus\) \.statusbox \.btn-neo \{[^}]*position: static/);
  assert.ok(!/\.pp-pdetail[^{]*\{[^}]*position: fixed/.test(css.slice(0, css.indexOf('@media (max-width: 47.99rem)'))), 'on a laptop the primary is not fixed');
});

test('phone: a field being typed in keeps clear of the bottom bar and the fixed primary', () => {
  const css = read('public/v2/css/features/posts.css');
  const phone = css.slice(css.indexOf('@media (max-width: 47.99rem)'));
  assert.match(phone, /\.pp-pform :is\(textarea, \.input\) \{[^}]*scroll-margin-bottom: calc\(/);
});
