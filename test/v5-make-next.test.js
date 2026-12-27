// App v5 P1D (PR D8): "Next: Check" on the Make screen. The button is on only when every line has a look the video can take, every
// shot is made and no shot is being made; otherwise it is off with the reason. A click sends the revs of the lines; the server's
// needs_confirm shows the warning with a visible Confirm button, which sends the call again with confirm:true; a good answer
// goes to #/review/<id> (Check). Views are pure (escaped, no style attribute); the actions run on a fake screen context.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { headView } from '../public/v5/features/make/make.view.js';
import { bandsView } from '../public/v5/features/make/states.view.js';
import { nextState } from '../public/v5/features/make/next.model.js';
import { withRecapture } from '../public/v5/features/make/recapture.model.js';
import { shotCards } from '../public/v5/features/make/board.model.js';
import { makeApi } from '../public/v5/features/make/make.api.js';
import { createActions } from '../public/v5/features/make/make.actions.js';
import { judgePress, signatureOf } from '../public/v5/core/press-guard.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const EVIL = '<img src=x onerror="alert(1)"> & \'quoted\'';
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** Every line a look that can go into the video, and every shot made: Your face, Text card or Real screen. */
const ALL_READY = ['face', 'text', 'screen', 'face', 'text', 'face', 'screen', 'text'];
function ready(m) {
  m.lines.forEach((l, i) => { l.look = ALL_READY[i]; l.source = 'owner'; });
  m.shots = m.lines.map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: '/v5/looks/scr.jpg', seconds: 5, error: null }));
  return m;
}

// ---- when the button is on, and what it says when it is off ----

test('the button is on when every line has a look the video can take and every shot is made', () => {
  const n = nextState(make(ready));
  assert.equal(n.can, true);
  assert.equal(n.why, 'This puts the shots into your video.');
});

test('a Real screen page already in the video is ready after an apply: no "not made yet", the button stays on', () => {
  const after = (m) => { ready(m); m.shots[2] = { ...m.shots[2], state: 'none', previewUrl: null }; m.lines[2].inVideo = true; return m; };
  const n = nextState(make(after));
  assert.deepEqual([n.can, n.why], [true, 'This puts the shots into your video.']);
  const card = shotCards(make(after))[2];
  assert.equal(card.kind, 'ready');
  assert.equal(card.status, null);
  const notIn = nextState(make((m) => { after(m); m.lines[2].inVideo = false; return m; }));
  assert.deepEqual([notIn.can, notIn.why], [false, 'Shot 3 is not made yet.']);
});

test('a page already in the video does not hide a shot that is being made again', () => {
  const again = nextState(make((m) => { ready(m); m.lines[2].inVideo = true; m.shots[2].state = 'making'; return m; }));
  assert.deepEqual([again.can, again.why], [false, 'Shot 3 is not made yet.']);
});

test('3D and Paper drawing: off, and it says which shots and what to choose instead (AI clip can go in)', () => {
  const many = nextState(make());
  assert.equal(many.can, false);
  assert.equal(many.why, 'Shots 2, 4, 5 and 8 use looks that cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for them.');
  const one = nextState(make((m) => { ready(m); m.lines[1].look = '3d'; m.shots[1].look = '3d'; return m; }));
  assert.equal(one.can, false);
  assert.equal(one.why, 'Shot 2 uses 3D title, which cannot go into the video yet. Choose Your face, Text card, Real screen or AI clip for it.');
});

test('a shot not made yet, being made or waiting: off, with the numbers (the words the screen already shows)', () => {
  const making = nextState(make((m) => { ready(m); m.shots[6].state = 'making'; return m; }));
  assert.deepEqual([making.can, making.why], [false, 'Shot 7 is not made yet.']);
  const two = nextState(make((m) => { ready(m); m.shots[2].state = 'failed'; m.shots[6].state = 'queued'; return m; }));
  assert.deepEqual([two.can, two.why], [false, 'Shots 3 and 7 are not made yet.']);
});

test('a line with no look yet is not made: off', () => {
  const n = nextState(make((m) => { ready(m); m.lines[3].look = null; m.lines[3].source = null; m.shots.splice(3, 1); return m; }));
  assert.deepEqual([n.can, n.why], [false, 'Shot 4 is not made yet.']);
});

