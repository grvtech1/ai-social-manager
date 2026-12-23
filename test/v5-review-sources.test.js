// The Review screen's sources: the pages a video quotes, and "This page still says it" for one the app found changed. It is the older
// screen's own request (POST /api/content/:id/sources/:sid/confirm), which also runs the checks again, so it asks first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { sourcesController } from '../public/v5/features/review/sources.controller.js';
import { sourcesView } from '../public/v5/features/review/sources.view.js';

const check = (sourceId, status, over = {}) => ({ sourceId, evidenceId: `e_${sourceId}`, status, note: null, checkedAt: '2026-12-20T10:00:00Z', confirmable: ['changed', 'disputed'].includes(status), ...over });
const video = (state = 'review_required') => ({
  item: { id: 'c1', state, current_version_id: 'v1' },
  version: { id: 'v1', version_no: 2, package: { sources: [
    { id: 's1', title: 'Release <notes>', url: 'https://example.com/notes' }, { id: 's2', title: 'Old page', url: 'https://example.com/old' },
    { id: 's3', publisher: 'A paper', url: 'javascript:alert(1)' }, { id: 's4', title: 'Typed in' },
  ] } },
  render: { id: 'r1', status: 'succeeded' }, qc: { id: 'q1', render_id: 'r1', checks: [] }, posts: [], urls: { video: '/files/m/a.mp4' },
  sourceChecks: [check('s1', 'changed', { note: 'Page changed since it was captured' }), check('s2', 'retracted'), check('s3', 'active'), check('s4', null, { evidenceId: null })],
});
const page = (d) => String(reviewView(reviewModel(d), { slots: [{}] }));

function harness(detail = video(), opts = {}) {
  const h = { calls: [], busy: [], loads: 0, done: 0, at: 0, settings: { publishing: { mode: 'publish_approved', auto: { enabled: false } } }, write: async () => ({ job: { id: 'j1' } }) };
  const api = async (...args) => {
    h.calls.push(args);
    if (args[0] === 'POST') return h.write();
    assert.equal(args[1], '/api/settings');
    if (!h.settings) throw new Error('private');
    return { settings: h.settings };
  };
  h.c = sourcesController({ detail, api, paint: (s) => { h.state = s; h.html = String(sourcesView(s)); }, reload: async () => { h.loads += 1; },
    onBusy: (v) => h.busy.push(v), onDone: () => { h.done += 1; }, now: () => h.at, ...opts });
  h.posts = () => h.calls.filter(([m]) => m === 'POST');
  /** A press a person makes after reading: not the second tap of a double press. */
  h.press = (...args) => { h.at += 2000; return h.c.press(...args); };
  return h;
}

test('every source is linked with how its last check ended; an address that is not a web page is only words', () => {
  const m = page(video('published')); // out already: nothing is his to clear, so every source is in the plain list
  assert.doesNotMatch(m, /<details[^>]*>(?:(?!<\/details>)[\s\S])*tlink/, 'links are in sight, not folded away');
  assert.match(m, /<a class="tlink" href="https:\/\/example.com\/notes" target="_blank" rel="noopener noreferrer">Release &lt;notes&gt;<\/a>/);
  assert.match(m, /A paper/);
  assert.doesNotMatch(m, /javascript:/);
  for (const word of ['Changed', 'Gone', 'Still there', 'Not saved']) assert.ok(m.includes(word), word);
  const review = page(video());
  assert.ok(review.indexOf('data-sources-body') < review.indexOf('aria-label="Checks"'), 'next to the blocker, above the checks');
  assert.doesNotMatch(review, /example\.com/, 'a page that needs him is drawn once, by the part that asks him');
  assert.match(review, /Typed in/);
});

test('no sources, or no finished video: no box', () => {
  const none = { ...video(), sourceChecks: [], version: { id: 'v1', package: { sources: [] } } };
  assert.doesNotMatch(page(none), /data-sources-body/);
  assert.doesNotMatch(page({ ...none, version: { id: 'v1' }, sourceChecks: undefined }), /data-sources-body/);
  assert.doesNotMatch(page({ ...video('failed'), render: null }), /data-sources-body/);
  for (const state of ['approved', 'rendered']) assert.match(page(video(state)), /data-sources-body/, state);
});

