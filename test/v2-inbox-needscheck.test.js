// R4-V2 wave 4 integration: the Inbox reads the server flag `needsCheck` that GET /api/comments now returns (src/community/comments.js listComments).
// A reply the app was interrupted sending (status 'sending', no live job), or whose last send may have gone out, comes with needsCheck: true. The Inbox must
// queue it in its 'check' state (the two choices: "I checked: it is not there, send again" / "It is there: mark as sent"), whatever its status says, and the
// rail badge must count it, because both read isQueued(). Every row without the flag behaves as before. Dependency-free: node built-ins only.
// Run: node --test test/v2-inbox-needscheck.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const T = await import('../public/v2/ui/pp-triage.js');
const M = await import('../public/v2/features/inbox/inbox.model.js');
const A = await import('../public/v2/features/inbox/inbox.actions.js');
const V = await import('../public/v2/features/inbox/inbox.view.js');
const { loadInbox } = await import('../public/v2/features/inbox/inbox.api.js');
const { BADGES } = await import('../public/v2/core/badges.js');

const NOW = Date.parse('2026-11-06T12:00:00.000Z');
const row = (n, extra = {}) => ({
  id: `cmt_${n}`, platform: 'youtube', post_id: 'post_1', remote_comment_id: `r${n}`, author: `Viewer ${n}`, text: 'How did you make this video?',
  published_at: '2026-11-06T10:00:00.000Z', fetched_at: '2026-11-06T10:05:00.000Z', category: 'question', status: 'approved', draft_reply: `Draft ${n}`, source: 'api', needsCheck: false, ...extra,
});
const POSTS = [{ id: 'post_1', content_id: 'vid_1', title: 'Google TV in one minute', platform: 'youtube', remote_id: 'abc123' }];
const ROWS = [
  row(1, { status: 'drafted' }),
  row(2, { status: 'sending', needsCheck: true }), // interrupted mid-send: no live job
  row(3, { status: 'sending', needsCheck: false }), // a send in progress: the job is alive
  row(4, { status: 'approved', needsCheck: true }), // the last try may have gone out
  row(5, { status: 'sent' }),
  row(6, { status: 'approved', needsCheck: false }), // a send that provably posted nothing: the plain Send again
];

// ---------- the model ----------
test('isQueued: a row with needsCheck: true waits for him even when its status is "sending"; a send in progress, a sent reply and a stale flag do not come back', () => {
  assert.equal(M.isQueued(row(1, { status: 'sending', needsCheck: true })), true);
  assert.equal(M.isQueued(row(1, { status: 'approved', needsCheck: true })), true);
  assert.equal(M.isQueued(row(1, { status: 'sending', needsCheck: false })), false, 'the send is still running');
  assert.equal(M.isQueued(row(1, { status: 'sending' })), false, 'an older server has no flag');
  assert.equal(M.isQueued(row(1, { status: 'sent', needsCheck: true })), false, 'a finished reply is never brought back by a flag');
  assert.equal(M.isQueued(row(1, { status: 'ignored', needsCheck: true })), false);
});

test('toItem: needsCheck puts the item in the check state (Enter does not send); every other item has no sendState at all', () => {
  const flagged = M.toItem(row(2, { status: 'sending', needsCheck: true }), { posts: POSTS, now: NOW });
  assert.equal(flagged.sendState, 'check');
  assert.equal(flagged.status, 'sending', 'the server status is kept as it is');
  assert.equal(flagged.canSend, true);
  assert.equal(M.planOf(flagged), 'check');
  assert.equal(M.planOf(M.toItem(row(4, { status: 'approved', needsCheck: true }), { posts: POSTS, now: NOW })), 'check');
  for (const plain of [row(1, { status: 'drafted' }), row(6), row(7, { needsCheck: undefined })]) {
    const item = M.toItem(plain, { posts: POSTS, now: NOW });
    assert.equal('sendState' in item, false, `${plain.id}: no sendState key`);
  }
  assert.equal(M.planOf(M.toItem(row(6), { posts: POSTS, now: NOW })), 'send');
  assert.ok(Object.isFrozen(flagged));
});

