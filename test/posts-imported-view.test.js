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
