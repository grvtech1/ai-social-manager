// UI3 D1b: one request at a time on the whole Post screen. The rule itself (post.gate.js), and the real post.route.js mounted on a
// stand-in page with a stand-in fetch: while one write is held open, the others send nothing, and the local buttons still work.
// Every "blocked" case is first shown to send when nothing is held. Synthetic data only, no network, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mayPress, anyInFlight, LOCAL_PRESSES } from '../public/v5/features/post/post.gate.js';
import { WAIT_MS } from '../public/v5/core/press-guard.js';
import { decide as D } from '../public/v5/strings/en.decide.js';
import { detailOf, ID } from './v5-post-decide-standin.mjs';

test('the rule: nothing new starts while anything is on its way; the local buttons always work', () => {
  const idle = { publish: false, caption: false, cover: false, afterPost: false, decision: false, approval: false };
  assert.equal(anyInFlight(idle), false);
  assert.equal(mayPress('post', idle), true);
  for (const name of Object.keys(idle)) {
    const flags = { ...idle, [name]: true };
    for (const press of ['post', 'captionSave', 'cover', 'after', 'decision', 'approval']) assert.equal(mayPress(press, flags), false, `${press} while ${name}`);
    for (const press of LOCAL_PRESSES) assert.equal(mayPress(press, flags), true, `${press} while ${name}`);
  }
  assert.deepEqual([...LOCAL_PRESSES].sort(), ['afterKeep', 'captionCancel', 'coverKeep']);
});

const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

/** A place on the page: its markup, text and listeners. Any selector finds one, except the panel's inner places while they are not drawn. */
function place(extra = {}) {
  let markup = '';
  let listeners = [];
  return {
    textContent: '', className: '', hidden: false, disabled: false, value: '', dataset: {}, firstElementChild: {},
    get innerHTML() { return markup; },
    set innerHTML(v) { markup = String(v); },
    addEventListener: (type, fn, { signal } = {}) => {
      listeners = [...listeners, { type, fn }];
      signal?.addEventListener('abort', () => { listeners = listeners.filter((l) => l.fn !== fn); });
    },
    emit: (type, ev) => { for (const l of listeners.filter((x) => x.type === type)) l.fn(ev); },
    contains: () => false, focus: () => {}, removeAttribute: () => {}, scrollIntoView: () => {}, querySelector: () => null, ...extra,
  };
}

function page() {
  const places = new Map();
  const focused = [];
  const at = (sel) => { if (!places.has(sel)) places.set(sel, place({ focus: () => focused.push(sel) })); return places.get(sel); };
  const view = place();
  view.contains = () => true;
  view.querySelector = (sel) => ((sel === '#p-approve' || sel === '#p-decide-acts') && !(at('#p-again').innerHTML + at('#p-decide').innerHTML).includes(`id="${sel.slice(1)}"`) ? null : at(sel));
  return { view, at, focused };
}

const button = (dataset, more = {}) => ({ dataset, id: '', classList: { contains: () => false }, closest() { return this; }, ...more });
const attribute = (name) => ({ dataset: {}, id: '', classList: { contains: () => false }, hasAttribute: (a) => a === name, getAttribute: () => '', closest(sel) { return sel === 'button' || sel.startsWith(`[${name}`) ? this : null; } });

const PKG = { platforms: { instagram: { caption: 'Saved caption', hashtags: ['#one'], isAiGenerated: false }, youtube: { title: 'Title', description: 'Description' } } };
const OK = { id: 'a1', version_id: 'v2', render_id: 'r1', decision: 'approved', revoked_at: null };
const post = (over) => ({ id: 'p1', platform: 'youtube', state: 'failed', approval_id: 'a1', version_id: 'v2', scheduled_at: '2026-01-01T00:00:00Z', ...over });

