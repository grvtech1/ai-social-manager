// App v5 (UI3 E1): the two routines he can start by hand, the pure side. What this proves: the numbers of the question are the numbers of the app's own job
// (the real planning.autodraft is run on a throwaway database and starts exactly as many as the question said); each reason for "nothing started" is said as
// itself; the folder's question says when it is made again; the lines of a links file are cut like the app cuts them (its own parser is asked), and the app's
// reasons about a line come back in plain words. No cloud, no AI, no network, no real folder: the job only puts scripts in the list, and nothing runs them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { createHandlers } from '../src/jobs/handlers.js';
import { csvObjects, toCsv } from '../src/core/csv.js';
import { listCalendar } from '../src/planning/calendar.js';
import { listContent } from '../src/content/store.js';
import { importPostedUrls } from '../src/publishing/bundle.js';
import { newId, nowIso } from '../src/core/util.js';
import { planDays, readScripts, readWeek, scriptsBlocked, scriptsNumbers, scriptsOutcome, scriptsPlan, weekOutcome, weekPlan, linksPlan, dayName, rangeOf } from '../public/v5/features/settings/ops.routines.model.js';
import { linksOutcome, readLinks, MAX_CHARS } from '../public/v5/features/settings/ops.links.model.js';
import { opsRoutines as R } from '../public/v5/strings/en.ops-routines.js';

const NOW = new Date('2026-12-27T01:00:00.000Z'); // in the made-up time zone below still 27 December
const settings = (production = {}, more = {}) => ({ production: { autoDraftDaysAhead: 2, maxWaitingScripts: 3, ...production }, publishing: { timezone: 'Asia/Kolkata' }, export: { weeklyBundle: true, weeklyBundleDay: 'Sun', weeklyBundleTime: '19:00' }, ...more });
const slot = (n, over = {}) => ({ id: `slot_${n}`, date: `2026-12-${27 + n}`, topic_id: `topic_${n}`, content_id: null, status: 'planned', title: `Topic ${n}`, ...over });
const read = (slots, waiting, production) => { const s = settings(production); return readScripts({ settings: s, slots, scripted: Array.from({ length: waiting }, (_, i) => ({ id: `v${i}` })), days: planDays(s, NOW) }); };
const IDLE = Object.freeze({ rows: Object.freeze([]) }); // the list of jobs was read, and nothing runs
const done = (result, phase = 'succeeded') => ({ id: 'job_1', phase, result, problem: '' });

test('the days are today and the days ahead that are set, where he posts; a damaged setting is "not known"', () => {
  assert.deepEqual(planDays(settings(), NOW), { from: '2026-12-27', to: '2026-12-29', days: 3 });
  assert.deepEqual(planDays(settings({ autoDraftDaysAhead: 0 }), new Date('2026-12-26T19:00:00Z')), { from: '2026-12-27', to: '2026-12-27', days: 1 }, 'after midnight there, before midnight here');
  for (const odd of [null, {}, settings({ autoDraftDaysAhead: '2' }), { ...settings(), publishing: {} }]) assert.equal(planDays(odd, NOW), null);
  assert.equal(dayName('2026-12-27'), 'Sun 27 Dec');
  assert.equal(dayName('27.12.2026'), '');
  assert.equal(rangeOf('2026-12-28', '2027-01-03'), 'Mon 28 Dec to Sun 3 Jan');
});

