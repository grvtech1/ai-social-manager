// Check while there is no finished video to check: it moves by itself, is started and stopped once, and hands the page back when the video is there.
// The controller without a page: a stand-in app, a stand-in jobs poller and a clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makingController } from '../public/v5/features/review/making.controller.js';
import { MAKING as M } from '../public/v5/strings/en.making.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';
import { makingView } from '../public/v5/features/review/making.view.js';

const step = (id, state, more = {}) => ({ id, state, ...(state === 'done' ? {} : { about: 30 }), ...more });
const MAKING = Object.freeze({ state: 'making', seconds: 50, where: 'laptop', ahead: 0, paused: false, stop: null });
const steps = (join, video = 'later', check = 'later') => [step('edit', 'done'), step('join', join, join === 'running' ? { seconds: 5 } : {}), step('video', video, video === 'running' ? { seconds: 2 } : {}), step('check', check)];
const joining = { ...MAKING, steps: steps('running') };
const picture = { ...MAKING, steps: steps('done', 'running') };
const failed = { ...MAKING, state: 'failed', steps: steps('failed') };
const notMade = { ...MAKING, state: 'notMade', steps: steps('later') };
const video = (making, state = 'scripted') => ({ item: { id: 'c1', state }, version: { id: 'v1', package: { generation: { method: 'manual', provider: 'recording' } } }, render: null, posts: [], making });
const READY = video({ ...MAKING, state: 'made', steps: [] }, 'review_required');
const turn = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

function open(making, settings = { publishing: { mode: 'publish_approved' } }) {
  const h = { calls: [], said: [], left: [], painted: 0, now: 0, latest: video(making), fail: null, listen: null };
  let sent = 0;
  const api = async (method, path, body) => {
    h.calls.push([method, path, ...(body ? [body] : [])]);
    if (method === 'POST') { if (h.fail) throw h.fail; h.latest = h.after ?? h.latest; return h.answer ?? {}; }
    if (path === '/api/settings') { if (!settings) throw new Error('x'); return { settings }; }
    if (h.down) throw Object.assign(new Error('offline'), { status: 0 });
    if (h.quickList && h.posts().length > sent) { // as in the browser: the list of the jobs is there before the video he waits for, so it is asked for once more
      sent = h.posts().length;
      h.listen({ type: 'tick', jobs: [{ id: `after ${sent}`, status: 'queued' }] });
    }
    return h.latest;
  };
  const jobs = { subscribe: (fn) => { h.listen = fn; return () => { h.listen = null; }; }, tickNow: () => { h.asked = true; } };
  h.c = makingController({ detail: h.latest, api, jobs, workshop: 'edit', now: () => h.now, stays: (d) => d.item.state !== 'review_required',
    paint: (state) => { h.state = state; h.painted += 1; }, say: (text) => { h.said.push(text); }, leave: (d) => { h.left.push(d); } });
  h.tick = async (...list) => { h.listen?.({ type: 'tick', jobs: list.map((s, i) => ({ id: `j${i}`, status: s })) }); await turn(); };
  h.press = async (action) => { h.c.press(action); await turn(); };
  h.posts = () => h.calls.filter(([method]) => method === 'POST').map(([, path]) => path);
  h.reads = () => h.calls.filter(([, path]) => path === '/api/content/c1').length;
  return h;
}

test('it reads the video again only when the work of the app moved', async () => {
  const h = open(joining);
  await h.tick('running');
  await h.tick('running');
  assert.equal(h.reads(), 1, 'the first look, then nothing new');
  await h.tick('succeeded');
  assert.equal(h.reads(), 2);
});

test('a step that ends is drawn and heard once; the same step read again says nothing', async () => {
  const h = open(joining);
  await h.tick('running');
  assert.deepEqual(h.said, []);
  h.latest = video(picture);
  await h.tick('running', 'queued');
  assert.deepEqual(h.state.page.rows.map((r) => r.look), ['done', 'done', 'now', 'next']);
  assert.deepEqual(h.said, ['Now: Making the picture and sound.']);
  await h.tick('running');
  assert.deepEqual(h.said.length, 1);
  h.latest = video({ ...failed, steps: steps('done', 'failed') });
  await h.tick();
  assert.deepEqual([h.state.page.kind, h.said.at(-1)], ['failed', 'Your video was not made. The reason is not clear.']);
});