/** The video as the server has it: approved with a failed YouTube post and an Instagram post that waits for his look, or in review. */
function videoOf(kind) {
  // 'review' = a video whose OK ended: the one case in which Post draws the Approve box.
  const base = kind === 'review' ? detailOf({ approvals: [{ ...OK, id: 'a0', version_id: 'v1', revoked_at: '2026-01-01T00:00:00Z', revoked_reason: 'superseded by v3' }] }) : detailOf({ state: 'approved', approvals: [OK], posts: [post({}), post({ id: 'p2', platform: 'instagram', state: 'needs_reconciliation', needsManualCheck: true })] });
  return { ...base, item: { ...base.item, targetPlatforms: ['youtube', 'instagram', 'facebook'] }, version: { ...base.version, package: PKG } };
}

let mountNo = 0;
/** Mounts the real route. hold(path) = the next write ending in path stays open until release(). */
async function open(t, kind, change = (d) => d, { firstReadFails = false } = {}) {
  let broken = firstReadFails;
  const { view, at, focused } = page();
  const writes = [];
  const bodies = [];
  const held = [];
  let holding = '';
  let failing = '';
  let delayRead = false;
  let lose = false;
  const detail = change(videoOf(kind));
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
  globalThis.document = { activeElement: null, querySelector: () => ({ content: 't', getAttribute: () => 't' }), addEventListener() {}, createElement: () => place() };
  globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { hash: '' } };
  globalThis.fetch = async (path, opts = {}) => {
    const method = opts.method ?? 'GET';
    if (delayRead && method === 'GET' && path === `/api/content/${ID}`) {
      delayRead = false;
      await new Promise(resolve => held.push(resolve));
    }
    if (method !== 'GET') {
      writes.push(`${method} ${path}`);
      bodies.push(JSON.parse(opts.body ?? 'null'));
      if (lose) throw new TypeError('Failed to fetch');
      if (holding && path.endsWith(holding)) { holding = ''; await new Promise((resolve) => held.push(resolve)); }
    }
    const data = method !== 'GET' ? {}
      : path === `/api/content/${ID}` ? detail
        : path === '/api/settings' ? { settings: { publishing: { timezone: 'Asia/Kolkata', platforms: ['youtube', 'instagram', 'facebook'] } } }
          : path === '/api/accounts' ? { youtube: { status: 'connected' }, instagram: { status: 'connected' }, facebook: { status: 'connected' } }
            : path.includes('ai-picks') ? { picks: [], canWrite: true }
              : path.includes('/covers') ? { renderId: 'r1', chosen: null, runs: [{ run: 'run1', candidates: [{ id: 'c1', url: '/files/covers/c1.jpg' }] }] }
                : [];
    if ((method !== 'GET' && failing && path.endsWith(failing)) || (broken && path === `/api/content/${ID}`)) {
      broken = false;
      const no = JSON.stringify({ ok: false, error: { code: 'failed', message: 'no' } });
      return { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => JSON.parse(no), text: async () => no };
    }
    const json = JSON.stringify({ ok: true, data });
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => JSON.parse(json), text: async () => json };
  };
  const { mount } = await import('../public/v5/features/post/post.route.js');
  mountNo += 1;
  const stop = await mount(view, { rest: [ID] });
  await settle();
  const release = async () => { for (const go of held.splice(0)) go(); await settle(); };
  t.after(async () => { await release(); stop(); Object.assign(globalThis, saved); });
  const click = async (target) => { view.emit('click', { target }); await settle(); };
  const inSlot = async (type, target) => { at('#p-approve').emit(type, { target }); await settle(); };
  const type = async (id, value) => { view.emit('input', { target: { id, value } }); await settle(); };
  const acts = () => at('#p-decide-acts').innerHTML;
  const key = async (name) => {
    const ev = { key: name, target: { closest: () => null }, prevented: false, preventDefault() { ev.prevented = true; } };
    view.emit('keydown', ev);
    await settle();
    return ev;
  };
  return {
    view, at, writes, bodies, click, inSlot, type, acts, release, focused, key,
    hold: (path) => { holding = path; },
    holdRead: () => { delayRead = true; },
    loseReply: () => { lose = true; },
    export: () => click(button({ after: 'export' })),
    schedule: async () => {
      await click(button({ when: 'pick' }));
      await type('pick-date', new Date(Date.now() + 86400000).toISOString().slice(0, 10));
      await type('pick-time', '17:00');
      await click(button({}, { id: 'post-go' }));
    },
    fail: (path) => { failing = path; },
    post: async () => { await click(button({ when: 'now' })); await click(button({}, { id: 'post-go' })); },
    captionSave: async () => { await type('cap-text', 'Words typed now'); await click(button({ cap: 'save' })); if (kind !== 'review') await click(button({ cap: 'confirm' })); },
    cover: async () => { await click(button({ run: 'run1', id: 'c1' }, { classList: { contains: (c) => c === 'cv' } })); if (kind !== 'review') await click(button({ cv: 'confirm' })); },
    tryAgain: () => click(button({ after: 'tryAgain', key: 'youtube' })),
    cancelVideo: async () => { await click(button({ pd: 'cancel' })); await click(button({ pd: 'go' })); },
    tick: () => inSlot('change', { type: 'checkbox', checked: true, dataset: { box: 'creator.visuals' }, hasAttribute: (a) => a === 'data-box', closest: () => null }),
    approve: async () => { await inSlot('click', attribute('data-go')); await inSlot('click', attribute('data-yes')); },
  };
}