test('the question names the number first, then what follows a script and what it uses', () => {
  const s = read([slot(0), slot(1), slot(2, { topic_id: null }), slot(2, { id: 'taken', content_id: 'v9' }), slot(1, { id: 'skipped', status: 'skipped' })], 2);
  assert.equal(s.starts, 1);
  assert.equal(scriptsNumbers(s), 'The next 3 days of your plan, today included, have 2 topics without a video. 1 script is written now: 2 already wait for your recording, and you allow 3.');
  assert.equal(scriptsNumbers(read([slot(0)], 0, { autoDraftDaysAhead: 0 })), 'Today your plan has 1 topic without a video. 1 script is written now: none waits for your recording yet, and you allow 3.');
  const plan = scriptsPlan({ scripts: s, jobs: IDLE, cloud: { cloudOn: true } });
  assert.deepEqual(plan.request, { method: 'POST', path: '/api/jobs/run/planning.autodraft' });
  assert.equal(plan.scope, scriptsNumbers(s));
  for (const words of [/needs your recording waits for you/, /waits for your OK on its plan/, /Kaggle GPU minutes/, /AI service/, /Nothing is posted/]) assert.match(plan.effect, words);
  assert.match(scriptsPlan({ scripts: s, jobs: IDLE, cloud: { cloudOn: false } }).effect, /made on this laptop/);
  assert.match(scriptsPlan({ scripts: s, jobs: IDLE, cloud: null }).effect, /in the cloud with Kaggle GPU minutes or on this laptop/, 'when the app did not say, both are named');
  assert.equal(scriptsPlan({ scripts: read([slot(0)], 3), jobs: IDLE }), null, 'no question when nothing would start');
  assert.equal(scriptsPlan({}), null);
  assert.equal(scriptsPlan({ scripts: s, jobs: null, cloud: null }), null, 'the list of jobs could not be read: it may run already, so nothing is started');
});

test('"nothing started" has three reasons, before the press and after it, in the order the job looks', () => {
  const why = (s) => scriptsBlocked(s)?.why ?? null;
  assert.equal(why(read([slot(0)], 0, { maxWaitingScripts: 0 })), 'off');
  assert.equal(why(read([slot(0)], 3)), 'enough');
  assert.equal(why(read([], 1)), 'none');
  assert.equal(why(read([slot(0)], 1)), null);
  const topics = read([slot(0)], 1);
  assert.equal(scriptsOutcome(done({ started: [], skipped: 2, waiting: 1, limit: 0 }), topics).why, 'off');
  assert.match(scriptsOutcome(done({ started: [], skipped: 2, waiting: 3, limit: 3 }), topics).text, /3 scripts wait for your recording, and you allow 3/);
  assert.equal(scriptsOutcome(done({ started: [], skipped: 0, waiting: 0, limit: 3 }), read([], 0)).why, 'none');
  assert.equal(scriptsOutcome(done({ started: [], skipped: 0, waiting: 0, limit: 3 }), topics).text, R.scripts.said.none, 'there was a topic and room, so the start itself failed');
  assert.deepEqual(scriptsOutcome(done({ started: ['A "small" fix'], skipped: 1, waiting: 2, limit: 3 }), topics), { tone: 'ok', text: 'Started: “A "small" fix”.', why: 'started' });
});

test('a job that has not ended, failed or gives no usable answer is never said to be done', () => {
  assert.equal(scriptsOutcome(null), null);
  assert.equal(scriptsOutcome(done(null, 'queued')).text, R.notYet);
  assert.equal(scriptsOutcome(done(null, 'running')).text, R.still);
  assert.equal(scriptsOutcome({ ...done(null, 'failed'), problem: 'No internet.' }).text, 'The scripts could not be started. No internet.');
  for (const odd of [null, {}, { started: 'x', waiting: 1, limit: 1 }, { started: [], waiting: null, limit: 3 }]) assert.equal(scriptsOutcome(done(odd)).text, R.unclear);
  assert.equal(weekOutcome(done({})).text, R.unclear);
  assert.equal(weekOutcome(done({ videos: 0 })).text, R.week.said.empty);
  assert.deepEqual(weekOutcome(done({ videos: 2 })), { tone: 'ok', text: 'The folder is made, with 2 videos in it.' });
});

