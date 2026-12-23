import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { remakeController } from '../public/v5/features/review/remake.controller.js';
import { remakeView } from '../public/v5/features/review/remake.view.js';
import { freshTicks, tickBox } from '../public/v5/features/approve/approve.model.js';

const video = () => ({
  item: { id: 'c1', state: 'review_required', current_version_id: 'v1' },
  version: { id: 'v1', version_no: 2, package: {} }, render: { status: 'succeeded', id: 'r1' },
  qc: { id: 'q1', render_id: 'r1', checks: [{ id: 'creator.visuals', status: 'manual' }] },
  urls: { video: '/files/m/file.mp4' }, posts: [],
});
const job = (status, stage = 'qc', extra = {}) => ({
  id: 'j1', type: 'content.' + stage, payload: { contentId: 'c1' }, status, ...extra,
});
const harness = (detail = video()) => {
  const h = { calls: [], jobs: [], latest: detail, loads: 0 };
  const api = async (...args) => {
    h.calls.push(args);
    if (args[0] === 'POST') return h.write(...args);
    if (args[1] === '/api/content/c1') return h.latest;
    assert.equal(args[1], '/api/jobs');
    return h.jobs;
  };
  h.c = remakeController({ detail, api, paint: (s) => { h.state = s; h.html = String(remakeView(s)); },
    reload: (detail) => { h.loads++; h.reused = detail; }, schedule: (fn) => { h.next = fn; return () => { h.next = null; }; } });
  h.press = (a) => h.c.press(a);
  h.posts = () => h.calls.filter(([method]) => method === 'POST');
  return h;
};

test('the watch card keeps the exact video, counts and focus-only jump together, before recovery', () => {
  const page = String(reviewView(reviewModel(video()), { slots: [{}] }));
  const pos = ['Watch once with sound', 'version 2', '<video', '1 for you to check', 'data-first', 'data-remake-panel'].map(t => page.indexOf(t));
  assert.ok(pos.every((p, i) => p >= 0 && (!i || p > pos[i - 1])), page);
  assert.doesNotMatch(page, / style=| autoplay| muted[ >]/);
  const d = video();
  d.item.state = 'approved';
  assert.doesNotMatch(String(reviewView(reviewModel(d))), /data-remake-panel/);
});

for (const [stage, label] of [['qc', 'Check again'], ['render', 'Make the video again']]) {
  test(label + ' asks first, backs out, and sends only the requested stage once', async () => {
    const h = harness();
    await h.c.refresh();
    assert.ok(h.html.includes(label));
    await h.press(stage);
    assert.match(h.html, /data-remake="back"/);
    await h.press('back');
    await h.press('confirm');
    assert.deepEqual(h.posts(), []);
    await h.press(stage);
    const response = Promise.withResolvers();
    h.write = () => response.promise;
    const first = h.press('confirm');
    await h.press('confirm');
    await h.press('render');
    response.resolve(job('queued', stage));
    await first;
    assert.deepEqual(h.posts(), [['POST', '/api/content/c1/regenerate', { stage }]]);
    assert.match(h.html, /Waiting/);
    assert.equal(h.state.locked, true);
    assert.ok(h.next);
    h.c.cleanup();
    assert.equal(h.next, null);
  });
}

test('a fresh read catches changed video, checks or approval before the question', async () => {
  for (const patch of [{ render: { id: 'other' } }, { qc: { id: 'other' } }, { item: { ...video().item, state: 'approved' } }]) {
    const h = harness();
    await h.c.refresh();
    h.latest = { ...video(), ...patch };
    await h.press('render');
    await h.press('confirm');
    assert.equal(h.posts().length, 0);
    assert.equal(h.loads, 1);
  }
});

test('no checking a missing video, no standard remake of an animated presenter, no script writes', async () => {
  const d = video();
  d.render = null;
  d.version.package.presenter = { mode: 'animated' };
  const h = harness(d);
  await h.c.refresh();
  assert.doesNotMatch(h.html, /data-remake="(qc|render)"/);
  for (const a of ['qc', 'render', 'script', 'confirm']) await h.press(a);
  assert.deepEqual(h.posts(), []);
});

test('a paused job for this video can be cancelled once, other jobs are ignored', async () => {
  const h = harness();
  h.jobs = [job('running', 'render', { id: 'other', payload: { contentId: 'c2' } }), job('paused')];
  await h.c.refresh();
  assert.match(h.html, /Paused/);
  h.write = () => job('cancelled');
  await Promise.all([h.press('cancel'), h.press('cancel')]);
  assert.equal(h.posts().length, 1);
  assert.equal(h.posts()[0][1], '/api/jobs/j1/cancel');
  assert.match(h.html, /cancelled/i);
  assert.equal(h.state.locked, false);
});

