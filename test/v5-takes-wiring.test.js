// The Takes screen's presses and reads (no browser): a double press writes once, a late answer never goes over a newer one,
// a stop that comes too late says so, nothing is removed or replaced without his yes, and the route is in place. All made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTakesActions, failText } from '../public/v5/features/takes/takes.actions.js';
import { createTakesReader } from '../public/v5/features/takes/takes.data.js';
import { retryFrame } from '../public/v5/features/takes/takes.frames.js';
import { takesApi } from '../public/v5/features/takes/takes.api.js';
import { TAKES } from '../public/v5/strings/en.takes.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { resolveRoute } from '../public/v5/core/router.js';
import { pageTitle } from '../public/v5/core/page-title.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const STRIP = Object.freeze({
  id: 'ast_a', label: 'Take 1', seconds: 42, exclude: [{ from: 1, to: 2 }], used: { what: 'line 1' }, hasWords: true,
  words: [{ text: 'one', start: 0, end: 0.5 }, { text: 'two', start: 1, end: 1.5 }, { text: 'three', start: 2, end: 2.5 }],
});

// server: the takes a read of the list answers with (writes are recorded in `calls`; reads are not).
function rig({ strip = STRIP, answers = {}, reread = null, server = () => [strip] } = {}) {
  const calls = [];
  const state = { model: { strips: [strip], planAt: 'P1', reader: 'google', toHear: ['ast_n'], choice: { text: 'old' }, notInVideo: true }, ui: { open: 'ast_a', ask: null, busy: false, marking: null, said: null } };
  const log = { focus: [], changed: [], seek: [], loads: 0 };
  const api = takesApi(async (method, path, body) => {
    if (method === 'GET') return { takes: server() };
    calls.push({ method, path, body });
    return answers[`${method} ${path}`]?.() ?? Promise.resolve({});
  });
  const actions = createTakesActions({
    id: 'cnt_1', calls: api, get: () => state,
    setUi: (patch) => { state.ui = { ...state.ui, ...patch }; },
    load: async () => { log.loads += 1; return reread ? reread(state) : true; },
    focus: (name) => log.focus.push(name), changed: (at) => log.changed.push(at), seek: (s) => log.seek.push(s),
  });
  return { actions, state, calls, log };
}

test('a double press writes once; the buttons come back only after the screen has read again', async () => {
  const slow = deferred();
  const { actions, state, calls, log } = rig({ answers: { 'PUT /api/assets/ast_a/exclude': () => slow.promise } });
  const first = actions.run('back', { take: 'ast_a' });
  actions.run('back', { take: 'ast_a' });
  actions.run('stop', { job: 'job_1' });
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(state.ui.busy, true);
  await tick();
  assert.equal(calls.length, 1);
  slow.resolve({});
  await first;
  assert.deepEqual([log.loads, state.ui.busy, log.changed], [1, false, [{ planAt: 'P1', excludes: { ast_a: [{ from: 1, to: 2 }] } }]]);
});

test('leaving out a used take asks first and keeps the parts already marked; keep it changes nothing', async () => {
  const { actions, state, calls } = rig();
  actions.run('out', { take: 'ast_a' });
  assert.deepEqual([state.ui.ask, calls.length], [{ kind: 'out', take: 'ast_a' }, 0]);
  actions.run('ask-no', {});
  assert.deepEqual([state.ui.ask, calls.length], [null, 0]);
  actions.run('out', { take: 'ast_a' });
  await actions.run('ask-yes', {});
  assert.deepEqual(calls[0], { method: 'PUT', path: '/api/assets/ast_a/exclude', body: { ranges: [{ from: 1, to: 2 }, { from: 0, to: 42 }] } });
  assert.equal(state.ui.said.text, 'Take 1 is left out. Nothing is deleted.');
});

test('a take not used is left out at once; ten parts marked cannot take one more', async () => {
  const unused = rig({ strip: { ...STRIP, used: null, exclude: [] } });
  await unused.actions.run('out', { take: 'ast_a' });
  assert.equal(unused.calls.length, 1);
  const full = rig({ strip: { ...STRIP, used: null, exclude: Array.from({ length: 10 }, (_, i) => ({ from: i, to: i + 0.5 })) } });
  await full.actions.run('out', { take: 'ast_a' });
  assert.deepEqual([full.calls.length, full.state.ui.said.text], [0, TAKES.outFull]);
});