test('the real job starts exactly as many scripts as the question said, and the same titles; nothing runs them here', async () => {
  const db = await freshDb();
  try {
    const live = settingsFor(db, { production: { autoDraftDaysAhead: 2, maxWaitingScripts: 3 } });
    const days = planDays(live);
    const at = nowIso();
    const topic = (n) => { const id = newId('top'); db.run("INSERT INTO topics (id, title, pillar, kind, origin, status, created_at, updated_at) VALUES (?, ?, 'tips', 'evergreen', 'manual', 'candidate', ?, ?)", id, `Made-up topic ${n}`, at, at); return id; };
    const plan = (n, date, topicId) => db.run("INSERT INTO calendar_slots (id, date, slot_index, topic_id, title, pillar, kind, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'tips', 'evergreen', 'planned', ?, ?)", newId('slot'), date, n, topicId, `Made-up topic ${n}`, at, at);
    for (let n = 0; n < 4; n += 1) plan(n, days.from, topic(n));
    plan(4, days.to, null); // a day without a topic is not a script
    db.run("INSERT INTO content_items (id, title, state, created_at, updated_at) VALUES (?, 'Waits', 'scripted', ?, ?)", newId('cnt'), at, at);
    const asked = readScripts({ settings: live, slots: listCalendar(db, days), scripted: listContent(db, { state: 'scripted' }), days });
    assert.deepEqual([asked.topics.length, asked.waiting, asked.starts], [4, 1, 2]);
    const handlers = createHandlers({ db, secrets: null, getSettings: () => live });
    const result = handlers['planning.autodraft']({}, { log() {} });
    assert.equal(result.started.length, asked.starts);
    assert.deepEqual(result.started, asked.topics.slice(0, 2).map((t) => t.title));
    assert.match(scriptsOutcome(done(result), asked).text, /^Started: “Made-up topic 0”, “Made-up topic 1”\./);
  } finally { db.close(); }
});

const bundle = (start, over = {}) => ({ period_start: start, period_end: '2027-01-03', created_at: '2026-12-27T00:30:00.000Z', data: { dir: `/made-up/exports/week_${start}`, videos: 2, spare: 1, problems: ['Made-up title: The approved content no longer matches'], ...over } });
const ok = (id, over = {}) => ({ id, approvalId: `app_${id}`, sample: 0, ...over });

test('the week: the seven days from tomorrow, the videos with his OK, one line for each folder; making it again is said before the press', () => {
  const week = readWeek({ settings: settings(), bundles: [bundle('2026-12-28'), bundle('2026-12-28', { videos: 1 }), bundle('2026-12-21')], approved: [ok('a'), ok('b', { sample: 1 }), ok('c', { approvalId: null }), ok('d')] }, NOW);
  assert.deepEqual([week.start, week.end, week.ready, week.again], ['2026-12-28', '2027-01-03', 2, true]);
  assert.deepEqual(week.folders.map((f) => [f.start, f.videos]), [['2026-12-28', 2], ['2026-12-21', 2]], 'made twice is one folder, as it was made last');
  assert.deepEqual(week.auto, { day: 'every Sunday', time: '19:00' });
  const full = readWeek({ settings: settings(), bundles: [bundle('2026-12-28', { problems: ['Five tools: one for each day: ENOSPC: no space left on device, copyfile \'a\' -> \'b\''] })], approved: [ok('a')] }, NOW).folders[0].problems[0];
  assert.deepEqual(full, { title: 'Five tools: one for each day', why: 'The disk of this laptop was full. Free some space, then make the folder again.' });
  const plan = weekPlan({ week, jobs: IDLE });
  assert.equal(weekPlan({ week, jobs: null }), null, 'a second folder job would empty the list of links again');
  assert.equal(plan.title, 'Make the folder for Mon 28 Dec to Sun 3 Jan?');
  assert.deepEqual(plan.request, { method: 'POST', path: '/api/bundles/weekly' });
  assert.match(plan.effect, /Nothing is posted/);
  assert.match(plan.effect, /made again in the same folder/);
  const fresh = readWeek({ settings: settings(), bundles: [], approved: [ok('a')] }, NOW);
  assert.doesNotMatch(weekPlan({ week: fresh, jobs: IDLE }).effect, /again/);
  assert.equal(weekPlan({ week: readWeek({ settings: settings(), bundles: [], approved: [] }, NOW), jobs: IDLE }), null, 'no video with his OK: no empty folder');
  for (const odd of [{ bundles: 'x' }, { approved: null }, { settings: {} }]) assert.equal(readWeek({ settings: settings(), bundles: [], approved: [], ...odd }, NOW), null);
  assert.equal(readWeek({ settings: settings({}, { export: { weeklyBundle: false } }), bundles: [{ data: {} }, null], approved: [] }, NOW).folders.length, 0, 'a damaged folder is left out');
});

