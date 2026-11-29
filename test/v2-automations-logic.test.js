// R4-V2 P6-CAL: the Automations page logic (R4-B-V6-DELTAS.md: routinesTable). Dependency-free: node built-ins only, no DOM.
// Covers public/v2/features/automations/automations.model.js (the routines the scheduler really runs, in plain English, with the last run,
// the next run and an On/Off switch only where the app has a real switch) and automations.api.js (the calls). The scheduler's own rules
// (src/jobs/scheduler.js) are the source: a routine that is not there is not listed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toVideo } from '../public/v2/shared/status-model.js';
import { STRINGS } from '../public/v2/strings/en.js';
import * as M from '../public/v2/features/automations/automations.model.js';
import * as api from '../public/v2/features/automations/automations.api.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.parse('2026-11-05T12:00:00.000Z'); // Thu 5 Nov 2026, 5:30 PM India time
const settings = (over = {}) => ({
  publishing: { timezone: TZ }, research: { dailyTime: '09:00' }, backup: { dailyTime: '02:30' }, analytics: { weeklyReportDay: 'Mon', weeklyReportTime: '09:00' },
  export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' }, community: { fetchComments: true, keywordDm: { enabled: true, pollMinutes: 5 } },
  production: { autoDraftDaysAhead: 2 }, imagePosts: { autoDraftPerDay: 1 }, ...over,
});
const ops = (paused = {}, emergencyStop = false) => ({ emergencyStop, paused: { worker: false, scheduler: false, paidGeneration: false, publishing: false, ...paused } });
let n = 0;
const job = (type, over = {}) => ({ id: `j${++n}`, type, status: 'succeeded', attempts: 1, max_attempts: 2, run_after: '2026-11-05T03:30:00.000Z', updated_at: '2026-11-05T03:31:00.000Z', last_error: null, ...over });
const build = (over = {}) => M.buildAutomations({ settings: settings(), ops: ops(), jobs: [], videos: [], now: NOW, tz: TZ, ...over });
const row = (r, id) => r.routines.find((x) => x.id === id);

// ---------- the list ----------
test('only routines the scheduler really runs are listed, once each, in this order', () => {
  assert.deepEqual(M.ROUTINE_IDS, ['research', 'scripts', 'imageposts', 'brief', 'comments', 'dm', 'numbers', 'experiments', 'report', 'bundle', 'accounts', 'backup', 'publish']);
  assert.deepEqual(build().routines.map((r) => r.id), M.ROUTINE_IDS);
});

test('every routine has a plain name and a plain sentence from strings/en.js (no job names on screen)', () => {
  for (const r of build().routines) {
    assert.ok(r.name.length > 3, r.id);
    assert.ok(r.what.length > 20, r.id);
    assert.doesNotMatch(`${r.name} ${r.what} ${r.when}`, /\b[a-z]+\.[a-z_]+\b/, `${r.id} must not show a job type such as research.run`);
  }
});

// ---------- when ----------
test('when a routine runs is said from the settings: daily, twice a day, every few minutes, weekly, at each scheduled time', () => {
  const r = build();
  assert.equal(row(r, 'research').when, 'Every day, 9:00 AM');
  assert.equal(row(r, 'scripts').when, 'Every day, 9:20 AM');
  assert.equal(row(r, 'comments').when, 'Every day, 9:00 AM and 6:00 PM');
  assert.equal(row(r, 'dm').when, 'Every 5 min');
  assert.equal(row(r, 'report').when, 'Mondays, 9:00 AM');
  assert.equal(row(r, 'bundle').when, 'Sundays, 10:00 PM');
  assert.equal(row(r, 'backup').when, 'Every day, 2:30 AM');
  assert.equal(row(r, 'publish').when, 'At each scheduled time');
  const moved = build({ settings: settings({ research: { dailyTime: '23:50' } }) });
  assert.equal(row(moved, 'scripts').when, 'Every day, 12:10 AM', 'the time wraps past midnight as the scheduler does');
});

// ---------- next ----------
test('the next run is worked out in his time zone: later today, tomorrow, or the next matching weekday', () => {
  const r = build();
  assert.deepEqual(row(r, 'research').next, { kind: 'time', text: 'Tomorrow, 9:00 AM' });
  assert.deepEqual(row(r, 'numbers').next, { kind: 'time', text: 'Today, 8:00 PM' }, 'the nearer of 7:00 AM and 8:00 PM');
  assert.deepEqual(row(r, 'comments').next, { kind: 'time', text: 'Today, 6:00 PM' });
  assert.deepEqual(row(r, 'report').next, { kind: 'time', text: 'Mon 9 Nov, 9:00 AM' });
  assert.deepEqual(row(r, 'bundle').next, { kind: 'time', text: 'Sun 8 Nov, 10:00 PM' });
  assert.deepEqual(row(r, 'backup').next, { kind: 'time', text: 'Tomorrow, 2:30 AM' });
  assert.deepEqual(row(r, 'dm').next, { kind: 'time', text: 'Within 5 min' });
});