test('marking by first and last word, in either order, sends one more part; the third press starts again', async () => {
  const { actions, state, calls, log } = rig();
  actions.run('word', { take: 'ast_a', i: '2', start: '2' });
  assert.deepEqual(log.seek, [2], 'not marking: it plays from the word');
  actions.run('mark', { take: 'ast_a' });
  actions.run('word', { take: 'ast_a', i: '2', start: '2' });
  actions.run('word', { take: 'ast_a', i: '1', start: '1' });
  assert.deepEqual(state.ui.marking, { take: 'ast_a', first: 2, last: 1 });
  await actions.run('mark-save', { take: 'ast_a' });
  assert.deepEqual(calls[0].body, { ranges: [{ from: 1, to: 2 }, { from: 1, to: 2.5 }] });
  assert.equal(state.ui.marking, null);
  actions.run('mark', { take: 'ast_a' });
  for (const i of ['0', '1', '2']) actions.run('word', { take: 'ast_a', i, start: i });
  assert.deepEqual(state.ui.marking, { take: 'ast_a', first: 2, last: null });
  await actions.run('part-back', { take: 'ast_a', i: '0' });
  assert.deepEqual(calls[1].body, { ranges: [] });
});

test('what is left out is read again before it is changed: a part marked meanwhile is never erased', async () => {
  const newer = () => [{ ...STRIP, exclude: [{ from: 5, to: 6 }, { from: 1, to: 2 }] }];
  const marked = rig({ server: newer });
  marked.actions.run('mark', { take: 'ast_a' });
  marked.actions.run('word', { take: 'ast_a', i: '2', start: '2' });
  await marked.actions.run('mark-save', { take: 'ast_a' });
  assert.deepEqual(marked.calls[0].body.ranges, [{ from: 5, to: 6 }, { from: 1, to: 2 }, { from: 2, to: 2.5 }]);
  const back = rig({ server: newer });
  await back.actions.run('part-back', { take: 'ast_a', i: '0' });
  assert.deepEqual(back.calls[0].body.ranges, [{ from: 5, to: 6 }], 'the part he pressed, found by its times');
  const unread = rig({ server: () => { throw new Error('offline'); } });
  await unread.actions.run('back', { take: 'ast_a' });
  assert.deepEqual([unread.calls.length, unread.state.ui.said.text, unread.state.ui.busy], [0, TAKES.noAnswer, false]);
});

test('a mark is written even when he leaves at once (the screen no longer reads for itself)', async () => {
  const left = rig({ reread: () => false });
  left.actions.run('mark', { take: 'ast_a' });
  assert.deepEqual(left.log.focus, ['word:ast_a:0'], 'marking starts on the first word');
  left.actions.run('word', { take: 'ast_a', i: '2', start: '2' });
  await left.actions.run('mark-save', { take: 'ast_a' });
  assert.equal(left.calls[0].body.ranges.length, 2);
});

test('choose, put in and hearing again are asked in the words of what the server has now', async () => {
  for (const act of ['choose', 'join']) {
    const slow = deferred();
    const fresh = rig({ reread: () => slow.promise });
    const asked = fresh.actions.run(act, {});
    fresh.actions.run(act, {});
    assert.deepEqual([fresh.state.ui.ask, fresh.state.ui.busy, fresh.log.loads], [null, true, 1], act);
    slow.resolve(true);
    await asked;
    assert.deepEqual([fresh.state.ui.ask.kind, fresh.state.ui.busy, fresh.log.focus], [act, false, ['ask-no']]);
    const gone = rig({ reread: (state) => { state.model = { ...state.model, choice: null, notInVideo: false }; return true; } });
    await gone.actions.run(act, {});
    assert.equal(gone.state.ui.ask, null, 'nothing left to ask about');
    const unread = rig({ reread: () => false });
    await unread.actions.run(act, {});
    assert.deepEqual([unread.state.ui.ask, unread.state.ui.said.text, unread.state.ui.busy], [null, TAKES.noAnswer, false]);
  }
});

test('hearing again replaces words, so it asks; a take with no words is sent at once, with no names', async () => {
  const has = rig();
  await has.actions.run('hear', { take: 'ast_a' });
  assert.equal(has.calls.length, 0);
  await has.actions.run('ask-yes', {});
  assert.deepEqual(has.calls[0], { method: 'POST', path: '/api/content/cnt_1/takes/transcribe', body: { again: ['ast_a'], reader: 'google', takeIds: ['ast_n'] } });
  const none = rig({ strip: { ...STRIP, hasWords: false, words: [] } });
  none.actions.run('hear', { take: 'ast_a' });
  await tick();
  assert.deepEqual(none.calls[0].body, { reader: 'google', takeIds: ['ast_n'] });
});