test('toItems keeps the server order and queues exactly the rows that wait: drafted, the two flagged ones, and the plain approved one', () => {
  const items = M.toItems(ROWS, { posts: POSTS, now: NOW });
  assert.deepEqual(items.map((i) => i.id), ['cmt_1', 'cmt_2', 'cmt_4', 'cmt_6']);
  assert.deepEqual(items.filter((i) => i.sendState === 'check').map((i) => i.id), ['cmt_2', 'cmt_4']);
});

// ---------- the page data, the badge, the card ----------
test('loadInbox: the comments from GET /api/comments with needsCheck arrive as check items; the rail badge counts the same rows', async () => {
  const api = async (method, path) => ({ '/api/comments': ROWS, '/api/posts?covers=0': POSTS })[path] ?? [];
  const ask = (key, fn) => fn();
  const data = await loadInbox({ ask, api, now: () => NOW });
  assert.deepEqual(data.items.filter((i) => i.sendState === 'check').map((i) => i.id), ['cmt_2', 'cmt_4']);
  assert.equal(data.items.length, 4);
  assert.equal(await BADGES.inbox.count(ROWS), data.items.length, 'the badge and the page agree');
});

test('the page draws a flagged "sending" comment as a check card: two choices and the platform sentence, no Send, no Edit', () => {
  const queue = T.makeQueue(M.toItems(ROWS, { posts: POSTS, now: NOW }));
  const out = String(V.inboxHtml({ queue: T.select(queue, 'cmt_2') }));
  assert.match(out, /data-action="confirm-send:cmt_2"[^>]*>I checked: it is not there, send again</);
  assert.match(out, /data-action="mark-sent:cmt_2"[^>]*>It is there: mark as sent</);
  assert.match(out, /<p class="inb-note">The last try to reply on YouTube may already have gone out/);
  assert.doesNotMatch(out, /data-action="keep"|data-action="edit"/);
});

// ---------- the choices on such a card ----------
const tick = () => new Promise((resolve) => setImmediate(resolve));
/** `sends`: what each POST /send answers, in order (an Error is thrown); after them a queued job. */
function rig(rows, { sends = [] } = {}) {
  const h = { queue: T.makeQueue(M.toItems(rows, { posts: POSTS, now: NOW })), calls: [], timers: new Map(), said: [], sendCalls: 0 };
  let seq = 0;
  const api = {
    draft: async () => ({ reply: 'x' }),
    approve: async (id, text) => { h.calls.push(['approve', id, text]); },
    send: async (id, body) => {
      h.calls.push(body ? ['send', id, body] : ['send', id]);
      const out = h.sendCalls < sends.length ? sends[h.sendCalls] : { id: 'job_1', status: 'queued' };
      h.sendCalls += 1;
      if (out instanceof Error) throw out;
      return out;
    },
    job: async () => ({ status: 'succeeded' }),
    setStatus: async (id, status) => { h.calls.push(['status', id, status]); },
  };
  h.actions = A.createInboxActions({
    getQueue: () => h.queue, setQueue: (next) => { h.queue = next; }, api,
    toast: () => ({ dismiss() {} }), say: (kind, text) => h.said.push([kind, text]), copy: async () => true,
    setTimer: (fn, ms) => { seq += 1; h.timers.set(seq, { fn, ms }); return seq; }, clearTimer: (id) => h.timers.delete(id),
    onChange() {}, alive: () => true, wait: async () => {},
  });
  h.fire = async () => { for (const [id, t] of [...h.timers]) { h.timers.delete(id); t.fn(); } await tick(); await tick(); };
  return h;
}

test('Enter on a flagged comment never sends (it only reminds him to check)', async () => {
  const h = rig([row(2, { status: 'sending', needsCheck: true })]);
  await h.actions.keep();
  await h.fire();
  assert.deepEqual(h.calls, []);
  assert.match(h.said.at(-1)[1], /check/i);
});

test('"I checked: send again" on a comment the server holds as "sending": no approve first (the server refuses a change to a sending reply); the send carries the confirmation', async () => {
  const h = rig([row(2, { status: 'sending', needsCheck: true })]);
  h.actions.sendAgain('cmt_2');
  await h.fire();
  assert.deepEqual(h.calls, [['send', 'cmt_2', { confirmNotPosted: true }]]);
});

