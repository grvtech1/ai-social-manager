import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewModel } from '../public/v5/features/review/review.model.js';
import { reviewView } from '../public/v5/features/review/review.view.js';
import { remakeController } from '../public/v5/features/review/remake.controller.js';
import { remakeView } from '../public/v5/features/review/remake.view.js';
import { slotHost } from '../public/v5/features/review/review.host.js';
import { FINISHED_BY } from '../public/v5/features/review/remake.model.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { BAKED_CREATORS } from '../src/content/baked.js';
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
  const h = { calls: [], jobs: [], batches: [], settings: { publishing: { mode: 'publish_approved', auto: { enabled: false } } }, latest: detail, loads: 0 };
  const api = async (...args) => {
    h.calls.push(args);
    if (args[0] === 'POST') return h.write(...args);
    if (args[1] === '/api/content/c1') return h.latest;
    if (args[1] === '/api/cloud/batches') return { active: true, batches: h.batches };
    if (args[1] === '/api/settings') {
      if (!h.settings) throw new Error('private');
      return { settings: h.settings };
    }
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
  const pos = ['Watch once with sound', 'version\u00a02', '<video', 'data-first', 'data-remake-panel'].map(t => page.indexOf(t));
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
  h.jobs = [job('failed', 'qc', { last_error: 'The studio photo <b> is missing sk-secret12345678' })];
  await h.c.refresh();
  assert.match(h.html, /failed/i);
  assert.match(h.html, /What stopped it: The studio photo &lt;b&gt; is missing/);
  assert.match(h.html, /href="#\/settings\/operations\?field=jobs"/);
  assert.doesNotMatch(h.html, /secret|<b>/);
  h.jobs = [job('failed', 'qc', { last_error: 'Error: spawn C:\\private\\x.exe ENOENT' })];
  await h.c.refresh();
  assert.match(h.html, /The reason is not clear/);
  assert.doesNotMatch(h.html, /private|technical details|What stopped it/);
});

test('a video that was not made says why, also when its job is no longer listed', async () => {
  const detail = { ...video(), item: { id: 'c1', state: 'failed', state_reason: 'Render failed: Not enough free memory' }, render: null, qc: null };
  const h = harness(detail);
  await h.c.refresh();
  assert.match(h.html, /What stopped it: Render failed: Not enough free memory/);
  assert.match(h.html, /data-remake="render"/);
  h.jobs = [job('running', 'render')];
  await h.c.refresh();
  assert.doesNotMatch(h.html, /What stopped it/);
  const fine = harness();
  await fine.c.refresh();
  assert.doesNotMatch(fine.html, /What stopped it/);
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
    h.batches = [{ id: 'b', status: 'running', contentIds: ['c1'], sent: [] }];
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
  let kept = false;
  events.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() { kept = true; } });
  assert.ok(kept, 'Escape closes the question only, not the panel around it');
  assert.equal(doc.activeElement.dataset.remake, 'render');
  assert.equal(ctl.blocked(), '');
  ctl.cleanup();
});

