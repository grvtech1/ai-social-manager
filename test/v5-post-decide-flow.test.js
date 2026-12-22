// UI3 D1b: Cancel video and Reject as a small state machine and its markup, against the in-memory stand-in server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecide } from '../public/v5/features/post/decide.flow.js';
import { decideApi } from '../public/v5/features/post/decide.api.js';
import { videoChoices } from '../public/v5/features/post/decide.model.js';
import { actsView } from '../public/v5/features/post/decide.view.js';
import { decide as D } from '../public/v5/strings/en.decide.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { standIn, ID } from './v5-post-decide-standin.mjs';

async function setup(start, { blocked = () => false, control = {} } = {}) {
  const server = standIn(start);
  Object.assign(server.control, control);
  const changes = [];
  const flow = createDecide({ calls: decideApi(server.api, ID), contentId: ID, reload: server.read, detail: server.detail, blocked, onChange: (s) => changes.push(s) });
  const view = () => String(actsView(videoChoices(server.detail()), flow.state()));
  await flow.checkJobs();
  return { server, flow, changes, view };
}
const order = (server) => server.calls.map((c) => `${c.method} ${c.path}`);
const post = (state, platform = 'youtube') => ({ id: `p-${platform}`, platform, state });

test('a press only asks: nothing is sent, the keep button gets the focus, and it closes again without a request', async () => {
  const { server, flow, view } = await setup();
  await flow.press('cancel');
  assert.deepEqual([flow.state().step, flow.state().focus, server.calls.length], ['cancel', 'confirm', 0]);
  assert.ok(view().indexOf('data-pd="no"') < view().indexOf('data-pd="go"'), 'keep comes first');
  flow.cancel();
  assert.deepEqual([flow.state().step, flow.state().focus, flow.state().opener, server.calls.length], [null, 'opener', 'cancel', 0]);
});

test('Cancel video: one POST, then the video is read again and only that reading is reported', async () => {
  const { server, flow } = await setup({ state: 'approved' });
  await flow.press('cancel');
  await flow.submit();
  assert.deepEqual(order(server), [`POST /api/content/${ID}/cancel`, `GET /api/content/${ID}`]);
  assert.deepEqual(server.calls[0].body, {});
  assert.deepEqual([flow.state().done, flow.state().error, flow.state().focus, flow.state().step], [D.cancel.done, '', 'status', null]);
});

test('the report names a platform that already has the video', async () => {
  const { flow } = await setup({ state: 'review_required', posts: [post('published', 'instagram')] });
  await flow.press('reject');
  await flow.submit('too slow');
  assert.match(flow.state().done, /^This video is rejected\./);
  assert.match(flow.state().done, /Instagram/);
});

test('Reject asks for a reason: empty sends nothing; with words it sends them once, trimmed, at most 500', async () => {
  const { server, flow, view } = await setup();
  await flow.press('reject');
  assert.match(view(), /<textarea[^>]*id="pd-why"[^>]*maxlength="500"/);
  await flow.submit('   ');
  assert.deepEqual([server.calls.length, flow.state().error, flow.state().focus, flow.state().step], [0, D.reject.need, 'field', 'reject']);
  flow.typed(`  ${'x'.repeat(600)}`);
  await flow.submit();
  assert.deepEqual(order(server), [`POST /api/content/${ID}/reject`, `GET /api/content/${ID}`]);
  assert.deepEqual(server.calls[0].body, { reason: 'x'.repeat(500) });
  assert.equal(flow.state().done, D.reject.done);
});

test('one request at a time: a second confirm, another press and Escape do nothing while one is on its way', async () => {
  const { server, flow, view } = await setup();
  let release;
  server.control.slow = new Promise((resolve) => { release = resolve; });
  await flow.press('cancel');
  const first = flow.submit();
  const second = flow.submit();
  await flow.press('reject');
  flow.cancel();
  assert.deepEqual([flow.state().busy, flow.state().step], [true, 'cancel']);
  const busy = view();
  assert.match(busy, /data-pd="go"[^>]*aria-disabled="true"/);
  assert.doesNotMatch(busy, /data-pd="go"[^>]*\sdisabled/, 'the pressed button keeps the focus');
  release();
  await Promise.all([first, second]);
  assert.equal(server.writes().length, 1);
});

