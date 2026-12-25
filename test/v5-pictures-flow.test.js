// UI3 step 9 (S2): the decision flow of one picture post, with stubs only (nothing here can reach a real platform). A press opens a question or sends ONE
// request; after any send the post is read again and "done" is said only when that reading shows it; a lost reply holds everything (no blind resend).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlow } from '../public/v5/features/pictures/picture.flow.js';

const files = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, jpg: `/files/p/ip_f/${i + 1}.jpg` }));
const base = (over = {}) => ({
  id: 'ip_f', title: 'Post', state: 'review', spec: { slides: [{}, {}, {}] }, slideFiles: files(3), slideText: [], caption: 'c', renderIssues: [], job: null,
  igUrl: null, fbUrl: null, ytUrl: null, igPostedAt: null, fbPostedAt: null, ytPostedAt: null, facebookSendAgain: null,
  instagram: { ready: true, missing: [] }, facebook: { ready: true, missing: [] }, publishStatus: 'none', publishLive: [], publishMissing: [], publishUnconfirmed: [], publishNotes: {}, ...over,
});
const apiError = (status, message, code) => Object.assign(new Error(message), { status, code, hint: '' });

/** A flow on a fake server: `server.detail` is what the next reading returns; each call is logged with its arguments. */
function rig(start = {}, { calls: override = {}, reload: reloadOver = null } = {}) {
  const server = { detail: base(start), log: [], reads: 0, changes: 0 };
  let shown = server.detail;
  const log = (name, patch = null) => async (...args) => { server.log.push([name, ...args]); if (patch) server.detail = { ...server.detail, ...patch }; return {}; };
  const calls = {
    approve: log('approve', { state: 'approved' }), reject: log('reject', { state: 'rejected' }), postBoth: log('postBoth', { job: { type: 'imagepost.publish', status: 'queued' } }),
    postInstagram: log('postInstagram', { job: { type: 'imagepost.publish', status: 'queued' } }), postFacebook: log('postFacebook', { job: { type: 'imagepost.publish_facebook', status: 'queued' } }),
    sendFacebookAgain: log('sendFacebookAgain', { job: { type: 'imagepost.publish_facebook', status: 'queued' } }), markPosted: log('markPosted', {}), ...override,
  };
  const reload = reloadOver ?? (async () => { server.reads += 1; shown = server.detail; });
  const flow = createFlow({ calls, detail: () => shown, reload, onChange: () => { server.changes += 1; } });
  return { server, flow, calls, set: (d) => { server.detail = d; shown = d; } };
}

test('making the flow sends nothing and reads nothing; opening a question sends nothing either', async () => {
  const r = rig({ state: 'approved' });
  assert.deepEqual(r.server.log, []);
  await r.flow.press('post');
  await r.flow.press('reject');
  assert.deepEqual(r.server.log, []);
  assert.equal(r.server.reads, 0);
});

test('Approve is one press and one request, then the post is read again and "Approved." is said only when the reading shows it', async () => {
  const r = rig();
  await r.flow.press('approve');
  assert.deepEqual(r.server.log, [['approve']]);
  assert.equal(r.server.reads, 1);
  assert.equal(r.flow.state().done, 'Approved.');
  assert.equal(r.flow.choices().step, 'approved');
  assert.equal(r.flow.state().busy, '');
});

test('a second press while the first is on its way sends nothing more', async () => {
  let release;
  const r = rig({}, { calls: { approve: () => new Promise((res) => { release = res; }) } });
  const first = r.flow.press('approve');
  await r.flow.press('approve');
  await r.flow.press('approve');
  release({});
  await first;
  assert.equal(r.server.reads, 1);
  const again = rig();
  await Promise.all([again.flow.press('approve'), again.flow.press('approve')]);
  assert.equal(again.server.log.length, 1);
});

test('Approve says it did not show when the reading does not show it, and still sends nothing twice', async () => {
  const r = rig({}, { calls: { approve: async () => ({}) } });
  await r.flow.press('approve');
  assert.match(r.flow.state().error, /does not show the change yet/);
  assert.equal(r.flow.state().done, '');
});

test('Post opens a question that names the places; nothing is sent until he answers Post now', async () => {
  const r = rig({ state: 'approved' });
  await r.flow.press('post');
  assert.deepEqual(r.flow.state().ask, { kind: 'post', platforms: ['instagram', 'facebook'] });
  assert.deepEqual(r.server.log, []);
  r.flow.cancel();
  assert.equal(r.flow.state().ask, null);
  assert.deepEqual(r.server.log, [], 'Not now sends nothing');
  await r.flow.press('post');
  await r.flow.confirm();
  assert.deepEqual(r.server.log, [['postBoth']]);
  assert.match(r.flow.state().done, /Sent\. The app is posting now/);
  assert.equal(r.flow.choices().step, 'publishing');
});