const WRITES = Object.freeze({ post: '/publish', captionSave: '/package', cover: '/cover', tryAgain: '/retry', cancelVideo: '/cancel' });

test('nothing held: each of the buttons sends its request (the control for the cases below)', async (t) => {
  for (const [action, path] of Object.entries(WRITES)) {
    const p = await open(t, 'approved');
    await p[action]();
    assert.ok(p.writes.some((w) => w.endsWith(path)), `${action}: ${p.writes.join(', ')}`);
  }
});

test('while Cancel video is on its way: no post, no caption save, no cover change, no after-Post action', async (t) => {
  const p = await open(t, 'approved');
  p.hold('/cancel');
  await p.cancelVideo();
  for (const action of ['post', 'captionSave', 'cover', 'tryAgain']) await p[action]();
  assert.deepEqual(p.writes, [`POST /api/content/${ID}/cancel`]);
});

test('while another write is on its way, a cover press does not even open its question', async (t) => {
  const press = (p) => p.click(button({ run: 'run1', id: 'c1' }, { classList: { contains: (c) => c === 'cv' } }));
  const free = await open(t, 'approved');
  await press(free);
  assert.match(free.at('#p-cover').innerHTML, /data-cv="confirm"/);
  const p = await open(t, 'approved');
  p.hold('/cancel');
  await p.cancelVideo();
  await press(p);
  assert.doesNotMatch(p.at('#p-cover').innerHTML, /data-cv="confirm"/);
});

test('the local buttons still work then: caption Cancel puts the saved words back, the after-Post keep button closes its question', async (t) => {
  const p = await open(t, 'approved');
  await p.click(button({ after: 'postedMyself', key: 'instagram' }));
  assert.match(p.at('#p-states').innerHTML, /pa-step/);
  await p.type('cap-text', 'Words typed now');
  await p.click(button({ tab: 'instagram' })); // drawn again, so the page shows the typed words
  assert.match(p.at('#p-cap').innerHTML, />Words typed now<\/textarea>/);
  p.hold('/cancel');
  await p.cancelVideo();
  await p.click(button({ after: 'no' }));
  assert.doesNotMatch(p.at('#p-states').innerHTML, /pa-step/);
  await p.click(button({ cap: 'cancel' }));
  assert.match(p.at('#p-cap').innerHTML, />Saved caption<\/textarea>/);
});

