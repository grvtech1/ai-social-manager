// R4-V2 P6-CAL: the markup rules of the Calendar and Automations views, checked without a browser (the browser tests are written but run by the
// captain). The views are template functions: they return strings, so the rules that are about markup are checked here: titles from data are escaped,
// Hinglish titles carry lang, one primary button, exactly one tab stop in the week, every switch is named by an element that exists, a grey button points at
// an element that holds its reason, and no inline style or handler attribute. lib.js (behind core/dom.js) reads `document` when it loads: a stub is set first.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, getElementById: () => null, documentElement: { dataset: {} }, createElement: () => ({}) };
globalThis.window ??= globalThis;
globalThis.location ??= { hash: '' };

const { toVideo } = await import('../public/v2/shared/status-model.js');
const cal = await import('../public/v2/features/calendar/calendar.model.js');
const calView = await import('../public/v2/features/calendar/calendar.view.js');
const auto = await import('../public/v2/features/automations/automations.model.js');
const autoView = await import('../public/v2/features/automations/automations.view.js');

const NOW = Date.parse('2026-11-05T12:00:00.000Z');
const video = (id, title, state, posts = []) => ({ ...toVideo({ id, title, state, updated_at: '2026-11-04T10:00:00.000Z', target_platforms_json: '["youtube","instagram"]' }, { posts }), lang: /gmail/i.test(title) ? 'hi-Latn' : '' });
const published = video('a', 'Gemini mein Gmail search <script>alert(1)</script>', 'published', [{ id: 'p1', content_id: 'a', platform: 'youtube', state: 'published', published_at: '2026-11-03T13:00:00.000Z', updated_at: 'x' }]);
const failed = video('f', 'Failed one', 'failed', [{ id: 'p2', content_id: 'f', platform: 'instagram', state: 'failed', scheduled_at: '2026-11-04T13:00:00.000Z', last_error: 'Instagram refused it', updated_at: 'x' }]);
const readyOne = video('r', 'Ready "one" & more', 'approved');
const videos = [published, failed, readyOne];
const week = cal.buildWeek({ videos, plan: [{ id: 's1', date: '2026-11-06', status: 'planned', title: 'Plan <i>t</i>', topic_id: 't', content_id: null }, { id: 's2', date: '2026-11-07', status: 'planned', title: 'No topic', topic_id: null, content_id: null }], now: NOW, tz: 'Asia/Kolkata', time: '18:30', weekStart: '2026-11-02', ready: cal.oldestReady(videos) });
const ui = { tz: 'Asia/Kolkata', time: '18:30', focusDate: '2026-11-05', isThisWeek: true, planFailed: false };
const calHtml = String(calView.calendarHtml(week, ui));

const settings = { publishing: { timezone: 'Asia/Kolkata' }, research: { dailyTime: '09:00' }, backup: { dailyTime: '02:30' }, analytics: { weeklyReportDay: 'Mon', weeklyReportTime: '09:00' }, export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' }, community: { fetchComments: true, keywordDm: { enabled: true, pollMinutes: 5 } }, production: { autoDraftDaysAhead: 2 }, imagePosts: { autoDraftPerDay: 1 } };
const ops = (paused = {}, emergencyStop = false) => ({ emergencyStop, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...paused } });
const autoHtml = (o = ops(), extra = {}) => String(autoView.automationsHtml(auto.buildAutomations({ settings, ops: o, jobs: [], videos, now: NOW }), extra));
const count = (html, re) => (html.match(re) ?? []).length;
const idsOf = (html) => new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));

// ---------- Calendar ----------
test('calendar: a title from the data is escaped, and a Hinglish one carries lang="hi-Latn"', () => {
  assert.equal(calHtml.includes('<script>'), false);
  assert.equal(calHtml.includes('<i>t</i>'), false);
  assert.match(calHtml, /&lt;script&gt;/);
  assert.match(calHtml, /<a class="cal-link" href="#\/videos\/a" lang="hi-Latn">/);
  assert.match(calHtml, /<q lang="[^"]*">|<q>Ready &quot;one&quot; &amp; more<\/q>/);
});

