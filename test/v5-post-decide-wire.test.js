// UI3 D1b: the decision panel of the Post screen (Approve through the Review screen's own box, Reject, Cancel video), wired to a
// stand-in page. Also the Approve box asking first on this screen only, the head of a stopped video and the "no OK yet" words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecideWire, reasonNoOk } from '../public/v5/features/post/decide.wire.js';
import { approveSlot } from '../public/v5/features/approve/approve.slot.js';
import { approvePayload } from '../public/v2/features/videos/approve.model.js';
import { headView } from '../public/v5/features/post/post.view.js';
import { mainAction } from '../public/v5/features/post/post.model.js';
import { decide as D } from '../public/v5/strings/en.decide.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { detailOf, ID } from './v5-post-decide-standin.mjs';

const tick = () => new Promise((resolve) => { setImmediate(resolve); });
globalThis.document ??= { activeElement: null };

/** A place on the page: keeps its markup, its listeners, and records where the focus was asked to go. */
function place(name, log) {
  let markup = '';
  let listeners = [];
  const el = {
    get innerHTML() { return markup; },
    set innerHTML(v) { markup = String(v); },
    textContent: '',
    addEventListener: (type, fn, { signal } = {}) => {
      listeners = [...listeners, { type, fn }];
      signal?.addEventListener('abort', () => { listeners = listeners.filter((l) => l.fn !== fn); });
    },
    contains: () => false,
    focus: () => log.push(name),
    querySelector: (sel) => {
      if (sel.startsWith('input[')) return markup.includes('type="checkbox"') ? { focus: () => log.push(`${name} ${sel}`) } : null;
      const attr = /^\[([\w-]+)(?:="(\w+)")?\]/.exec(sel);
      const found = attr ? markup.includes(attr[2] ? `${attr[1]}="${attr[2]}"` : attr[1]) : sel.startsWith('#') && markup.includes(`id="${sel.slice(1)}"`);
      // A control drawn switched off reads as disabled, as in a browser.
      const disabled = Boolean(attr) && new RegExp(`${attr[1]}[^>]*\\sdisabled`).test(markup);
      return found ? { focus: () => log.push(`${name} ${sel}`), value: '', disabled } : null;
    },
    emit: (type, ev) => Promise.all(listeners.filter((l) => l.type === type).map((l) => l.fn(ev))),
    listening: () => listeners.length,
  };
  return el;
}

/** A pressed control carrying one data attribute. */
const control = (attr, value = '', more = {}) => ({
  dataset: { [attr.slice(5)]: value },
  hasAttribute: (a) => a === attr,
  getAttribute: () => value,
  closest(sel) { return sel.startsWith(`[${attr}`) ? this : null; },
  ...more,
});
const press = (el, attr, value) => el.emit('click', { target: control(attr, value) });
const box = (id, checked) => control('data-box', id, { type: 'checkbox', checked });

// The Post screen draws the Approve box only for a video whose OK ended (a new version, a changed cover); one that never had an OK is
// approved on Check. So the box tests start from an ended OK.
const ENDED = Object.freeze([{ id: 'a0', version_id: 'v1', render_id: 'r0', decision: 'approved', revoked_at: '2026-12-01T10:00:00Z', revoked_reason: 'superseded by v3' }]);

async function setup(start = {}, { dirty = () => false, other = () => false, approveError = null, readFails = false, after = null, hold = null } = {}) {
  const log = [];
  const calls = [];
  let detail = detailOf({ approvals: ENDED, ...start });
  const api = async (method, path, body) => {
    if (path.startsWith('/api/jobs?')) return [];
    calls.push({ method, path, body });
    if (hold && path.endsWith(hold.path)) await hold.promise;
    if (approveError) throw approveError;
    if (path === `/api/content/${ID}/approve`) {
      detail = { ...detail, item: { ...detail.item, state: 'approved' }, approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }], ...after };
    }
    return {};
  };
  const places = { '#p-decide': place('panel', log), '#p-again': place('again', log), '#p-decide-say': place('say', log), '#p-approve': place('approve', log), '#p-decide-acts': place('acts', log) };
  const drawn = () => places['#p-again'].innerHTML + places['#p-decide'].innerHTML;
  const $ = (sel) => (places[sel] && (['#p-decide', '#p-again', '#p-decide-say'].includes(sel) || drawn().includes(`id="${sel.slice(1)}"`)) ? places[sel] : null);
  let wire;
  const load = async () => {
    calls.push({ method: 'GET', path: `/api/content/${ID}` });
    if (readFails) throw Object.assign(new Error('Failed to fetch'), { status: 0 });
    wire.afterLoad();
  };
  wire = createDecideWire({ id: ID, api, $, here: () => true, state: () => ({ raw: { detail }, data: { tz: 'Asia/Kolkata' } }), load, blocked: other, captionDirty: dirty });
  wire.afterLoad();
  await tick(); // the job list arrives
  return { wire, calls, log, places, panel: drawn, approve: places['#p-approve'], say: () => places['#p-decide-say'].textContent, set: (d) => { detail = d; }, detail: () => detail, writes: () => calls.filter((c) => c.method !== 'GET') };
}
const ticked = async (s) => { await s.approve.emit('change', { target: box('creator.visuals', true) }); };