test('Post to one place calls that place\u2019s own route; a place he switched off is not in the question', async () => {
  const r = rig({ state: 'approved' });
  r.flow.toggle('facebook');
  await r.flow.press('post');
  assert.deepEqual(r.flow.state().ask.platforms, ['instagram']);
  await r.flow.confirm();
  assert.deepEqual(r.server.log, [['postInstagram']]);
});

test('if the post changed while the question was open, the old answer is not sent', async () => {
  const r = rig({ state: 'approved' });
  await r.flow.press('post');
  r.set(base({ state: 'approved', facebook: { ready: false, missing: ['Your Facebook Page is not connected'] } })); // a reading came in: Facebook is no longer offered
  r.flow.refresh();
  await r.flow.confirm();
  assert.deepEqual(r.server.log, []);
  assert.match(r.flow.state().error, /This post changed. Look at it again./);
});

test('Post cannot be pressed when the button is grey (nothing ready, nothing on, held)', async () => {
  const none = rig({ state: 'approved', instagram: { ready: false, missing: ['x'] }, facebook: { ready: false, missing: ['y'] } });
  await none.flow.press('post');
  assert.equal(none.flow.state().ask, null);
  const off = rig({ state: 'approved' });
  off.flow.toggle('instagram');
  off.flow.toggle('facebook');
  await off.flow.press('post');
  assert.equal(off.flow.state().ask, null);
  await off.flow.confirm();
  assert.deepEqual(off.server.log, []);
});

test('a lost reply on Post holds everything: the page says check first, and no button, question or resend is offered until it is opened again', async () => {
  const r = rig({ state: 'approved' }, { calls: { postBoth: async () => { throw apiError(0, 'offline', 'offline'); } } });
  await r.flow.press('post');
  await r.flow.confirm();
  const s = r.flow.state();
  assert.match(s.hold, /couldn.t confirm the result/i);
  assert.equal(r.flow.choices().main.disabled, true);
  assert.equal(r.flow.choices().reject, false);
  await r.flow.press('post');
  await r.flow.press('reject');
  assert.equal(r.flow.state().ask, null);
  assert.equal(r.flow.state().ask, null);
  assert.equal(r.server.reads, 1, 'it looked once, to show what it can');
});

test('a timeout, a 5xx with no code and an answer that cannot be read are all "may have gone through"', async () => {
  for (const err of [apiError(408, 'slow', 'timeout'), apiError(500, '', ''), apiError(502, 'bad gateway', 'internal_error')]) {
    const r = rig({ state: 'approved' }, { calls: { postBoth: async () => { throw err; } } });
    await r.flow.press('post');
    await r.flow.confirm();
    assert.ok(r.flow.state().hold, `${err.status}`);
  }
});

test('a clear refusal (409) is shown in the server\u2019s words, nothing is held, and nothing is sent again by itself', async () => {
  const r = rig({ state: 'approved' }, { calls: { postBoth: async () => { throw Object.assign(apiError(409, 'Instagram publishing is not ready: Mode is Export only', 'conflict'), { hint: 'Change the mode.' }); } } });
  await r.flow.press('post');
  await r.flow.confirm();
  assert.match(r.flow.state().error, /Instagram publishing is not ready: Mode is Export only/);
  assert.match(r.flow.state().error, /Change the mode\./);
  assert.equal(r.flow.state().hold, '');
  assert.equal(r.server.reads, 1);
  assert.equal(r.flow.choices().main.disabled, false, 'he may press it again himself');
});

test('the server accepted the post but the page cannot read it again: it says to reload and check each place before posting again', async () => {
  const r = rig({ state: 'approved' }, { reload: async () => { throw new Error('offline'); } });
  await r.flow.press('post');
  await r.flow.confirm();
  assert.match(r.flow.state().hold, /Reload to check each platform before posting again/);
  assert.equal(r.flow.choices().main.disabled, true);
});

test('Reject asks for a reason first: no reason, no request; with one it is sent once, trimmed', async () => {
  const r = rig();
  await r.flow.press('reject');
  assert.equal(r.flow.state().ask.kind, 'reject');
  await r.flow.confirm();
  assert.deepEqual(r.server.log, []);
  assert.equal(r.flow.state().error, 'Write a short reason first.');
  assert.equal(r.flow.state().ask.kind, 'reject', 'the question stays open');
  r.flow.typed('  Too wordy  ');
  await r.flow.confirm();
  assert.deepEqual(r.server.log, [['reject', 'Too wordy']]);
  assert.equal(r.flow.state().done, 'Rejected.');
  assert.equal(r.flow.state().ask, null);
});