test('on the phone it is off and says to change this at the laptop', () => {
  const n = nextState(make((m) => { ready(m); m.canWrite = false; return m; }));
  assert.deepEqual([n.can, n.why], [false, 'Change this at the laptop']);
});

test('a script with no lines has nothing to put in: off', () => {
  assert.equal(nextState(make((m) => { m.lines = []; m.shots = []; return m; })).can, false);
});

// ---- the markup ----

test('the head: no grey Next; the press that gets there points to what is missing, and Next: Check is a real button when it can go', () => {
  const off = String(headView(make()));
  assert.doesNotMatch(off, /data-act="next"|\sdisabled/);
  assert.match(off, /<button[^>]*class="btn k" aria-describedby="mk-next-why"/);
  assert.ok(textOf(off).includes('cannot go into the video yet'));
  assert.ok(!textOf(off).includes('next update'), 'the "comes in the next update" note is gone');
  const on = String(headView(make(ready)));
  assert.doesNotMatch(on.match(/<button[^>]*data-act="next"[^>]*>/)[0], /disabled|aria-disabled/);
  assert.ok(textOf(on).includes('This puts the shots into your video.'));
  assert.doesNotMatch(on, /\sstyle=/i);
});

test('while a change is on its way the button says so with aria-disabled (it keeps the focus)', () => {
  const busy = String(headView(make(ready), { busy: true })).match(/<button[^>]*data-act="next"[^>]*>/)[0];
  assert.match(busy, /aria-disabled="true"/);
});

test('the confirm strip: the server words escaped, a visible Confirm and Cancel, no style attribute', () => {
  const state = make(ready);
  const markup = String(bandsView(state, { confirm: { message: EVIL, fix: 'Confirm to go on.' } }));
  assert.ok(!markup.includes('<img'), 'escaped');
  assert.match(markup, /&lt;img/);
  assert.match(markup, /<button[^>]*data-act="apply-confirm"[^>]*>[^<]*Put the shots in and go to Check/);
  assert.match(markup, /<button[^>]*data-act="apply-cancel"[^>]*>[^<]*Cancel/);
  assert.match(markup, /role="alert"/);
  assert.doesNotMatch(markup, /\sstyle=/i);
  assert.equal(String(bandsView(state, {})).includes('apply-confirm'), false);
});

test('a refusal of the apply (a shot not made, a stale line) shows as a band with its Fix', () => {
  const markup = textOf(bandsView(make(ready), { error: { where: 'next', message: 'Shot 3 is not made yet.', fix: 'Make them on this screen.' } }));
  assert.ok(markup.includes('Shot 3 is not made yet.') && markup.includes('Make them on this screen.'));
  assert.ok(!textOf(bandsView(make(ready), { error: { where: 'shot', message: 'Other', fix: 'x' } })).includes('Other'), 'a shot error shows in the shot panel, not here');
});

// ---- the call ----

test('apply sends the revs of every line and confirm only when it is true', async () => {
  const sent = [];
  const api = async (method, path, body) => { sent.push([method, path, body]); return { versionId: 'ver_1', job: null }; };
  const calls = makeApi(api);
  const state = make(ready);
  await calls.apply('cnt_makefixture01', { lines: state.lines });
  await calls.apply('cnt_makefixture01', { lines: state.lines, confirm: true });
  assert.equal(sent[0][0], 'POST');
  assert.equal(sent[0][1], '/api/content/cnt_makefixture01/looks/apply');
  assert.deepEqual(sent[0][2], { revs: Object.fromEntries(state.lines.map((l) => [l.lineId, l.rev])) });
  assert.deepEqual(sent[1][2], { revs: sent[0][2].revs, confirm: true });
});

// ---- the actions: a fake screen context ----