test('a video in review shows its checks and the Approve box; no box is ticked and nothing is sent', async () => {
  const s = await setup();
  assert.match(s.panel(), /id="p-approve"/);
  assert.match(s.panel(), /version\s3/);
  assert.match(s.panel(), /rv-checks/);
  assert.match(s.panel(), /id="p-decide-acts"/);
  assert.match(s.approve.innerHTML, /data-go[^>]*disabled/);
  assert.doesNotMatch(s.approve.innerHTML, /type="checkbox"[^>]* checked/);
  assert.equal(s.writes().length, 0);
});

test('no Approve box outside review, without checks for this file, or without the video file', async () => {
  for (const start of [{ state: 'approved' }, { state: 'scheduled' }]) assert.doesNotMatch((await setup(start)).panel(), /p-approve/);
  const s = await setup();
  s.set({ ...s.detail(), qc: null });
  s.wire.afterLoad();
  assert.doesNotMatch(s.panel(), /p-approve/);
  assert.match(s.panel(), new RegExp(STRINGS.review.noChecks));
  s.set({ ...detailOf({ approvals: ENDED }), urls: { video: null } });
  s.wire.afterLoad();
  assert.doesNotMatch(s.panel(), /p-approve/);
  assert.match(s.panel(), new RegExp(STRINGS.review.missingFile));
});

test('a video that never had an OK has no box here, only the folded line with Reject and Cancel video', async () => {
  const s = await setup({ approvals: [] });
  assert.equal(s.places['#p-again'].innerHTML, '');
  assert.doesNotMatch(s.panel(), /p-approve|rv-checks/);
  assert.match(s.places['#p-decide'].innerHTML, /^<details class="box pdecide post-fold">/);
  assert.match(s.places['#p-decide'].innerHTML, /<summary><b>This video<\/b> <span>Reject or cancel it<\/span><\/summary><div id="p-decide-acts"><\/div>/);
});