test('he pauses background work, and switches it on again: both are heard, though the step is the same', async () => {
  const waiting = { ...MAKING, steps: steps('waiting') };
  const h = open(waiting);
  await h.tick('queued');
  h.latest = video({ ...waiting, paused: true });
  await h.tick('queued', 'queued');
  assert.deepEqual(h.said, ['Making your video is paused. Background work is paused. Nothing runs until you switch it back on.']);
  h.latest = video(waiting);
  await h.tick('queued');
  assert.equal(h.said.at(-1), 'Your video is being made. Now: Joining your takes.');
  const words = { state: 'busy', doing: 'takes.transcribe', work: { state: 'running', seconds: 1 }, ahead: 0, paused: false };
  h.latest = video(words);
  await h.tick('running');
  assert.equal(h.said.at(-1), 'The app is working on this video. Now: Writing down what you say.');
  h.latest = video({ ...words, work: { state: 'waiting' }, paused: true });
  await h.tick('queued');
  assert.equal(h.said.at(-1), 'The work on this video is paused. Background work is paused. Nothing runs until you switch it back on.');
});

test('the clock goes on from the last answer', async () => {
  const h = open(joining);
  h.now = 4_000;
  assert.match(h.c.times().now, /^9 s so far/);
  await h.tick('running');
  assert.match(h.c.times().now, /^5 s so far/, 'a new answer: counted from there');
  h.latest = video(notMade);
  await h.tick();
  assert.equal(h.c.times(), null);
});

test('the video is there: the page is handed back once, and nothing is drawn or read after it', async () => {
  const h = open(picture);
  h.latest = READY;
  await h.tick('succeeded');
  await h.tick();
  assert.deepEqual(h.left, [READY]);
  const painted = h.painted;
  await h.c.look();
  assert.deepEqual([h.left.length, h.painted], [1, painted]);
});

test('the app does not answer: said, and taken back by the next answer', async () => {
  const h = open(joining);
  h.listen({ type: 'error', error: new Error('x') });
  assert.equal(h.state.offline, true);
  await h.tick('running');
  assert.equal(h.state.offline, false);
  h.down = true;
  await h.tick();
  assert.equal(h.state.offline, true, 'the list answered, the video did not');
});

test('the app was started again: the page says how to go on, and counts no more until it answers', async () => {
  const h = open(joining);
  const signedOut = () => h.listen({ type: 'error', error: Object.assign(new Error('x'), { status: 401 }) });
  signedOut();
  assert.equal(h.state.offline, 'restarted');
  assert.match(String(makingView(h.state.page, h.state)), /The app was started again since you opened this page\. Open the app once from its icon on your desktop/);
  const stood = h.c.times();
  h.now += 60_000;
  signedOut();
  assert.deepEqual(h.c.times(), stood, 'no second is counted that nobody saw');
  await h.tick('running');
  assert.equal(h.state.offline, false, 'he opened it: this page goes on by itself');
});

test('Make the video: one press starts it once, and the page turns into the one of a video that is being made', async () => {
  const h = open(notMade);
  h.after = video(joining);
  h.c.press('go');
  h.c.press('go');
  assert.equal(h.state.busy, true);
  await turn();
  assert.deepEqual(h.posts(), ['/api/content/c1/make-video']);
  assert.deepEqual([h.state.page.kind, h.state.busy, h.state.focus, h.asked], ['making', false, '#mv-h', true]);
  assert.deepEqual(h.said, ['Your video is being made. Now: Joining your takes.']);
});

test('the poller asks again before the answer to his press is there: the button is not left dead, so a new try after a failure starts', async () => {
  const h = open(notMade);
  h.quickList = true;
  h.after = video(joining);
  await h.press('go');
  assert.deepEqual([h.state.page.kind, h.state.busy], ['making', false]);
  h.after = null;
  h.latest = video(failed);
  await h.tick();
  assert.deepEqual([h.state.page.kind, h.state.busy], ['failed', false]);
  await h.press('go');
  assert.equal(h.posts().length, 2);
});

test('a short step begins and ends between two looks at the list of jobs: the page goes on to the finished video', async () => {
  const h = open(failed);
  await h.tick();
  h.after = video(joining);
  await h.press('go');
  assert.equal(h.state.page.kind, 'making');
  h.latest = READY;
  await h.tick();
  assert.deepEqual(h.left, [READY]);
});

test('the same for Stop: when it came too late, the button is back and says why', async () => {
  const h = open({ ...MAKING, stop: 'job 7', steps: steps('waiting') });
  h.quickList = true;
  h.fail = Object.assign(new Error('x'), { status: 409 });
  await h.press('stop');
  assert.deepEqual([h.state.error, h.state.stopping], [REMAKE.late, false]);
});