test('remove, choose and put in: nothing is sent before his yes', async () => {
  for (const [act, data, call] of [['remove', { take: 'ast_a' }, 'DELETE /api/assets/ast_a'], ['choose', {}, 'POST /api/content/cnt_1/takes/plan'], ['join', {}, 'POST /api/content/cnt_1/takes/join']]) {
    const { actions, calls, state } = rig();
    await actions.run(act, data);
    assert.equal(calls.length, 0, act);
    assert.equal(state.ui.ask.kind, act);
    await actions.run('ask-yes', {});
    assert.equal(`${calls[0].method} ${calls[0].path}`, call);
  }
});

test('stop during a run: the job has started, so the app says it cannot be stopped and reads again', async () => {
  const started = () => Promise.reject(Object.assign(new Error('A running job cannot be cancelled'), { status: 409 }));
  const { actions, state, log, calls } = rig({ answers: { 'POST /api/jobs/job_1/cancel': started } });
  await actions.run('stop', { job: 'job_1' });
  assert.equal(calls.length, 1);
  assert.deepEqual([state.ui.said.text, state.ui.said.tone, log.loads, state.ui.busy], [TAKES.tooLate, 'bad', 1, false]);
});

test('what a failed write says: a kept take, a lost reply, the server\'s own words', async () => {
  const kept = Object.assign(new Error('This asset is used in a content version and is kept for the audit trail'), { status: 400 });
  assert.equal(failText(kept, 'remove'), TAKES.removeRefused);
  assert.equal(failText(new Error('fetch failed'), 'remove'), TAKES.noAnswer);
  assert.equal(failText(Object.assign(new Error('Unexpected error.'), { status: 500 }), 'remove'), TAKES.removeBusy);
  assert.equal(failText(Object.assign(new Error('This video is published'), { status: 409, hint: 'Edit the script first.' })), 'This video is published Edit the script first.');
  const lost = rig({ answers: { 'PUT /api/assets/ast_a/exclude': () => Promise.reject(new Error('net')) } });
  await lost.actions.run('back', { take: 'ast_a' });
  assert.deepEqual([lost.log.changed, lost.state.ui.said.text], [[], TAKES.noAnswer]);
});

const answer = (name) => ({ takes: [{ id: 'ast_a', name, transcript: { words: 1, text: name } }], jobs: {} });

test('a late answer never goes over a newer one, and a late failure is dropped too', async () => {
  const waits = [deferred(), deferred(), deferred(), deferred()];
  let n = 0;
  const read = createTakesReader({ takes: () => waits[n++].promise, words: async () => ({ lines: 1, takes: [] }), jobs: async () => [], video: async () => ({ item: { title: 'T' } }) }, 'cnt_1');
  const older = read();
  const newer = read();
  waits[1].resolve(answer('new'));
  assert.equal((await newer).answer.takes[0].name, 'new');
  waits[0].resolve(answer('old'));
  assert.equal(await older, null);
  const failing = read();
  const last = read();
  waits[3].resolve(answer('new'));
  waits[2].reject(new Error('late'));
  assert.equal(await failing, null);
  assert.ok(await last);
});

test('the words are read again only when the takes changed; the jobs only while work is on; a missing extra is no error', async () => {
  let words = 0;
  let jobs = 0;
  let status = 'queued';
  const read = createTakesReader({
    takes: async () => ({ ...answer('a'), jobs: { plan: { status } } }), words: async () => { words += 1; return { lines: 1, takes: [] }; },
    jobs: async () => { jobs += 1; throw new Error('no'); }, video: async () => { throw new Error('no'); },
  }, 'cnt_1');
  const first = await read();
  status = 'succeeded';
  const second = await read(first);
  assert.deepEqual([words, jobs, second.jobs, second.video.title], [1, 1, [], '']);
});

test('a still the app turned away (too many at once) is asked for again, a few times only', () => {
  const later = [];
  const set = [];
  const img = { tagName: 'IMG', isConnected: true, dataset: {}, getAttribute: () => '/api/takes/ast_a/frame?t=1.00', setAttribute: (...a) => set.push(a) };
  const timers = { setTimeout: (fn, ms) => later.push({ fn, ms }) };
  for (let i = 0; i < 20; i += 1) retryFrame(img, timers);
  assert.equal(later.length, 8);
  assert.ok(later[1].ms > later[0].ms, 'each time a little later');
  later[0].fn();
  assert.deepEqual(set, [['src', '/api/takes/ast_a/frame?t=1.00']]);
  retryFrame({ tagName: 'VIDEO', isConnected: true, dataset: {} }, timers);
  assert.equal(later.length, 8);
});

test('the screen is at #/takes/<id> and has its own title', () => {
  assert.equal(typeof ROUTES.takes, 'function');
  assert.deepEqual({ ...resolveRoute('#/takes/cnt_1', Object.keys(ROUTES)) }, { name: 'takes', rest: ['cnt_1'], params: {} });
  assert.equal(pageTitle('takes'), 'Takes · AI PopUp');
});
