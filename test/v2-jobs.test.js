// R4-V2 P4-B3: core/jobs.js, the ONE poller of v2 (v1 had 11 pollers and a 30 s badge poll). 3 s while a job is queued, running or
// paused; 15 s otherwise; nothing while the tab is hidden; one request at a time; the first subscriber starts it, the last stops it.
// Dependency-free: fake timers and a fake page visibility; no real timer, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeTimers } from './v2-fake-dom.mjs';
import { createJobsPoller } from '../public/v2/core/jobs.js';

const flush = () => new Promise((r) => setImmediate(r));
const J = (id, status = 'running', type = 'content.render', contentId = 'v1') => ({ id, type, status, payload: { contentId } });

function harness({ jobs = [], hidden = false, lookupResult } = {}) {
  const timers = fakeTimers();
  const h = { timers, jobs, hidden, fetches: 0, lookups: [], failNext: false, hold: null, listeners: new Set() };
  const visibility = { hidden: () => h.hidden, onChange: (fn) => { h.listeners.add(fn); return () => h.listeners.delete(fn); } };
  const fetchJobs = async () => {
    h.fetches += 1;
    if (h.hold) await h.hold;
    if (h.failNext) { h.failNext = false; throw new Error('offline'); }
    return h.jobs;
  };
  const lookup = async (id) => { h.lookups.push(id); if (lookupResult === 'fail') throw new Error('gone'); return lookupResult?.[id] ?? { id, status: 'succeeded', type: 'content.render', payload: { contentId: 'v1' }, last_error: null }; };
  h.poller = createJobsPoller({ fetchJobs, lookup, timers, visibility });
  h.events = [];
  h.sub = () => h.poller.subscribe((ev) => h.events.push(ev));
  h.setHidden = (v) => { h.hidden = v; for (const fn of h.listeners) fn(); };
  h.advance = async (ms) => { h.timers.advance(ms); await flush(); };
  return h;
}

test('one poller: the first subscriber starts it with one request at once, more subscribers add none, the last one stops it', async () => {
  const h = harness();
  const off1 = h.sub();
  const off2 = h.sub();
  await flush();
  assert.equal(h.fetches, 1);
  await h.advance(15_000);
  assert.equal(h.fetches, 2, 'two subscribers, one request per tick');
  off1();
  await h.advance(15_000);
  assert.equal(h.fetches, 3, 'still running for the second');
  off2();
  assert.equal(h.timers.pending(), 0, 'no timer is left');
  await h.advance(60_000);
  assert.equal(h.fetches, 3);
});

test('cadence: 15 s with nothing to do, 3 s while a job is queued, running or paused, back to 15 s when it ends', async () => {
  const h = harness();
  h.sub();
  await flush();
  assert.equal(h.fetches, 1);
  await h.advance(14_999);
  assert.equal(h.fetches, 1);
  h.jobs = [J('a', 'queued')];
  await h.advance(1);
  assert.equal(h.fetches, 2, 'idle: 15 s');
  await h.advance(2_999);
  assert.equal(h.fetches, 2);
  await h.advance(1);
  assert.equal(h.fetches, 3, 'a job is waiting: 3 s');
  h.jobs = [J('a', 'paused')];
  await h.advance(3_000);
  assert.equal(h.fetches, 4, 'paused is still a job: 3 s');
  h.jobs = [];
  await h.advance(3_000);
  assert.equal(h.fetches, 5);
  await h.advance(14_999);
  assert.equal(h.fetches, 5);
  await h.advance(1);
  assert.equal(h.fetches, 6, 'nothing left: 15 s again');
});

test('hidden: no request while the tab is hidden; coming back runs one at once', async () => {
  const h = harness({ jobs: [J('a')] });
  h.sub();
  await flush();
  assert.equal(h.fetches, 1);
  h.setHidden(true);
  assert.equal(h.timers.pending(), 0, 'the timer is cleared');
  await h.advance(120_000);
  assert.equal(h.fetches, 1);
  h.setHidden(false);
  await flush();
  assert.equal(h.fetches, 2, 'back: one request now');
  await h.advance(3_000);
  assert.equal(h.fetches, 3, 'and the cadence goes on');
});

test('hidden at the start: nothing is requested until the tab is visible', async () => {
  const h = harness({ hidden: true });
  h.sub();
  await flush();
  assert.equal(h.fetches, 0);
  assert.equal(h.timers.pending(), 0);
  h.setHidden(false);
  await flush();
  assert.equal(h.fetches, 1);
});