test('the lines of the file he chose are the lines the app reads: quotes, commas, line breaks and an Excel mark at the start', () => {
  const rows = [['content_id', 'title', 'platform', 'url'], ['cnt_1', 'One, with "quotes"\nand a break', 'youtube', 'https://youtu.be/abcdefghijk'], ['cnt_2', 'Two', 'instagram', ''], ['', '', '', ''], ['cnt_3', 'Three', 'facebook', '  https://facebook.com/reel/1 ']];
  for (const text of [toCsv(rows), `\uFEFF${toCsv(rows)}`, toCsv(rows).replaceAll('\r\n', '\n')]) {
    const mine = readLinks(text);
    const apps = csvObjects(text, { maxRows: 500 });
    assert.deepEqual(mine.lines.map((l) => [l.id, l.platform, l.url]), apps.rows.map((r) => [r.content_id, r.platform, r.url]));
    assert.deepEqual([mine.links, mine.empty, mine.lines.at(-1).line], [2, 1, 4]);
  }
  const twice = 'content_id,platform,url,url\ncnt_1,youtube,https://youtu.be/aaaaaaaaaaa,https://youtu.be/bbbbbbbbbbb';
  assert.equal(readLinks(twice).lines[0].url, csvObjects(twice).rows[0].url, 'a name that stands twice: the same one counts as in the app');
  assert.deepEqual(linksPlan(toCsv(rows)).request, { method: 'POST', path: '/api/bundles/posted-urls', body: { csv: toCsv(rows) } });
  const ask = linksPlan(toCsv(rows));
  assert.match(ask.title, /^Note (this link|these \d+ links)\?$/, 'it asks like every other button here');
  assert.match(ask.effect, /only notes that these videos are live/);
  assert.equal(ask.direct, undefined);
  assert.equal(readLinks('').why, 'empty');
  assert.equal(readLinks('Title,Link\nx,y').why, 'other');
  assert.equal(readLinks('x'.repeat(MAX_CHARS + 1)).why, 'big');
  assert.equal(readLinks(toCsv([rows[0], ...Array.from({ length: 500 }, () => rows[1])])).why, 'big', 'more lines than the app takes');
  assert.equal(linksPlan('content_id,platform,url\ncnt_1,youtube,'), null, 'no link, nothing to send');
});

test("the app's own answer about each line comes back in plain words, with the video and the place it was for", async () => {
  const db = await freshDb();
  try {
    const at = nowIso();
    const item = (id) => db.run(`INSERT INTO content_items (id, title, state, target_platforms_json, created_at, updated_at) VALUES (?, 'Made-up', 'scripted', '["youtube","instagram"]', ?, ?)`, id, at, at);
    item('cnt_noyes');
    const text = toCsv([['content_id', 'title', 'platform', 'url'], ['cnt_noyes', 'No yes yet', 'youtube', 'https://youtu.be/abcdefghijk'], ['cnt_noyes', 'No yes yet', 'elsewhere', 'https://example.test/1'], ['cnt_gone', 'Gone', 'youtube', 'https://youtu.be/abcdefghijk'], ['cnt_noyes', 'No yes yet', 'instagram', '']]);
    const outcome = linksOutcome(importPostedUrls(db, text), readLinks(text).lines);
    assert.equal(outcome.text, 'No link was noted. 1 line was empty.');
    assert.equal(outcome.head, '3 lines were not taken:');
    assert.deepEqual(outcome.refused.map((r) => [r.line, r.title, r.platform, r.why]), [
      [2, 'No yes yet', 'YouTube', R.week.links.why.noOk], [3, 'No yes yet', 'elsewhere', R.week.links.why.notMeant], [4, 'Gone', 'YouTube', R.week.links.why.unknown],
    ]);
  } finally { db.close(); }
  for (const said of ['Enter the full post URL', 'Use the https:// link of the post', 'That is not a YouTube URL', 'That is not an Instagram URL', 'Could not find the post ID in that URL', 'Unknown platform']) {
    assert.equal(linksOutcome({ recorded: 0, skipped: 0, errors: [{ line: 2, error: said }] }).refused[0].why, R.week.links.why.notALink, said);
  }
  assert.equal(linksOutcome({ recorded: 0, skipped: 0, errors: [{ line: 2, error: 'A youtube post is already recorded for this item' }] }).refused[0].why, R.week.links.why.already);
  assert.equal(linksOutcome({ recorded: 2, skipped: 1, errors: [] }).text, '2 links are noted. 1 line was empty.');
  for (const odd of [null, {}, { recorded: 1, skipped: 0 }]) assert.equal(linksOutcome(odd), null);
});