test('a lost cancellation race rechecks the job and never claims cancellation', async () => {
  const h = harness();
  h.jobs = [job('queued')];
  await h.c.refresh();
  h.write = () => { throw { status: 409 }; };
  await h.press('cancel');
  assert.doesNotMatch(h.html, /was cancelled/);
  h.jobs = [job('running')];
  await h.c.refresh();
  assert.doesNotMatch(h.html, /data-remake="cancel"/);
  await h.press('cancel');
  assert.equal(h.posts().length, 1);
  h.jobs = [job('failed', 'qc', { last_error: '<secret>' })];
  await h.c.refresh();
  assert.match(h.html, /failed/i);
  assert.doesNotMatch(h.html, /secret/);
});

test('follow the exact chained check, reload only when checks finish, drop stale ticks', async () => {
  const h = harness();
  h.jobs = [job('running', 'render')];
  await h.c.refresh();
  const done = job('succeeded', 'render', { result: { renderId: 'r2' } });
  const check = { id: 'j2', idempotency_key: 'qc:r2' };
  h.jobs = [job('succeeded', 'qc', { id: 'unrelated' }), done, job('queued', 'qc', check)];
  await h.next();
  assert.equal(h.loads, 0);
  assert.match(h.html, /check/i);
  h.jobs = [job('succeeded', 'qc', check), done];
  await h.next();
  assert.equal(h.loads, 1);
  const ticks = tickBox(video(), freshTicks(video()), 'creator.visuals', true);
  assert.equal(ticks.boxes.length, 1);
  assert.deepEqual(freshTicks({ ...video(), render: { id: 'r2' } }, ticks).boxes, []);
});

test('a missing tracked job, cloud handoff or skipped render never says the video is ready', async () => {
  for (const result of [null, { cloud: true, batchId: 'b' }, { skipped: 'animated' }]) {
    const h = harness();
    h.jobs = [job('running', 'render')];
    await h.c.refresh();
    h.jobs = result ? [job('succeeded', 'render', { result })] : [];
    await h.c.refresh();
    assert.equal(h.loads, 0);
    assert.doesNotMatch(h.html, /video is ready/i);
    assert.match(h.html, result?.cloud ? /cloud/i : result ? /skipped/i : /status/i);
  }
});

test('an uncertain submission recovers by reading, never resending', async () => {
  const h = harness();
  await h.c.refresh();
  await h.press('qc');
  h.write = () => { throw new Error('private'); };
  await h.press('confirm');
  assert.equal(h.state.locked, true);
  assert.doesNotMatch(h.html, /private/);
  await h.press('qc');
  await h.press('confirm');
  h.jobs = [job('running')];
  await h.press('refresh');
  assert.equal(h.posts().length, 1);
  assert.match(h.html, /Checking/);
});

test('leaving during a read drops late replies and stops polling', async () => {
  const h = harness();
  const pending = Promise.withResolvers();
  h.jobs = pending.promise;
  const start = h.c.refresh();
  h.c.cleanup();
  const old = h.html;
  pending.resolve([job('queued')]);
  await start;
  assert.equal(h.html, old);
  assert.ok(!h.next);
});

test('a job missing from the list can be found again without a second submission', async () => {
  const h = harness();
  h.jobs = [job('running')];
  await h.c.refresh();
  h.jobs = [job('succeeded', 'qc', { id: 'other' })];
  await h.next();
  assert.equal(h.state.locked, true);
  assert.equal(h.loads, 0);
  h.jobs = [job('succeeded')];
  await h.press('refresh');
  assert.equal(h.loads, 1);
  assert.deepEqual(h.posts(), []);
});

test('cancelling a follow-up check reloads the replacement video even if cancel returns no key', async () => {
  const h = harness();
  h.jobs = [job('running', 'render')];
  await h.c.refresh();
  h.jobs = [job('succeeded', 'render', { result: { renderId: 'r2' } }),
    job('queued', 'qc', { id: 'child', idempotency_key: 'qc:r2' })];
  await h.next();
  h.write = () => job('cancelled', 'qc', { id: 'child' });
  await h.press('cancel');
  assert.equal(h.loads, 1);
  assert.equal(h.posts()[0][1], '/api/jobs/child/cancel');
});

test('no repeated page loads from an old failed check on a different video file', async () => {
  const h = harness();
  h.jobs = [job('failed', 'qc', { idempotency_key: 'qc:rnd_old' })];
  await h.c.refresh();
  assert.equal(h.loads, 0);
  assert.doesNotMatch(h.html, /failed/i);
});