test('"I checked: send again" on a flagged approved comment is as before: approve, then send with the confirmation', async () => {
  const h = rig([row(4, { status: 'approved', needsCheck: true })]);
  h.actions.sendAgain('cmt_4');
  await h.fire();
  assert.deepEqual(h.calls, [['approve', 'cmt_4', 'Draft 4'], ['send', 'cmt_4', { confirmNotPosted: true }]]);
});

test('"It is there: mark as sent" on a flagged "sending" comment records it with status sent (the server accepts exactly that change)', async () => {
  const h = rig([row(2, { status: 'sending', needsCheck: true })]);
  h.actions.markSent('cmt_2');
  await tick();
  assert.deepEqual(h.calls, [['status', 'cmt_2', 'sent']]);
});

// ---------- the confirm names the try he checked (a page that is out of date cannot confirm a newer try) ----------
const JOB1 = 'job_0aaaaaaaa1111111111';
const JOB2 = 'job_0aaaaaaaa2222222222';
const staleRefusal = (lastJobId) => Object.assign(new Error('Something changed since you last looked at this reply. The last try to reply on YouTube may already have gone out before it failed. Open the comment on YouTube and check.'), { status: 409, code: 'conflict', details: { lastJobId } });

test('toItem: the try the server named (lastSendJobId) rides on a flagged item; a plain item and a flagged one with no job carry none', () => {
  const named = M.toItem(row(2, { status: 'approved', needsCheck: true, lastSendJobId: JOB1 }), { posts: POSTS, now: NOW });
  assert.equal(named.lastSendJobId, JOB1);
  assert.equal('lastSendJobId' in M.toItem(row(2, { status: 'sending', needsCheck: true, lastSendJobId: null }), { posts: POSTS, now: NOW }), false);
  assert.equal('lastSendJobId' in M.toItem(row(1, { status: 'drafted', lastSendJobId: JOB1 }), { posts: POSTS, now: NOW }), false, 'no flag, no check state, no id');
  assert.equal('lastSendJobId' in M.toItem(row(2, { status: 'approved', needsCheck: true, lastSendJobId: 42 }), { posts: POSTS, now: NOW }), false, 'only a string id is believed');
});

test('"I checked: send again" sends the id of the try the card is about; with no id it sends a plain true, as before', async () => {
  const named = rig([row(4, { status: 'approved', needsCheck: true, lastSendJobId: JOB1 })]);
  named.actions.sendAgain('cmt_4');
  await named.fire();
  assert.deepEqual(named.calls, [['approve', 'cmt_4', 'Draft 4'], ['send', 'cmt_4', { confirmNotPosted: JOB1 }]]);
  const sending = rig([row(2, { status: 'sending', needsCheck: true, lastSendJobId: JOB1 })]);
  sending.actions.sendAgain('cmt_2');
  await sending.fire();
  assert.deepEqual(sending.calls, [['send', 'cmt_2', { confirmNotPosted: JOB1 }]], 'a sending reply is not approved first');
  const unnamed = rig([row(2, { status: 'sending', needsCheck: true })]);
  unnamed.actions.sendAgain('cmt_2');
  await unnamed.fire();
  assert.deepEqual(unnamed.calls, [['send', 'cmt_2', { confirmNotPosted: true }]]);
});

test('a page that is out of date: the server refuses with the fresh try; the card is back in the check state with the server\'s words and the fresh id; the next confirm sends that id', async () => {
  const h = rig([row(4, { status: 'approved', needsCheck: true, lastSendJobId: JOB1 })], { sends: [staleRefusal(JOB2)] });
  h.actions.sendAgain('cmt_4');
  await h.fire();
  const item = T.current(h.queue);
  assert.equal(item.id, 'cmt_4', 'the comment is back in the queue');
  assert.equal(item.sendState, 'check');
  assert.equal(item.lastSendJobId, JOB2, 'the fresh try is remembered');
  assert.match(item.checkText, /^Something changed since you last looked/);
  assert.match(h.said.at(-1)[1], /check/i);
  h.actions.sendAgain('cmt_4');
  await h.fire();
  assert.deepEqual(h.calls.filter((c) => c[0] === 'send').map((c) => c[2]), [{ confirmNotPosted: JOB1 }, { confirmNotPosted: JOB2 }]);
});