test('while a post action is on its way, Cancel video does not start and says why', async (t) => {
  for (const [action, path] of Object.entries(WRITES).filter(([name]) => name !== 'cancelVideo')) {
    const p = await open(t, 'approved');
    p.hold(path);
    await p[action]();
    assert.equal(p.writes.length, 1, action);
    await p.cancelVideo();
    assert.equal(p.writes.length, 1, `Cancel video while ${action}`);
    assert.ok(p.acts().includes(D.busyElsewhere), action);
  }
});

test('while Approve is on its way: no caption save, no cover change, no Cancel video', async (t) => {
  const p = await open(t, 'review');
  await p.tick();
  p.hold('/approve');
  await p.approve();
  for (const action of ['captionSave', 'cover', 'cancelVideo']) await p[action]();
  assert.deepEqual(p.writes, [`POST /api/content/${ID}/approve`]);
});

test('while a caption save or a cover change is on its way, Approve does not start and says why', async (t) => {
  for (const [action, path] of [['captionSave', '/package'], ['cover', '/cover']]) {
    const p = await open(t, 'review');
    await p.tick();
    p.hold(path);
    await p[action]();
    await p.approve();
    assert.equal(p.writes.filter((w) => w.endsWith('/approve')).length, 0, action);
  }
});

test('the sentence "wait for the other change" goes when that change ends, done or failed', async (t) => {
  for (const failed of [false, true]) {
    for (const [action, path] of Object.entries(WRITES).filter(([name]) => name !== 'cancelVideo')) {
      const p = await open(t, 'approved');
      p.hold(path);
      if (failed) p.fail(path);
      await p[action]();
      await p.cancelVideo();
      assert.ok(p.acts().includes(D.busyElsewhere), action);
      await p.release();
      assert.ok(!p.acts().includes(D.busyElsewhere), `${action}, failed: ${failed}`);
    }
  }
});

test('the same sentence in the Approve box goes when a cover change ends', async (t) => {
  const p = await open(t, 'review');
  await p.tick();
  p.hold('/cover');
  await p.cover();
  await p.approve();
  assert.ok(p.at('#p-approve').innerHTML.includes(D.busyElsewhere));
  await p.release();
  assert.ok(!p.at('#p-approve').innerHTML.includes(D.busyElsewhere));
});

// The focus goes to the question itself, never to a button: Enter does nothing there, so a second Enter can neither save nor drop his typing.
// Each is named by its own mark: the restored-draft note above the caption box is a ".confirm" too, and the first one would win.
const CAPTION_ASK = '#p-cap [data-hold="cap"]';
const COVER_ASK = '#p-cover [data-hold="cv"]';

test('the caption question on an approved video: the question itself has the focus, a second Enter does nothing, Esc keeps his typing', async (t) => {
  const p = await open(t, 'approved');
  await p.type('cap-text', 'Words typed now');
  await p.click(button({ cap: 'save' }));
  assert.match(p.at('#p-cap').innerHTML, /<div class="confirm" role="alert" tabindex="-1" data-hold="cap">/);
  assert.equal(p.focused.at(-1), CAPTION_ASK);
  assert.equal((await p.key('Enter')).prevented, false);
  assert.match(p.at('#p-cap').innerHTML, /data-cap="confirm"/, 'still asking');
  assert.equal((await p.key('Escape')).prevented, true);
  assert.doesNotMatch(p.at('#p-cap').innerHTML, /data-cap="confirm"/);
  assert.match(p.at('#p-cap').innerHTML, />Words typed now<\/textarea>/);
  assert.equal(p.focused.at(-1), '[data-cap="save"]');
  assert.equal((await p.key('Escape')).prevented, false, 'no question open: the key is not taken');
  await p.click(button({ cap: 'save' }));
  await p.click(button({ cap: 'cancel' }));
  assert.equal(p.focused.at(-1), '[data-tab="instagram"]', 'the old caption is back: the focus stays on the panel');
  assert.deepEqual(p.writes, []);
});

