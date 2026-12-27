// Settings > Backups and repairs, "What the app is doing": what did not finish first, then what runs, then what waits, each with its video, since when and one
// way on; what is over is one folded line. The page keeps itself up to date by reading only, and never while a question is open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boardLine, boardOf, lastRun, sinceOf, triesLine } from '../public/v5/features/settings/ops.board.model.js';
import { readJobs } from '../public/v5/features/settings/ops.read.model.js';
import { agoText, hourText, sinceText } from '../public/v5/features/settings/ops.text.model.js';
import { regionViews } from '../public/v5/features/settings/ops.view.js';
import { createOperationsController } from '../public/v5/features/settings/ops.ctl.js';
import { mountOperations } from '../public/v5/features/settings/ops.page.js';
import { operations as S } from '../public/v5/strings/en.operations.js';
import { standIn, freshState, refusal } from './v5-ops-fixtures.mjs';

const NOW = Date.parse('2026-12-22T18:00:00.000Z');
const at = (hoursAgo) => new Date(NOW - hoursAgo * 3_600_000).toISOString();
const job = (id, type, status, hoursAgo, more = {}) => ({ id, type, status, attempts: 1, max_attempts: 3, run_after: at(hoursAgo), created_at: at(hoursAgo), started_at: at(hoursAgo), updated_at: at(hoursAgo), last_error: null, result: null, about: null, ...more });
const VIDEO = { contentId: 'cnt_a', title: 'Three free AI tools' };
const boardFrom = (...jobs) => boardOf(readJobs(jobs).rows, NOW);
const ids = (rows) => rows.map((r) => r.id);

test('every job stands in one place: what needs him, what runs, what waits, what is over; newest first', () => {
  const b = boardFrom(
    job('w1', 'content.render', 'queued', 3), job('w2', 'content.render', 'paused', 1), job('r1', 'voice.poll', 'running', 5), job('r2', 'content.render', 'running', 2),
    job('f1', 'content.storyboard', 'failed', 20), job('f2', 'research.run', 'failed', 4), job('d1', 'ops.backup', 'succeeded', 9), job('d2', 'research.run', 'cancelled', 8),
  );
  assert.deepEqual([ids(b.failed), ids(b.running), ids(b.waiting), ids(b.done)], [['f2', 'f1'], ['r2', 'r1'], ['w2', 'w1'], ['d2', 'd1']]);
  assert.equal(boardLine(b), '2 pieces of work did not finish. 2 run now. 2 wait.');
  assert.equal(boardLine(boardFrom(job('f', 'research.run', 'failed', 1), job('r', 'content.render', 'running', 1))), '1 piece of work did not finish. 1 runs now.');
  assert.equal(boardLine(boardFrom(job('d', 'research.run', 'succeeded', 1))), 'Nothing is running and nothing waits.');
});

test('a failure asks for a decision only while it is one: not when it is old, when a later try took its place, or when nothing can be done', () => {
  const again = boardFrom(job('new', 'content.render', 'running', 1, { about: VIDEO }), job('old', 'content.render', 'failed', 2, { about: VIDEO }));
  assert.deepEqual([ids(again.failed), ids(again.done)], [[], ['old']]);
  const other = boardFrom(job('new', 'content.render', 'succeeded', 1, { about: { contentId: 'cnt_b', title: 'B' } }), job('old', 'content.render', 'failed', 2, { about: VIDEO }));
  assert.deepEqual(ids(other.failed), ['old'], 'another video made since changes nothing for this one');
  assert.deepEqual(ids(boardFrom(job('x', 'research.run', 'failed', 24 * 8)).failed), []);
  assert.deepEqual(ids(boardFrom(job('x', 'veo.poll', 'failed', 1)).failed), [], 'no way on from here, and no video to open');
  assert.deepEqual(ids(boardFrom(job('x', 'veo.poll', 'failed', 1, { about: VIDEO })).failed), ['x'], 'its video can be opened');
  assert.equal(boardFrom(...Array.from({ length: 9 }, (_, i) => job(`f${i}`, 'content.render', 'failed', i + 1, { about: { contentId: `c${i}`, title: 'T' } }))).failed.length, 5);
});