test('a send that failed in a way that may have gone out puts the card back naming THAT job, so the next confirm is about it', async () => {
  const h = rig([row(4, { status: 'drafted' })], { sends: [{ id: JOB1, status: 'failed', last_error: 'The operation was aborted', result: { delivery: 'ambiguous' } }] });
  await h.actions.keep();
  await h.fire();
  const item = T.current(h.queue);
  assert.equal(item.sendState, 'check');
  assert.equal(item.lastSendJobId, JOB1);
  h.actions.sendAgain('cmt_4');
  await h.fire();
  assert.deepEqual(h.calls.at(-1), ['send', 'cmt_4', { confirmNotPosted: JOB1 }]);
});

test('a refusal from an older server (no details) leaves no id: the next confirm is the plain true', async () => {
  const older = Object.assign(new Error('The last try may already have gone out. Check.'), { status: 409 });
  const h = rig([row(4, { status: 'approved', needsCheck: true })], { sends: [older] });
  h.actions.sendAgain('cmt_4');
  await h.fire();
  assert.equal(T.current(h.queue).lastSendJobId, null);
  h.actions.sendAgain('cmt_4');
  await h.fire();
  assert.deepEqual(h.calls.filter((c) => c[0] === 'send').map((c) => c[2]), [{ confirmNotPosted: true }, { confirmNotPosted: true }]);
});

test('a reply the server holds as "sending" stays "sending" on the card after a refusal: the next confirm still skips the approve, and names the fresh try', async () => {
  const h = rig([row(2, { status: 'sending', needsCheck: true, lastSendJobId: JOB1 })], { sends: [staleRefusal(JOB2)] });
  h.actions.sendAgain('cmt_2');
  await h.fire();
  assert.equal(T.current(h.queue).status, 'sending');
  assert.equal(T.current(h.queue).lastSendJobId, JOB2);
  h.actions.sendAgain('cmt_2');
  await h.fire();
  assert.deepEqual(h.calls, [['send', 'cmt_2', { confirmNotPosted: JOB1 }], ['send', 'cmt_2', { confirmNotPosted: JOB2 }]], 'no approve either time (the server would refuse it)');
});

// ---------- an edit box on a check card (review H1): what he typed must never be dropped for the old draft ----------
test('"I checked: send again" with an edit box open sends what is in the box, never silently the old draft', async () => {
  const h = rig([row(4, { status: 'approved', needsCheck: true, lastSendJobId: JOB1 })]);
  h.actions.sendAgain('cmt_4', { text: '  My new words  ' });
  await h.fire();
  assert.deepEqual(h.calls, [['approve', 'cmt_4', 'My new words'], ['send', 'cmt_4', { confirmNotPosted: JOB1 }]], 'the edited text is saved, then sent with the confirmation');
});

test('"I checked: send again" with an empty box sends nothing and says so; with the box text equal to the draft it is the plain send again', async () => {
  const h = rig([row(4, { status: 'approved', needsCheck: true, lastSendJobId: JOB1 })]);
  h.actions.sendAgain('cmt_4', { text: '   ' });
  await h.fire();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.said.at(-1), ['assertive', 'Write a reply first.']);
  h.actions.sendAgain('cmt_4', { text: 'Draft 4' });
  await h.fire();
  assert.deepEqual(h.calls, [['approve', 'cmt_4', 'Draft 4'], ['send', 'cmt_4', { confirmNotPosted: JOB1 }]]);
});

test('a reply the server holds as "sending" cannot be changed: an edited text is refused with a plain sentence and nothing is sent', async () => {
  const h = rig([row(2, { status: 'sending', needsCheck: true, lastSendJobId: JOB1 })]);
  h.actions.sendAgain('cmt_2', { text: 'Something else entirely' });
  await h.fire();
  assert.deepEqual(h.calls, [], 'the old draft is not sent in its place, and nothing is approved');
  assert.match(h.said.at(-1)[1], /cannot be changed/i);
  assert.equal(T.current(h.queue).id, 'cmt_2', 'the card stays');
  h.actions.sendAgain('cmt_2', { text: 'Draft 2' });
  await h.fire();
  assert.deepEqual(h.calls, [['send', 'cmt_2', { confirmNotPosted: JOB1 }]], 'the same text is the plain confirm');
});
