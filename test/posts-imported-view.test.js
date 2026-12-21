// A5 wiring, the classic (v1) Posts page: an imported design says what it is, its edit controls are off with the reason, and it offers
// "Copy to template" and (while checks are not finished) "Run checks again". A normal post is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const V1 = await import('../public/js/views/posts.js');

const SLIDES = [{ type: 'cover', badge: 'AI TRICK', hook: 'Use *Gmail* search like a pro', sub: 'Three operators' }, { type: 'cta', headline: 'Which trick?', sub: 'Tell me below' }];
const detail = (extra = {}) => ({
  id: 'p9', kind: 'daily', template: 'classic', title: 'Post nine', state: 'review', createdAt: '2026-11-05T10:00:00Z', slides: 2, lastError: null,
  spec: { kind: 'daily', template: 'classic', slides: SLIDES, caption: 'Three Gmail tricks that save time every week.', hashtags: ['#AI'], hookOptions: ['Gmail search *tricks* nobody told you'] },
  slideFiles: SLIDES.map((s, i) => ({ n: i + 1, type: s.type, png: `/files/a/${i}.png`, jpg: `/files/a/${i}.jpg` })), slideText: SLIDES.map((s) => [s.hook ?? s.headline]),
  renderIssues: [], evidence: [], igUrl: null, ytUrl: null, fbUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null, igState: null, fbState: null, job: null, value: null,
  instagram: { ready: false, missing: [], via: null }, facebook: { ready: false, missing: [], page: null }, publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {},
  importStatus: null, importChecks: null, checking: false, ...extra,
});
const page = (extra) => String(V1.detailView(detail(extra)));
const WHY = /Imported designs can(&#39;|')t be edited here\. Copy it to a template to change it\./;

test('a normal post keeps its edit controls and shows nothing about imports', () => {
  const html = page();
  assert.match(html, /data-edit/);
  assert.match(html, /data-hook=/);
  assert.doesNotMatch(html, /Imported design|data-copy-template|data-run-checks/);
});

test('an imported design is labelled, read-only with the reason, and offers Copy to template', () => {
  const html = page({ importStatus: 'verified', importChecks: 'passed' });
  assert.match(html, /Imported design · read-only/);
  assert.match(html, WHY);
  assert.match(html, /data-copy-template/);
  assert.doesNotMatch(html, /data-run-checks/, 'nothing to check again');
  assert.doesNotMatch(html, /data-hook=|class="photo-search|data-shot|Save caption/);
  assert.match(html, /<button[^>]*data-edit-off[^>]*disabled|<button[^>]*disabled[^>]*data-edit-off/, 'Edit slide text is off');
  assert.doesNotMatch(html, /<button[^>]*data-edit[ >]/, 'and not wired');
});

test('checks pending or failed: Run checks again is offered, and off while they run', () => {
  assert.match(page({ importStatus: 'saved_unchecked', importChecks: 'pending' }), /Imported design · checks pending[\s\S]*data-run-checks/);
  const failed = page({ importStatus: 'saved_unchecked', importChecks: 'failed' });
  assert.match(failed, /Imported design · checks failed/);
  assert.match(failed, /data-run-checks(?![^>]*disabled)/);
  assert.match(page({ importStatus: 'saved_unchecked', importChecks: 'pending', checking: true }), /data-run-checks[^>]*disabled|Checking now/);
});

test('an old import with no proof says so', () => {
  const html = page({ importStatus: 'legacy_unverified', state: 'approved' });
  assert.match(html, /Imported design · not verified/);
  assert.match(html, /data-copy-template/);
  assert.doesNotMatch(html, /data-run-checks/);
});

test('Approve is off with the reason while checks are pending or failed, and Ask the AI to rewrite is off for any import', () => {
  const approveOff = /<button[^>]*data-approve[^>]*disabled|<button[^>]*disabled[^>]*data-approve/;
  for (const importChecks of ['pending', 'failed']) {
    const html = page({ importStatus: 'saved_unchecked', importChecks });
    assert.match(html, approveOff, importChecks);
    assert.match(html, /The checks of this imported design are not finished or have failed\. Run the checks again\./);
  }
  assert.doesNotMatch(page({ importStatus: 'verified', importChecks: 'passed' }), approveOff);
  assert.doesNotMatch(page({ importStatus: 'legacy_unverified' }), approveOff);
  for (const status of ['saved_unchecked', 'verified', 'legacy_unverified']) assert.doesNotMatch(page({ importStatus: status }), /<button[^>]*data-rewrite(?![-\w])/, status);
  assert.match(page(), /<button[^>]*data-rewrite(?![-\w])/, 'a normal post keeps it');
  assert.match(page({ importStatus: 'verified' }), /<button[^>]*disabled[^>]*aria-describedby="import-why"[^>]*>Ask the AI to rewrite|data-rewrite-off/);
});

test('a failed check lists what is wrong: at most five lines, then "and N more"', () => {
  const problems = Array.from({ length: 7 }, (_, i) => `Slide ${i + 1}: the picture is missing or changed after it was saved.`);
  const html = page({ importStatus: 'saved_unchecked', importChecks: 'failed', generation: { method: 'import', import: { checks: 'failed', problems } } });
  assert.match(html, /Slide 1: the picture is missing or changed after it was saved\./);
  assert.match(html, /Slide 5:/);
  assert.doesNotMatch(html, /Slide 6:/);
  assert.match(html, /and 2 more/);
  assert.doesNotMatch(page({ importStatus: 'saved_unchecked', importChecks: 'pending' }), /Slide 1:/);
});

// ---------- P09 step 4: the v2 post page ----------
const H2 = await import('./posts-design-helpers.js');
const A2 = await import('../public/v2/features/posts/posts.api.js');
const { detailHtml: v2Detail } = await import('../public/v2/features/posts/detail.view.js');
const v2 = (extra, opts = {}) => String(v2Detail(A2.buildDetail(H2.detail('review', { importStatus: 'verified', importChecks: 'passed', ...extra }, opts), { options: H2.OPTIONS }), {}));
const COPY_HELP = 'Makes a new post you can edit. This design stays as it is.';
const PNG_ONLY = 'This picture has no text the app can edit.';

test('v2: with the design tools on, the two new slide buttons join the imported post\'s off buttons and point to its reason line', () => {
  const out = v2({}, { on: true, ids: true });
  for (const action of ['slide-single', 'undo']) assert.match(out, new RegExp(`data-action="${action}"[^>]*aria-disabled="true"[^>]*aria-describedby="pp-import-why"`), action);
  assert.match(out, /id="pp-import-why"/);
  assert.doesNotMatch(v2({}), /data-action="(slide-single|undo)"/, 'switch off: nothing new');
});

test('v2: the ordinary imported banner keeps the app\'s sentence and its help line: guard (green before and after)', () => {
  const words = H2.textOf(v2({}));
  assert.ok(words.includes("Imported designs can't be edited here. Copy it to a template to change it."));
  assert.ok(words.includes(COPY_HELP));
  assert.match(v2({}), /data-action="copy-to-template"(?![^>]*aria-disabled)/);
});

const PNG = { spec: null, slideFiles: [], slideText: [] };

test('M2: switch OFF, a PNG-only import is today\'s page: the app\'s sentence and help line, no new words, Copy to template on', () => {
  const out = v2(PNG);
  const words = H2.textOf(out);
  assert.ok(!words.includes(PNG_ONLY));
  assert.ok(words.includes("Imported designs can't be edited here. Copy it to a template to change it."));
  assert.ok(words.includes(COPY_HELP));
  assert.match(out, /data-action="copy-to-template"(?![^>]*aria-disabled)/);
  assert.doesNotMatch(out, /pp-capform|data-action="caption-save"/);
});

test('PNG-only (no spec): switch ON, no caption form and no promise of one: the caption lives in the slides spec this post lacks, so the server refuses a caption save (409)', () => {
  const out = v2(PNG, { on: true });
  assert.doesNotMatch(out, /id="pp-capform"|data-action="caption-save"/);
  assert.ok(H2.textOf(out).includes(PNG_ONLY));
  assert.ok(!H2.textOf(out).includes('You can still change the caption.'));
});

test('M3: an ordinary imported design (with slides) keeps its read-only caption, switch on or off', () => {
  for (const on of [true, false]) assert.doesNotMatch(v2({}, { on, ids: true }), /id="pp-capform"/, String(on));
});

test('v2: a PNG-only import says so in place of that sentence, has no help line, and Copy to template is off pointing to it (switch on)', () => {
  const out = v2(PNG, { on: true });
  const words = H2.textOf(out);
  assert.ok(words.includes(PNG_ONLY));
  assert.ok(!words.includes("Imported designs can't be edited here"));
  assert.ok(!words.includes(COPY_HELP));
  assert.match(out, /data-action="copy-to-template"[^>]*aria-disabled="true"[^>]*aria-describedby="pp-import-why"/);
  assert.match(out, /id="pp-import-why"[^>]*>This picture has no text/);
});

test('v1: the checks card is named for what it measures (layout), not for value', () => {
  const value = { passed: 4, total: 6, items: [{ ok: true, label: 'Six slides' }, { ok: false, critical: true, label: 'Source on a slide', fix: 'Name the source on one slide.' }] };
  const html = page({ value });
  assert.match(html, /Layout checks: 4\/6/);
  assert.match(html, /slide order, slide types and sources follow the guide rules/);
  assert.doesNotMatch(html, /Value check|stop the scroll|say something useful/);
});