test('the question is open and the video is started on his phone: the question goes, and the page says what is true', async () => {
  const h = open(notMade, { publishing: { mode: 'auto', auto: { enabled: true } } });
  await h.press('go');
  assert.deepEqual(h.state.ask, [REMAKE.autoOn]);
  await h.tick('queued');
  assert.deepEqual(h.state.ask, [REMAKE.autoOn], 'other work of the app does not take it away');
  h.latest = video(joining);
  await h.tick('running');
  assert.deepEqual([h.state.page.kind, h.state.ask], ['making', null]);
});

test('auto publishing is on: it asks first; Go back sends nothing, the yes starts it', async () => {
  const h = open(failed, { publishing: { mode: 'auto', auto: { enabled: true } } });
  await h.press('go');
  assert.deepEqual([h.state.ask, h.state.focus, h.posts()], [[REMAKE.autoOn], '[data-mv-do="no"]', []]);
  await h.press('no');
  assert.deepEqual([h.state.ask, h.state.focus, h.posts()], [null, '[data-mv-do="go"]', []]);
  await h.press('go');
  h.after = video(joining);
  await h.press('yes');
  assert.deepEqual([h.posts().length, h.state.page.kind, h.state.ask], [1, 'making', null]);
});

test('settings that cannot be read: it asks with "if"; his own voice is never called paid', async () => {
  const h = open(notMade, null);
  await h.press('go');
  assert.deepEqual(h.state.ask, [REMAKE.autoMaybe]);
  const paid = open(notMade, { publishing: { mode: 'publish_approved' }, production: { voice: { provider: 'elevenlabs' } } });
  await paid.press('go');
  assert.deepEqual([paid.state.ask, paid.posts().length], [null, 1]);
  const script = open({ ...notMade, steps: [step('script', 'done'), step('video', 'later'), step('check', 'later')] }, { publishing: { mode: 'publish_approved' }, production: { voice: { provider: 'elevenlabs' } } });
  await script.press('go');
  assert.deepEqual(script.state.ask, [REMAKE.paid]);
});

test('it moved while he was away: his press shows how it is now and starts nothing', async () => {
  const h = open(notMade);
  h.latest = video(joining);
  await h.press('go');
  assert.deepEqual([h.posts(), h.state.page.kind], [[], 'making']);
});

test('a refusal shows how the video is now; when nothing changed it says so in plain words; no answer says it is safe to press again', async () => {
  const h = open(notMade);
  h.fail = Object.assign(new Error('Retry its join in Operations'), { status: 409 });
  await h.press('go');
  assert.deepEqual([h.state.error, h.state.busy], [M.notStarted, false]);
  h.fail = Object.assign(new Error('x'), { status: 0 });
  await h.press('go');
  assert.equal(h.state.error, M.noAnswer);
  h.fail = Object.assign(new Error('x'), { status: 409 });
  h.after = null;
  const read = h.latest;
  h.c.press('go');
  h.latest = video({ state: 'needs', needs: 'plan' });
  await turn();
  assert.deepEqual([h.state.page.kind, h.state.error], ['needs', '']);
  assert.ok(read);
});

test('Stop takes back what has not started; when it had started, it says so', async () => {
  const waiting = { ...MAKING, stop: 'job 7', steps: steps('waiting') };
  const h = open(waiting);
  h.after = video(notMade);
  await h.press('stop');
  assert.deepEqual([h.posts(), h.state.page.kind, h.state.stopping], [['/api/jobs/job%207/cancel'], 'notMade', false]);
  const late = open(waiting);
  late.fail = Object.assign(new Error('x'), { status: 409 });
  await late.press('stop');
  assert.deepEqual([late.state.error, late.state.stopping], [REMAKE.late, false]);
});

test('left: a late answer draws nothing and nothing listens any more', async () => {
  const h = open(joining);
  const painted = h.painted;
  h.listen({ type: 'tick', jobs: [{ id: 'j', status: 'running' }] });
  h.c.cleanup();
  await turn();
  assert.deepEqual([h.painted, h.listen], [painted, null]);
});

test('a phone the app does not know any more is told to pair again, not to look for an icon on a desktop', () => {
  const h = open(joining);
  h.listen({ type: 'error', error: Object.assign(new Error('x'), { status: 401, code: 'phone_unpaired' }) });
  assert.equal(h.state.offline, 'unpaired');
  const said = String(makingView(h.state.page, h.state));
  assert.match(said, /The app does not know this phone any more\./);
  assert.doesNotMatch(said, /desktop/);
});