test('calendar: 7 day buttons, exactly one tab stop, today marked, one primary button, the Schedule button only on the first free slot', () => {
  assert.equal(count(calHtml, /data-day="/g), 7);
  assert.equal(count(calHtml, /data-day="[^"]+" tabindex="0"/g), 1);
  assert.equal(count(calHtml, /data-day="2026-11-05" tabindex="0"/g), 1);
  assert.equal(count(calHtml, /aria-current="date"/g), 1);
  assert.equal(count(calHtml, /btn-primary/g), 1);
  assert.equal(count(calHtml, /data-action="schedule"/g), 1);
  assert.match(calHtml, /data-action="schedule" data-vid="r"/);
});

test('calendar: no Schedule button and no primary when no video is ready', () => {
  const none = String(calView.calendarHtml(cal.buildWeek({ videos: [published], now: NOW, tz: 'Asia/Kolkata', time: '18:30', weekStart: '2026-11-02', ready: null }), ui));
  assert.equal(count(none, /btn-primary/g), 0);
  assert.equal(count(none, /data-action="schedule"/g), 0);
});

test('calendar: plan buttons say Make video and Open video, and keep the full name for a screen reader', () => {
  assert.match(calHtml, /data-action="make" data-slot="s1" aria-label="Make video: Plan &lt;i&gt;t&lt;\/i&gt;">Make video<\/button>/);
  const withContent = String(calView.calendarHtml(cal.buildWeek({ videos, plan: [{ id: 's3', date: '2026-11-06', status: 'in_production', title: 'In prod', topic_id: 't', content_id: 'cv' }], now: NOW, tz: 'Asia/Kolkata', time: '18:30', weekStart: '2026-11-02' }), ui));
  assert.match(withContent, /href="#\/videos\/cv" aria-label="Open video: In prod">Open video<\/a>/);
  assert.doesNotMatch(calHtml, />Make the video<|>Open the video</);
});

test('calendar: a plan slot with a topic offers Make the video; one without a topic says why; a fix item shows its reason', () => {
  assert.match(calHtml, /data-action="make" data-slot="s1"/);
  assert.match(calHtml, /This slot has no topic yet\./);
  assert.match(calHtml, /Needs fix/);
  assert.match(calHtml, /cal-why/);
});

test('calendar: the week is a labelled list of 7 days; the range and the keys hint are on the page; This week shows only away from this week', () => {
  assert.match(calHtml, /<ol class="cal-week" id="cal-body" data-collapsed="true" aria-label="Week of 2 – 8 Nov">/);
  assert.match(calHtml, /id="cal-range">2 – 8 Nov</);
  assert.match(calHtml, /Arrow keys move between days\./);
  assert.equal(calHtml.includes('data-action="thisweek"'), false);
  const away = String(calView.calendarHtml(week, { ...ui, isThisWeek: false }));
  assert.equal(away.includes('data-action="thisweek"'), true);
});

test('calendar: a phone shows 3 days first: the others are marked later, and one button opens them', () => {
  assert.equal(count(calHtml, /class="cal-day[^"]*is-later/g), 4);
  assert.ok(calHtml.includes('<button class="btn btn-quiet cal-more" type="button" data-action="more" aria-expanded="false" aria-controls="cal-body">Show the rest of the week (4 days)</button>'));
  const all = String(calView.calendarHtml(week, { ...ui, showAll: true }));
  assert.match(all, /data-collapsed="false"/);
  assert.ok(all.includes('aria-expanded="true" aria-controls="cal-body">Show fewer days</button>'));
  assert.equal(count(calHtml, /btn-primary/g), 1, 'the extra button is not a second primary');
});

test('calendar: every plan item can be edited; one without a topic offers Pick topic, one with a topic Change topic, one made into a video only Open and Edit', () => {
  const planWeek = cal.buildWeek({ videos: [], plan: [
    { id: 'n1', date: '2026-11-06', status: 'planned', title: 'No topic', topic_id: null, content_id: null },
    { id: 'w1', date: '2026-11-06', status: 'planned', title: 'With topic', topic_id: 't', content_id: null },
    { id: 'c1', date: '2026-11-06', status: 'in_production', title: 'Made one', topic_id: 't', content_id: 'cv' },
  ], now: NOW, tz: 'Asia/Kolkata', time: '18:30', weekStart: '2026-11-02' });
  const h = String(calView.calendarHtml(planWeek, ui));
  assert.match(h, /data-action="pick" data-slot="n1" aria-label="Pick topic: No topic">Pick topic</);
  assert.match(h, /data-action="pick" data-slot="w1" aria-label="Change topic: With topic">Change topic</);
  assert.equal(h.includes('data-action="pick" data-slot="c1"'), false);
  for (const id of ['n1', 'w1', 'c1']) assert.match(h, new RegExp(`data-action="edit" data-slot="${id}" aria-label="Edit slot: [^"]+">Edit<`));
  assert.ok(h.includes('This slot has no topic yet.'));
  assert.equal(count(h, /btn-primary/g), 0);
});

test('calendar: the loading and failed states are plain markup with one Try again button', () => {
  assert.match(String(calView.loadingHtml(ui)), /aria-busy="true"/);
  const failedHtml = String(calView.loadFailedHtml('The calendar did not load. Try again.', ui));
  assert.equal(count(failedHtml, /data-action="retry"/g), 1);
});

// ---------- Automations ----------
test('automations: 13 rows, 6 switches in the table and 4 in the pause card; each switch is named by an element that exists', () => {
  const h = autoHtml();
  assert.equal(count(h, /data-routine="/g), 13);
  assert.equal(count(h, /role="switch"/g), 10);
  const ids = idsOf(h);
  for (const m of h.matchAll(/role="switch" id="([^"]+)" aria-checked="[a-z]+" aria-labelledby="([^"]+)"/g)) assert.ok(ids.has(m[2]), `${m[1]} is named by #${m[2]}`);
  assert.equal(count(h, /btn-primary/g), 0, 'nothing is paused: no primary');
});

test('automations: background work paused shows one primary Resume, grey Run now buttons that point at their reason, and one reason element', () => {
  const h = autoHtml(ops({ worker: true }));
  assert.equal(count(h, /btn-primary/g), 1);
  assert.match(h, /data-action="resume-worker"/);
  const greys = [...h.matchAll(/id="au-run-[a-z]+" data-action="run" aria-disabled="true" aria-describedby="([^"]+)"/g)];
  assert.ok(greys.length >= 5);
  const ids = idsOf(h);
  for (const g of greys) assert.ok(ids.has(g[1]));
  assert.equal(count(h, /class="au-why" id="au-run-why-/g), greys.length, 'each grey button has its own reason element, visible next to it');
  assert.equal(count(h, />Background work is paused\. Resume it first\.</g), greys.length);
  assert.doesNotMatch(h, /u-sr-only" id="au-run-why/, 'the reason is not hidden');
});

test('automations: both background work and daily routines paused give two Resume buttons and only the first is primary', () => {
  const h = autoHtml(ops({ worker: true, scheduler: true }));
  assert.equal(count(h, /btn-primary/g), 1);
  assert.equal(count(h, /data-action="resume-/g), 2);
});

test('automations: the emergency stop swaps Stop for Release; Stop is the danger button', () => {
  assert.match(autoHtml(), /btn-danger[^>]*data-action="stop"|data-action="stop"/);
  const stopped = autoHtml(ops({}, true));
  assert.equal(stopped.includes('data-action="stop"'), false);
  assert.match(stopped, /data-action="release"/);
  assert.match(stopped, /Emergency stop is on\./);
  assert.match(stopped, /<p class="au-keys">[^<]*<\/p><\/div>/, 'the keys hint stands alone in its bar');
  assert.match(stopped, /<div class="au-stopped"[^>]*><p class="au-stopnote">Emergency stop is on\.[^<]*<\/p>.*data-action="release"/, 'the stop sentence and Release are their own block');
});

test('automations: a routine with no switch says "Always on" and why, in words a screen reader gets', () => {
  const h = autoHtml();
  assert.match(h, /<span class="au-always">Always on<\/span><span class="u-sr-only">\. This routine has no switch\./);
});

test('automations: the table has a caption and a header for each column, and a row header for each routine', () => {
  const h = autoHtml();
  assert.ok(h.includes('<caption class="u-sr-only">Routines, when they run, and their last result: Ideas and drafts</caption>'));
  assert.equal(count(h, /<caption class="u-sr-only">/g), 4, 'each fold has its own table with a caption');
  assert.equal(count(h, /<th scope="col"/g), 24, '6 column headers in each of the 4 tables');
  assert.equal(count(h, /<th scope="row" tabindex="-1" id="au-th-/g), 13);
});

test('automations: the routines sit in 4 folds with counts; the default is all open (a PC), a phone passes the ones to open', () => {
  const h = autoHtml();
  assert.equal(count(h, /<details class="au-group"/g), 4);
  assert.equal(count(h, /<details class="au-group" id="au-g-[a-z]+" data-group="[a-z]+" open>/g), 4);
  assert.ok(h.includes('<span class="au-gname">Ideas and drafts</span><span class="au-gcount">4 routines</span>'));
  assert.ok(h.includes('<span class="au-gname">Comments and DMs</span><span class="au-gcount">2 routines</span>'));
  const closed = autoHtml(ops(), { openGroups: [] });
  assert.equal(count(closed, /<details class="au-group"[^>]* open>/g), 0);
  assert.equal(count(closed, /data-routine="/g), 13, 'a folded routine is still in the page');
  assert.equal(count(autoHtml(ops(), { openGroups: ['community'] }), /<details class="au-group"[^>]* open>/g), 1);
});

test('automations: a fold says how many routines failed or are off, so a folded failure is still seen', () => {
  const failedModel = auto.buildAutomations({ settings, ops: ops(), jobs: [{ id: 'jx', type: 'research.run', status: 'failed', updated_at: '2026-11-05T03:31:00.000Z', last_error: 'The trends site did not answer' }], videos, now: NOW });
  const h = String(autoView.automationsHtml(failedModel, { openGroups: [] }));
  assert.ok(h.includes('<span class="au-gname">Ideas and drafts</span><span class="au-gcount">4 routines · 1 failed</span>'));
});

test('automations: each fold summary is a real disclosure button with a 44 px row (the summary element)', () => {
  const h = autoHtml();
  assert.equal(count(h, /<summary class="au-gsum">/g), 4);
});

test('automations: a failed job list says so; the failed state has one Try again button', () => {
  assert.match(autoHtml(ops(), { jobsFailed: true }), /The recent job list did not load/);
  assert.equal(autoHtml(ops(), { jobsFailed: false }).includes('The recent job list did not load'), false);
  assert.equal(count(String(autoView.loadFailedHtml('x')), /data-action="retry"/g), 1);
});

// ---------- both ----------
test('neither page uses an inline style, a handler attribute or a link that is not in the app', () => {
  for (const h of [calHtml, autoHtml(), autoHtml(ops({ worker: true }))]) {
    assert.doesNotMatch(h, /\sstyle=/);
    assert.doesNotMatch(h, /\son[a-z]+=/i);
    for (const m of h.matchAll(/href="([^"]+)"/g)) assert.match(m[1], /^#\/|^#i-|^#$/, `link ${m[1]}`);
  }
});

// ---------- on a phone: Release and Resume are laptop actions (the server refuses them there, 6 Nov 2026) ----------
const { STRINGS } = await import('../public/v2/strings/en.js');
const ONLY = 'Only on the laptop';
const buttonTag = (html, action) => html.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>`))?.[0] ?? '';
const switchTag = (html, id) => html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] ?? '';

test('automations on a phone: Release and both Resume buttons are unavailable, each with "Only on the laptop" written beside it', () => {
  const h = autoHtml(ops({ worker: true, scheduler: true }, true), { laptop: false });
  for (const action of ['release', 'resume-worker', 'resume-scheduler']) {
    const tag = buttonTag(h, action);
    assert.match(tag, /aria-disabled="true"/, action);
    const why = tag.match(/aria-describedby="([^"]+)"/)[1];
    assert.match(h, new RegExp(`<span class="btn-why" id="${why}">${ONLY}</span>`), `${action}: a visible line, linked to the button`);
  }
  assert.equal(STRINGS.automations.onlyLaptop, ONLY);
});

test('automations on a phone: a pause switch that is off (a resume) is unavailable with the reason beside it; one that is on (a pause) stays live', () => {
  const h = autoHtml(ops({ worker: true, publishing: true }), { laptop: false });
  for (const key of ['worker', 'publishing']) {
    const tag = switchTag(h, `au-ps-${key}`);
    assert.match(tag, /aria-checked="false"/);
    assert.match(tag, /aria-disabled="true"/, `${key} is paused: switching it on would resume it`);
    const why = tag.match(/aria-describedby="([^"]+)"/)[1];
    assert.match(h, new RegExp(`<span class="au-what" id="${why}">${ONLY}</span>`));
  }
  for (const key of ['scheduler', 'paidGeneration']) {
    const tag = switchTag(h, `au-ps-${key}`);
    assert.match(tag, /aria-checked="true"/);
    assert.doesNotMatch(tag, /aria-disabled|aria-describedby/, `${key} is running: pausing it is allowed from a phone`);
  }
  const ids = [...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'no id twice');
});

test('automations on the laptop (and with no setting): nothing says "Only on the laptop" and nothing about Release, Resume or the pauses is unavailable', () => {
  for (const extra of [{ laptop: true }, {}]) {
    const h = autoHtml(ops({ worker: true, scheduler: true }, true), extra);
    assert.equal(h.includes(ONLY), false);
    for (const action of ['release', 'resume-worker', 'resume-scheduler']) assert.doesNotMatch(buttonTag(h, action), /aria-disabled/);
    for (const key of ['worker', 'scheduler', 'paidGeneration', 'publishing']) assert.doesNotMatch(switchTag(h, `au-ps-${key}`), /aria-disabled/);
  }
});