test('since when, in his words: a time of today has no day', () => {
  const ctx = { now: NOW, timeZone: 'UTC' };
  const since = (...args) => sinceOf(readJobs([job(...args)]).rows[0], ctx);
  assert.equal(since('a', 'content.render', 'running', 2), 'Running since 4:00 pm');
  assert.equal(since('a', 'content.render', 'queued', 1), 'Waits since 5:00 pm');
  assert.equal(since('a', 'content.render', 'queued', 1, { run_after: at(-1) }), 'Starts at 7:00 pm');
  assert.equal(since('a', 'content.render', 'failed', 30), 'Did not finish, 21 Dec, 12:00 pm');
  assert.equal(since('a', 'content.render', 'odd', 1), 'Last changed 5:00 pm');
  assert.equal(triesLine(readJobs([job('a', 'x', 'failed', 1, { attempts: 3 })]).rows[0]), 'Tried 3 of 3 times.');
  assert.equal(triesLine(readJobs([job('a', 'x', 'running', 1)]).rows[0]), '');
  assert.equal(sinceText('not a date', 'UTC', NOW), '');
  assert.equal(hourText('19:00'), '7:00 pm');
  assert.deepEqual([0, 59_000, 120_000, 3 * 3_600_000].map((ms) => agoText(ms, S.updated)), ['just now', 'just now', '2 min ago', '3 h ago']);
});

test('when a timed job ran last comes from the list of jobs; not known is not said', () => {
  const rows = readJobs([job('a', 'research.run', 'succeeded', 1), job('b', 'research.run', 'failed', 30), job('c', 'report.weekly', 'queued', 1)]).rows;
  assert.equal(lastRun('research.run', rows, 'UTC'), 'Last done 22 Dec, 5:00 pm.');
  assert.equal(lastRun('report.weekly', rows, 'UTC'), 'It waits to start.');
  assert.equal(lastRun('ops.prune', rows, 'UTC'), 'Not done lately.');
  assert.equal(lastRun('ops.prune', undefined, 'UTC'), '');
});

const open = async (jobs, rules = {}) => {
  const app = standIn({ state: freshState({ jobs }), rules });
  let clock = NOW;
  const ctl = createOperationsController({ request: app.request, timeZone: 'UTC', now: () => clock });
  await ctl.show();
  const regions = (picks = {}, phone = false) => Object.fromEntries(regionViews(ctl.state(), { phone, timeZone: 'UTC', now: clock, picks: { open: [], ...picks } }));
  return { app, ctl, regions, later: (ms) => { clock += ms; } };
};