test('a weekly routine whose day is today and whose time has not come is today', () => {
  const r = build({ settings: settings({ analytics: { weeklyReportDay: 'Thu', weeklyReportTime: '21:00' } }) });
  assert.equal(row(r, 'report').next.text, 'Today, 9:00 PM');
  const past = build({ settings: settings({ analytics: { weeklyReportDay: 'Thu', weeklyReportTime: '09:00' } }) });
  assert.equal(row(past, 'report').next.text, 'Thu 12 Nov, 9:00 AM');
});

test('publishing: the next run is the next scheduled upload, or "Nothing scheduled"', () => {
  assert.deepEqual(row(build(), 'publish').next, { kind: 'none', text: 'Nothing scheduled' });
  const v = toVideo({ id: 'v1', title: 'V', state: 'scheduled', updated_at: '2026-11-04T10:00:00.000Z' }, { posts: [{ id: 'p1', content_id: 'v1', platform: 'youtube', state: 'scheduled', scheduled_at: '2026-11-06T13:00:00.000Z', updated_at: '2026-11-04T10:00:00.000Z' }] });
  assert.deepEqual(row(build({ videos: [v] }), 'publish').next, { kind: 'time', text: 'Tomorrow, 6:30 PM' });
});

// ---------- last run ----------
test('the last run is the newest job of the routine: done, failed with the reason, running, or none', () => {
  const jobs = [
    job('research.run', { updated_at: '2026-11-05T03:31:00.000Z' }),
    job('research.youtube', { status: 'failed', updated_at: '2026-11-05T04:00:00.000Z', last_error: 'The trends site did not answer' }),
    job('ops.backup', { updated_at: '2026-11-04T21:01:00.000Z' }),
    job('report.weekly', { status: 'running', updated_at: '2026-11-05T11:00:00.000Z' }),
  ];
  const r = build({ jobs });
  assert.equal(row(r, 'research').last.result, 'fail');
  assert.match(row(r, 'research').last.text, /Today, 9:30 AM/);
  assert.match(row(r, 'research').last.text, /The trends site did not answer/);
  assert.deepEqual(row(r, 'backup').last, { result: 'done', text: 'Today, 2:31 AM' });
  assert.deepEqual(row(r, 'report').last, { result: 'wait', text: 'Running now' });
  assert.deepEqual(row(r, 'bundle').last, { result: 'none', text: 'No recent run' });
});

test('queued, paused and stopped jobs read as waiting, waiting and stopped', () => {
  const r = build({ jobs: [job('community.fetch', { status: 'queued' }), job('accounts.refresh', { status: 'paused' }), job('ops.backup', { status: 'cancelled' })] });
  assert.deepEqual(row(r, 'comments').last, { result: 'wait', text: 'Waiting to start' });
  assert.deepEqual(row(r, 'accounts').last, { result: 'wait', text: 'Paused' });
  assert.deepEqual(row(r, 'backup').last, { result: 'none', text: 'The last run was stopped' });
});

// ---------- switches ----------
test('a switch exists only where the app has a real one: a setting or the publishing pause', () => {
  const r = build();
  const kinds = Object.fromEntries(r.routines.map((x) => [x.id, x.control.kind]));
  assert.deepEqual(kinds, { research: 'always', scripts: 'switch', imageposts: 'switch', brief: 'always', comments: 'switch', dm: 'switch', numbers: 'always', experiments: 'always', report: 'always', bundle: 'switch', accounts: 'always', backup: 'always', publish: 'switch' });
  assert.equal(row(r, 'comments').control.on, true);
  assert.equal(build({ settings: settings({ community: { fetchComments: false, keywordDm: { enabled: true, pollMinutes: 5 } } }) }).routines.find((x) => x.id === 'comments').control.on, false);
  assert.equal(row(build({ settings: settings({ production: { autoDraftDaysAhead: 0 } }) }), 'scripts').control.on, false, '0 days ahead is off');
  assert.equal(row(build({ settings: settings({ imagePosts: { autoDraftPerDay: 0 } }) }), 'imageposts').control.on, false);
  assert.equal(row(build({ ops: ops({ publishing: true }) }), 'publish').control.on, false);
});

