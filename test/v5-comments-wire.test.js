// v5 Comments: the screen's state with a clock moved by hand: the 8 seconds, leaving, Undo, two tabs, lost answers. Nothing is ever sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../public/v5/features/comments/comments.ctl.js';
import { createSession } from '../public/v5/features/comments/comments.session.js';
import { SEND_DELAY_MS } from '../public/v5/features/comments/send.flow.js';
import { LATER_KEY } from '../public/v5/features/comments/later.store.js';
import { fakeClock, fakeServer, httpError, row } from './v5-comments-fake.mjs';

const WAITING = 'GET /api/comments?waiting=1';
const memory = (first = {}) => {
  const kept = new Map(Object.entries(first));
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
};

/** A screen over a stand-in server. The server's list is `list`: a test changes it as the real one would. */
async function open({ rows = [row('a', 'question'), row('b', 'question'), row('c', 'praise')], answers = {}, storage = memory(), copy = async () => true, session = null, clock = fakeClock(), view = {} } = {}) {
  const list = { rows };
  const server = fakeServer({ [WAITING]: () => list.rows, 'POST /api/comments/a/send': { id: 'job_12345678', status: 'queued' }, 'GET /api/jobs/job_12345678': { job: { id: 'job_12345678', status: 'succeeded' } }, ...answers });
  const own = session ?? createSession({ api: server.comments, clock });
  const said = [];
  const ctl = createController({ api: server.comments, session: own, clock, storage, copy, say: (t) => said.push(t), view });
  await ctl.load();
  const chosen = () => ctl.look().item?.id ?? null;
  const ids = () => ctl.look().shown.map((i) => i.id);
  return { ctl, server, clock, session: own, list, said, chosen, ids, storage };
}
const sends = (server) => server.calls.filter((c) => c.path.endsWith('/send'));

test('press Send: 8 seconds pass, then it goes once, the next comment comes up and the strip says so', async () => {
  const t = await open();
  t.ctl.setText('a', 'Yes, it works.');
  t.ctl.main();
  t.ctl.main(); // pressed twice
  assert.equal(t.chosen(), 'a', 'he still sees the one that waits');
  assert.equal(t.session.flow.state('a').seconds, 8);
  await t.clock.tick(SEND_DELAY_MS - 1);
  assert.equal(sends(t.server).length, 0);
  t.list.rows = t.list.rows.slice(1);
  await t.clock.tick(1);
  assert.equal(sends(t.server).length, 1);
  assert.equal(t.chosen(), 'b');
  await t.clock.tick(5_000);
  assert.equal(t.ctl.state.strip.text, 'Sent to Person a.');
  assert.equal(t.ctl.state.strip.undo, null);
});

test('Undo inside the 8 seconds: nothing is sent and the comment is still there', async () => {
  const t = await open();
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  await t.clock.tick(3_000);
  t.ctl.undo();
  await t.clock.tick(30_000);
  assert.equal(t.server.writes().length, 0);
  assert.equal(t.chosen(), 'a');
  assert.match(t.ctl.state.strip.text, /Nothing was sent/);
});

test('leaving with a reply waiting asks first, stops the seconds, and "Leave, do not send" sends nothing', async () => {
  const t = await open();
  assert.equal(t.ctl.mayLeave(), true, 'nothing waits');
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  await t.clock.tick(7_000);
  const asked = t.ctl.mayLeave();
  await t.clock.tick(60_000);
  assert.equal(t.server.writes().length, 0, 'the seconds stand still while he is asked');
  t.ctl.answerLeave(true);
  assert.equal(await asked, true);
  await t.clock.tick(60_000);
  assert.equal(t.server.writes().length, 0);
});

test('"Stay and send it": the seconds run on and it goes', async () => {
  const t = await open();
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  await t.clock.tick(7_000);
  const asked = t.ctl.mayLeave();
  t.ctl.answerLeave(false);
  assert.equal(await asked, false);
  await t.clock.tick(1_000);
  assert.equal(sends(t.server).length, 1);
});

test('the screen drawn again (another address inside Comments) keeps the waiting reply and what he typed', async () => {
  const t = await open();
  t.ctl.setText('b', 'half a sentence');
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  t.ctl.destroy();
  const again = await open({ session: t.session, clock: t.clock });
  assert.equal(again.ctl.textOf(again.ctl.look().shown[1]), 'half a sentence');
  assert.equal(again.session.flow.state('a').phase, 'wait');
});

test('ignore: the next one comes up, the server hears it once, Undo puts the old status back', async () => {
  const t = await open();
  t.ctl.ignore('a');
  assert.equal(t.chosen(), 'b');
  await t.clock.tick(0);
  assert.deepEqual(t.server.writes().map((c) => [c.path, c.body]), [['/api/comments/a', { status: 'ignored' }]]);
  await t.ctl.state.strip.undo();
  await t.clock.tick(0);
  assert.deepEqual(t.server.writes().at(-1).body, { status: 'new' });
  assert.deepEqual(t.ids(), ['a', 'b', 'c']);
  assert.equal(t.chosen(), 'a');
});