test('no new work on protected posts, imported footage can only be checked', async () => {
  for (const state of ['scheduled', 'published', 'needs_reconciliation', 'uploading', 'scheduled_remote']) {
    const h = harness({ ...video(), posts: [{ state }] });
    await h.c.refresh();
    assert.doesNotMatch(h.html, /data-remake="(render|qc)"/);
  }
  const d = video();
  d.version.created_by = 'import';
  const h = harness(d);
  await h.c.refresh();
  assert.match(h.html, /data-remake="qc"/);
  assert.doesNotMatch(h.html, /data-remake="render"/);
});

test('an uncertain write stays locked if an older job is the only result', async () => {
  const h = harness();
  h.jobs = [job('succeeded')];
  await h.c.refresh();
  await h.press('qc');
  h.write = () => { throw new Error(); };
  await h.press('confirm');
  await h.press('refresh');
  assert.equal(h.loads, 0);
  assert.equal(h.state.locked, true);
  assert.equal(h.posts().length, 1);
});

test('a failed status read can be retried with no write', async () => {
  const h = harness();
  h.jobs = Promise.reject(new Error('private'));
  await h.c.refresh();
  assert.match(h.html, /connection/);
  assert.doesNotMatch(h.html, /private/);
  h.jobs = [];
  await h.press('refresh');
  assert.match(h.html, /Check again/);
  assert.equal(h.posts().length, 0);
});

test('keyboard confirmation starts on Go back, Escape returns focus, approval and work exclude each other', async () => {
  const { mountRemake } = await import('../public/v5/features/review/remake.panel.js');
  const doc = {};
  const events = {};
  const button = key => ({ dataset: { remake: key }, closest(sel) { return sel === '[data-remake]' ? this : null; },
    focus() { doc.activeElement = this; } });
  const body = {
    ownerDocument: doc, contains: node => !!node, focus: () => { doc.activeElement = body; },
    addEventListener: (name, fn) => { events[name] = fn; },
    querySelector(sel) {
      const action = sel.match(/"(.+)"/)?.[1];
      return this.innerHTML.includes('data-remake="' + action + '"') ? button(action) : null;
    },
  };
  const panel = { querySelector: () => body };
  const api = async (method, path) => {
    assert.equal(method, 'GET');
    return path === '/api/jobs' ? [] : video();
  };
  const ready = () => new Promise(resolve => setImmediate(resolve));
  const ctl = mountRemake(panel, { detail: video(), api });
  await ready();
  const target = button('render');
  target.focus();
  ctl.onBusy(true);
  events.click({ target });
  await ready();
  assert.ok(panel.inert);
  assert.doesNotMatch(body.innerHTML, /data-remake="confirm"/);
  ctl.onBusy(false);
  events.click({ target });
  await ready();
  assert.equal(doc.activeElement.dataset.remake, 'back');
  assert.ok(ctl.blocked());
  events.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(doc.activeElement.dataset.remake, 'render');
  assert.equal(ctl.blocked(), '');
  ctl.cleanup();
});

test('a changed detail is reused on redraw, with no second content read', async () => {
  const h = harness();
  await h.c.refresh();
  h.latest = { ...video(), version: { id: 'v2' } };
  await h.press('qc');
  assert.equal(h.reused, h.latest);
  assert.deepEqual(h.calls, [['GET', '/api/jobs'], ['GET', '/api/content/c1']]);
});

test('API rejects an unsupported stage without sending it', async () => {
  const { startWork } = await import('../public/v5/features/review/remake.api.js');
  let writes = 0;
  assert.throws(() => startWork(() => { writes++; }, 'c1', 'script'), RangeError);
  assert.equal(writes, 0);
});

test('an unrelated active script blocks starting, and cannot be cancelled here', async () => {
  const h = harness();
  h.jobs = [job('running', 'script')];
  await h.c.refresh();
  assert.equal(h.state.locked, true);
  assert.doesNotMatch(h.html, /data-remake="(cancel|render|qc)"/);
  await h.press('cancel');
  await h.press('render');
  assert.equal(h.posts().length, 0);
  h.jobs = [];
  await h.press('refresh');
  assert.equal(h.state.locked, false);
});

test('a forced remake has no success state until checks are available for its render', async () => {
  const h = harness();
  h.jobs = [job('running', 'render')];
  await h.c.refresh();
  h.jobs = [job('succeeded', 'render', { result: { renderId: 'r2' } }),
    job('succeeded', 'qc', { id: 'other', idempotency_key: 'qc:r1' })];
  await h.next();
  assert.equal(h.state.locked, true);
  assert.equal(h.loads, 0);
  h.jobs.unshift(job('succeeded', 'qc', { id: 'child', idempotency_key: 'qc:r2' }));
  await h.press('refresh');
  assert.equal(h.loads, 1);
});