test('Approve asks first: keep button focused, the words say nothing is posted, Escape closes it, nothing sent', async () => {
  const s = await setup();
  await ticked(s);
  await press(s.approve, 'data-go');
  assert.equal(s.writes().length, 0);
  assert.match(s.approve.innerHTML, /Approve version\s3\?/);
  assert.match(s.approve.innerHTML, /Nothing is posted or scheduled/);
  assert.ok(s.approve.innerHTML.indexOf('data-ask') < s.approve.innerHTML.indexOf('data-yes'));
  assert.match(s.approve.innerHTML, /data-go aria-disabled="true">/, 'off, yet it still takes a press');
  assert.ok(s.log.includes('approve [data-ask]'));
  await s.approve.emit('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.doesNotMatch(s.approve.innerHTML, /data-yes/);
  assert.ok(s.log.includes('approve [data-go]'));
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-ask', 'no');
  assert.doesNotMatch(s.approve.innerHTML, /data-yes/);
  assert.equal(s.writes().length, 0);
});

test('a tick changed while the question is open closes it', async () => {
  const s = await setup();
  await ticked(s);
  await press(s.approve, 'data-go');
  await s.approve.emit('change', { target: box('creator.visuals', false) });
  assert.doesNotMatch(s.approve.innerHTML, /data-yes/);
  await press(s.approve, 'data-yes');
  assert.equal(s.writes().length, 0);
});

test('confirmed: exactly one request with his ticks, then the video is read again and reported as that reading shows', async () => {
  const s = await setup();
  await ticked(s);
  const expected = approvePayload(s.detail(), '', undefined, new Set(['creator.visuals']));
  await press(s.approve, 'data-go');
  const both = [press(s.approve, 'data-yes'), press(s.approve, 'data-yes')];
  await Promise.all(both);
  await tick();
  assert.equal(s.writes().length, 1);
  assert.equal(s.writes()[0].path, `/api/content/${ID}/approve`);
  assert.deepEqual({ ...s.writes()[0].body }, { ...expected });
  assert.equal(s.say(), 'Version\u00a03 is approved. Choose where and when, then press the post button.');
  assert.doesNotMatch(s.panel(), /p-approve/);
  assert.equal(s.log.at(-1), 'say', 'the focus goes to the result, not to the page body');
  assert.equal(s.wire.busy(), false);
});

test('an unsaved caption, or something else on its way, stops Approve with the reason', async () => {
  for (const [opts, words] of [[{ dirty: () => true }, D.saveCaption], [{ other: () => true }, D.busyElsewhere]]) {
    const s = await setup({}, opts);
    await ticked(s);
    await press(s.approve, 'data-go');
    assert.ok(s.approve.innerHTML.includes(words));
    assert.doesNotMatch(s.approve.innerHTML, /data-yes/);
    assert.equal(s.writes().length, 0);
  }
});

test('a refused Approve: the screen is read again and says the app did not approve it', async () => {
  const s = await setup({}, { approveError: Object.assign(new Error('A newer version exists.'), { status: 409 }) });
  await ticked(s);
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-yes');
  await tick();
  assert.ok(s.approve.innerHTML.includes(STRINGS.approve.refused));
  assert.equal(s.say(), '');
  assert.equal(s.writes().length, 1);
});

test('refused because a hidden copy still waits: Approve is not grey, so the box says the server\'s own sentence', async () => {
  const sentence = 'A screen recording or this video is still being made. Approve it when that is done.';
  const s = await setup({}, { approveError: Object.assign(new Error(sentence), { status: 409, code: 'screen_waiting' }) });
  await ticked(s);
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-yes');
  await tick();
  assert.ok(s.approve.innerHTML.includes(sentence), s.approve.innerHTML);
  assert.ok(!s.approve.innerHTML.includes(STRINGS.approve.refused));
});

test('a lost answer: the page says it may or may not be approved', async () => {
  const s = await setup({}, { approveError: Object.assign(new Error('Failed to fetch'), { status: 0 }) });
  await ticked(s);
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-yes');
  await tick();
  assert.ok(s.approve.innerHTML.includes(STRINGS.approve.unknown));
});

test('the video cannot be read after Approve: no box is left to press and it says where to look', async () => {
  const s = await setup({}, { readFails: true });
  await ticked(s);
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-yes');
  await tick();
  assert.equal(s.approve.innerHTML, '');
  assert.equal(s.approve.listening(), 0);
  assert.ok(s.places['#p-decide-acts'].innerHTML.includes(D.unread));
  assert.match(s.places['#p-decide-acts'].innerHTML, /data-pd="cancel"[^>]*disabled/);
});

test('without the ask option (the Review screen) one press still sends, as before', async () => {
  const el = place('slot', []);
  const calls = [];
  let memory;
  approveSlot.mount(el, { detail: detailOf(), api: async (...a) => { calls.push(a); }, reload: async () => {}, memo: { get: () => memory, set: (v) => { memory = v; } } });
  await el.emit('change', { target: box('creator.visuals', true) });
  await press(el, 'data-go');
  assert.equal(calls.length, 1);
});

test('the panel buttons: Cancel video and Reject go through the flow; Escape and typing are handled', async () => {
  const s = await setup();
  const acts = () => s.places['#p-decide-acts'].innerHTML;
  s.wire.onClick(control('data-pd', 'reject'));
  assert.match(acts(), /pd-why/);
  assert.equal(s.wire.onInput({ id: 'pd-why', value: 'too slow' }), true);
  assert.equal(s.wire.onInput({ id: 'cap-text', value: 'x' }), false);
  assert.equal(s.wire.onKey({ key: 'Escape', target: { closest: () => ({}) }, preventDefault: () => {} }), true);
  assert.doesNotMatch(acts(), /pd-why/);
  assert.equal(s.writes().length, 0);
});

test('the head of a rejected or cancelled video offers no post button', () => {
  const action = { label: 'Schedule', disabled: false, reason: '', mode: 'scheduled' };
  const out = String(headView({ line: 'x', action, stopped: D.stopped.cancelled }));
  assert.doesNotMatch(out, /post-go/);
  assert.ok(out.includes(D.stopped.cancelled));
  assert.ok(out.includes('id="post-done"'));
});

test('the reason under the post button points at the box on this screen only when there is one', () => {
  const rows = [{ key: 'youtube', on: true, canPost: true }];
  const base = { rows, choice: 'now', tz: 'Asia/Kolkata', approvalId: null };
  assert.equal(mainAction(base).reason, STRINGS.post.noOk);
  assert.equal(mainAction({ ...base, noOk: D.noOkHere }).reason, D.noOkHere);
});

test('a redraw of the panel buttons keeps the focus on the pressed one, also while its request is on its way', async () => {
  const s = await setup();
  s.wire.onClick(control('data-pd', 'cancel'));
  const acts = s.places['#p-decide-acts'];
  const confirm = control('data-pd', 'go');
  globalThis.document.activeElement = confirm;
  acts.contains = (el) => el === confirm;
  s.log.length = 0;
  const done = s.wire.onClick(confirm);
  assert.ok(s.log.includes('acts [data-pd="go"]'), 'the busy redraw gives it back');
  globalThis.document.activeElement = null;
  await done;
});

test('after a refused Approve that dropped his ticks, the focus goes to the first box, not away from the reason', async () => {
  const s = await setup({}, { approveError: Object.assign(new Error('A newer render exists.'), { status: 409 }) });
  await ticked(s);
  await press(s.approve, 'data-go');
  const sent = press(s.approve, 'data-yes');
  s.set({ ...s.detail(), qc: { ...s.detail().qc, id: 'qc2' } });
  await sent;
  await tick();
  assert.ok(s.approve.innerHTML.includes(STRINGS.approve.changed));
  assert.equal(s.log.at(-1), 'approve input[type="checkbox"]:not(:checked)');
});

const slow = (path) => {
  let release;
  const promise = new Promise((resolve) => { release = resolve; });
  return { path, promise, release };
};
const acts = (s) => s.places['#p-decide-acts'].innerHTML;

test('while Approve is on its way, Reject and Cancel video do not start and say why', async () => {
  const hold = slow('/approve');
  const s = await setup({}, { hold });
  await ticked(s);
  s.wire.onClick(control('data-pd', 'cancel')); // a question already open
  await press(s.approve, 'data-go');
  const sent = press(s.approve, 'data-yes');
  assert.equal(s.wire.busy(), true);
  await s.wire.onClick(control('data-pd', 'go'));
  assert.ok(acts(s).includes(D.busyElsewhere));
  s.wire.onClick(control('data-pd', 'no'));
  await s.wire.onClick(control('data-pd', 'reject'));
  assert.doesNotMatch(acts(s), /pd-why/);
  assert.ok(acts(s).includes(D.busyElsewhere));
  assert.equal(s.writes().length, 1);
  hold.release();
  await sent;
});

test('while Cancel video is on its way, Approve does not start', async () => {
  const hold = slow('/cancel');
  const s = await setup({}, { hold });
  await ticked(s);
  s.wire.onClick(control('data-pd', 'cancel'));
  const sent = s.wire.onClick(control('data-pd', 'go'));
  await press(s.approve, 'data-go');
  assert.ok(s.approve.innerHTML.includes(D.busyElsewhere));
  assert.doesNotMatch(s.approve.innerHTML, /data-yes/);
  assert.equal(s.writes().length, 1);
  hold.release();
  await sent;
});

test('Escape does not close the Approve question while its request is on its way', async () => {
  const hold = slow('/approve');
  const s = await setup({}, { hold });
  await ticked(s);
  await press(s.approve, 'data-go');
  const sent = press(s.approve, 'data-yes');
  await s.approve.emit('keydown', { key: 'Escape', preventDefault: () => {} });
  assert.match(s.approve.innerHTML, /data-yes[^>]*aria-disabled="true"/);
  hold.release();
  await sent;
});

test('Approve pressed in the question while something else started: the focus stays on the box, not the page body', async () => {
  let busy = false;
  const s = await setup({}, { other: () => busy });
  await ticked(s);
  await press(s.approve, 'data-go');
  busy = true;
  s.log.length = 0;
  await press(s.approve, 'data-yes');
  assert.ok(s.approve.innerHTML.includes(D.busyElsewhere));
  assert.equal(s.log.at(-1), 'approve [data-go]');
  assert.equal(s.writes().length, 0);
});

test('a button that is gone after a redraw: the focus goes to the status line, or to the error when there is one', async () => {
  const s = await setup();
  s.wire.onClick(control('data-pd', 'cancel'));
  s.set({ ...s.detail(), item: { ...s.detail().item, state: 'published' } });
  s.log.length = 0;
  s.wire.onClick(control('data-pd', 'no'));
  assert.equal(s.log.at(-1), 'say', 'the Cancel video button is not offered any more');
});

test('a new reading that closes an open question moves the focus to the reason, not to an empty line', async () => {
  const s = await setup();
  s.wire.onClick(control('data-pd', 'cancel'));
  s.set({ ...s.detail(), item: { ...s.detail().item, state: 'published' } });
  s.log.length = 0;
  s.wire.afterLoad();
  assert.ok(acts(s).includes(D.changed));
  assert.equal(s.log.at(-1), 'acts #pd-err');
});

test('an answered Approve whose reading shows another state is not reported as approved', async () => {
  const s = await setup({}, { after: { item: { id: ID, state: 'rejected', current_version_id: 'v2' } } });
  await ticked(s);
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-yes');
  await tick();
  assert.equal(s.say(), D.movedOn);
  assert.equal(s.log.at(-1), 'say');
});

test('"approve it below" is said only when there is a box below', () => {
  assert.equal(reasonNoOk(detailOf()), D.noOkHere);
  assert.equal(reasonNoOk({ ...detailOf(), qc: null }), STRINGS.post.noOk);
  assert.equal(reasonNoOk({ ...detailOf(), urls: { video: null } }), STRINGS.post.noOk);
  assert.equal(reasonNoOk(detailOf({ state: 'approved' })), 'This version has no OK yet. It cannot be approved as it is. Edit the video to make a new version, then approve that.');
  assert.equal(reasonNoOk(undefined), 'This version has no OK yet. It cannot be approved right now.');
});

test('a second press on Approve while its question is open goes to the keep button: nothing sent, the question stays', async () => {
  const s = await setup();
  await ticked(s);
  await press(s.approve, 'data-go');
  s.log.length = 0;
  await press(s.approve, 'data-go');
  assert.deepEqual(s.log, ['approve [data-ask]']);
  assert.match(s.approve.innerHTML, /data-yes/);
  assert.equal(s.writes().length, 0);
});

test('Reject and Cancel video stay pressable but off while a question is open, and a press goes to its keep button', async () => {
  const s = await setup();
  s.wire.onClick(control('data-pd', 'cancel'));
  for (const kind of ['reject', 'cancel']) assert.match(acts(s), new RegExp(`data-pd="${kind}" aria-disabled="true">`), kind);
  for (const kind of ['cancel', 'reject']) {
    s.log.length = 0;
    await s.wire.onClick(control('data-pd', kind));
    assert.deepEqual(s.log, ['acts [data-pd="no"]'], kind);
  }
  assert.doesNotMatch(acts(s), /pd-why/, 'the open question did not change');
  assert.equal(s.writes().length, 0);
});

test('when the change he was told to wait for ends, the sentence goes: in the buttons and in the Approve box', async () => {
  let busy = true;
  const s = await setup({}, { other: () => busy });
  await ticked(s);
  await s.wire.onClick(control('data-pd', 'cancel'));
  await press(s.approve, 'data-go');
  assert.ok(acts(s).includes(D.busyElsewhere) && s.approve.innerHTML.includes(D.busyElsewhere));
  busy = false;
  s.wire.settled();
  assert.ok(!acts(s).includes(D.busyElsewhere));
  assert.ok(!s.approve.innerHTML.includes(D.busyElsewhere));
  assert.match(s.approve.innerHTML, /data-go/);
});

test('the sentence that goes had the focus: the focus moves to a place that is still there, not to the page body', async () => {
  const s = await setup({}, { other: () => true });
  await s.wire.onClick(control('data-pd', 'cancel'));
  s.places['#p-decide-acts'].contains = () => true;
  globalThis.document.activeElement = { id: 'pd-err', dataset: {} };
  s.log.length = 0;
  try {
    s.wire.settled();
  } finally {
    globalThis.document.activeElement = null;
  }
  assert.deepEqual(s.log, ['acts [data-pd="cancel"]']);
});
