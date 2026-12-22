// UI3 D1b: the decision panel of the Post screen (Approve through the Review screen's own box, Reject, Cancel video), wired to a
// stand-in page. Also the Approve box asking first on this screen only, the head of a stopped video and the "no OK yet" words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecideWire } from '../public/v5/features/post/decide.wire.js';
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

function setup(start = {}, { dirty = () => false, other = () => false, approveError = null, readFails = false, approves = true } = {}) {
  const log = [];
  const calls = [];
  let detail = detailOf(start);
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    if (approveError) throw approveError;
    if (approves && path === `/api/content/${ID}/approve`) {
      detail = { ...detail, item: { ...detail.item, state: 'approved' }, approvals: [{ id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null }] };
    }
    return {};
  };
  const places = { '#p-decide': place('panel', log), '#p-decide-say': place('say', log), '#p-approve': place('approve', log), '#p-decide-acts': place('acts', log) };
  const $ = (sel) => (places[sel] && (sel === '#p-decide' || sel === '#p-decide-say' || places['#p-decide'].innerHTML.includes(`id="${sel.slice(1)}"`)) ? places[sel] : null);
  let wire;
  const load = async () => {
    calls.push({ method: 'GET', path: `/api/content/${ID}` });
    if (readFails) throw Object.assign(new Error('Failed to fetch'), { status: 0 });
    wire.afterLoad();
  };
  wire = createDecideWire({ id: ID, api, $, here: () => true, state: () => ({ raw: { detail }, data: { tz: 'Asia/Kolkata' } }), load, blocked: other, captionDirty: dirty });
  wire.afterLoad();
  return { wire, calls, log, places, panel: () => places['#p-decide'].innerHTML, approve: places['#p-approve'], say: () => places['#p-decide-say'].textContent, set: (d) => { detail = d; }, detail: () => detail, writes: () => calls.filter((c) => c.method !== 'GET') };
}
const ticked = async (s) => { await s.approve.emit('change', { target: box('creator.visuals', true) }); };

test('a video in review shows its checks and the Approve box; no box is ticked and nothing is sent', () => {
  const s = setup();
  assert.match(s.panel(), /id="p-approve"/);
  assert.match(s.panel(), /version 3/);
  assert.match(s.panel(), /rv-checks/);
  assert.match(s.panel(), /id="p-decide-acts"/);
  assert.match(s.approve.innerHTML, /data-go[^>]*disabled/);
  assert.doesNotMatch(s.approve.innerHTML, /type="checkbox"[^>]* checked/);
  assert.equal(s.calls.length, 0);
});

test('no Approve box outside review, without checks for this file, or without the video file', () => {
  for (const start of [{ state: 'approved' }, { state: 'scheduled' }]) assert.doesNotMatch(setup(start).panel(), /p-approve/);
  const s = setup();
  s.set({ ...s.detail(), qc: null });
  s.wire.afterLoad();
  assert.doesNotMatch(s.panel(), /p-approve/);
  assert.match(s.panel(), new RegExp(STRINGS.review.noChecks));
  s.set({ ...detailOf(), urls: { video: null } });
  s.wire.afterLoad();
  assert.doesNotMatch(s.panel(), /p-approve/);
  assert.match(s.panel(), new RegExp(STRINGS.review.missingFile));
});

test('Approve asks first: keep button focused, the words say nothing is posted, Escape closes it, nothing sent', async () => {
  const s = setup();
  await ticked(s);
  await press(s.approve, 'data-go');
  assert.equal(s.writes().length, 0);
  assert.match(s.approve.innerHTML, /Approve version 3\?/);
  assert.match(s.approve.innerHTML, /Nothing is posted or scheduled/);
  assert.ok(s.approve.innerHTML.indexOf('data-ask') < s.approve.innerHTML.indexOf('data-yes'));
  assert.match(s.approve.innerHTML, /data-go[^>]*disabled/, 'a double tap lands on a button that is off');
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
  const s = setup();
  await ticked(s);
  await press(s.approve, 'data-go');
  await s.approve.emit('change', { target: box('creator.visuals', false) });
  assert.doesNotMatch(s.approve.innerHTML, /data-yes/);
  await press(s.approve, 'data-yes');
  assert.equal(s.writes().length, 0);
});

test('confirmed: exactly one request with his ticks, then the video is read again and reported as that reading shows', async () => {
  const s = setup();
  await ticked(s);
  const expected = approvePayload(s.detail(), '', undefined, new Set(['creator.visuals']));
  await press(s.approve, 'data-go');
  const both = [press(s.approve, 'data-yes'), press(s.approve, 'data-yes')];
  await Promise.all(both);
  await tick();
  assert.equal(s.writes().length, 1);
  assert.equal(s.writes()[0].path, `/api/content/${ID}/approve`);
  assert.deepEqual({ ...s.writes()[0].body }, { ...expected });
  assert.equal(s.say(), 'Version 3 is approved. Choose where and when, then press the post button.');
  assert.doesNotMatch(s.panel(), /p-approve/);
  assert.equal(s.log.at(-1), 'say', 'the focus goes to the result, not to the page body');
  assert.equal(s.wire.busy(), false);
});

test('an unsaved caption, or something else on its way, stops Approve with the reason', async () => {
  for (const [opts, words] of [[{ dirty: () => true }, D.saveCaption], [{ other: () => true }, D.busyElsewhere]]) {
    const s = setup({}, opts);
    await ticked(s);
    await press(s.approve, 'data-go');
    assert.ok(s.approve.innerHTML.includes(words));
    assert.doesNotMatch(s.approve.innerHTML, /data-yes/);
    assert.equal(s.writes().length, 0);
  }
});

test('a refused Approve: the screen is read again and says the app did not approve it', async () => {
  const s = setup({}, { approveError: Object.assign(new Error('A newer version exists.'), { status: 409 }) });
  await ticked(s);
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-yes');
  await tick();
  assert.ok(s.approve.innerHTML.includes(STRINGS.approve.refused));
  assert.equal(s.say(), '');
  assert.equal(s.writes().length, 1);
});

test('a lost answer: the page says it may or may not be approved', async () => {
  const s = setup({}, { approveError: Object.assign(new Error('Failed to fetch'), { status: 0 }) });
  await ticked(s);
  await press(s.approve, 'data-go');
  await press(s.approve, 'data-yes');
  await tick();
  assert.ok(s.approve.innerHTML.includes(STRINGS.approve.unknown));
});

test('the video cannot be read after Approve: no box is left to press and it says where to look', async () => {
  const s = setup({}, { readFails: true });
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
  const s = setup();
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
  const s = setup();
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
  const s = setup({}, { approveError: Object.assign(new Error('A newer render exists.'), { status: 409 }) });
  await ticked(s);
  await press(s.approve, 'data-go');
  const sent = press(s.approve, 'data-yes');
  s.set({ ...s.detail(), qc: { ...s.detail().qc, id: 'qc2' } });
  await sent;
  await tick();
  assert.ok(s.approve.innerHTML.includes(STRINGS.approve.changed));
  assert.equal(s.log.at(-1), 'approve input[type="checkbox"]:not(:checked)');
});