test('only a changed page gets the button; a page that is gone says a new source is needed', () => {
  const h = harness();
  assert.equal(h.html.match(/data-source-act="ask"/g).length, 1);
  assert.match(h.html, /data-source="s1"/);
  assert.match(h.html, /What the last check found: Page changed since it was captured/);
  assert.match(h.html, /This page is gone/);
  assert.match(h.html, /href="#\/script\/c1"/);
  for (const state of ['uploading', 'published']) assert.doesNotMatch(harness(video(state)).html, /data-source-act/, state);
  const fine = video();
  fine.sourceChecks = fine.sourceChecks.map((c) => ({ ...c, status: 'active', confirmable: false }));
  assert.equal(harness(fine).html.trim(), '');
});

test('it asks first, can go back, and sends the one request once', async () => {
  const h = harness();
  await h.press('ask', 's1');
  assert.match(h.html, /class="confirm"/);
  assert.match(h.html, /Did you read the page/);
  assert.equal(h.posts().length, 0);
  await h.press('back');
  assert.doesNotMatch(h.html, /class="confirm"/);
  await h.press('ask', 's1');
  let answer;
  h.write = () => new Promise((resolve) => { answer = resolve; });
  const sent = h.press('confirm');
  assert.ok(h.c.sending());
  h.press('confirm');
  answer({ job: { id: 'j1' } });
  await sent;
  assert.deepEqual(h.posts(), [['POST', '/api/content/c1/sources/s1/confirm']]);
  assert.deepEqual([h.loads, h.done], [1, 1]);
});

test('the second tap of a double press does not answer the question', async () => {
  const h = harness();
  h.settings = { publishing: { mode: 'publish_approved' } };
  await h.press('ask', 's1');
  await h.c.press('confirm');
  assert.equal(h.posts().length, 0);
  await h.press('confirm');
  assert.equal(h.posts().length, 1);
});

test('the question says when the new checks may approve and schedule the video by themselves', async () => {
  const h = harness();
  await h.press('ask', 's1');
  assert.doesNotMatch(h.html, /Auto publishing/i);
  await h.press('back');
  h.settings = { publishing: { mode: 'auto', auto: { enabled: true } } };
  await h.press('ask', 's1');
  assert.match(h.html, /Auto publishing is on/);
  await h.press('back');
  h.settings = null;
  await h.press('ask', 's1');
  assert.match(h.html, /couldn’t read your publishing settings/);
});

test('a lost answer is not sent again; a refusal says so; neither shows the server words', async () => {
  for (const [err, words] of [[{ code: 'offline' }, /No answer yet/], [{ status: 500, code: 'internal_error', message: 'secret' }, /No answer yet/], [{ status: 422, code: 'invalid', message: 'secret' }, /couldn’t mark this page/]]) {
    const h = harness();
    h.write = async () => { throw err; };
    await h.press('ask', 's1');
    await h.press('confirm');
    assert.match(h.html, words);
    assert.doesNotMatch(h.html, /secret|data-source-act="ask"|class="confirm"/);
    assert.deepEqual(h.busy, [true, false]);
    assert.equal(h.done, 0);
    await h.press('reload');
    assert.equal(h.loads, 1);
    assert.equal(h.posts().length, 1);
  }
});

test('while other work on the video runs, nothing is asked and he is told to wait', async () => {
  let blocked = 'busy';
  const h = harness(video(), { blocked: () => blocked });
  await h.press('ask', 's1');
  assert.match(h.html, /Wait for the work on this video to finish/);
  assert.equal(h.calls.length, 0);
  h.c.unsay();
  assert.doesNotMatch(h.html, /Wait for the work/);
  blocked = '';
  await h.press('ask', 's1');
  blocked = 'busy'; // work began while he read the question
  await h.press('confirm');
  assert.equal(h.posts().length, 0);
});

test('after the answer the box says the checks run again; leaving stops a late answer', async () => {
  const clean = video();
  clean.sourceChecks = [];
  assert.match(harness(clean, { done: true }).html, /The checks are running again/);
  const h = harness();
  await h.press('ask', 's1');
  let answer;
  h.write = () => new Promise((resolve) => { answer = resolve; });
  const sent = h.press('confirm');
  h.c.cleanup();
  answer({});
  await sent;
  assert.equal(h.loads, 0);
});