test('the cover question: the question itself has the focus (his picked cover is not dropped by a second Enter); Esc or the keep button closes it and goes back to the cover pressed', async (t) => {
  const p = await open(t, 'approved');
  const cover = button({ run: 'run1', id: 'c1' }, { classList: { contains: (c) => c === 'cv' } });
  for (const close of [() => p.key('Escape'), () => p.click(button({ cv: 'cancel' }))]) {
    await p.click(cover);
    assert.match(p.at('#p-cover').innerHTML, /<div class="confirm" role="alert" tabindex="-1" data-hold="cv">/);
    assert.equal(p.focused.at(-1), COVER_ASK);
    await close();
    assert.doesNotMatch(p.at('#p-cover').innerHTML, /data-cv="confirm"/);
    assert.equal(p.focused.at(-1), '.cv[data-run="run1"][data-id="c1"]');
  }
  assert.deepEqual(p.writes, []);
});

for (const [act, suffix] of Object.entries({ post: '/publish', schedule: '/publish', tryAgain: '/retry', export: '/export' })) {
  test(`${act} sends once even when the page has already redrawn before the second tap`, async (t) => {
    const p = await open(t, 'approved');
    t.mock.method(performance, 'now', () => 5000); // both taps at one moment: a busy laptop must not turn this into two separate presses
    await p[act]();
    await p[act]();
    assert.equal(p.writes.length, 1, p.writes.join(', '));
    assert.ok(p.writes[0].endsWith(suffix));
  });
  test(`${act} stays disabled during the request and the read after it`, async (t) => {
    const p = await open(t, 'approved');
    p.holdRead();
    await p[act]();
    const main = suffix === '/publish';
    const page = () => p.at(main ? '#p-go' : '#p-states').innerHTML;
    assert.match(page(), main ? /id="post-go"[^>]*disabled/ : new RegExp('data-after="' + act + '"[^>]*disabled'));
    await p[act]();
    assert.equal(p.writes.length, 1);
    await p.release();
  });
}

test('lost publish reply never says it failed or lets another press resend', async (t) => {
  const p = await open(t, 'approved');
  p.loseReply();
  await p.post();
  assert.match(p.at('#post-done').textContent, /may have|couldn.t confirm/i);
  await p.post();
  assert.equal(p.writes.length, 1);
  assert.match(p.at('#p-go').innerHTML, /id="post-go"[^>]*disabled/);
});

test('the Facebook copy has its own synchronous guard', async t => {
  const p = await open(t, 'approved');
  p.hold('/fb-version');
  await p.click(button({ fbfix: 'make' }));
  await p.click(button({ fbfix: 'make' }));
  assert.deepEqual(p.writes, [`POST /api/content/${ID}/fb-version`]);
});

test('a double press after the shown slot passed sends nothing; a later press sends the new slot', async t => {
  let tap = 1000;
  t.mock.method(performance, 'now', () => tap);
  const p = await open(t, 'approved');
  const later = Date.now() + 3 * 86400000; // the page stayed open: the slot it shows has passed
  t.mock.method(Date, 'now', () => later);
  const go = button({}, { id: 'post-go' });
  await p.click(go);
  tap += 190;
  await p.click(go);
  assert.deepEqual(p.writes, [], 'the second tap must not send a time he has not seen');
  tap += 1000;
  await p.click(go);
  assert.deepEqual(p.writes, [`POST /api/content/${ID}/publish`]);
});