test('one request at a time: a slow answer is not overtaken by the next tick or by a visibility change', async () => {
  const h = harness();
  let release;
  h.hold = new Promise((r) => { release = r; });
  h.sub();
  await flush();
  assert.equal(h.fetches, 1);
  h.setHidden(true);
  h.setHidden(false);
  await h.advance(60_000);
  assert.equal(h.fetches, 1, 'still the first request');
  h.hold = null;
  release();
  await flush();
  assert.equal(h.fetches, 1);
  await h.advance(15_000);
  assert.equal(h.fetches, 2);
});

test('a failed request sends an error event and falls back to 15 s even while a job runs; the next good one recovers', async () => {
  const h = harness({ jobs: [J('a')] });
  h.sub();
  await flush();
  h.failNext = true;
  await h.advance(3_000);
  assert.equal(h.events.at(-1).type, 'error');
  assert.equal(h.fetches, 2);
  await h.advance(14_999);
  assert.equal(h.fetches, 2, 'backed off');
  await h.advance(1);
  assert.equal(h.fetches, 3);
  await h.advance(3_000);
  assert.equal(h.fetches, 4, 'recovered: 3 s again');
});

test('events: the first answer is a quiet baseline; later a new job is started, a job that disappeared is finished with its real status', async () => {
  const h = harness({ jobs: [J('old')] });
  h.sub();
  await flush();
  assert.deepEqual(h.events.map((e) => e.type), ['tick'], 'no change event for a job that was already running');
  h.jobs = [J('old'), J('new', 'queued', 'takes.join', 'v2')];
  await h.advance(3_000);
  const change = h.events.find((e) => e.type === 'change');
  assert.deepEqual(change.started.map((j) => [j.id, j.type, j.contentId]), [['new', 'takes.join', 'v2']]);
  assert.deepEqual(change.finished, []);
  h.jobs = [J('new', 'running', 'takes.join', 'v2')];
  await h.advance(3_000);
  const done = h.events.filter((e) => e.type === 'change').at(-1);
  assert.deepEqual(done.finished.map((j) => [j.id, j.status, j.contentId]), [['old', 'succeeded', 'v1']]);
  assert.deepEqual(h.lookups, ['old']);
  const tick = h.events.filter((e) => e.type === 'tick').at(-1);
  assert.deepEqual([tick.active, tick.jobs.map((j) => j.id)], [1, ['new']]);
});

test('events: a failed job reports its status and error; a job that cannot be looked up is gone', async () => {
  const h = harness({ jobs: [J('a'), J('b')], lookupResult: { a: { id: 'a', status: 'failed', type: 'content.render', payload: { contentId: 'v1' }, last_error: 'Render failed' } } });
  h.sub();
  await flush();
  h.jobs = [];
  await h.advance(3_000);
  const fin = h.events.find((e) => e.type === 'change').finished;
  assert.deepEqual(fin.map((f) => [f.id, f.status, f.error]), [['a', 'failed', 'Render failed'], ['b', 'succeeded', '']]);
  const g = harness({ jobs: [J('x')], lookupResult: 'fail' });
  g.sub();
  await flush();
  g.jobs = [];
  await g.advance(3_000);
  assert.deepEqual(g.events.find((e) => e.type === 'change').finished.map((f) => [f.id, f.status]), [['x', 'gone']]);
});

test('events: at most 10 jobs are looked up in one tick (bounded); the rest are gone', async () => {
  const many = Array.from({ length: 14 }, (_, i) => J(`j${i}`));
  const h = harness({ jobs: many });
  h.sub();
  await flush();
  h.jobs = [];
  await h.advance(3_000);
  const fin = h.events.find((e) => e.type === 'change').finished;
  assert.equal(fin.length, 14);
  assert.equal(h.lookups.length, 10);
  assert.equal(fin.filter((f) => f.status === 'gone').length, 4);
});

test('snapshot() has the latest jobs; a throwing subscriber does not stop the others; stop() sends nothing more', async () => {
  const h = harness({ jobs: [J('a')] });
  assert.deepEqual(h.poller.snapshot(), { jobs: [], active: 0, at: null });
  const log = console.error; // the poller reports the bad subscriber with console.error: keep the test output clean
  console.error = () => {};
  h.poller.subscribe(() => { throw new Error('bad subscriber'); });
  h.sub();
  await flush();
  console.error = log;
  assert.equal(h.poller.snapshot().active, 1);
  assert.equal(h.poller.snapshot().jobs[0].id, 'a');
  assert.ok(h.events.some((e) => e.type === 'tick'));
  const n = h.events.length;
  h.poller.stop();
  await h.advance(60_000);
  assert.equal(h.events.length, n);
  assert.equal(h.timers.pending(), 0);
});