function screen({ state = make(ready), apply = async () => ({ versionId: 'ver_1', job: { id: 'job_1', status: 'queued' } }) } = {}) {
  const box = { ui: { selected: null, busy: false, error: null, confirm: null, recapture: [], session: { changes: [], mixPickId: null } } };
  const went = [];
  const drawn = [];
  const ctx = {
    id: 'cnt_makefixture01',
    get state() { return state; },
    get ui() { return box.ui; },
    set: (patch) => { box.ui = { ...box.ui, ...patch }; },
    draw: () => drawn.push(box.ui),
    $: () => null,
    go: (hash) => went.push(hash),
    calls: { apply },
    refresher: { wrote() {} },
    poller: { resume() {}, kick() {} },
    refreshAfterChange: async () => {},
  };
  return { ctx, box, went, drawn, actions: createActions(ctx) };
}

test('a good answer goes to the Post screen of this video', async () => {
  const s = screen();
  await s.actions.next();
  assert.deepEqual(s.went, ['#/review/cnt_makefixture01']);
  assert.equal(s.box.ui.error, null);
  assert.equal(s.box.ui.confirm, null);
});

test('needs_confirm shows the warning and goes nowhere; Confirm sends it again with confirm:true and then goes to Post', async () => {
  const sent = [];
  const apply = async (id, { confirm }) => {
    sent.push(confirm === true);
    if (!confirm) throw Object.assign(new Error('Putting these looks into the video needs a new OK. Your scheduled post will stop.'), { code: 'needs_confirm', hint: 'Confirm to go on, or leave the looks as they are.' });
    return { versionId: 'ver_2', job: null };
  };
  const s = screen({ apply });
  await s.actions.next();
  assert.deepEqual(s.went, []);
  assert.equal(s.box.ui.confirm.message, 'Putting these looks into the video needs a new OK. Your scheduled post will stop.');
  assert.equal(s.box.ui.error, null, 'it is a question, not an error');
  await s.actions.apply(true);
  assert.deepEqual(sent, [false, true]);
  assert.deepEqual(s.went, ['#/review/cnt_makefixture01']);
  assert.equal(s.box.ui.confirm, null);
});

test('Cancel puts the warning away and sends nothing', async () => {
  const sent = [];
  const apply = async (id, { confirm }) => { sent.push(confirm); throw Object.assign(new Error('needs a new OK'), { code: 'needs_confirm' }); };
  const s = screen({ apply });
  await s.actions.next();
  s.actions.cancelApply();
  assert.equal(s.box.ui.confirm, null);
  assert.deepEqual(sent, [false]);
  assert.deepEqual(s.went, []);
});

test('a refusal (shots not made, stale) shows its message and Fix and stays on the screen', async () => {
  const apply = async () => { throw Object.assign(new Error('Shots 5 and 7 are not made yet.'), { code: 'shots_not_made', hint: 'Make them on this screen, or choose another look for them.' }); };
  const s = screen({ apply });
  await s.actions.next();
  assert.deepEqual(s.went, []);
  assert.deepEqual(s.box.ui.error, { where: 'next', message: 'Shots 5 and 7 are not made yet.', fix: 'Make them on this screen, or choose another look for them.' });
  assert.equal(s.box.ui.confirm, null);
});

test('Next does nothing while the button is off (a shot is not made, or the phone)', async () => {
  const sent = [];
  const s = screen({ state: make(), apply: async () => { sent.push(1); return {}; } });
  await s.actions.next();
  assert.deepEqual([sent.length, s.went.length], [0, 0]);
});

test('an apply with nothing to change (job null, the same version) still goes to the Post screen', async () => {
  const s = screen({ apply: async () => ({ versionId: 'ver_same', job: null }) });
  await s.actions.next();
  assert.deepEqual(s.went, ['#/review/cnt_makefixture01']);
  assert.equal(s.box.ui.error, null);
});

// ---- a page that is no longer on file: the shot says so, and Next: Check is off until it is made again ----

const NO_PAGE = () => Object.assign(new Error('Shot 3 has no captured page to show.'), { code: 'no_page_for_line', hint: 'Make this shot again, or choose another look for it.', details: { shots: ['l3'] } });