test('nothing starts, and nothing is sent, while something else on the screen is on its way', async () => {
  let other = true;
  const { server, flow } = await setup({}, { blocked: () => other });
  await flow.press('cancel');
  assert.equal(flow.state().step, null);
  other = false;
  await flow.press('cancel');
  other = true;
  await flow.submit();
  assert.deepEqual([server.calls.length, flow.state().error, flow.state().step], [0, D.busyElsewhere, 'cancel']);
});

test('not offered in this state: no question', async () => {
  const { flow } = await setup({ state: 'published' });
  await flow.press('cancel');
  await flow.press('reject');
  await flow.press('nonsense');
  assert.equal(flow.state().step, null);
});

test('a refusal shows the server words without any path, reads again, and never says nothing changed', async () => {
  const { server, flow, view } = await setup();
  server.control.refuse = new server.Refused('Cannot read D:\\synthetic\\data\\file.db', 'Refresh the page.');
  await flow.press('cancel');
  await flow.submit();
  assert.deepEqual(order(server), [`POST /api/content/${ID}/cancel`, `GET /api/content/${ID}`]);
  assert.equal(flow.state().error, 'Cannot read a file. Refresh the page.');
  assert.equal(flow.state().focus, 'error');
  assert.match(view(), /id="pd-err"[^>]*role="alert"/);
  assert.doesNotMatch(view(), /nothing changed/i);
});

test('no answer, or a failure inside the app: it says it may still go through', async () => {
  for (const break_ of [(c) => { c.lost = true; }, (c, s) => { c.refuse = new s.Refused('boom', '', 500); }]) {
    const { server, flow } = await setup();
    break_(server.control, server);
    await flow.press('cancel');
    await flow.submit();
    assert.equal(flow.state().error, D.maybe);
    assert.equal(server.writes().length, 1, 'never sent again by itself');
  }
});

test('the answer was lost but the reading shows it done: it is reported as done', async () => {
  const { server, flow } = await setup();
  server.control.dropAnswer = true;
  await flow.press('cancel');
  await flow.submit();
  assert.deepEqual([flow.state().done, flow.state().error], [D.cancel.done, '']);
});

test('the video cannot be read afterwards: it says so, locks the buttons and sends nothing more', async () => {
  const { server, flow, view } = await setup();
  server.control.readDown = true;
  await flow.press('cancel');
  await flow.submit();
  assert.deepEqual([flow.state().stale, flow.state().error, flow.state().done], [true, D.unread, '']);
  assert.match(view(), /data-pd="cancel"[^>]*disabled/);
  await flow.press('cancel');
  assert.equal(flow.state().step, null);
  assert.equal(server.writes().length, 1);
});

test('a new reading closes a question that no longer applies, clears an old result and trusts the page again', async () => {
  const { server, flow } = await setup();
  await flow.press('reject');
  server.set({ item: { ...server.detail().item, state: 'approved' } });
  flow.refresh();
  assert.deepEqual([flow.state().step, flow.state().error], [null, D.changed]);
  await flow.press('cancel');
  await flow.submit();
  assert.equal(flow.state().done, D.cancel.done);
  flow.refresh();
  assert.equal(flow.state().done, '');
});

