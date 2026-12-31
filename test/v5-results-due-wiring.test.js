// Results (ui=3): the presses of the "numbers due" slip, "where viewers left" and the weekly report, against a made-up app.
// No DOM and no network: each part gets a stand-in place to draw into, the app's request function and timers that the test runs itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDue } from '../public/v5/features/results/due.page.js';
import { createWhere } from '../public/v5/features/results/where.page.js';
import { createReport } from '../public/v5/features/results/report.page.js';
import { allView } from '../public/v5/features/results/all.view.js';
import { NUMBER_FIELDS } from '../src/analytics/manual-numbers.js';

const tick = () => new Promise(r => setImmediate(r));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };
const text = s => String(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const due = (postId, ageHours, extra = {}) => ({
  postId, title: `Video ${postId}`, platform: 'youtube', url: 'https://youtu.be/abc123DEF45', label: '72h', ageHours,
  missing: ['views', 'averageViewPercentage'], fields: NUMBER_FIELDS.youtube, ...extra,
});
const connected = { youtube: { status: 'connected' }, instagram: { status: 'disconnected' }, facebook: { status: 'disconnected' } };
const lost = () => Object.assign(new Error('The app did not answer in time.'), { code: 'timeout' });

/** The app: `rows` are the check-ins that wait; a test changes them and the answers. */
function fakeApp({ rows = [due('a', 90), due('b', 80)], accounts = connected, answers = {} } = {}) {
  const state = { rows, calls: [] };
  const api = async (method, path, body) => {
    state.calls.push([method, path, body]);
    const own = answers[`${method} ${path}`];
    if (own) return own(body, state);
    if (path === '/api/analytics/due') return state.rows;
    if (path === '/api/settings') return { settings: { analytics: { snapshotAgesHours: [24, 72, 168] } } };
    if (path === '/api/accounts') return accounts;
    throw Object.assign(new Error(`no answer for ${method} ${path}`), { status: 404 });
  };
  const writes = () => state.calls.filter(c => c[0] !== 'GET');
  return { state, api, writes };
}

function fakeSlot() {
  const listeners = {};
  const said = { textContent: '', focus() {} };
  const body = { innerHTML: '', querySelector: () => null };
  return {
    said, body, listeners,
    querySelector: sel => (sel === '[data-said]' ? said : sel === '[data-body]' ? body : null),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    click(selector, dataset = {}) { listeners.click({ target: { closest: s => (s === selector ? { dataset } : null) } }); },
    type(name, value) { listeners.input({ target: { name, value } }); },
    submit() { listeners.submit({ preventDefault() {} }); },
  };
}

const manualTimers = () => {
  const list = [];
  return { setTimeout: fn => list.push(fn), clearTimeout: () => {}, async run() { for (const fn of list.splice(0)) await fn(); await settle(); } };
};

async function slip(app, extra = {}) {
  const slot = fakeSlot();
  const saved = [];
  const timers = manualTimers();
  createDue({ slot, api: app.api, live: () => true, onSaved: () => saved.push(1), timers, ...extra });
  await settle();
  slot.click('[data-due-open]'); // the form is one line until he asks for it (polish round, 27 Dec)
  return { slot, saved, timers };
}

test('nothing due: the slip is not there at all', async () => {
  const { slot } = await slip(fakeApp({ rows: [] }));
  assert.equal(String(slot.body.innerHTML), '');
  assert.equal(slot.said.textContent, '');
});

test('the slip names how many wait, opens the one that waited longest and offers to ask only a connected platform', async () => {
  const rows = [due('b', 80), due('a', 90), due('c', 75, { platform: 'instagram', fields: NUMBER_FIELDS.instagram, missing: ['views'] })];
  const { slot } = await slip(fakeApp({ rows }));
  const shown = String(slot.body.innerHTML);
  assert.match(text(shown), /3 posts wait for their numbers/);
  assert.ok(shown.indexOf('Video a') < shown.indexOf('Video b'));
  assert.match(shown, /data-due-ask/);
  assert.match(shown, /inputmode="numeric"/);
  slot.click('[data-due-pick]', { duePick: 'c' });
  assert.doesNotMatch(String(slot.body.innerHTML), /data-due-ask/, 'Instagram is not connected: typing is the only way');
  assert.match(text(slot.body.innerHTML), /Type what Instagram Insights shows/);
});

test('a wrong box is refused with words and nothing is sent', async () => {
  const app = fakeApp();
  const { slot } = await slip(app);
  slot.type('views', '1.2K');
  slot.type('likes', '7');
  slot.submit();
  await settle();
  assert.deepEqual(app.writes(), []);
  assert.match(text(slot.body.innerHTML), /Views: type the full number/);
  assert.match(String(slot.body.innerHTML), /value="1\.2K"/, 'what he typed stays');
});

test('a double press sends once; the answer says what changed and the slip moves to the next post', async () => {
  let done;
  const app = fakeApp({ answers: { 'POST /api/posts/a/numbers': (body, state) => new Promise(resolve => { done = () => { state.rows = [state.rows[1]]; resolve({ saved: 2 }); }; }) } });
  const { slot, saved } = await slip(app);
  slot.type('views', '1,20,000');
  slot.type('averageViewPercentage', '64');
  slot.submit();
  slot.submit();
  assert.match(String(slot.body.innerHTML), /aria-busy="true"/);
  done();
  await settle();
  assert.deepEqual(app.writes(), [['POST', '/api/posts/a/numbers', { label: '72h', values: { views: 120000, averageViewPercentage: 64 } }]]);
  assert.equal(slot.said.textContent, 'Saved 2 numbers for “Video a” on YouTube.');
  assert.match(text(slot.body.innerHTML), /1 post waits for its numbers .*Video b/);
  assert.equal(saved.length, 1);
});

test('numbers that do not complete the check keep the post on the slip and name what it still waits for', async () => {
  const app = fakeApp({ answers: { 'POST /api/posts/a/numbers': (body, state) => { state.rows = [{ ...state.rows[0], missing: ['averageViewPercentage'] }, state.rows[1]]; return { saved: 1 }; } } });
  const { slot } = await slip(app);
  slot.type('views', '900');
  slot.submit();
  await settle();
  assert.equal(slot.said.textContent, 'Saved 1 number for “Video a” on YouTube. It still waits for: Average % viewed.');
  assert.match(text(slot.body.innerHTML), /Video a/);
});

test('a lost answer: the list is read again and says whether it was saved', async () => {
  for (const [arrived, words] of [[true, 'The answer got lost, but the numbers for “Video a” are saved.'], [false, 'The answer got lost, so it is not sure the numbers were saved. Press Save numbers again.']]) {
    const app = fakeApp({ answers: { 'POST /api/posts/a/numbers': (body, state) => { if (arrived) state.rows = [state.rows[1]]; throw lost(); } } });
    const { slot } = await slip(app);
    slot.type('views', '900');
    slot.submit();
    await settle();
    assert.equal(slot.said.textContent, words);
    assert.equal(/value="900"/.test(String(slot.body.innerHTML)), !arrived, 'typed numbers stay only while the post still waits');
  }
});

test('a stale list: a refusal says the server’s reason; a post that no longer waits leaves the slip', async () => {
  const refuse = message => () => { throw Object.assign(new Error(message), { status: 400 }); };
  const app = fakeApp({ answers: { 'POST /api/posts/a/numbers': refuse('This post is not published yet') } });
  const { slot } = await slip(app);
  slot.type('views', '900');
  slot.submit();
  await settle();
  assert.equal(slot.said.textContent, 'This post is not published yet. Nothing was saved.');
  app.state.rows = [app.state.rows[1]]; // deleted on the platform meanwhile
  slot.type('views', '900');
  slot.submit();
  await settle();
  assert.equal(slot.said.textContent, 'That post no longer waits for numbers. The list was read again.');
});

test('ask the platform: one press, the job is watched, the answer says what came and what still waits', async () => {
  const job = result => () => ({ job: { id: 'job_1', status: 'succeeded', result } });
  const cases = [
    [{ metrics: 6 }, state => { state.rows = [state.rows[1]]; }, 'YouTube sent 6 numbers for “Video a”.'],
    [{ metrics: 3 }, () => {}, 'YouTube sent 3 numbers for “Video a”. It still waits for: Views, Average % viewed.'],
    [{ unavailable: true }, () => {}, 'YouTube has no numbers for “Video a” yet. Type them here.'],
  ];
  for (const [result, change, words] of cases) {
    const app = fakeApp({ answers: {
      'POST /api/posts/a/collect': (_, state) => { change(state); return { id: 'job_1' }; },
      'GET /api/jobs/job_1': job(result),
    } });
    const { slot, timers } = await slip(app);
    slot.click('[data-due-ask]');
    slot.click('[data-due-ask]');
    await settle();
    assert.equal(app.writes().length, 1, 'asked once');
    await timers.run();
    assert.equal(slot.said.textContent, words);
  }
});

test('ask the platform: a job that fails says why; a lost answer says to press again', async () => {
  const app = fakeApp({ answers: {
    'POST /api/posts/a/collect': () => ({ id: 'job_1' }),
    'GET /api/jobs/job_1': () => ({ job: { status: 'failed', last_error: 'The sign-in ran out\nat line 3' } }),
  } });
  const first = await slip(app);
  first.slot.click('[data-due-ask]');
  await settle();
  await first.timers.run();
  assert.equal(first.slot.said.textContent, 'Could not ask YouTube: The sign-in ran out. Type the numbers here.');
  const second = await slip(fakeApp({ answers: { 'POST /api/posts/a/collect': () => { throw lost(); } } }));
  second.slot.click('[data-due-ask]');
  await settle();
  assert.equal(second.slot.said.textContent, 'The answer got lost. Press the Ask button again.');
});

test('the list cannot be read: one sentence and Try again', async () => {
  let fails = true;
  const app = fakeApp({ answers: { 'GET /api/analytics/due': (_, state) => { if (fails) throw lost(); return state.rows; } } });
  const { slot } = await slip(app);
  assert.match(text(slot.body.innerHTML), /Could not check which posts wait for numbers\. Try again/);
  fails = false;
  slot.click('[data-due-retry]');
  await settle();
  assert.match(text(slot.body.innerHTML), /2 posts wait/);
});

// ---- where viewers left ----

const curve = Array.from({ length: 11 }, (_, i) => ({ ratio: i / 10, audienceWatchRatio: 1 - i * 0.05 }));

function wherePage(answers, { accounts = connected } = {}) {
  const slot = { dataset: { whereSlot: 'v1' }, innerHTML: '', querySelector: () => null };
  const opener = { dataset: { where: 'v1' }, attrs: {}, focused: 0, setAttribute(k, v) { this.attrs[k] = v; }, focus() { this.focused += 1; } };
  const view = { querySelectorAll: sel => (sel === '[data-where-slot]' ? [slot] : sel === '[data-where]' ? [opener] : []) };
  const app = fakeApp({ accounts, answers });
  const timers = manualTimers();
  const posts = [{ id: 'p1', contentId: 'v1', title: 'Clip', platform: 'youtube', publishedAt: '2026-12-01T00:00:00Z' }];
  const where = createWhere({ view, posts: () => posts, api: app.api, live: () => true, timers });
  const press = (selector, el = opener) => where.click({ closest: s => (s === selector ? el : null) });
  return { app, slot, opener, press, timers, where };
}
const retention = data => ({ 'GET /api/analytics/posts/p1/retention': () => data });
const observations = data => ({ 'GET /api/analytics/observations/p1': () => data });

test('where viewers left: the line, the moments in words and the sources, only from real readings', async () => {
  const report = { duration: 20, views: 900, hook: { at: 3, kept: 0.9 }, drops: [{ from: 8, lost: 0.2, near: [{ kind: 'point', label: 'point 2 starts' }], guess: '' }], notes: ['One video says little.'] };
  const page = wherePage({ ...retention({ points: curve, report }), ...observations({ raw: [{ metric: 'traffic_SEARCH', value: 30 }, { metric: 'traffic_SHORTS_FEED', value: 70 }], unavailable: [] }) });
  assert.equal(page.press('[data-where]'), true);
  await settle();
  const shown = String(page.slot.innerHTML);
  assert.match(shown, /<polyline/);
  assert.match(text(shown), /Of every 100 viewers, 100 were watching at the start and 50 at the end\./);
  assert.match(text(shown), /At 0:08, 20 of 100 left\. What happened then: point 2 starts\./);
  assert.match(text(shown), /Shorts feed 70 of 100 views \(70\).*YouTube search 30 of 100/);
  assert.match(text(shown), /One video says little\./);
  assert.doesNotMatch(shown, /style=/);
  assert.equal(page.opener.attrs['aria-expanded'], 'true');
  page.press('[data-where-close]');
  assert.equal(String(page.slot.innerHTML), '');
  assert.equal(page.opener.focused, 1);
});

test('no line: one sentence with the reason and the way to get it', async () => {
  const none = { ...retention({ report: null }), ...observations({ raw: [], unavailable: [] }) };
  const off = wherePage(none, { accounts: { youtube: { status: 'disconnected' } } });
  off.press('[data-where]');
  await settle();
  assert.match(text(off.slot.innerHTML), /No line yet, because your YouTube channel is not connected/);
  assert.match(String(off.slot.innerHTML), /href="#\/settings\/accounts"/);
  assert.doesNotMatch(String(off.slot.innerHTML), /<polyline|data-where-ask/);
  const on = wherePage({ ...none, 'POST /api/posts/p1/collect': () => ({ id: 'job_9' }), 'GET /api/jobs/job_9': () => ({ job: { status: 'succeeded', result: { metrics: 4 } } }) });
  on.press('[data-where]');
  await settle();
  assert.match(text(on.slot.innerHTML), /No line yet\. It usually comes a few days after posting/);
  on.press('[data-where-ask]');
  await settle();
  await on.timers.run();
  assert.equal(on.app.writes().length, 1);
  assert.match(text(on.slot.innerHTML), /YouTube has no line for this video yet/);
});

test('where viewers left: a failed read says so and Try again reads it; an answer after Close draws nothing', async () => {
  let fails = true;
  const page = wherePage({ 'GET /api/analytics/posts/p1/retention': () => { if (fails) throw lost(); return { points: curve, report: null }; }, ...observations({ raw: [], unavailable: [] }) });
  page.press('[data-where]');
  await settle();
  assert.match(text(page.slot.innerHTML), /Could not read this video/);
  fails = false;
  page.press('[data-where-retry]');
  await settle();
  assert.match(text(page.slot.innerHTML), /The app has no timeline of this video/);
  page.press('[data-where-close]');
  page.press('[data-where]');
  page.press('[data-where-close]');
  await settle();
  assert.equal(String(page.slot.innerHTML), '');
});

test('only videos that are on YouTube offer the line', () => {
  const row = platforms => ({ contentId: 'v1', title: 'Clip', publishedAt: '2026-12-01T00:00:00Z', platforms });
  const shown = platforms => String(allView([row(platforms)], { shown: 20, picked: [] }));
  assert.match(shown({ youtube: { postId: 'p1', views: 5 } }), /data-where="v1" aria-expanded="false"/);
  assert.doesNotMatch(shown({ instagram: { postId: 'p2', views: 5 } }), /data-where/);
});

// ---- the weekly report ----

const week = (id, start, end) => ({ id, kind: 'weekly', period_start: start, period_end: end, created_at: `${end}T10:00:00Z` });
const weeks = [week('r2', '2026-12-14', '2026-12-20'), week('r1', '2026-12-07', '2026-12-13')];
const body = '# Weekly report\n\nEvidence strength: **weak**. Leads only.\n\n## What appears to be working\n- Short openings.\n\n## What needs improvement\n- Posted 1 of 3.\n\n## Three recommended actions\n1. Post three.\n\n## Costs\n- Spend: $0.\n';

async function reportPage(answers, posts = []) {
  const slot = fakeSlot();
  const app = fakeApp({ answers });
  createReport({ slot, posts, api: app.api, live: () => true });
  await settle();
  return { slot, app };
}
const list = rows => ({ 'GET /api/reports?kind=weekly': () => rows });
const one = (id, text_) => ({ [`GET /api/reports/${id}`]: () => ({ id, body_md: text_ }) });

test('the newest report opens as a page with its videos; another week opens on a press', async () => {
  const posts = [{ contentId: 'v1', title: 'Clip one', publishedAt: '2026-12-16T12:00:00' }];
  const { slot, app } = await reportPage({ ...list(weeks), ...one('r2', body), ...one('r1', body.replace('Short openings.', 'Older line.')) }, posts);
  let shown = String(slot.innerHTML);
  assert.match(text(shown), /Week of 14 Dec to 20 Dec .*Short openings\..*Posted 1 of 3\..*Post three\./);
  assert.match(shown, /href="#\/post\/v1"/);
  assert.match(shown, /data-week="r1"/);
  assert.doesNotMatch(shown, /data-week="r2"/);
  assert.match(shown, /href="#\/settings\/operations\?field=run"/);
  slot.click('[data-week]', { week: 'r1' });
  await settle();
  shown = String(slot.innerHTML);
  assert.match(text(shown), /Week of 7 Dec to 13 Dec .*Older line\./);
  assert.match(shown, /data-week="r2"/);
  assert.deepEqual(app.writes(), []);
});

test('no report, a broken one and an unreadable list each say so', async () => {
  assert.match(text((await reportPage(list([]))).slot.innerHTML), /No weekly report yet\. Make this week’s report/);
  assert.match(text((await reportPage({ ...list(weeks), ...one('r2', '') })).slot.innerHTML), /This report is empty or could not be read/);
  let fails = true;
  const { slot } = await reportPage({ 'GET /api/reports?kind=weekly': () => { if (fails) throw lost(); return []; } });
  assert.match(text(slot.innerHTML), /Could not read the weekly reports\. Try again/);
  fails = false;
  slot.click('[data-report-retry]');
  await settle();
  assert.match(text(slot.innerHTML), /No weekly report yet/);
});

test('a list that cannot be read again after a save or a job claims nothing about what still waits', async () => {
  let reads = 0;
  const app = fakeApp({ answers: {
    'GET /api/analytics/due': (_, state) => { reads += 1; if (reads > 1) throw lost(); return state.rows; },
    'POST /api/posts/a/numbers': () => ({ saved: 1 }),
    'POST /api/posts/a/collect': () => ({ id: 'job_1' }),
    'GET /api/jobs/job_1': () => ({ job: { status: 'succeeded', result: { metrics: 4 } } }),
  } });
  const { slot, timers } = await slip(app);
  slot.type('views', '900');
  slot.submit();
  await settle();
  assert.equal(slot.said.textContent, 'Saved 1 number for “Video a” on YouTube.');
  slot.click('[data-due-ask]');
  await settle();
  await timers.run();
  assert.equal(slot.said.textContent, 'YouTube sent 4 numbers for “Video a”.');
});

test('where viewers left: a failed ask says why, not that YouTube has no line', async () => {
  const none = { ...retention({ report: null }), ...observations({ raw: [], unavailable: [] }) };
  const page = wherePage({ ...none, 'POST /api/posts/p1/collect': () => ({ id: 'job_9' }),
    'GET /api/jobs/job_9': () => ({ job: { status: 'failed', last_error: 'The sign-in ran out' } }) });
  page.press('[data-where]');
  await settle();
  page.press('[data-where-ask]');
  await settle();
  await page.timers.run();
  assert.match(text(page.slot.innerHTML), /Could not ask YouTube: The sign-in ran out\./);
  assert.doesNotMatch(text(page.slot.innerHTML), /has no line for this video yet/);
});

test('a line that starts over 100 (replays) never says more than 100 viewers', async () => {
  const replayed = curve.map((p, i) => (i ? p : { ratio: 0, audienceWatchRatio: 1.12 }));
  const page = wherePage({ ...retention({ points: replayed, report: null }), ...observations({ raw: [], unavailable: [] }) });
  page.press('[data-where]');
  await settle();
  assert.match(text(page.slot.innerHTML), /Of every 100 viewers, 50 were still watching at the end\. The line starts over 100 because YouTube counts replays\./);
  assert.doesNotMatch(text(page.slot.innerHTML), /112 were watching/);
});

/** A slot whose "page" has one focused box, as when he is typing while a job ends. */
function typingSlot(activeName) {
  const slot = fakeSlot();
  const box = { focused: 0, value: '12', focus() { this.focused += 1; }, setSelectionRange() {} };
  slot.body.ownerDocument = { activeElement: { name: activeName }, body: {} };
  slot.body.contains = () => true;
  slot.body.querySelector = sel => (sel === `[name="${activeName}"]` ? box : null);
  return { slot, box };
}

test('a job that ends never moves his typing into another post’s box', async () => {
  for (const [leaves, focused] of [[true, 0], [false, 1]]) {
    const app = fakeApp({ answers: {
      'POST /api/posts/a/collect': (_, state) => { if (leaves) state.rows = [state.rows[1]]; return { id: 'job_1' }; },
      'GET /api/jobs/job_1': () => ({ job: { status: 'succeeded', result: { metrics: 2 } } }),
    } });
    const { slot, box } = typingSlot('views');
    const timers = manualTimers();
    createDue({ slot, api: app.api, live: () => true, timers });
    await settle();
    slot.click('[data-due-open]');
    slot.click('[data-due-ask]');
    await settle();
    box.focused = 0;
    await timers.run();
    assert.equal(box.focused, focused, leaves ? 'the slip went to the next post' : 'the same post: his box keeps the focus');
  }
});

test('asking from the slip names the check-in, so what comes back answers it; the line under a video names none', async () => {
  const app = fakeApp({ answers: { 'POST /api/posts/a/collect': () => ({ id: 'job_1' }) } });
  const { slot } = await slip(app);
  slot.click('[data-due-ask]');
  await settle();
  assert.deepEqual(app.writes(), [['POST', '/api/posts/a/collect', { label: '72h' }]]);
});

test('where viewers left: an answer that comes while he types does not take the focus away', async () => {
  const page = wherePage({ ...retention({ points: curve, report: null }), ...observations({ raw: [], unavailable: [] }) });
  let focused = 0;
  page.slot.querySelector = () => ({ focus: () => { focused += 1; } });
  page.slot.ownerDocument = { activeElement: { matches: () => true } };
  page.press('[data-where]');
  await settle();
  assert.equal(focused, 0);
  page.slot.ownerDocument = { activeElement: { matches: () => false } };
  page.press('[data-where-retry]');
  await settle();
  assert.equal(focused, 1);
});

/** The browser's storage, made up: it outlives a slip, as it does when he leaves Results and comes back. */
function fakeStorage() {
  const kept = new Map();
  return {
    kept,
    getItem: key => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: key => kept.delete(key),
    key: i => [...kept.keys()][i] ?? null,
    get length() { return kept.size; },
  };
}
const notSaved = /data-due-unsaved>\s*Not saved yet\. Press Save numbers\./;

test('typed numbers that are not saved come back with the post they belong to, and go after a save', async () => {
  const storage = fakeStorage();
  const app = fakeApp({ answers: { 'POST /api/posts/b/numbers': (body, state) => { state.rows = [state.rows[0]]; return { saved: 1 }; } } });
  const first = await slip(app, { storage });
  assert.doesNotMatch(String(first.slot.body.innerHTML), notSaved);
  first.slot.click('[data-due-pick]', { duePick: 'b' });
  first.slot.type('views', '900');
  const back = await slip(app, { storage });
  assert.match(String(back.slot.body.innerHTML), /Video b[\s\S]*value="900"/, 'the post he typed on is the open one');
  assert.match(String(back.slot.body.innerHTML), /data-due-unsaved>\s*Typed at \d\d:\d\d\. Not saved yet\./);
  back.slot.submit();
  await settle();
  assert.equal(storage.kept.size, 0);
  assert.doesNotMatch(String((await slip(app, { storage })).slot.body.innerHTML), /value="900"/);
});

test('he leaves while the save is on its way: the saved typing does not come back', async () => {
  const storage = fakeStorage();
  const app = fakeApp({ answers: { 'POST /api/posts/a/numbers': () => ({ saved: 1 }) } });
  let here = true;
  const { slot } = await slip(app, { storage, live: () => here });
  slot.type('views', '900');
  slot.submit();
  here = false;
  await settle();
  assert.equal(storage.kept.size, 0);
});

test('typing kept for a check-in that is no longer due is dropped, and never moves to the next check-in', async () => {
  const storage = fakeStorage();
  const app = fakeApp({ rows: [due('a', 90)] });
  (await slip(app, { storage })).slot.type('views', '900');
  app.state.rows = [due('a', 170, { label: '168h' })];
  const { slot } = await slip(app, { storage });
  assert.doesNotMatch(String(slot.body.innerHTML), /value="900"/);
  assert.equal(storage.kept.size, 0);
});

test('a list that cannot be read drops no typing', async () => {
  const storage = fakeStorage();
  (await slip(fakeApp(), { storage })).slot.type('views', '900');
  await slip(fakeApp({ answers: { 'GET /api/analytics/due': () => { throw lost(); } } }), { storage });
  assert.equal(storage.kept.size, 1);
});

test('a reading typed too late for its check-in says when it was read', async () => {
  for (const [ageHours, words] of [[47, ' Read 2 days after posting.'], [33, ' Read 33 hours after posting.'], [30, '']]) {
    const app = fakeApp({ rows: [due('a', ageHours, { label: '24h' })], answers: { 'POST /api/posts/a/numbers': (body, state) => { state.rows = []; return { saved: 1 }; } } });
    const { slot } = await slip(app);
    slot.type('views', '900');
    slot.submit();
    await settle();
    assert.equal(slot.said.textContent, `Saved 1 number for “Video a” on YouTube.${words} No other post waits for numbers.`);
  }
});

const HOURS = 3_600_000;
const TYPED = new Date(2026, 11, 26, 14, 20).getTime();
/** One made-up clock and storage: each call of `open` is the slip drawn anew, as after a reload. */
function laterOn(app = fakeApp()) {
  const storage = fakeStorage();
  const clock = { at: TYPED };
  return { storage, clock, app, open: () => slip(app, { storage, now: () => clock.at }) };
}

test('a kept number comes back with the time it was typed, and only for three hours', async () => {
  const { storage, clock, open } = laterOn();
  (await open()).slot.type('views', '120');
  clock.at = TYPED + 2 * HOURS;
  const back = String((await open()).slot.body.innerHTML);
  assert.match(back, /value="120"/);
  assert.match(back, /data-due-unsaved>\s*Typed at 14:20\. Not saved yet\./);
  clock.at = TYPED + 4 * HOURS;
  assert.doesNotMatch(String((await open()).slot.body.innerHTML), /value="120"|Typed at/);
  assert.equal(storage.kept.size, 0);
});

test('typing one more box later does not make the older number young again', async () => {
  const { clock, open } = laterOn();
  (await open()).slot.type('views', '120');
  clock.at = TYPED + 2 * HOURS;
  (await open()).slot.type('likes', '4');
  clock.at = TYPED + 3.5 * HOURS;
  assert.doesNotMatch(String((await open()).slot.body.innerHTML), /value="120"/);
});

test('a page left open for hours does not save the old number as one read now', async () => {
  const { storage, clock, app, open } = laterOn();
  const { slot } = await open();
  slot.type('views', '120');
  clock.at = TYPED + 4 * HOURS;
  slot.submit();
  await settle();
  assert.deepEqual(app.writes(), []);
  assert.equal(slot.said.textContent, 'Those numbers were typed more than 3 hours ago, so they were not saved. Read them again and type them.');
  assert.doesNotMatch(String(slot.body.innerHTML), /value="120"/);
  assert.equal(storage.kept.size, 0);
});

test('when the storage is full, the shorter older value does not come back', async () => {
  const { storage, open } = laterOn();
  const { slot } = await open();
  slot.type('views', '12');
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  slot.type('views', '1234');
  assert.equal(storage.kept.size, 0);
});

test('he came by the reminder: the form of the check that waited longest stands open, in sight and ready to type; a plain visit leaves it closed', async () => {
  for (const came of [true, false]) {
    const slot = fakeSlot();
    const seen = [];
    let focused = 0;
    slot.scrollIntoView = () => seen.push('in sight');
    slot.body.querySelector = sel => (sel === 'input' ? { focus: () => { focused += 1; } } : null);
    createDue({ slot, api: fakeApp({ rows: [due('b', 80), due('a', 90)] }).api, live: () => true, came });
    await settle();
    const shown = String(slot.body.innerHTML);
    assert.equal(shown.includes('<form'), came, `came: ${came}`);
    assert.deepEqual([focused, seen.length], came ? [1, 1] : [0, 0]);
    if (came) assert.ok(shown.indexOf('Video a') >= 0 && shown.indexOf('Video a') < shown.indexOf('</form'), 'the one that waited longest');
  }
});

test('he came by the reminder and nothing waits any more, or the list cannot be read: Results is as always', async () => {
  for (const app of [fakeApp({ rows: [] }), fakeApp({ answers: { 'GET /api/analytics/due': () => { throw lost(); } } })]) {
    const slot = fakeSlot();
    const seen = [];
    slot.scrollIntoView = () => seen.push('in sight');
    createDue({ slot, api: app.api, live: () => true, came: true });
    await settle();
    assert.doesNotMatch(String(slot.body.innerHTML), /<form/);
    assert.deepEqual(seen, []);
  }
});