test('withRecapture: the named Real screen shots turn into "Remake to capture again"; the others and the state given are not touched', () => {
  const state = make(ready);
  const marked = withRecapture(state, ['l3', 'l1']);
  assert.notEqual(marked, state);
  assert.equal(state.shots.find((x) => x.lineId === 'l3').state, 'ready', 'the state given is not changed');
  const l3 = marked.shots.find((x) => x.lineId === 'l3');
  assert.equal(l3.state, 'failed');
  assert.equal(l3.previewUrl, null);
  assert.deepEqual(l3.error, { message: 'The saved page of this shot is gone.', fix: 'Remake to capture again.' });
  assert.equal(marked.shots.find((x) => x.lineId === 'l1').state, 'ready', 'only Real screen shots need a page');
  assert.equal(withRecapture(state, []), state, 'nothing named: the same state');
  const card = shotCards(marked).find((c) => c.lineId === 'l3');
  assert.equal(card.kind, 'failed');
  assert.equal(card.status.fix, 'Remake to capture again.');
  assert.deepEqual([nextState(marked).can, nextState(marked).why], [false, 'Shot 3 is not made yet.']);
});

test('the server names the shots with no page: they are marked, the error shows in the head, Next stays off and sends nothing more', async () => {
  const sent = [];
  const s = screen({ apply: async () => { sent.push(1); throw NO_PAGE(); } });
  await s.actions.next();
  assert.deepEqual(s.box.ui.recapture, ['l3']);
  assert.deepEqual(s.box.ui.error, { where: 'next', message: 'Shot 3 has no captured page to show.', fix: 'Make this shot again, or choose another look for it.' });
  await s.actions.next();
  assert.equal(sent.length, 1, 'the button is off now');
  assert.deepEqual(s.went, []);
});

test('Make it again on that shot takes the mark off, so Next: Check can be tried again', async () => {
  const remade = [];
  const s = screen({ apply: async () => { throw NO_PAGE(); } });
  s.ctx.calls.remake = async (id, lineId) => { remade.push(lineId); return {}; };
  await s.actions.next();
  await s.actions.remake('l3');
  assert.deepEqual(remade, ['l3']);
  assert.deepEqual(s.box.ui.recapture, []);
});

test('a queued remake takes only its own mark off when it runs: a mark added meanwhile stays', async () => {
  const s = screen();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  s.ctx.calls.remake = async (id, lineId) => { if (lineId === 'l3') await gate; return {}; };
  s.ctx.set({ recapture: ['l5'] });
  const first = s.actions.remake('l3'); // runs and waits
  await new Promise((resolve) => setImmediate(resolve));
  const second = s.actions.remake('l5'); // queued behind it
  s.ctx.set({ recapture: ['l5', 'l7'] }); // a refused Next: Check marks l7 meanwhile
  release();
  await Promise.all([first, second]);
  assert.deepEqual(s.box.ui.recapture, ['l7']);
});

test('a queued new look takes only its own mark off when it runs: a mark added meanwhile stays', async () => {
  const s = screen();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  s.ctx.calls.remake = async () => { await gate; return {}; };
  s.ctx.calls.setLook = async () => ({});
  s.ctx.set({ recapture: ['l5'], selected: 'l5' });
  const first = s.actions.remake('l3');
  await new Promise((resolve) => setImmediate(resolve));
  s.actions.pickLook('face'); // queued behind it (it returns nothing: wait for the queue by turns)
  s.ctx.set({ recapture: ['l5', 'l7'] });
  release();
  await first;
  for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(s.box.ui.recapture, ['l7']);
});

test('a refusal that is not about a page marks no shot; a shot id the screen does not have is ignored', async () => {
  const other = screen({ apply: async () => { throw Object.assign(new Error('The looks changed in another window. Reload.'), { code: 'conflict' }); } });
  await other.actions.next();
  assert.deepEqual(other.box.ui.recapture, []);
  const odd = screen({ apply: async () => { throw Object.assign(NO_PAGE(), { details: { shots: ['zzz', 7, 'l3'] } }); } });
  await odd.actions.next();
  assert.deepEqual(odd.box.ui.recapture, ['l3']);
});

test('a second click while the first is still going sends one call', async () => {
  let n = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const s = screen({ apply: async () => { n += 1; await gate; return { versionId: 'v', job: null }; } });
  const first = s.actions.next();
  const second = s.actions.next();
  release();
  await Promise.all([first, second]);
  assert.equal(n, 1);
});