test('tickNow() asks at once and restarts the wait; it is ignored while a request is in flight', async () => {
  const h = harness();
  h.sub();
  await flush();
  await h.advance(10_000);
  h.poller.tickNow();
  await flush();
  assert.equal(h.fetches, 2);
  await h.advance(14_999);
  assert.equal(h.fetches, 2, 'the 15 s wait started again at the tick');
  await h.advance(1);
  assert.equal(h.fetches, 3);
});

// ---------- the real defaults: the page's visibility, the three job lists, one shared poller ----------
const { fetchActiveJobs, getJobs } = await import('../public/v2/core/jobs.js');

test('fetchActiveJobs asks for running, queued and paused jobs and merges them by id', async () => {
  const asked = [];
  const rows = { running: [{ id: 'a' }, { id: 'b' }], queued: [{ id: 'c' }], paused: [{ id: 'b' }] };
  const jobs = await fetchActiveJobs(async (method, path) => { asked.push(`${method} ${path}`); return rows[path.split('=')[1]]; });
  assert.deepEqual(asked.sort(), ['GET /api/jobs?status=paused', 'GET /api/jobs?status=queued', 'GET /api/jobs?status=running']);
  assert.deepEqual(jobs.map((j) => j.id).sort(), ['a', 'b', 'c']);
});

test('getJobs() is one shared poller; by default it reads the page visibility and waits while the tab is hidden', async () => {
  assert.equal(getJobs(), getJobs());
  const listeners = new Set();
  const page = { visibilityState: 'hidden', addEventListener: (t, f) => listeners.add(f), removeEventListener: (t, f) => listeners.delete(f) };
  const before = globalThis.document;
  globalThis.document = page;
  try {
    const timers = fakeTimers();
    let fetches = 0;
    const poller = createJobsPoller({ fetchJobs: async () => { fetches += 1; return []; }, lookup: async () => ({}), timers });
    const off = poller.subscribe(() => {});
    await flush();
    assert.equal(fetches, 0, 'hidden: no request');
    assert.equal(listeners.size, 1, 'it listens for the tab coming back');
    page.visibilityState = 'visible';
    for (const fn of listeners) fn();
    await flush();
    assert.equal(fetches, 1);
    off();
    assert.equal(listeners.size, 0);
  } finally {
    globalThis.document = before;
  }
});

// ---------- <pp-job-status> (public/v2/ui/pp-job-status.js): one line of words per job or per upload ----------
const { jobText, uploadLines, bindJobStatus, definePpJobStatus } = await import('../public/v2/ui/pp-job-status.js');

test('definePpJobStatus registers the element once, and does nothing without a custom element registry', () => {
  assert.equal(definePpJobStatus(null), false);
  const defined = [];
  const registry = { get: (name) => defined.find((d) => d[0] === name)?.[1], define: (name, ctor) => defined.push([name, ctor]) };
  const had = globalThis.HTMLElement;
  globalThis.HTMLElement = class {};
  try {
    assert.equal(definePpJobStatus(registry), true);
    assert.equal(definePpJobStatus(registry), false, 'already defined');
    assert.deepEqual(defined.map((d) => d[0]), ['pp-job-status']);
    assert.equal(typeof defined[0][1].prototype.connectedCallback, 'function');
    assert.equal(typeof defined[0][1].prototype.disconnectedCallback, 'function');
  } finally {
    globalThis.HTMLElement = had;
  }
});
const { createDocument } = await import('./v2-fake-dom.mjs');

test('jobText: plain words for a waiting, running, paused, finished or failed job', () => {
  assert.equal(jobText({ type: 'content.script', status: 'running' }), 'Writing your script…');
  assert.equal(jobText({ type: 'takes.join', status: 'queued' }), 'Joining the edit…');
  assert.equal(jobText({ type: 'something.new', status: 'running' }), 'Working…');
  assert.equal(jobText({ type: 'content.render', status: 'paused' }), 'Waiting. Background work is paused.');
  assert.equal(jobText({ type: 'content.render', status: 'succeeded' }), 'Done.');
  assert.equal(jobText({ type: 'content.render', status: 'failed', error: '' }), 'Failed.');
  assert.equal(jobText({ type: 'publish.post', status: 'failed', error: 'Network error calling graph.facebook.com: ENOTFOUND' }), 'Failed. The PC could not reach the platform. The internet may be down.');
  assert.equal(jobText({ type: 'content.render', status: 'failed', error: 'odd text' }), 'Failed. odd text');
  assert.equal(jobText({ type: 'content.render', status: 'cancelled' }), 'Stopped.');
  assert.equal(jobText({ type: 'content.render', status: 'gone' }), '');
});