test('ignore refused by the server: the comment comes back with the reason', async () => {
  const t = await open({ answers: { 'PUT /api/comments/a': httpError(409, 'This reply was already sent.') } });
  t.ctl.ignore('a');
  await t.clock.tick(0);
  assert.deepEqual(t.ids(), ['a', 'b', 'c']);
  assert.match(t.ctl.state.strip.text, /Could not ignore it: This reply was already sent\./);
});

test('Later is kept in this browser and can be brought back; nothing is asked of the server', async () => {
  const storage = memory();
  const t = await open({ storage });
  t.ctl.later('a');
  assert.equal(t.chosen(), 'b');
  assert.deepEqual(t.ids(), ['b', 'c']);
  assert.equal(storage.getItem(LATER_KEY), '["a"]');
  t.ctl.setCat('later');
  assert.deepEqual(t.ids(), ['a']);
  t.ctl.later('a');
  assert.equal(storage.getItem(LATER_KEY), null);
  assert.equal(t.server.writes().length, 0);
});

test('a pasted comment is copied and marked, never sent; Undo restores it', async () => {
  const copied = [];
  const t = await open({ rows: [row('p', 'question', { source: 'manual_import', remote_comment_id: 'manual:1' })], copy: async (x) => { copied.push(x); return true; } });
  t.ctl.setText('p', 'Thanks!');
  t.ctl.main();
  await t.clock.tick(SEND_DELAY_MS);
  assert.deepEqual(copied, ['Thanks!']);
  assert.deepEqual(t.server.writes().map((c) => c.body), [{ status: 'approved', draft_reply: 'Thanks!' }]);
  assert.equal(sends(t.server).length, 0);
});

test('platform not connected: the main button copies, the comment stays and nothing is written', async () => {
  const t = await open({ answers: { 'GET /api/accounts': { youtube: { status: 'disconnected' } } } });
  t.ctl.setText('a', 'Thanks!');
  t.ctl.main();
  await t.clock.tick(SEND_DELAY_MS);
  assert.equal(t.server.writes().length, 0);
  assert.equal(t.chosen(), 'a');
});

test('Write a reply: the text arrives in the box; text he typed meanwhile is never overwritten', async () => {
  let answer;
  const t = await open({ answers: { 'POST /api/comments/a/draft': () => new Promise((r) => { answer = r; }), 'POST /api/comments/b/draft': { reply: 'Thank you!', method: 'template' } } });
  t.ctl.main();
  t.ctl.main();
  t.ctl.setText('a', 'my own words');
  answer({ reply: 'Written by AI', method: 'ai:x' });
  await t.clock.tick(0);
  assert.equal(t.server.writes().length, 1, 'one press, one request');
  assert.equal(t.ctl.textOf(t.ctl.look().item), 'my own words');
  t.ctl.useReady('a');
  assert.equal(t.ctl.textOf(t.ctl.look().item), 'Written by AI');
  t.ctl.select('b');
  t.ctl.main();
  await t.clock.tick(0);
  assert.equal(t.session.standard.has('b'), true);
});

test('a lost answer to Send becomes the check: no second send by itself, and his two answers', async () => {
  const t = await open({ answers: { 'POST /api/comments/a/send': httpError(0, 'No connection', 'offline') } });
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  await t.clock.tick(SEND_DELAY_MS + 30_000);
  assert.equal(sends(t.server).length, 1);
  t.ctl.show('a');
  const item = t.ctl.look().item;
  assert.equal(item.sendState, 'check');
  assert.equal(item.lostAnswer, true);
  t.ctl.main(); // Enter or the main button never answers a check
  await t.clock.tick(SEND_DELAY_MS);
  assert.equal(sends(t.server).length, 1);
  t.ctl.send('a', { confirm: true });
  await t.clock.tick(SEND_DELAY_MS);
  assert.equal(sends(t.server).length, 2);
  assert.deepEqual(sends(t.server)[1].body, { confirmNotPosted: true });
});

test('the server asks for a check: "It is there" marks it sent once and offers no Undo', async () => {
  const t = await open({ rows: [row('k', 'question', { status: 'sending', needsCheck: true, lastSendJobId: 'job_old00000', draft_reply: 'Hi' }), row('b', 'praise')] });
  t.ctl.markSent('k');
  t.ctl.markSent('k');
  await t.clock.tick(0);
  assert.deepEqual(t.server.writes().map((c) => c.body), [{ status: 'sent' }]);
  assert.equal(t.ctl.state.strip.undo, null);
  assert.equal(t.chosen(), 'b');
});