test('markup: buttons only where offered, off while a question is open, words escaped, no inline style', async () => {
  const { flow, view } = await setup();
  assert.match(view(), /data-pd="reject"/);
  assert.match(view(), /data-pd="cancel"/);
  assert.doesNotMatch(view(), /confirm/);
  await flow.press('reject');
  flow.typed('<b>"why"</b>');
  assert.match(view(), /data-pd="reject"[^>]*disabled/);
  assert.match(view(), /&lt;b&gt;/);
  assert.doesNotMatch(view(), /<b>"why"|style=/);
  assert.equal(String(actsView(videoChoices((await setup({ state: 'published' })).server.detail()), flow.state())).includes('data-pd="cancel"'), false);
});

const rejectButton = /data-pd="reject"/;
const running = [{ id: 'j1', type: 'content.render', status: 'running', payload: { contentId: ID } }];

test('the job list is the one the app already serves: three reads, one per active status', async () => {
  const { server } = await setup();
  assert.deepEqual([...server.jobReads].sort(), ['/api/jobs?status=paused', '/api/jobs?status=queued', '/api/jobs?status=running']);
});

test('while a job of this video is at work, Reject is not offered and one line says why; Cancel video stays', async () => {
  const { flow, view } = await setup({}, { control: { jobs: running } });
  assert.doesNotMatch(view(), rejectButton);
  assert.ok(view().includes(D.jobs.busy));
  assert.match(view(), /data-pd="cancel"/);
  await flow.press('reject');
  assert.equal(flow.state().step, null);
});

test('when the jobs cannot be read, Reject is not offered and one line says why', async () => {
  const { view } = await setup({}, { control: { jobsDown: true } });
  assert.doesNotMatch(view(), rejectButton);
  assert.ok(view().includes(D.jobs.unknown));
});

test('before the jobs are read there is no Reject button and no sentence about it', () => {
  const server = standIn();
  const flow = createDecide({ calls: decideApi(server.api, ID), contentId: ID, reload: server.read, detail: server.detail });
  const out = String(actsView(videoChoices(server.detail()), flow.state()));
  assert.doesNotMatch(out, rejectButton);
  assert.ok(!out.includes(D.jobs.busy) && !out.includes(D.jobs.unknown));
});

test('no jobs line where Reject is not possible anyway', async () => {
  const { view } = await setup({ state: 'approved' }, { control: { jobs: running } });
  assert.ok(!view().includes(D.jobs.busy));
});

test('a job that started after the screen was read: Reject is read again before it is sent, and nothing goes out', async () => {
  for (const [control, words] of [[{ jobs: running }, D.jobs.busy], [{ jobsDown: true }, D.jobs.unknown]]) {
    const { server, flow, view } = await setup();
    await flow.press('reject');
    Object.assign(server.control, control);
    await flow.submit('too slow');
    assert.equal(server.writes().length, 0);
    assert.deepEqual([flow.state().step, flow.state().busy], [null, false]);
    assert.ok(view().includes(words));
  }
});

test('a press while something else is on its way says so instead of doing nothing', async () => {
  const { server, flow, view } = await setup({}, { blocked: () => true });
  await flow.press('cancel');
  assert.deepEqual([flow.state().step, flow.state().error, flow.state().focus, server.writes().length], [null, D.busyElsewhere, 'error', 0]);
  assert.match(view(), /id="pd-err"/);
});

test('the reject words name the stage as the app names it', async () => {
  const { flow, view } = await setup();
  await flow.press('reject');
  assert.ok(view().includes(STRINGS.post.stageNames[1]));
  assert.doesNotMatch(view(), /\{stage\}|back to Record/i);
});

test('the sentence about another change goes when the video is read again, or when that change ends; others stay', async () => {
  let other = true;
  const { flow } = await setup({}, { blocked: () => other });
  await flow.press('cancel');
  assert.equal(flow.state().error, D.busyElsewhere);
  flow.refresh();
  assert.equal(flow.state().error, '');
  await flow.press('cancel');
  flow.settled();
  assert.equal(flow.state().error, '');
  other = false;
  await flow.press('reject');
  await flow.submit('');
  flow.settled();
  assert.equal(flow.state().error, D.reject.need, 'another sentence is not touched');
});