test('after a lost reply the Facebook button stops saying it is being made', async t => {
  // a 120 s video: too long for a Facebook Reel, so the Facebook row offers the 90 s copy
  const p = await open(t, 'approved', (d) => ({ ...d, render: { id: 'r1', duration_s: 120 } }));
  p.loseReply();
  await p.click(button({ fbfix: 'make' }));
  assert.match(p.at('#p-plats-say').textContent, /may have/i);
  const made = /data-fbfix="make"[^>]*>/.exec(p.at('#p-plats').innerHTML);
  assert.ok(made, 'the Facebook button is drawn');
  assert.doesNotMatch(made[0], /disabled/, 'it can be pressed again: the laptop keeps one job for two presses');
});

test('the chosen cover is disabled while saving', async t => {
  const p = await open(t, 'review');
  p.hold('/cover');
  await p.cover();
  assert.match(p.at('#p-cover').innerHTML, /data-id="c1"[^>]*disabled/);
  await p.cover();
  assert.equal(p.writes.length, 1);
});

// ---- UI3 step 5b (F14, D7): the folded decisions, and a video that could not be read ----
const openRows = (p) => ['where', 'when', 'cover', 'caption'].filter((key) => p.at(`#pb-${key}`).hidden === false);

test('the decisions come folded; Change opens one at a time and sends nothing; what he works in stays open', async t => {
  const p = await open(t, 'approved');
  assert.deepEqual(openRows(p), []);
  assert.match(p.at('#p-go').innerHTML, /id="post-line">Goes to [^<]+\.</);
  await p.click(button({ plan: 'when' }));
  assert.deepEqual(openRows(p), ['when']);
  assert.equal(p.focused.at(-1), '[data-plan="when"]');
  await p.click(button({ when: 'pick' }));
  await p.type('pick-date', new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  await p.type('pick-time', '17:00');
  assert.deepEqual(openRows(p), ['when'], 'a complete time does not fold the fields under his hands');
  await p.click(button({ plan: 'cover' }));
  assert.deepEqual(openRows(p), ['cover']);
  await p.click(button({ plan: 'cover' }));
  assert.deepEqual(openRows(p), []);
  assert.deepEqual(p.writes, []);
});

test('unsaved words keep the caption open, and it stays open after Save so he reads what came of it', async t => {
  const p = await open(t, 'review');
  await p.type('cap-text', 'Words typed now');
  await p.click(button({ plan: 'where' }));
  assert.deepEqual(openRows(p), ['where', 'caption']);
  assert.doesNotMatch(p.at('#ph-caption').innerHTML, /data-plan/);
  p.fail('/package');
  await p.click(button({ cap: 'save' }));
  assert.deepEqual(openRows(p), ['caption']);
  assert.match(p.at('#p-cap').innerHTML, /Could not save the caption/);
});

test('the question before a cover change opens its row', async t => {
  const p = await open(t, 'approved');
  await p.click(button({ run: 'run1', id: 'c1' }, { classList: { contains: (c) => c === 'cv' } }));
  assert.deepEqual(openRows(p), ['cover']);
  assert.match(p.at('#p-cover').innerHTML, /needs a new OK/);
  assert.deepEqual(p.writes, []);
});

test('Make the Facebook version: its row stays open, so he reads what came of it', async t => {
  const p = await open(t, 'approved', (d) => ({ ...d, render: { id: 'r1', duration_s: 120 } }));
  assert.match(p.at('#ph-where').innerHTML, /Facebook needs one more step/);
  await p.click(button({ fbfix: 'make' }));
  await p.click(button({ tab: 'youtube' })); // the next redraw does not fold it away
  assert.deepEqual(openRows(p), ['where']);
  assert.match(p.at('#p-plats-say').textContent, /is being made/);
});

test('the answer about the Facebook version opens Where again, whatever he opened meanwhile', async t => {
  for (const fails of [false, true]) {
    const p = await open(t, 'approved', (d) => ({ ...d, render: { id: 'r1', duration_s: 120 } }));
    if (fails) p.fail('/fb-version');
    p.hold('/fb-version');
    await p.click(button({ fbfix: 'make' }));
    await p.click(button({ plan: 'when' }));
    assert.deepEqual(openRows(p), ['when']);
    await p.release();
    assert.deepEqual(openRows(p), ['where']);
    assert.match(p.at('#p-plats-say').textContent, fails ? /Could not|no/ : /is being made/);
  }
});

test('the answer to his OK for the Facebook cut opens Where again too', async t => {
  const cut = (d) => ({ ...d, render: { id: 'r1', duration_s: 120, timings: { fbVersion: { madeAt: 'then' } } }, urls: { ...d.urls, fb: '/files/a/facebook.mp4', fbNeedsReview: true } });
  const p = await open(t, 'approved', cut);
  p.hold('/fb-version/ok');
  await p.click(button({ fbok: 'open' }));
  await p.click(button({ fbok: 'go' }));
  assert.deepEqual(p.writes, [`POST /api/content/${ID}/fb-version/ok`]);
  await p.click(button({ plan: 'when' }));
  await p.release();
  assert.deepEqual(openRows(p), ['where']);
  assert.notEqual(p.at('#p-fb-say').textContent, '');
});

/** The clock of the page and the model, set by the test. */
function clock(t, iso) {
  const real = Date.now;
  let at = Date.parse(iso);
  Date.now = () => at;
  t.after(() => { Date.now = real; });
  return (next) => { at = Date.parse(next); };
}
const go = (p) => p.click(button({}, { id: 'post-go' }));

test('over midnight "tomorrow" became "today": the first press sends nothing, says so and shows the new sentence; the next one sends it', async t => {
  const to = clock(t, '2026-12-07T18:20:00Z'); // 23:50 in India
  const p = await open(t, 'approved');
  await p.click(button({ when: 'pick' }));
  await p.type('pick-date', '2026-12-08');
  await p.type('pick-time', '18:30');
  assert.match(p.at('#p-go').innerHTML, /tomorrow, 6:30 pm/);
  to('2026-12-07T18:40:00Z'); // 00:10
  await go(p);
  assert.deepEqual(p.writes, []);
  assert.match(p.at('#p-go').innerHTML, /today, 6:30 pm/);
  assert.match(p.at('#post-done').textContent, /^The sentence above the button changed while the page was open\. Read it again, then press the button\.$/);
  assert.equal(p.focused.at(-1), '#post-go');
  await new Promise((resolve) => { setTimeout(resolve, WAIT_MS + 20); }); // a second tap of the same press sends nothing either
  await go(p);
  assert.deepEqual(p.writes, [`POST /api/content/${ID}/publish`]);
  assert.equal(p.bodies[0].date, '2026-12-08');
});

test('a platform he turned off stays off after the video is read again, and is not in the request', async t => {
  const p = await open(t, 'approved', (d) => ({ ...d, posts: [] }));
  const on = () => p.at('#p-go').innerHTML.match(/Goes to [^<]+/)?.[0] ?? '';
  assert.match(on(), /YouTube/);
  await p.click(button({ pf: 'youtube' }));
  assert.doesNotMatch(on(), /YouTube/);
  await p.cover();
  await p.captionSave();
  assert.ok(p.writes.some((w) => w.endsWith('/package')), 'the video was read again');
  assert.doesNotMatch(on(), /YouTube/);
  await p.post();
  assert.deepEqual(p.bodies.at(-1).platforms.includes('youtube'), false);
  await p.click(button({ pf: 'youtube' }));
  assert.match(on(), /YouTube/, 'and he can turn it on again');
});

test('a video that could not be read: Try again reads it again', async t => {
  const p = await open(t, 'approved', (d) => d, { firstReadFails: true });
  assert.match(p.view.innerHTML, /Could not open this video[\s\S]*data-reload/);
  assert.equal(p.at('#p-go').innerHTML, '');
  await p.click(button({ reload: '' }));
  assert.match(p.view.innerHTML, /id="p-where"/);
  assert.match(p.at('#p-go').innerHTML, /id="post-go"/);
});
