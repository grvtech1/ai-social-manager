// The Review screen's sources: the pages a video quotes, and "This page still says it" for one the app found changed. It is the older
// screen's own request (POST /api/content/:id/sources/:sid/confirm), which also runs the checks again, so it asks first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { sourcesController } from '../public/v5/features/review/sources.controller.js';
import { mountSources } from '../public/v5/features/review/sources.panel.js';
import { approveSlot } from '../public/v5/features/approve/approve.slot.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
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
const ready = () => new Promise((resolve) => setImmediate(resolve));
const page = (d) => String(reviewView(reviewModel(d), { slots: [{}] }));

function harness(detail = video(), opts = {}) {
  const h = { read: async () => h.latest, calls: [], busy: [], loads: 0, done: 0, at: 0, latest: detail, settings: { publishing: { mode: 'publish_approved', auto: { enabled: false } } }, write: async () => ({ job: { id: 'j1' } }) };
  const api = async (...args) => {
    h.calls.push(args);
    if (args[0] === 'POST') return h.write();
    if (args[1] === '/api/content/c1') return h.read();
    assert.equal(args[1], '/api/settings');
    if (!h.settings) throw new Error('private');
    return { settings: h.settings };
  };
  h.c = sourcesController({ detail, api, paint: (s) => { h.state = s; h.html = String(sourcesView(s)); }, reload: async (fresh) => { h.loads += 1; h.reused = fresh; },
    onBusy: (v) => h.busy.push(v), onDone: () => { h.done += 1; }, now: () => h.at, ...opts });
  h.posts = () => h.calls.filter(([m]) => m === 'POST');
  /** A press a person makes after reading: not the second tap of a double press. */
  h.press = (...args) => { h.at += 2000; return h.c.press(...args); };
  return h;
}

test('every source is linked with how its last check ended; an address that is not a web page is only words', () => {
  const m = page(video('published')); // out already: nothing is his to clear, so every source is in the plain list
  assert.match(m, /<details class="box rv-fold rv-src"><summary><b>Sources<\/b> <span>\d+, [^<]+<\/span><\/summary>/, 'one closed line that gives the answer; the links are one press away');
  assert.match(m, /<a class="tlink" href="https:\/\/example.com\/notes" target="_blank" rel="noopener noreferrer">Release &lt;notes&gt;<\/a>/);
  assert.match(m, /A paper/);
  assert.doesNotMatch(m, /javascript:/);
  for (const word of ['The page has changed', 'The page is gone', 'The page is still online', 'No copy kept']) assert.ok(m.includes(word), word);
  const review = page(video());
  assert.ok(review.indexOf('aria-label="Checks"') < review.indexOf('data-sources-body'), 'what is wrong comes first, the folded lines after Approve');
  assert.match(review, /<details class="box rv-fold rv-src" open>/, 'a page that needs him: the line is open by itself');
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
  await ready(); // the latest review is read before the one request
  answer({ job: { id: 'j1' } });
  await sent;
  assert.deepEqual(h.posts(), [['POST', '/api/content/c1/sources/s1/confirm', { expectedVersionId: 'v1' }]], 'with the version he read');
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
  await ready();
  h.c.cleanup();
  answer({});
  await sent;
  assert.equal(h.loads, 0);
});

test('the review changed since he read the page: nothing is sent and the latest one is drawn', async () => {
  const other = (over) => ({ ...video(), ...over });
  const moved = video();
  moved.version.package.sources[0].url = 'https://example.com/another-page';
  const cleared = video();
  cleared.sourceChecks[0] = check('s1', 'active');
  for (const latest of [other({ version: { ...video().version, id: 'v2' } }), other({ render: { id: 'r2' } }), other({ qc: { id: 'q2' } }), video('approved'), moved, cleared]) {
    const h = harness();
    await h.press('ask', 's1');
    h.latest = latest;
    await h.press('confirm');
    assert.equal(h.posts().length, 0);
    assert.equal(h.reused, latest);
    assert.equal(h.done, 0);
    assert.deepEqual(h.busy, [true, false]);
  }
});

test('the latest review cannot be read: nothing is sent, and it says so', async () => {
  const h = harness();
  await h.press('ask', 's1');
  h.read = async () => { throw { code: 'offline' }; };
  await h.press('confirm');
  assert.equal(h.posts().length, 0);
  assert.match(h.html, /Nothing was sent/);
  assert.equal(h.c.sending(), false);
  assert.match(h.html, /data-source-act="reload"/);
});

test('on an approved or scheduled video nothing follows the new checks here, so it says what they can do and where to look', async () => {
  const clean = { ...video('scheduled'), sourceChecks: [] };
  const h = harness(video('scheduled'), { followed: false });
  await h.press('ask', 's1');
  assert.match(h.html, /can hold the post/);
  const after = harness(clean, { followed: false, done: true });
  assert.match(after.html, /can hold the post/);
  assert.match(after.html, /comes back to Review/);
  assert.match(after.html, /href="#\/post\/c1"/);
  const followed = harness(clean, { done: true });
  assert.doesNotMatch(followed.html, /hold the post|#\/post\//);
});

/** The least of an element the two boxes use. */
function fakeBox() {
  const events = {};
  return { events, innerHTML: '', ownerDocument: {}, contains: () => false, querySelector: () => null, addEventListener: (name, fn) => { events[name] = fn; },
    press(name, value, more = {}) { events.click({ target: { dataset: { sourceAct: value, ...more }, closest: (sel) => (sel.includes(name) ? { dataset: { sourceAct: value, ...more } } : null) } }); } };
}

test('Approve is held while the answer is sent and after its reply is lost, and free again after a refusal', async (t) => {
  globalThis.document = {}; // the Approve box asks it for the focus
  t.after(() => { delete globalThis.document; });
  t.mock.method(globalThis.performance, 'now', (() => { let at = 0; return () => { at += 2000; return at; }; })());
  for (const [err, held] of [[{ code: 'offline' }, true], [{ status: 422, code: 'invalid' }, false]]) {
    const detail = video();
    const writes = [];
    let fail;
    const api = async (method, url) => {
      if (method === 'POST') { writes.push(url); return new Promise((resolve, reject) => { fail = reject; }); }
      return url === '/api/settings' ? { settings: { publishing: { mode: 'export' } } } : detail;
    };
    const box = fakeBox();
    const sources = mountSources(box, { detail, api, reload: async () => {} });
    const approve = fakeBox();
    const slot = approveSlot.mount(approve, { detail, api, reload: async () => {}, memo: { get: () => undefined, set() {} }, blocked: sources.blocked });
    const pressApprove = async () => { approve.press('data-go'); await ready(); };
    assert.equal(sources.blocked(), '');
    box.press('data-source-act', 'ask', { source: 's1' });
    await ready();
    box.press('data-source-act', 'confirm');
    await ready();
    assert.deepEqual(writes, ['/api/content/c1/sources/s1/confirm']);
    await pressApprove();
    assert.ok(approve.innerHTML.includes(REMAKE.blocked), 'held while it is sent');
    fail(err);
    await ready();
    assert.equal(sources.blocked(), held ? REMAKE.blocked : '');
    await pressApprove();
    assert.deepEqual(writes.slice(1), held ? [] : ['/api/content/c1/approve'], held ? 'no approval went out' : 'Approve works again');
    slot.cleanup();
    sources.cleanup();
  }
});