// ---- the question of Next: the keep button has the focus, Esc closes it (the real route on a stand-in page) ----
test('Next: the question opens with the focus on Cancel; Esc closes it, the focus goes back to Next, nothing more is sent', async () => {
  globalThis.document ??= { querySelector: () => null };
  globalThis.document.addEventListener ??= () => {};
  globalThis.window ??= { addEventListener() {}, location: { hash: '' } };
  globalThis.CSS ??= { escape: (s) => String(s) };
  const { mount } = await import('../public/v5/features/make/make.route.js');
  const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
  const focused = [];
  const listeners = {};
  const slots = new Map();
  const slot = (sel) => {
    if (!slots.has(sel)) slots.set(sel, { innerHTML: '', contains: () => false, querySelector: () => null, classList: { toggle() {}, add() {}, remove() {} }, focus: () => focused.push(sel) });
    return slots.get(sel);
  };
  let shell = false;
  const view = {
    get innerHTML() { return ''; },
    set innerHTML(v) { shell = String(v).includes('make-page'); },
    removeAttribute() {}, setAttribute() {}, contains: () => false,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    querySelector: (sel) => (shell ? (sel === '.make-page' ? {} : slot(sel)) : null),
  };
  const sent = [];
  const fresh = () => {
    const d = structuredClone(FIX.make);
    d.lines = d.lines.map((l) => ({ ...l, look: 'text', evidence: null, block: null }));
    d.shots = [];
    d.availability = { ...d.availability, text: { available: true, reason: '', fix: '', waits: 'none' } };
    d.capabilities = { ...d.capabilities, text: { ...(d.capabilities?.text ?? {}), canApply: true } };
    return d;
  };
  const api = async (method, path) => {
    if (path.endsWith('/make')) return fresh();
    if (path.endsWith('/looks/estimates')) return structuredClone(FIX.estimates);
    if (path === '/api/preflight') return structuredClone(FIX.preflight);
    if (path.endsWith('/looks/apply')) { sent.push(path); throw Object.assign(new Error('needs a new OK'), { code: 'needs_confirm', status: 409 }); }
    throw Object.assign(new Error('nothing here'), { status: 404 });
  };
  const cleanup = await mount(view, { name: 'make', rest: ['cnt_makefixture01'], params: {} }, { api });
  await settle();
  const press = (act) => { const el = { dataset: { act }, getAttribute: () => null, closest: () => el }; listeners.click({ target: el }); };
  press('next');
  await settle();
  assert.equal(focused.at(-1), '[data-act="apply-cancel"]');
  let prevented = false;
  listeners.keydown({ key: 'Escape', target: { closest: () => null }, preventDefault: () => { prevented = true; } });
  await settle();
  assert.equal(prevented, true);
  assert.equal(focused.at(-1), '[data-act="next"]');
  press('apply-cancel');
  assert.equal(sent.length, 1, 'only the first ask');
  cleanup();
});

test('the looks question and the 3D question have different buttons to the press guard: a double click cannot answer the second one', () => {
  const buttons = (confirm) => [...String(bandsView(make(ready), { confirm })).matchAll(/<button ([^>]*data-act="apply-[^>]*)>([^<]*)<\/button>/g)]
    .map(([, attrs, textContent]) => ({ tagName: 'BUTTON', textContent, attributes: [...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => ({ name, value })) }));
  const looks = buttons({ message: 'This needs a new OK.' });
  const threeD = buttons({ message: 'The 3D title takes a long time.', threeD: true });
  assert.equal(looks.length, 2);
  assert.equal(looks[0].textContent, threeD[0].textContent, 'the same words on the yes button');
  for (const i of [0, 1]) assert.notEqual(signatureOf(looks[i]), signatureOf(threeD[i]));
  const press = (sig, at, detail) => ({ sig, boxed: true, at, x: 10, y: 10, detail });
  const first = judgePress(null, press(signatureOf(looks[0]), 1000, 1));
  assert.equal(judgePress(first.last, press(signatureOf(threeD[0]), 1100, 2)).swallow, true);
});