test('uploadLines: one sentence per platform in the order of the post ids; final when nothing is still going out', () => {
  const posts = [{ id: 'a', platform: 'youtube', state: 'published' }, { id: 'b', platform: 'instagram', state: 'uploading' }, { id: 'c', platform: 'facebook', state: 'failed' }, { id: 'z', platform: 'youtube', state: 'published' }];
  assert.deepEqual(uploadLines(posts, ['a', 'b']), { lines: ['YouTube done.', 'Instagram uploading.'], text: 'YouTube done. Instagram uploading.', final: false });
  assert.deepEqual(uploadLines(posts, ['b', 'a']).lines, ['Instagram uploading.', 'YouTube done.']);
  assert.deepEqual(uploadLines(posts, ['a', 'c']), { lines: ['YouTube done.', 'Facebook failed.'], text: 'YouTube done. Facebook failed.', final: true });
  assert.deepEqual(uploadLines(posts, ['nope']), { lines: [], text: '', final: false }, 'not listed yet: not final');
  for (const state of ['pending', 'scheduled', 'processing_remote', 'scheduled_remote', 'needs_reconciliation']) assert.equal(uploadLines([{ id: 'x', platform: 'instagram', state }], ['x']).lines[0], 'Instagram uploading.', state);
  assert.equal(uploadLines([{ id: 'x', platform: 'youtube', state: 'missed' }], ['x']).lines[0], 'YouTube failed.');
  assert.equal(uploadLines([{ id: 'x', platform: 'youtube', state: 'held_for_review' }], ['x']).lines[0], 'YouTube is held for your review.');
});