test('after a make that failed, "make it again" shows without opening Change something', async () => {
  const { mountRemake } = await import('../public/v5/features/review/remake.panel.js');
  const more = { dataset: {}, hidden: true };
  const body = { ownerDocument: {}, contains: () => false, addEventListener() {}, querySelector: () => null };
  const panel = { querySelector: () => body, closest: () => more };
  const detail = { ...video(), render: { status: 'failed', id: 'r1' } };
  const ctl = mountRemake(panel, { detail, api: async (method, path) => (path === '/api/jobs' ? [] : detail) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(more.hidden, false);
  assert.match(body.innerHTML, /data-remake="render"/);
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

test('every kind of finished video can be checked but never made again here', async () => {
  assert.deepEqual([...FINISHED_BY], [...BAKED_CREATORS]);
  const by = (created_by) => { const d = video(); d.version.created_by = created_by; return d; };
  const filed = video();
  filed.render.timings = { imported: { by: 'claude-code' } };
  for (const d of [...BAKED_CREATORS.map(by), filed]) {
    const h = harness(d);
    await h.c.refresh();
    assert.match(h.html, /data-remake="qc"/);
    assert.doesNotMatch(h.html, /data-remake="render"/);
    assert.ok(h.html.includes(REMAKE.imported));
    await h.press('render');
    await h.press('confirm');
    assert.equal(h.posts().length, 0);
  }
  const animated = by('reels.render');
  animated.version.package.presenter = { mode: 'animated' };
  const h = harness(animated);
  await h.c.refresh();
  assert.ok(h.html.includes(REMAKE.animated), 'an animated video still points to its own screen');
});

const T0 = '2026-12-23T05:00:00.000Z';
const T1 = '2026-12-23T06:00:00.000Z';
const T2 = '2026-12-23T07:00:00.000Z';
const cloudVideo = (render = {}) => {
  const d = video();
  d.render = { ...d.render, created_at: T0, ...render };
  return d;
};
const handoff = (extra = {}) => job('succeeded', 'render', { created_at: T1, result: { cloud: true, batchId: 'b' }, ...extra });
const batch = (status, extra = {}) => ({ id: 'b', status, contentIds: ['c1'], sent: [{ contentId: 'c1', versionId: 'v1' }], result: null, ...extra });

test('a cloud handoff holds the review only while its batch can still bring a new video', async () => {
  for (const status of ['collecting', 'collecting_full', 'uploading', 'processing', 'running', 'importing']) {
    const h = harness(cloudVideo());
    h.jobs = [handoff()];
    h.batches = [batch(status, status.startsWith('collecting') ? { sent: [] } : {})];
    await h.c.refresh();
    assert.equal(h.state.phase, 'cloud', status);
    assert.equal(h.state.locked, true);
    assert.match(h.html, /data-remake="refresh"/);
    assert.doesNotMatch(h.html, /data-remake="(qc|render)"/);
  }
});

test('a cloud handoff that ended without a new video frees the review and both buttons', async () => {
  const failed = { contentId: 'c1', status: 'failed', error: 'secret' };
  for (const batches of [[batch('failed', { result: { fallback: [] } })], [batch('done', { result: { outcomes: [failed], fallback: [] } })], []]) {
    const h = harness(cloudVideo());
    h.jobs = [handoff()];
    h.batches = batches;
    await h.c.refresh();
    assert.equal(h.state.locked, false);
    assert.ok(h.html.includes(REMAKE.cloudEnded));
    assert.match(h.html, /data-remake="qc"[^]*data-remake="render"/);
    assert.doesNotMatch(h.html, /secret/);
    assert.equal(h.loads, 0);
    await h.press('render');
    assert.equal(h.state.phase, 'ask');
  }
});

test('a tracked remake follows the handoff to its end: freed, back with a file, or made on this PC', async () => {
  const begin = async () => {
    const h = harness(cloudVideo());
    h.jobs = [job('running', 'render', { created_at: T1 })];
    await h.c.refresh();
    h.jobs = [handoff()];
    h.batches = [batch('running')];
    await h.next();
    assert.equal(h.state.phase, 'cloud');
    return h;
  };
  const ended = await begin();
  ended.batches = [batch('failed')];
  await ended.press('refresh');
  assert.equal(ended.state.phase, 'cloudEnded');

  const back = await begin();
  back.batches = [batch('done', { result: { outcomes: [{ contentId: 'c1', status: 'imported', renderId: 'r2' }] } })];
  await back.press('refresh');
  assert.equal(back.loads, 1);

  const local = await begin();
  local.batches = [batch('failed', { result: { fallback: ['c1'] } })];
  local.jobs = [job('running', 'render', { id: 'j2', created_at: T2 }), handoff()];
  await local.press('refresh');
  assert.equal(local.state.phase, 'running');
});

test('a batch that ends between the two reads is seen with the work it left behind', async () => {
  const h = harness(cloudVideo());
  const lists = [[handoff()], [job('queued', 'render', { id: 'j2', created_at: T2 }), handoff()]];
  Object.defineProperty(h, 'jobs', { get: () => (lists.length > 1 ? lists.shift() : lists[0]) });
  h.batches = [batch('failed', { result: { fallback: ['c1'] } })];
  await h.c.refresh();
  assert.equal(h.state.phase, 'queued');
});

test('a batch that already delivered this file, or carries another version, does not hold the review', async () => {
  const delivered = harness(cloudVideo({ created_at: T2, timings: { cloud: { batchId: 'b' } } }));
  delivered.jobs = [handoff()];
  delivered.batches = [batch('importing')];
  await delivered.c.refresh();
  assert.equal(delivered.state.phase, 'idle');
  const other = harness(cloudVideo({ created_at: T2 }));
  other.jobs = [handoff()];
  other.batches = [batch('running', { sent: [{ contentId: 'c1', versionId: 'v0' }] })];
  await other.c.refresh();
  assert.equal(other.state.locked, false);
});

test('a later check does not hide cloud work that can still replace the video', async () => {
  const h = harness(cloudVideo());
  h.jobs = [job('succeeded', 'qc', { id: 'j2', created_at: T2 }), handoff()];
  h.batches = [batch('running')];
  await h.c.refresh();
  assert.equal(h.state.phase, 'cloud');
});

test('making the video again says when the voice may be paid for again', async () => {
  const ask = async (tts_provider, { stage = 'render', provider = 'kokoro', engine } = {}) => {
    const d = cloudVideo({ tts_provider });
    if (engine) d.version.package.voice = { engine };
    const h = harness(d);
    h.settings = { ...h.settings, production: { voice: { provider } } };
    await h.c.refresh();
    await h.press(stage);
    assert.equal(h.state.phase, 'ask');
    return h.html.includes(REMAKE.paid);
  };
  for (const p of ['elevenlabs', 'openai']) {
    assert.equal(await ask(p), true, p);
    assert.equal(await ask(p, { stage: 'qc' }), false, 'a check makes no voice');
    assert.equal(await ask('kokoro', { provider: p }), true, 'the voice chosen now is paid');
    assert.equal(await ask('kokoro', { engine: p }), true, 'the voice of this video is paid');
    assert.equal(await ask('upload', { provider: p }), false, 'his own recording is used');
  }
  assert.equal(await ask('kokoro'), false);
  assert.equal(await ask('kokoro', { provider: 'elevenlabs', engine: 'kokoro' }), false);
});

test('the question says when the app can approve and schedule by itself', async () => {
  const auto = (mode, enabled) => ({ publishing: { mode, auto: { enabled } } });
  const cases = [[auto('auto', true), 'autoOn'], [auto('auto', false), null], [auto('publish_approved', true), null], [null, 'autoMaybe'], [{}, 'autoMaybe']];
  for (const stage of ['qc', 'render']) for (const [settings, key] of cases) {
    const h = harness();
    h.settings = settings;
    await h.c.refresh();
    await h.press(stage);
    assert.equal(h.state.phase, 'ask');
    for (const k of ['autoOn', 'autoMaybe']) assert.equal(h.html.includes(REMAKE[k]), k === key, `${stage} ${k}`);
    assert.doesNotMatch(h.html, /private/);
  }
});

test('work that started elsewhere is followed, before the question and just before sending', async () => {
  for (const when of ['ask', 'send']) {
    const h = harness();
    await h.c.refresh();
    if (when === 'send') await h.press('render');
    h.jobs = [job('running', 'render')];
    await h.press(when === 'send' ? 'confirm' : 'render');
    assert.equal(h.posts().length, 0, when);
    assert.equal(h.state.phase, 'running');
    assert.ok(h.next, 'the active work is followed');
  }
});

test('nothing is sent when the last look finds a script, cloud work, finished work or no answer', async () => {
  const cases = {
    waiting: (h) => { h.jobs = [job('running', 'script')]; },
    cloud: (h) => { h.jobs = [handoff()]; h.batches = [batch('running')]; },
    changed: (h) => { h.jobs = [job('succeeded', 'render', { id: 'j9', result: { renderId: 'r2' } })]; },
    offline: (h) => { h.jobs = null; },
  };
  for (const [phase, change] of Object.entries(cases)) {
    const h = harness(cloudVideo());
    await h.c.refresh();
    await h.press('render');
    change(h);
    await h.press('confirm');
    assert.equal(h.posts().length, 0, phase);
    assert.equal(h.state.phase, phase);
    assert.equal(h.loads, phase === 'changed' ? 1 : 0);
  }
});

test('work he cancelled here can be started again without a reload', async () => {
  const h = harness();
  await h.c.refresh();
  await h.press('qc');
  h.write = () => job('queued');
  await h.press('confirm');
  h.write = () => job('cancelled');
  await h.press('cancel');
  h.jobs = [job('cancelled')];
  await h.press('qc');
  assert.equal(h.state.phase, 'ask');
  assert.equal(h.loads, 0);
});

test('Cancel tapped during the background read is sent once when the read ends', async () => {
  for (const end of ['queued', 'paused', 'offline']) {
    const h = harness();
    h.jobs = [job('queued')];
    await h.c.refresh();
    const pending = Promise.withResolvers();
    h.jobs = pending.promise;
    h.write = () => job('cancelled');
    const read = h.next();
    await h.press('cancel');
    await h.press('cancel');
    assert.equal(h.posts().length, 0);
    pending.resolve(end === 'offline' ? null : [job(end)]);
    await read;
    assert.deepEqual(h.posts(), [['POST', '/api/jobs/j1/cancel', {}]], end);
    assert.equal(h.state.phase, 'cancelled');
  }
});

test('Cancel tapped too late says so, and never cancels the follow-up check instead', async () => {
  const check = job('queued', 'qc', { id: 'j2', idempotency_key: 'qc:r2' });
  for (const rows of [[job('running', 'render')], [check, job('succeeded', 'render', { result: { renderId: 'r2' } })]]) {
    const h = harness();
    h.jobs = [job('queued', 'render')];
    await h.c.refresh();
    const pending = Promise.withResolvers();
    h.jobs = pending.promise;
    const read = h.next();
    await h.press('cancel');
    pending.resolve(rows);
    await read;
    assert.equal(h.posts().length, 0);
    assert.ok(h.html.includes(REMAKE.late));
    assert.ok(h.next, 'still followed');
  }
});

test('the wait sentence leaves the Approve box when the work is cancelled', async () => {
  const { mountRemake } = await import('../public/v5/features/review/remake.panel.js');
  const said = [];
  const host = slotHost([{ mount: () => ({ unsay: (s) => said.push(s) }) }, { mount: () => null }]);
  host.mount(() => ({}), {});
  const events = {};
  const body = { ownerDocument: {}, contains: () => false, addEventListener: (n, fn) => { events[n] = fn; }, querySelector: () => null };
  const api = async (method) => (method === 'POST' ? job('cancelled') : [job('paused')]);
  const ready = () => new Promise((resolve) => setImmediate(resolve));
  const ctl = mountRemake({ querySelector: () => body }, { detail: video(), api, onFree: () => host.unsay(REMAKE.blocked) });
  await ready();
  assert.equal(ctl.blocked(), REMAKE.blocked);
  assert.deepEqual(said, []);
  const target = { dataset: { remake: 'cancel' }, closest() { return this; } };
  events.click({ target });
  await ready();
  assert.equal(ctl.blocked(), '');
  assert.deepEqual(said, [REMAKE.blocked]);
  ctl.cleanup();
});