test('the reason he typed survives a redraw and is cut at 300 characters (what the server keeps)', async () => {
  const r = rig();
  await r.flow.press('reject');
  r.flow.typed('a'.repeat(400));
  assert.equal(r.flow.state().reason.length, 400, 'the box keeps what he typed');
  await r.flow.confirm();
  assert.equal(r.server.log[0][1].length, 300);
});

test('Send to Facebook again: a question that warns, then one request that carries the send he looked at', async () => {
  const r = rig({ state: 'approved', publishUnconfirmed: ['facebook'], publishMissing: ['facebook'], facebookSendAgain: { sentAt: '2026-12-25T10:00:00Z' } });
  await r.flow.press('again');
  assert.deepEqual(r.flow.state().ask, { kind: 'again', sentAt: '2026-12-25T10:00:00Z' });
  assert.deepEqual(r.server.log, []);
  await r.flow.confirm();
  assert.deepEqual(r.server.log, [['sendFacebookAgain', '2026-12-25T10:00:00Z']]);
  const plain = rig({ state: 'approved' });
  await plain.flow.press('again');
  assert.equal(plain.flow.state().ask, null, 'not offered when Facebook never failed to confirm');
});

test('marking as posted: a bad link or no place sends nothing; a good one is one request', async () => {
  const r = rig({ state: 'approved' });
  await r.flow.mark({ platform: 'youtube', url: 'http://nope.example' });
  assert.equal(r.flow.state().error, 'The link must be a web address that starts with https.');
  await r.flow.mark({ platform: '', url: '' });
  assert.equal(r.flow.state().error, 'Pick a place first.');
  assert.deepEqual(r.server.log, []);
  r.set(base({ state: 'approved' }));
  const ok = rig({ state: 'approved' }, { calls: { markPosted: async () => { ok.set(base({ state: 'published', ytPostedAt: 'x', publishStatus: 'live', publishLive: ['youtube'] })); return {}; } } });
  await ok.flow.mark({ platform: 'youtube', url: 'https://www.youtube.com/post/abc' });
  assert.equal(ok.flow.state().done, 'Marked as posted.');
});

test('a refresh that finds the open question no longer offered closes it and says the post changed', async () => {
  const r = rig();
  await r.flow.press('reject');
  r.set(base({ state: 'rejected' }));
  r.flow.refresh();
  assert.equal(r.flow.state().ask, null);
  assert.match(r.flow.state().error, /This post changed. Look at it again./);
});

test('a refresh while a press is on its way changes nothing', async () => {
  let release;
  const r = rig({}, { calls: { approve: () => new Promise((res) => { release = res; }) } });
  const press = r.flow.press('approve');
  const before = r.flow.state();
  r.flow.refresh();
  assert.equal(r.flow.state(), before);
  release({});
  await press;
});

test('the server saying the post changed since he looked: the new version is read, one plain sentence, nothing is sent again and nothing is held', async () => {
  const conflict = apiError(409, 'This post changed since you looked at it', 'conflict');
  const r = rig({ state: 'approved' }, { calls: { postBoth: async () => { throw conflict; } } });
  await r.flow.press('post');
  await r.flow.confirm();
  assert.equal(r.server.reads, 1, 'the new version is read');
  assert.equal(r.flow.state().error, 'This post changed. Look at it again.');
  assert.equal(r.flow.state().hold, '', 'a named refusal is not a lost reply');
  assert.equal(r.flow.state().busy, '');
  assert.equal(r.flow.state().done, '');
  const a = rig({}, { calls: { approve: async () => { throw conflict; } } });
  await a.flow.press('approve');
  assert.equal(a.flow.state().error, 'This post changed. Look at it again.');
  assert.equal(a.server.log.length, 0);
});

test('Approve waits while the page says text is not saved: the press does nothing and the reason is the page\u2019s own', async () => {
  let why = 'Your last change is not saved yet. Wait for Saved.';
  const log = [];
  const flow = createFlow({ calls: { approve: async () => { log.push('approve'); return {}; } }, detail: () => base(), reload: async () => {}, onChange: () => {}, block: () => why });
  assert.equal(flow.choices().main.disabled, true);
  assert.equal(flow.choices().main.reason, why);
  await flow.press('approve');
  assert.deepEqual(log, []);
  why = '';
  assert.equal(flow.choices().main.disabled, false);
  await flow.press('approve');
  assert.deepEqual(log, ['approve']);
});