function statusEl(attrs) {
  const el = createDocument().createElement('pp-job-status');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
function bound(attrs, extra = {}) {
  const el = statusEl(attrs);
  const said = [];
  let handler = null;
  let off = 0;
  const api = bindJobStatus(el, { subscribe: (fn) => { handler = fn; return () => { off += 1; }; }, announce: (kind, text) => said.push([kind, text]), loadPosts: async () => [], ...extra });
  return { el, said, send: (ev) => handler(ev), off: () => off, api };
}
const activeJob = (id, type, status, contentId = 'v1') => ({ id, type, status, contentId, error: '' });

test('pp-job-status silent: the words are written, nothing is announced (the caller speaks once for it)', async () => {
  const b = bound({ 'job-id': 'j1', silent: '' });
  b.send({ type: 'tick', jobs: [activeJob('j1', 'content.render', 'running')], active: 1 });
  b.send({ type: 'change', started: [], finished: [{ id: 'j1', type: 'content.render', contentId: 'v1', status: 'succeeded', error: '' }] });
  await flush();
  assert.equal(b.el.textContent, 'Done.');
  assert.deepEqual(b.said, []);
});

test('pp-job-status status-id: a change is spoken into that element (a status inside a dialog), not the page region; an id that is not there falls back to the page', async () => {
  const doc = createDocument();
  const target = doc.createElement('p');
  target.id = 'pub-live';
  doc.body.append(target);
  const el = doc.createElement('pp-job-status');
  el.setAttribute('job-id', 'j1');
  el.setAttribute('status-id', 'pub-live');
  doc.body.append(el);
  const said = [];
  let handler = null;
  bindJobStatus(el, { subscribe: (fn) => { handler = fn; return () => {}; }, announce: (kind, text) => said.push([kind, text]), loadPosts: async () => [] });
  handler({ type: 'tick', jobs: [activeJob('j1', 'content.render', 'running')], active: 1 });
  await flush();
  assert.equal(target.textContent, '', 'the first line is not spoken');
  handler({ type: 'change', started: [], finished: [{ id: 'j1', type: 'content.render', contentId: 'v1', status: 'succeeded', error: '' }] });
  await flush();
  assert.equal(target.textContent, 'Done.');
  assert.deepEqual(said, [], 'nothing went to the page region');
  const lone = bound({ 'job-id': 'j2', 'status-id': 'nowhere' });
  lone.send({ type: 'tick', jobs: [activeJob('j2', 'content.render', 'running')], active: 1 });
  lone.send({ type: 'change', started: [], finished: [{ id: 'j2', type: 'content.render', contentId: 'v1', status: 'succeeded', error: '' }] });
  await flush();
  assert.deepEqual(lone.said, [['polite', 'Done.']]);
});

test('pp-job-status job-id: shows the job in words, announces only a change, says done at the end', async () => {
  const b = bound({ 'job-id': 'j1' });
  b.send({ type: 'tick', jobs: [activeJob('j1', 'content.render', 'running')], active: 1 });
  await flush();
  assert.equal(b.el.textContent, 'Rendering your video…');
  assert.deepEqual(b.said, [], 'the first line is not announced: he just pressed the button');
  b.send({ type: 'tick', jobs: [activeJob('j1', 'content.render', 'running')], active: 1 });
  await flush();
  assert.deepEqual(b.said, [], 'the same words again: silent');
  b.send({ type: 'change', started: [], finished: [{ id: 'j1', type: 'content.render', contentId: 'v1', status: 'succeeded', error: '' }] });
  await flush();
  assert.equal(b.el.textContent, 'Done.');
  assert.deepEqual(b.said, [['polite', 'Done.']]);
  b.send({ type: 'tick', jobs: [], active: 0 });
  await flush();
  assert.equal(b.el.textContent, 'Done.', 'it stays');
  assert.equal(b.said.length, 1);
});

test('pp-job-status content-id: follows whichever job of that video is active; another video is ignored', async () => {
  const b = bound({ 'content-id': 'v7' });
  b.send({ type: 'tick', jobs: [activeJob('x', 'content.script', 'running', 'other')], active: 1 });
  await flush();
  assert.equal(b.el.textContent, '');
  b.send({ type: 'tick', jobs: [activeJob('y', 'takes.join', 'queued', 'v7')], active: 1 });
  await flush();
  assert.equal(b.el.textContent, 'Joining the edit…');
  b.send({ type: 'change', started: [], finished: [{ id: 'y', type: 'takes.join', contentId: 'v7', status: 'failed', error: 'Render failed' }] });
  await flush();
  assert.equal(b.el.textContent, 'Failed. Render failed');
  assert.equal(b.said.at(-1)[1], 'Failed. Render failed');
});

test('pp-job-status post-ids: per-platform lines from the posts; stops listening when every upload is final', async () => {
  let posts = [{ id: 'a', platform: 'youtube', state: 'uploading' }, { id: 'b', platform: 'instagram', state: 'pending' }];
  const b = bound({ 'post-ids': 'a,b' }, { loadPosts: async () => posts });
  b.send({ type: 'tick', jobs: [], active: 1 });
  await flush();
  assert.equal(b.el.textContent, 'YouTube uploading. Instagram uploading.');
  posts = [{ id: 'a', platform: 'youtube', state: 'published' }, { id: 'b', platform: 'instagram', state: 'uploading' }];
  b.send({ type: 'tick', jobs: [], active: 1 });
  await flush();
  assert.equal(b.el.textContent, 'YouTube done. Instagram uploading.');
  assert.deepEqual(b.said, [['polite', 'YouTube done. Instagram uploading.']]);
  assert.equal(b.off(), 0);
  posts = [{ id: 'a', platform: 'youtube', state: 'published' }, { id: 'b', platform: 'instagram', state: 'published' }];
  b.send({ type: 'tick', jobs: [], active: 0 });
  await flush();
  assert.equal(b.el.textContent, 'YouTube done. Instagram done.');
  assert.equal(b.off(), 1, 'final: it stopped listening');
});

test('pp-job-status: destroy() stops listening, and a post list that cannot be loaded keeps the last line', async () => {
  const b = bound({ 'post-ids': 'a' }, { loadPosts: async () => { throw new Error('offline'); } });
  b.send({ type: 'tick', jobs: [], active: 0 });
  await flush();
  assert.equal(b.el.textContent, '');
  b.api.destroy();
  assert.equal(b.off(), 1);
  b.api.destroy();
  assert.equal(b.off(), 1, 'twice is safe');
  assert.throws(() => bindJobStatus(statusEl({}), { subscribe: () => () => {}, announce() {}, loadPosts: async () => [] }), /job-id, content-id or post-ids/);
});
