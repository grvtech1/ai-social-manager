// P09 step 4 (v2): a short guide on the post page: Checks forced open while any item fails, Approve's reason naming the first failing
// slide, "Approve anyway" for the phone-size item only, the Sources page label and limits line, the switch-off line.
import './posts-design-helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './posts-design-helpers.js';

const A = await import('../public/v2/features/posts/posts.api.js');
const { detailHtml } = await import('../public/v2/features/posts/detail.view.js');

const OFF_LINE = 'Design tools for image posts are switched off. Turn them on in Settings, AI.';
const CAVEAT = 'Slide 5 should say what can go wrong (the caveat).';
const COUNT = 'A guide has 6 slides. This one has 5.';
const SOURCE = 'Add the source the news came from.';
const CTA = 'The last slide should tell people what to do next.';
const SMALL = 'On a phone the caveat on slide 5 is too small. Make the text shorter or bigger.';
const FAINT = 'On a phone the headline on slide 2 is too faint to read. Make the text darker.';
const phone = (...issues) => ({ issues, orphans: [], unseen: [], notRun: [], ocr: { state: 'not run' }, shas: [], minPx: 10, minContrast: 3 });
const size = (slide, sentence = SMALL) => ({ slide, element: 'caveat', kind: 'size', size: 8, sentence });
const outline = (...bad) => ['count', 'caveat', 'examples', 'source', 'cta'].map((id) => (bad.find(([x]) => x === id)
  ? H.badItem(id, `${id} check`, bad.find(([x]) => x === id)[1]) : H.okItem(id, `${id} check`)));
const model = (d) => A.buildDetail(d, { options: H.OPTIONS });
const page = (d, ui = {}) => String(detailHtml(model(d), ui));
const open = (markup) => /<details class="pp-psec" id="pp-sec-checks" open/.test(markup);

test('Checks are forced open while any item fails, even when he closed them; they follow his choice when all pass', () => {
  const failing = H.guideOf('review', {}, { items: outline(['caveat', CAVEAT]) });
  assert.ok(open(page(failing, { sections: { checks: false } })));
  const clean = H.guideOf('review', {}, { items: outline() });
  assert.ok(!open(page(clean, { sections: { checks: false } })));
  assert.ok(open(page(clean, { sections: { checks: true } })));
  const phoneOnly = H.guideOf('review', {}, { items: outline(), phone: phone(size(5)) });
  assert.ok(open(page(phoneOnly, { sections: { checks: false } })), 'a phone-size miss forces it open too');
});

test('Approve is off and its reason names the first failing slide (outline first, then the phone check)', () => {
  const caveat = page(H.guideOf('review', {}, { items: outline(['caveat', CAVEAT]) }));
  assert.match(caveat, /data-action="approve"[^>]*aria-disabled="true"/);
  assert.equal(model(H.guideOf('review', {}, { items: outline(['caveat', CAVEAT]) })).design.approve.reason, CAVEAT);
  assert.equal(model(H.guideOf('review', {}, { items: outline(['count', COUNT], ['caveat', CAVEAT]) })).design.approve.reason, COUNT);
  assert.equal(model(H.guideOf('review', {}, { items: outline(), phone: phone(size(5)) })).design.approve.reason, SMALL);
  assert.equal(model(H.guideOf('review', {}, { items: outline(['cta', CTA]), phone: phone(size(5)) })).design.approve.reason, CTA);
  assert.equal(model(H.guideOf('review', {}, { items: outline() })).design.approve, null, 'nothing failing: Approve works');
});

test('"Approve anyway" is offered for the phone-size item only, never for the caveat, source or call to action', () => {
  const anyway = /data-action="approve-anyway"/;
  assert.match(page(H.guideOf('review', {}, { items: outline(), phone: phone(size(5)) })), anyway);
  for (const bad of [['caveat', CAVEAT], ['source', SOURCE], ['cta', CTA]]) {
    assert.doesNotMatch(page(H.guideOf('review', {}, { items: outline(bad), phone: phone(size(5)) })), anyway, bad[0]);
  }
  assert.doesNotMatch(page(H.guideOf('review', {}, { items: outline(), phone: phone() })), anyway, 'nothing failing');
  assert.doesNotMatch(page(H.guideOf('approved', {}, { items: outline(), phone: phone(size(5)) })), anyway, 'only before approving');
  assert.doesNotMatch(page(H.guideOf('review', {}, { items: outline(), phone: phone({ slide: 2, element: 'headline', kind: 'contrast', contrast: 2, sentence: FAINT }) })), anyway, 'a faint item is not the phone-size item');
});