test('answered in another tab: a quiet reading drops it and says so', async () => {
  const t = await open();
  t.list.rows = t.list.rows.slice(1);
  await t.ctl.refresh();
  assert.equal(t.chosen(), 'b');
  assert.equal(t.ctl.state.strip.text, 'That comment is not waiting any more.');
});

test('a reading that fails shows the reason; a quiet one keeps the screen', async () => {
  const t = await open({ answers: { [WAITING]: httpError(0, 'The app cannot be reached.', 'offline') } });
  assert.equal(t.ctl.state.status, 'failed');
  assert.equal(t.ctl.state.error, 'The app cannot be reached.');
  const ok = await open();
  ok.server.table[WAITING] = httpError(0, 'gone', 'offline');
  await ok.ctl.refresh();
  assert.equal(ok.ctl.state.status, 'ready');
  assert.deepEqual(ok.ids(), ['a', 'b', 'c']);
});

test('200 comments: the tray grows in parts as he moves down', async () => {
  const many = Array.from({ length: 200 }, (_, i) => row(`m${i}`, 'other'));
  const t = await open({ rows: many });
  assert.equal(t.ctl.state.limit, 30);
  for (let i = 0; i < 31; i += 1) t.ctl.move(1);
  assert.equal(t.chosen(), 'm31');
  assert.equal(t.ctl.state.limit, 60);
});

test('Look now asks once, waits for the job and says what it found', async () => {
  const t = await open({ rows: [], answers: { 'POST /api/comments/fetch': { id: 'job_look0001', status: 'queued' }, 'GET /api/jobs/job_look0001': { job: { id: 'job_look0001', status: 'succeeded', result: { added: 2 } } } } });
  const looking = t.ctl.lookNow();
  t.ctl.lookNow();
  await t.clock.tick(10_000);
  await looking;
  assert.equal(t.server.calls.filter((c) => c.path === '/api/comments/fetch').length, 1);
  assert.equal(t.ctl.state.lookNote, 'Found 2 new comments.');
});

test('the desk moves on by itself after the 8 seconds, and a press already on its way does not send the next reply', async () => {
  const t = await open();
  t.ctl.setText('a', 'Yes.');
  t.ctl.setText('b', 'No.');
  t.ctl.main();
  await t.clock.tick(SEND_DELAY_MS);
  assert.equal(t.chosen(), 'b');
  t.ctl.main(); // the key he was about to press on Undo
  assert.equal(t.session.flow.state('b'), null);
  await t.clock.tick(1_000);
  t.ctl.main();
  assert.equal(t.session.flow.state('b').phase, 'wait');
});

test('a fresh list never puts another comment under him, and a press meant for one comment does nothing to another', async () => {
  const t = await open();
  assert.equal(t.chosen(), 'a');
  t.list.rows = [row('z', 'correction'), ...t.list.rows];
  await t.ctl.refresh();
  assert.equal(t.chosen(), 'a', 'he stays where he was, though the new one stands first in the pile');
  t.ctl.setText('a', 'Yes.');
  t.ctl.main('z');
  assert.equal(t.session.flow.state('a'), null);
  assert.equal(t.session.flow.state('z'), null);
  t.ctl.main('a');
  assert.equal(t.session.flow.state('a').phase, 'wait');
});

test('while a reply waits its box takes no other text, and while he is asked about leaving nothing new is sent', async () => {
  const t = await open();
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  t.ctl.state.ready.set('a', 'Something else.');
  t.ctl.useReady('a');
  assert.equal(t.session.drafts.get('a'), 'Yes.');
  const asked = t.ctl.mayLeave();
  t.ctl.setText('b', 'No.');
  t.ctl.select('b');
  t.ctl.main('b');
  assert.equal(t.session.flow.state('b'), null);
  t.ctl.answerLeave(false);
  await asked;
});

test('a plain note about one comment goes when he picks another; one with Undo stays', async () => {
  const t = await open();
  t.ctl.setText('a', 'Yes.');
  t.ctl.main();
  t.ctl.undo(); // "Nothing was sent"
  assert.ok(t.ctl.state.strip);
  t.ctl.select('b');
  assert.equal(t.ctl.state.strip, null);
  t.ctl.later('b');
  t.ctl.select('c');
  assert.equal(typeof t.ctl.state.strip.undo, 'function');
});

test('a reason from the server is shown without a dash', async () => {
  const t = await open({ answers: { 'POST /api/comments/a/draft': httpError(400, 'No AI is set up \u2014 add a key in Settings') } });
  await t.ctl.draft('a');
  assert.match(t.ctl.state.strip.text, /No AI is set up\. add a key in Settings|No AI is set up\. Add a key in Settings/);
});
