// v5 Comments: the 8 seconds, one press one request, the lost answer. A fake clock and a stand-in server: nothing is ever sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSendFlow, SEND_DELAY_MS, WATCH_MS, WATCH_TRIES } from '../public/v5/features/comments/send.flow.js';
import { fakeClock, fakeServer, httpError } from './v5-comments-fake.mjs';

const item = (more = {}) => ({ id: 'a', author: 'Asha', platform: 'youtube', status: 'new', ...more });
const SEND = 'POST /api/comments/a/send';
const SAVE = 'PUT /api/comments/a';
const job = (status, more = {}) => ({ id: 'job_12345678', status, ...more });

function rig(answers = {}) {
  const clock = fakeClock();
  const server = fakeServer({ [SEND]: job('queued'), 'GET /api/jobs/job_12345678': { job: job('succeeded') }, ...answers });
  const events = [];
  const flow = createSendFlow({ api: server.comments, clock, emit: (e) => events.push(e) });
  return { clock, server, flow, events, types: () => events.map((e) => e.type) };
}

test('nothing leaves for 8 seconds; then one save, one send, and the job is watched to the end', async () => {
  const { clock, server, flow, types } = rig();
  assert.equal(flow.start(item(), 'Thanks'), true);
  await clock.tick(SEND_DELAY_MS - 1);
  assert.equal(server.calls.length, 0);
  assert.equal(flow.state('a').seconds, 1);
  await clock.tick(1);
  await clock.tick(WATCH_MS);
  assert.deepEqual(server.writes().map((c) => [c.method, c.path, c.body]), [
    ['PUT', '/api/comments/a', { status: 'approved', draft_reply: 'Thanks' }],
    ['POST', '/api/comments/a/send', undefined],
  ]);
  assert.deepEqual(types(), ['waiting', 'sending', 'queued', 'sent']);
  assert.equal(flow.state('a'), null);
});

test('pressing twice starts one reply; Undo inside the 8 seconds sends nothing; after them it is too late', async () => {
  const { clock, server, flow, types } = rig({ [SEND]: () => new Promise(() => {}) });
  assert.equal(flow.start(item(), 'Thanks'), true);
  assert.equal(flow.start(item(), 'Thanks'), false);
  await clock.tick(5_000);
  assert.equal(flow.undo('a'), 'undone');
  await clock.tick(20_000);
  assert.equal(server.calls.length, 0);
  assert.deepEqual(types(), ['waiting', 'undone']);
  flow.start(item(), 'Thanks');
  await clock.tick(SEND_DELAY_MS);
  assert.equal(flow.undo('a'), 'late');
  assert.equal(flow.undo('b'), 'none');
  assert.equal(server.calls.filter((c) => c.path.endsWith('/send')).length, 1);
});

test('the seconds stand still while he is asked about leaving; leaving sends nothing', async () => {
  const { clock, server, flow } = rig();
  flow.start(item(), 'Thanks');
  await clock.tick(6_000);
  flow.pause();
  await clock.tick(60_000);
  assert.equal(server.calls.length, 0);
  assert.equal(flow.state('a').seconds, 2);
  flow.resume();
  await clock.tick(1_000);
  assert.equal(server.calls.length, 0);
  assert.deepEqual(flow.cancelAll(), ['a']);
  await clock.tick(60_000);
  assert.equal(server.calls.length, 0);
});

test('a lost answer to the send is "uncertain" and the send is never asked again', async () => {
  const { clock, server, flow, types } = rig({ [SEND]: httpError(0, 'No connection', 'offline') });
  flow.start(item(), 'Thanks');
  await clock.tick(SEND_DELAY_MS + 60_000);
  assert.deepEqual(types(), ['waiting', 'sending', 'uncertain']);
  assert.equal(server.calls.filter((c) => c.path.endsWith('/send')).length, 1);
});

test('a lost answer to the save means nothing was sent', async () => {
  const { clock, server, flow, types } = rig({ [SAVE]: httpError(0, 'Timed out', 'timeout') });
  flow.start(item(), 'Thanks');
  await clock.tick(SEND_DELAY_MS);
  assert.deepEqual(types(), ['waiting', 'sending', 'lostSave']);
  assert.equal(server.calls.some((c) => c.path.endsWith('/send')), false);
});

test('a refusal: already sent, check first (with the newest try), or a plain reason', async () => {
  const answered = rig({ [SAVE]: httpError(409, 'This reply was already sent.') });
  answered.flow.start(item(), 'Hi');
  await answered.clock.tick(SEND_DELAY_MS);
  assert.equal(answered.types().at(-1), 'answered');

  const check = rig({ [SEND]: httpError(409, 'The last try may already have gone out.', 'conflict', { lastJobId: 'job_abcdefgh' }) });
  check.flow.start(item(), 'Hi');
  await check.clock.tick(SEND_DELAY_MS);
  assert.deepEqual([check.events.at(-1).type, check.events.at(-1).lastJobId], ['check', 'job_abcdefgh']);

  const no = rig({ [SEND]: httpError(400, 'Approve the reply first', 'invalid') });
  no.flow.start(item(), 'Hi');
  await no.clock.tick(SEND_DELAY_MS);
  assert.deepEqual([no.events.at(-1).type, no.events.at(-1).reason], ['notSent', 'Approve the reply first']);
});

test('a confirmed send carries the try he checked, and does not save a reply the server holds as sending', async () => {
  const { clock, server, flow } = rig();
  flow.start(item({ status: 'sending', lastSendJobId: 'job_old00000' }), 'Hi', { confirm: true });
  await clock.tick(SEND_DELAY_MS);
  assert.deepEqual(server.writes().map((c) => [c.path, c.body]), [['/api/comments/a/send', { confirmNotPosted: 'job_old00000' }]]);
});

test('what the job says: not delivered, may have gone out, paused, or still on its way', async () => {
  const run = async (answers) => {
    const r = rig(answers);
    r.flow.start(item(), 'Hi');
    await r.clock.tick(SEND_DELAY_MS + (WATCH_TRIES + 1) * WATCH_MS);
    return r.events.at(-1);
  };
  const failedWith = (delivery) => ({ 'GET /api/jobs/job_12345678': { job: job('failed', { result: { delivery }, last_error: 'no permission' }) } });
  assert.deepEqual(await run(failedWith('not_delivered')).then((e) => [e.type, e.reason]), ['notSent', 'no permission']);
  assert.deepEqual(await run(failedWith('ambiguous')).then((e) => [e.type, e.lastJobId]), ['check', 'job_12345678']);
  assert.equal((await run({ 'GET /api/jobs/job_12345678': { job: job('paused') } })).type, 'held');
  assert.equal((await run({ 'GET /api/jobs/job_12345678': { job: job('running') } })).type, 'slow');
});