test('the phone-size sentence is listed under Checks; a faint item is listed and does not block Approve', () => {
  const out = H.textOf(page(H.guideOf('review', {}, { items: outline(), phone: phone(size(5)) })));
  assert.ok(out.includes(SMALL));
  const faint = H.guideOf('review', {}, { items: outline(), phone: phone({ slide: 2, element: 'headline', kind: 'contrast', contrast: 2, sentence: FAINT }) });
  assert.ok(H.textOf(page(faint)).includes(FAINT));
  assert.equal(model(faint).design.approve, null);
});

test('Approve anyway approves with { smallText: true }; the plain Approve sends no body', async () => {
  const d = H.guideOf('review', {}, { items: outline(), phone: phone(size(5)) });
  const p = await H.openPost(d);
  await p.click('approve-anyway');
  assert.deepEqual(p.log.sent[0], ['approve', 'p1', { smallText: true }]);
  const q = await H.openPost(H.guideOf('review', {}, { items: outline() }));
  await q.click('approve');
  assert.deepEqual(q.log.sent[0], ['approve', 'p1', undefined]);
});

test('a news guide: the Sources page the app adds is labelled in the strip, and the limits line says so', () => {
  const six = H.guideOf('review', {}, { items: outline() });
  const withSources = { ...six, slideFiles: [...six.slideFiles, { n: 7, type: 'sources', png: '/files/a/6.png', jpg: '/files/a/6.jpg' }] };
  const out = page(withSources);
  assert.match(out, /Sources page \(added by the app\)/);
  assert.ok(H.textOf(out).includes('6 slides you wrote, plus a Sources page the app adds.'));
  assert.doesNotMatch(page(six), /Sources page/);
});

test('the switch off, on a guide made while it was on: the one line sits in the status box and nothing is disabled', () => {
  const d = H.guideOf('review', {}, { on: false, items: outline() });
  const out = page(d);
  assert.equal(H.textOf(out).split(OFF_LINE).length - 1, 1);
  assert.doesNotMatch(out, /aria-disabled="true"[^>]*data-action="(approve|slide-up)"|data-action="approve"[^>]*aria-disabled/);
  assert.doesNotMatch(H.textOf(page(H.guideOf('review', {}, { items: outline() }))), /switched off/);
});

test('L9: switch off, a guide with a Sources page shows only the one switch-off line: no Sources label, no guide limits line', () => {
  const six = H.guideOf('review', {}, { on: false, items: outline() });
  const out = page({ ...six, slideFiles: [...six.slideFiles, { n: 7, type: 'sources', png: '/files/a/6.png', jpg: '/files/a/6.jpg' }] });
  assert.doesNotMatch(out, /Sources page \(added by the app\)/);
  assert.ok(!H.textOf(out).includes('6 slides you wrote, plus a Sources page the app adds.'));
  assert.doesNotMatch(out, /files\/a\/6\.jpg/, 'the extra page is not drawn');
  assert.equal(H.textOf(out).split(OFF_LINE).length - 1, 1);
});

test('the phone check is not asked about for an ordinary carousel', () => {
  assert.equal(model(H.detail('review', {}, { on: true, ids: true })).design.approve, null);
});

test('Make a post sends the shape only while the design tools are on', async () => {
  const { render } = await import('../public/v2/features/posts/posts.route.js');
  async function make(designTools, chosen) {
    const listeners = {};
    const docStub = { activeElement: null, documentElement: { dataset: {} }, querySelector: () => null, addEventListener() {}, removeEventListener() {}, defaultView: { location: { hash: '' }, history: null, matchMedia: () => ({ matches: false }) } };
    const el = { innerHTML: '', ownerDocument: docStub, contains: () => false, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); } };
    const sent = [];
    const body = { querySelector: (sel) => (sel.includes('name="shape"') ? { value: chosen } : sel.includes('name="kind"') ? { value: 'daily' } : null) };
    await render(el, [], {}, {
      loadList: async () => ({ rows: [], options: null, designTools }), askDialog: async (opts) => opts.read(body), send: async (name, id, values) => { sent.push([name, values]); return { post: { id: 'p5' } }; },
      say() {}, toast() {}, go() {}, jobs: { subscribe: () => () => {} }, timers: { setTimeout: () => 0, clearTimeout() {} }, phone: () => false, appData: { store: { get: () => ({ snapshot: null }) } },
    });
    await listeners.click[0]({ target: { closest: () => ({ tagName: 'BUTTON', getAttribute: (n) => ({ 'data-action': 'make' })[n] ?? null, hasAttribute: () => false, setAttribute() {}, removeAttribute() {} }) }, preventDefault() {} });
    return sent;
  }
  assert.deepEqual(await make(true, 'guide'), [['create', { kind: 'daily', instructions: null, shape: 'guide' }]]);
  assert.deepEqual(await make(false, 'guide'), [['create', { kind: 'daily', instructions: null }]]);
});