test('a row has the plain name, the video it is for, since when, and one way on; only the first failure has the black button', async () => {
  const { regions } = await open([job('f1', 'content.storyboard', 'failed', 1, { about: { contentId: 'cnt_b', title: 'Second' }, last_error: 'Model busy' }), job('f2', 'research.run', 'failed', 2), job('r1', 'content.render', 'running', 2, { about: VIDEO }), job('d1', 'ops.backup', 'succeeded', 9)]);
  const m = regions();
  assert.match(m.top, /2\spieces of work did not finish\./);
  assert.match(m.top, /Updated just now/);
  assert.match(m.jobs, /Make the video<\/p><p class="ops-about"><a href="#\/post\/cnt_a">Three free AI tools<\/a><\/p><p class="ops-line">Running since 4:00 pm/);
  assert.equal(Object.values(m).join('').match(/class="btn[^"]* k"/g).length, 1, 'one black button on the page: the first thing that needs him');
  assert.match(m.jobs, /ops-act"><a class="btn sm k" href="#\/post\/cnt_b">Open its video<\/a>/, 'work that costs AI is not run again from here: its video is where it goes on');
  assert.match(m.jobs, /data-kind="job-retry" data-key="f2"[^>]*>Run it again<[\s\S]*data-kind="job-cancel" data-key="f2"[^>]*>Leave it</);
  assert.match(m.jobs, /aria-expanded="false" aria-controls="ops-b-jobs">Finished work \(1\)<\/button><div class="ops-body" id="ops-b-jobs" hidden>/);
  assert.match(regions({ open: ['jobs'] }).jobs, /aria-expanded="true"/);
});

test('nothing goes on: one line says it, and it is not said again', async () => {
  const { regions } = await open([]);
  assert.match(regions().top, /Nothing is running and nothing waits\./);
  assert.equal(regions().jobs, '');
});

test('the question and the log stand under the row they belong to; the program name of a job is only in its log', async () => {
  const { ctl, regions } = await open([job('f1', 'research.run', 'failed', 1), job('w1', 'report.weekly', 'queued', 1)]);
  assert.doesNotMatch(regions().jobs, /research\.run/);
  await ctl.ask('job-cancel', 'w1');
  const rows = regions().jobs.split('<li class="ops-job"');
  assert.deepEqual(rows.map((r) => r.includes('alertdialog')), [false, false, true]);
  ctl.cancelConfirm();
  await ctl.openLog('f1');
  const logged = regions().jobs.split('<li class="ops-job"');
  assert.deepEqual(logged.map((r) => r.includes('id="ops-log-h"')), [false, true, false]);
  assert.match(logged[1], /<code class="ops-code">research\.run<\/code>/);
});

test('a broken connection is named in the first line, with the way to it', async () => {
  const { regions } = await open([], { 'GET /api/ops/health': { answer: { sources: [{ source: 'kaggle', label: 'Kaggle', status: 'red', detail: 'x' }, { source: 'disk', label: 'Disk', status: 'green', detail: 'x' }] } } });
  assert.match(regions().top, />Kaggle has a problem\.<\/p><button[^>]*data-ops="see" data-part="health"/);
  assert.match(regions().health, /id="ops-line-health" role="status">Kaggle has a problem\.</);
});

test('while work goes on the page looks again by itself: it only reads, says nothing about it, and a look that fails leaves what stands', async () => {
  const rules = {};
  const { app, ctl, regions, later } = await open([job('r1', 'content.render', 'running', 1)], rules);
  assert.equal(ctl.going(), true);
  const words = [];
  ctl.subscribe((s) => words.push(s.src.jobs.reading));
  app.calls.length = 0;
  later(180_000);
  rules['GET /api/jobs'] = { throw: refusal('boom', 500) };
  await ctl.quiet();
  assert.match(regions().top, /1\sruns now\.[\s\S]*Updated 3 min ago/, 'the old state stays and its age is said');
  delete rules['GET /api/jobs'];
  app.state.jobs[0].status = 'succeeded';
  await ctl.quiet();
  assert.match(regions().top, /Nothing is running[\s\S]*Updated just now/);
  assert.ok(app.calls.every(([method, path]) => method === 'GET' && path === '/api/jobs'));
  assert.ok(!words.includes(true), 'no flicker of "Reading"');
  assert.equal(ctl.going(), false);
});

test('a backup he started is followed to its end, and its list is then read again; an open question is left alone', async () => {
  const { app, ctl, regions } = await open([]);
  ctl.ask('backup-now');
  await ctl.quiet();
  assert.ok(ctl.state().confirm, 'the question stands');
  await ctl.confirmYes();
  assert.match(regions().backups, /The new backup is waiting\./);
  Object.assign(app.state.jobs[0], { status: 'succeeded', result: { size: 12_000_000 } });
  app.calls.length = 0;
  await ctl.quiet();
  assert.match(regions().backups, /Backup written \(12\.0 MB\)\./);
  assert.ok(app.calls.some(([, path]) => path === '/api/ops'));
});

test('the page looks only while it is in front of him, reads everything when he comes back to an old one, and stops with the screen', async () => {
  const app = standIn({ state: freshState({ jobs: [job('r1', 'content.render', 'running', 1)] }) });
  let clock = NOW;
  let tick = null;
  let back = null;
  let stopped = 0;
  const slot = { innerHTML: '', contains: () => false, querySelectorAll: () => [], querySelector: () => null };
  const doc = { activeElement: null, visibilityState: 'visible', addEventListener: (_type, fn) => { back = fn; }, removeEventListener: () => { back = null; } };
  const page = mountOperations({ view: { querySelector: () => slot }, doc, request: app.request, listen: () => {}, isAlive: () => true, phone: () => false, onPhone: () => {}, timeZone: 'UTC', now: () => clock, every: (fn) => { tick = fn; return () => { stopped += 1; }; } });
  const settle = () => new Promise((done) => { setTimeout(done, 20); });
  const seen = async (act) => { app.calls.length = 0; act(); await settle(); return app.calls.length; };
  assert.equal(await seen(tick), 0, 'not before the section is open');
  await seen(() => page.show());
  assert.equal(await seen(tick), 1, 'one read of the list');
  doc.visibilityState = 'hidden';
  assert.equal(await seen(tick), 0);
  doc.visibilityState = 'visible';
  assert.equal(await seen(back), 0, 'a fresh page is left as it is');
  clock += 120_000;
  assert.ok(await seen(back) > 5, 'an old one is read again');
  page.wipe();
  assert.equal(await seen(tick), 0, 'another section is open');
  page.destroy();
  assert.deepEqual([stopped, back], [1, null]);
});