test('a routine that is switched off shows no next run, and its words say it will not run', () => {
  const r = build({ settings: settings({ export: { weeklyBundle: false, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' } }) });
  assert.deepEqual(row(r, 'bundle').next, { kind: 'off', text: 'Off' });
});

test('the patch for a switch: a true/false setting, a count setting (off is 0, on is the default or a small number), or a pause', () => {
  const r = build();
  const defaults = { production: { autoDraftDaysAhead: 3 }, imagePosts: { autoDraftPerDay: 0 } };
  assert.deepEqual(M.togglePatch(row(r, 'comments'), false, { defaults }), { kind: 'settings', patch: { community: { fetchComments: false } } });
  assert.deepEqual(M.togglePatch(row(r, 'dm'), false, { defaults }), { kind: 'settings', patch: { community: { keywordDm: { enabled: false } } } });
  assert.deepEqual(M.togglePatch(row(r, 'bundle'), true, { defaults }), { kind: 'settings', patch: { export: { weeklyBundle: true } } });
  assert.deepEqual(M.togglePatch(row(r, 'scripts'), false, { defaults }), { kind: 'settings', patch: { production: { autoDraftDaysAhead: 0 } } });
  assert.deepEqual(M.togglePatch(row(r, 'scripts'), true, { defaults }), { kind: 'settings', patch: { production: { autoDraftDaysAhead: 3 } } }, 'the default when it is above 0');
  assert.deepEqual(M.togglePatch(row(r, 'imageposts'), true, { defaults }), { kind: 'settings', patch: { imagePosts: { autoDraftPerDay: 1 } } }, 'one a day when the default is 0');
  assert.deepEqual(M.togglePatch(row(r, 'publish'), false, { defaults }), { kind: 'pause', component: 'publishing', paused: true });
  assert.deepEqual(M.togglePatch(row(r, 'publish'), true, { defaults }), { kind: 'pause', component: 'publishing', paused: false });
  assert.equal(M.togglePatch(row(r, 'research'), true, { defaults }), null, 'no switch, no patch');
});

// ---------- pauses ----------
test('background work paused: every routine waits for Resume and Run now is grey with the reason', () => {
  const r = build({ ops: ops({ worker: true }) });
  for (const x of r.routines.filter((y) => y.control.on !== false)) assert.deepEqual(x.next, { kind: 'waits', text: 'Waits for Resume' }, x.id);
  const run = row(r, 'research').run;
  assert.equal(run.kind, 'button');
  assert.equal(run.allowed, false);
  assert.equal(run.reason, 'Background work is paused. Resume it first.');
});

test('daily routines paused: the scheduled ones wait, publishing does not', () => {
  const r = build({ ops: ops({ scheduler: true }) });
  assert.equal(row(r, 'research').next.kind, 'waits');
  assert.equal(row(r, 'backup').next.kind, 'waits');
  assert.equal(row(r, 'publish').next.kind, 'none');
});

test('emergency stop: publishing says it is stopped; the other routines are not touched', () => {
  const r = build({ ops: ops({}, true) });
  assert.deepEqual(row(r, 'publish').next, { kind: 'stopped', text: 'Stopped by the emergency stop' });
  assert.equal(row(r, 'research').next.kind, 'time');
  assert.equal(r.stopped, true);
});

test('Run now exists only for the jobs the server lets him start by hand; publishing links to the calendar', () => {
  const r = build();
  assert.deepEqual(row(r, 'research').run, { kind: 'button', allowed: true, reason: '', type: 'research.run' });
  assert.equal(row(r, 'backup').run.type, 'ops.backup');
  assert.equal(row(r, 'comments').run.type, 'community.fetch');
  assert.equal(row(r, 'report').run.type, 'report.weekly');
  assert.equal(row(r, 'dm').run.kind, 'none');
  assert.equal(row(r, 'brief').run.kind, 'none');
  assert.deepEqual(row(r, 'publish').run, { kind: 'link', href: '#/calendar' });
  for (const x of r.routines.filter((y) => y.run.kind === 'button')) assert.ok(M.RUNNABLE.includes(x.run.type), `${x.id}: the server allows ${x.run.type}`);
});

// ---------- summary and pause card ----------
test('the summary counts routines on, last runs that failed, and what is paused', () => {
  const jobs = [job('research.run', { status: 'failed', last_error: 'x' }), job('ops.backup', { status: 'failed', last_error: 'y' })];
  const r = build({ jobs, settings: settings({ export: { weeklyBundle: false, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' } }), ops: ops({ worker: true }) });
  assert.deepEqual(r.summary, { on: 12, total: 13, failed: 2, paused: ['worker'] });
  assert.equal(M.summaryText(r.summary), '12 of 13 routines on · 2 failed on their last run · background work is paused');
  assert.equal(M.summaryText({ on: 13, total: 13, failed: 0, paused: [] }), '13 of 13 routines on · background work is running');
  assert.equal(M.summaryText({ on: 13, total: 13, failed: 1, paused: ['scheduler'] }), '13 of 13 routines on · 1 failed on their last run · daily routines are paused');
});

test('the pause card has the four app switches; On means running', () => {
  const r = build({ ops: ops({ paidGeneration: true }) });
  assert.deepEqual(r.pauses.map((p) => [p.component, p.on]), [['worker', true], ['scheduler', true], ['paidGeneration', false], ['publishing', true]]);
});

// ---------- keyboard ----------
test('J and K move between routines, and only when single keys are on, nothing is typed and no dialog is open', () => {
  const base = { singleKeys: true, typing: false, dialogOpen: false };
  const key = (k, over = {}, mods = {}) => M.automationsKey({ key: k, ctrlKey: false, metaKey: false, altKey: false, ...mods }, { ...base, ...over });
  assert.deepEqual(key('j'), { type: 'next' });
  assert.deepEqual(key('k'), { type: 'previous' });
  assert.equal(key('j', { singleKeys: false }), null);
  assert.equal(key('j', { typing: true }), null);
  assert.equal(key('j', { dialogOpen: true }), null);
  assert.equal(key('j', {}, { ctrlKey: true }), null);
  assert.equal(key('x'), null);
});

test('stepRow moves one row and stops at the ends; with nothing selected it starts at the first', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(M.stepRow(ids, 'a', 1), 'b');
  assert.equal(M.stepRow(ids, 'c', 1), 'c');
  assert.equal(M.stepRow(ids, 'a', -1), 'a');
  assert.equal(M.stepRow(ids, null, 1), 'a');
  assert.equal(M.stepRow([], 'a', 1), null);
});

test('the result is frozen', () => {
  const r = build();
  assert.ok(Object.isFrozen(r) && Object.isFrozen(r.routines) && Object.isFrozen(r.routines[0]) && Object.isFrozen(r.routines[0].control));
});

// ---------- strings ----------
test('every word of the page is in strings/en.js block `automations`', () => {
  const T = STRINGS.automations;
  for (const key of ['title', 'strip', 'loadFailed', 'retry', 'summary', 'columns', 'result', 'control', 'run', 'banner', 'pauses', 'stop', 'foot', 'toasts', 'routine']) assert.ok(T[key], `automations.${key}`);
  for (const id of M.ROUTINE_IDS) assert.ok(T.routine[id]?.name && T.routine[id]?.what, `automations.routine.${id}`);
  assert.equal(STRINGS.titles.automations, 'Automations');
});

// ---------- the data calls ----------
const ask = (key, fetcher) => fetcher();
const snapshotOf = (videos) => ({ snapshot: { videos } });
const appDataWith = (videos = []) => ({ load: async () => {}, store: { get: () => snapshotOf(videos) } });

test('loadAutomations reads the settings (with the pauses) and the recent jobs, and the videos from the shared snapshot', async () => {
  const calls = [];
  const out = await api.loadAutomations({
    appData: appDataWith([toVideo({ id: 'v', title: 'V', state: 'approved' })]), ask,
    api: async (m, p) => { calls.push(`${m} ${p}`); return p === '/api/settings' ? { settings: settings(), ops: ops({ worker: true }), defaults: { production: { autoDraftDaysAhead: 2 } } } : [job('ops.backup')]; },
  });
  assert.deepEqual(calls.sort(), ['GET /api/jobs', 'GET /api/settings']);
  assert.equal(out.settings.publishing.timezone, TZ);
  assert.equal(out.ops.paused.worker, true);
  assert.equal(out.jobs.length, 1);
  assert.equal(out.videos.length, 1);
  assert.equal(out.defaults.production.autoDraftDaysAhead, 2);
  assert.equal(out.jobsFailed, false);
});

test('a failing job list shows the routines without last runs; a failing settings read blanks the page; a route change is passed on', async () => {
  const flaky = async (m, p) => { if (p === '/api/jobs') throw new Error('jobs down'); return { settings: settings(), ops: ops(), defaults: {} }; };
  const out = await api.loadAutomations({ appData: appDataWith(), ask, api: flaky });
  assert.deepEqual(out.jobs, []);
  assert.equal(out.jobsFailed, true);
  await assert.rejects(() => api.loadAutomations({ appData: appDataWith(), ask, api: async () => { throw new Error('settings down'); } }), /settings down/);
  const abort = Object.assign(new Error('x'), { name: 'AbortError' });
  await assert.rejects(() => api.loadAutomations({ appData: appDataWith(), ask, api: async () => { throw abort; } }), (e) => e.name === 'AbortError');
});

test('the calls use the v1 endpoints: settings patch, pause, emergency stop, run a job', async () => {
  const calls = [];
  const send = async (m, p, b) => { calls.push([m, p, b]); return {}; };
  await api.applyToggle(send, { kind: 'settings', patch: { community: { fetchComments: false } } });
  await api.applyToggle(send, { kind: 'pause', component: 'publishing', paused: true });
  await api.setStop(send, true);
  await api.setStop(send, false);
  await api.runNow(send, 'ops.backup');
  await api.resume(send, 'worker');
  assert.deepEqual(calls, [
    ['PUT', '/api/settings', { community: { fetchComments: false } }],
    ['POST', '/api/ops/pause', { component: 'publishing', paused: true }],
    ['POST', '/api/ops/emergency-stop', { on: true }],
    ['POST', '/api/ops/emergency-stop', { on: false }],
    ['POST', '/api/jobs/run/ops.backup', undefined],
    ['POST', '/api/ops/pause', { component: 'worker', paused: false }],
  ]);
  await assert.rejects(() => api.applyToggle(send, null), TypeError);
});

// ---------- wave 4: groups (a phone folds the 13 routines into 4) ----------
test('the routines come in 4 groups in this order; each group lists its routines and counts what needs a look', () => {
  const r = build({ jobs: [job('research.run', { status: 'failed', last_error: 'x' })], settings: settings({ export: { weeklyBundle: false, weeklyBundleDay: 'Sun', weeklyBundleTime: '22:00' } }) });
  assert.deepEqual(r.groups.map((g) => [g.id, g.ids]), [
    ['ideas', ['research', 'scripts', 'imageposts', 'brief']],
    ['community', ['comments', 'dm']],
    ['numbers', ['numbers', 'experiments', 'report', 'bundle']],
    ['keeping', ['accounts', 'backup', 'publish']],
  ]);
  assert.deepEqual(r.groups.map((g) => g.summary), [{ total: 4, failed: 1, off: 0 }, { total: 2, failed: 0, off: 0 }, { total: 4, failed: 0, off: 1 }, { total: 3, failed: 0, off: 0 }]);
  assert.deepEqual(r.groups.flatMap((g) => g.ids).sort(), [...M.ROUTINE_IDS].sort(), 'every routine is in exactly one group');
});

test('a group says how many routines it holds, how many failed on their last run and how many are off', () => {
  assert.equal(M.groupText({ total: 4, failed: 0, off: 0 }), '4 routines');
  assert.equal(M.groupText({ total: 4, failed: 1, off: 0 }), '4 routines · 1 failed');
  assert.equal(M.groupText({ total: 4, failed: 2, off: 1 }), '4 routines · 2 failed · 1 off');
  assert.equal(M.groupText({ total: 1, failed: 0, off: 1 }), '1 routine · 1 off');
});

test('a routine that is off does not count as failed in its group', () => {
  const r = build({ jobs: [job('community.fetch', { status: 'failed', last_error: 'y' })], settings: settings({ community: { fetchComments: false, keywordDm: { enabled: true, pollMinutes: 5 } } }) });
  assert.deepEqual(r.groups[1].summary, { total: 2, failed: 0, off: 1 });
});

test('group names are in strings/en.js', () => {
  for (const id of ['ideas', 'community', 'numbers', 'keeping']) assert.ok(STRINGS.automations.groups[id], `automations.groups.${id}`);
  assert.ok(STRINGS.automations.group.count.one && STRINGS.automations.group.count.other && STRINGS.automations.group.failed && STRINGS.automations.group.off);
});

test('timeHref: research, backup, report, bundle rows have a Change-time deep link; others have none', () => {
  const r = build({});
  const withTime = ['research', 'backup', 'report', 'bundle'];
  for (const id of withTime) {
    const row = r.routines.find((x) => x.id === id);
    assert.ok(row?.timeHref, `${id} must have a timeHref`);
    assert.match(row.timeHref, /^#\/settings\//, `${id}.timeHref must be a deep link`);
    assert.match(row.timeHref, /field=/, `${id}.timeHref must include a field param`);
  }
  const noTime = r.routines.filter((x) => !withTime.includes(x.id));
  for (const row of noTime) {
    assert.ok(!row.timeHref, `${row.id} should not have a timeHref`);
  }
});
