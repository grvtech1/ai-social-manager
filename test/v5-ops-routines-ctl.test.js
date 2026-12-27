// App v5 (UI3 E1): the two routine cards on Operations, with a made-up app (test/v5-ops-fixtures.mjs). What this proves: opening only reads; the question
// with its numbers comes before anything is sent, and a yes sends one request; what the card says afterwards is what the job said (the titles, or the
// reason), also when the job takes longer than the page looks; the lines of a links file stand on the page before the one press that sends them, and the
// lines the app did not take stand there afterwards; nothing he posted becomes a link; a phone starts nothing and does not see the folder's place.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOperationsController } from '../public/v5/features/settings/ops.ctl.js';
import { regionViews } from '../public/v5/features/settings/ops.view.js';
import { controlView } from '../public/v5/features/settings/settings.view.js';
import { INDEX } from '../public/v5/features/settings/find.index.js';
import { resolveTarget } from '../public/v5/features/settings/settings.model.js';
import { opsRoutines as R } from '../public/v5/strings/en.ops-routines.js';
import { standIn, freshState, HOSTILE } from './v5-ops-fixtures.mjs';

const NEW_JOB = 'GET /api/jobs/job_new4';
const job = (status, result = null) => ({ job: { id: 'job_new4', type: 'planning.autodraft', status, attempts: 1, max_attempts: 1, last_error: null, result }, events: [] });
/** Answers one after the other; the last one stays. */
const inTurn = (...answers) => { let n = 0; return { answer: () => answers[Math.min(n++, answers.length - 1)] }; };
/** The same for the job he started; the list of jobs then says the same phase. */
const jobTurns = (...answers) => {
  const turns = inTurn(...answers);
  return { answer: (_body, s) => { const got = turns.answer(); s.jobs = s.jobs.map((j) => (j.id === got.job.id ? { ...j, status: got.job.status } : j)); return got; } };
};

async function open({ rules = {}, state = {}, phone = false } = {}) {
  const app = standIn({ rules, state: freshState(state) });
  const waits = [];
  const ctl = createOperationsController({ request: app.request, phone: () => phone, timeZone: 'UTC', wait: async (ms) => { waits.push(ms); } });
  await ctl.show();
  const reads = app.calls.map(([m, p]) => `${m} ${p.replace(/from=.*/, 'days')}`);
  app.calls.length = 0;
  const card = (part, picks = {}) => Object.fromEntries(regionViews(ctl.state(), { phone, timeZone: 'UTC', picks: { vault: null, cloud: null, riso: null, links: null, ...picks } }))[part];
  const sent = () => app.calls.filter(([method]) => method !== 'GET');
  return { app, ctl, waits, reads, card, sent };
}

test('opening reads the plan, the waiting scripts, the videos with his OK and the folders, and sends nothing', async () => {
  const { reads, card, sent } = await open();
  for (const read of ['GET /api/calendar?days', 'GET /api/content?state=scripted', 'GET /api/content?state=approved', 'GET /api/bundles']) assert.ok(reads.includes(read), read);
  assert.ok(reads.every((r) => r.startsWith('GET ')));
  assert.match(card('scripts'), /have 2 topics without a video/);
  assert.match(card('scripts'), /Made-up topic A/);
  assert.match(card('scripts'), /class="btn"[^>]*data-kind="scripts-write"[^>]*>Write them now</);
  assert.match(card('week'), /1 video has your OK\./);
  assert.match(card('week'), /class="btn"[^>]*data-kind="week-make"[^>]*>Make the folder</);
  assert.match(card('week'), /every Sunday at 7:00 pm/);
  assert.deepEqual(sent(), []);
});

test('the scripts: the number comes first in the question, a yes is one request, and the card then says the titles', async () => {
  const { ctl, card, sent, waits } = await open({ rules: { [NEW_JOB]: jobTurns(job('queued'), job('running'), job('succeeded', { started: ['Made-up topic A'], skipped: 1, waiting: 2, limit: 3 })) } });
  await ctl.ask('scripts-write');
  assert.match(ctl.state().confirm.words.scope, /^The next 3 days of your plan, today included, have 2 topics without a video\. 1 script is written now: 2 already wait for your recording, and you allow 3\.$/);
  assert.deepEqual(sent(), [], 'the question sends nothing');
  await Promise.all([ctl.confirmYes(), ctl.confirmYes()]);
  assert.deepEqual(sent(), [['POST', '/api/jobs/run/planning.autodraft', undefined]]);
  assert.equal(waits.length, 3, 'it looks again until the job has ended, and not longer');
  assert.match(card('scripts'), /Started: “Made-up topic A”\. <a href="#\/videos">Open Videos<\/a>/);
  assert.equal(ctl.state().busy, null);
});

test('a question that stood open is asked again when its numbers changed: nothing is sent for what he did not read', async () => {
  const { ctl, app, sent } = await open();
  await ctl.ask('scripts-write');
  assert.ok(ctl.state().confirm);
  app.state.content = [...app.state.content, { id: 'cnt_s3', state: 'scripted' }]; // meanwhile a third script waits for his recording: none more is allowed
  await ctl.confirmYes();
  assert.deepEqual(sent(), []);
  assert.equal(ctl.state().confirm, null);
  assert.ok(ctl.state().notes.scripts, 'the card says that it changed');
});

test('a job that takes longer is said to be still going, never to be done; reading again shows how it ended', async () => {
  const { ctl, card, waits, app } = await open({ rules: { [NEW_JOB]: jobTurns(...Array.from({ length: 6 }, () => job('running')), job('succeeded', { started: [], skipped: 2, waiting: 3, limit: 3 })) } });
  await ctl.ask('scripts-write');
  await ctl.confirmYes();
  assert.equal(waits.length, 6);
  assert.ok(waits.reduce((a, b) => a + b, 0) <= 15_000, 'some seconds, never for ever');
  assert.ok(card('scripts').includes(R.still));
  assert.ok(!card('scripts').includes('scripts-write'), 'no second start while it runs');
  app.calls.length = 0;
  await ctl.refresh('scripts');
  assert.match(card('scripts'), /3 scripts wait for your recording, and you allow 3\. <a href="#\/record">Record one of them<\/a>/, 'the reason, with what helps');
  assert.ok(app.calls.every(([m]) => m === 'GET'));
});

test('the question has the numbers of now, not those of when the page was opened', async () => {
  const two = [{ id: 'a' }, { id: 'b' }];
  const { ctl, card, sent } = await open({ rules: { 'GET /api/content?state=scripted': inTurn(two, [...two, { id: 'c' }]) } });
  assert.match(card('scripts'), /scripts-write/);
  await ctl.ask('scripts-write');
  assert.equal(ctl.state().confirm, null, 'the app has written one by itself since: no room is left, so nothing is asked');
  assert.match(card('scripts'), /3 scripts wait for your recording, and you allow 3/);
  assert.deepEqual(sent(), []);
});

test('a routine that waits or runs already is not started a second time, whoever started it; Refresh gives the button back when it has ended', async () => {
  for (const [part, kind, type] of [['week', 'week-make', 'export.weekly_bundle'], ['scripts', 'scripts-write', 'planning.autodraft']]) {
    const row = (status) => [{ id: 'job_own1', type, status, attempts: 1, max_attempts: 3, run_after: null, updated_at: '2026-12-27T01:00:00.000Z', last_error: null, result: null }];
    const { ctl, card, sent } = await open({ rules: { 'GET /api/jobs': inTurn(row('running'), row('queued'), row('succeeded')) } });
    assert.ok(card(part).includes(R.still), part);
    assert.ok(!card(part).includes(kind), `${part}: no button while it runs`);
    await ctl.ask(kind);
    assert.equal(ctl.state().confirm, null);
    assert.deepEqual(sent(), []);
    await ctl.refresh(part);
    assert.ok(card(part).includes(kind), `${part}: the button is back`);
    assert.ok(!card(part).includes(R.still));
  }
});

test('when nothing would start there is no button, but the reason and what helps', async () => {
  const off = await open({ state: { saved: { production: { autoDraftDaysAhead: 2, maxWaitingScripts: 0 } } } });
  assert.match(off.card('scripts'), /0 scripts may wait, so writing them from the plan is switched off/);
  assert.doesNotMatch(off.card('scripts'), /scripts-write/);
  const full = await open({ state: { saved: { production: { autoDraftDaysAhead: 2, maxWaitingScripts: 2 } } } });
  assert.doesNotMatch(full.card('scripts'), /scripts-write/);
  assert.match(full.card('scripts'), /2 scripts wait for your recording, and you allow 2\. <a href="#\/record">Record one of them<\/a>/);
  const empty = await open({ state: { plan: [] } });
  assert.match(empty.card('scripts'), /no planned day has a topic without a video[\s\S]*href="#\/calendar"/);
  await empty.ctl.ask('scripts-write');
  assert.equal(empty.ctl.state().confirm, null);
  const none = await open({ state: { content: [] } });
  assert.doesNotMatch(none.card('week'), /week-make/);
  assert.match(none.card('week'), /nothing to put into a folder/);
});

test('the folder: the question says it is a copy and that nothing is posted; afterwards the folder stands there with its place, its videos and what was left out', async () => {
  const made = { period_start: '2026-12-28', period_end: '2027-01-03', created_at: '2026-12-27T01:00:00.000Z', data: { dir: '/made-up/exports/week_2026-12-28', videos: 2, spare: 1, problems: ['Made-up C: The approved content no longer matches what was reviewed'] } };
  const { ctl, card, sent } = await open({ rules: {
    'POST /api/bundles/weekly': { answer: (_b, s) => { s.bundles = [made, ...s.bundles]; return { id: 'job_new4', type: 'export.weekly_bundle', status: 'queued' }; } },
    [NEW_JOB]: jobTurns(job('succeeded', made.data)),
  } });
  await ctl.ask('week-make');
  assert.match(ctl.state().confirm.words.effect, /copies them into one folder on this laptop[\s\S]*Nothing is posted/);
  await ctl.confirmYes();
  assert.deepEqual(sent(), [['POST', '/api/bundles/weekly', undefined]]);
  const m = card('week');
  assert.match(m, /The folder is made, with 2 videos in it\./);
  assert.match(m, /Mon 28 Dec to Sun 3 Jan[\s\S]*2 videos\. 1 has no day in this week\. Made 27 Dec, 1:00 am\./);
  assert.match(m, /Where it is<\/b> <code[^>]*>\/made-up\/exports\/week_2026-12-28<\/code>/);
  assert.match(m, /Left out[\s\S]*Made-up C<\/b>: It changed after your OK\. Look at it and give your OK again\./);
  assert.doesNotMatch(m, /no longer matches/, 'the sentence of the app is not shown as it is');
  assert.match(m, /<summary>1 older folder<\/summary>/);
});

const CSV = 'content_id,title,platform,url\r\ncnt_a,Made-up A,youtube,https://youtu.be/abcdefghijk\r\ncnt_a,Made-up A,instagram,\r\ncnt_b,"Made-up, B",youtube,https://youtu.be/bcdefghijkl\r\n';

test('the links: the lines stand on the page first; the button asks, the yes sends the file once; the lines that were not taken are shown with the reason', async () => {
  const { ctl, card, sent } = await open({ rules: { 'POST /api/bundles/posted-urls': { answer: { recorded: 1, skipped: 1, errors: [{ line: 4, error: 'Only approved content can be recorded as posted' }] } } } });
  const picks = { links: { name: 'posted_urls.csv', text: CSV } };
  assert.match(card('links', picks), /What stands in posted_urls\.csv<\/b> 2 links, 1 line is empty\./);
  assert.match(card('links', picks), /Made-up, B<\/b> <span>YouTube<\/span> <span class="rt-url">https:\/\/youtu\.be\/bcdefghijkl</);
  assert.doesNotMatch(card('links', picks), /href="https/, 'a link he posted is never something to press');
  assert.match(card('links', picks), /data-kind="links-read"[^>]*>Note these 2 links</);
  assert.deepEqual(sent(), []);
  ctl.ask('links-read', CSV);
  ctl.ask('links-read', CSV);
  assert.equal(ctl.state().confirm.words.title, 'Note these 2 links?');
  assert.deepEqual(sent(), [], 'nothing is sent before the yes');
  assert.equal((card('links', picks).match(/class="btn[^"]* k"/g) ?? []).length, 1, 'one black button: the yes');
  ctl.confirmYes();
  ctl.confirmYes();
  while (ctl.state().busy) await new Promise((done) => { setTimeout(done, 0); });
  assert.deepEqual(sent(), [['POST', '/api/bundles/posted-urls', { csv: CSV }]]);
  assert.match(card('links'), /1 link is noted\. 1 line was empty\. 1 line was not taken:/);
  assert.match(card('links'), /Line 4<\/b> Made-up, B, YouTube: This video does not have your OK/);
});

test('a file that is not the list of links says so and offers nothing to send', async () => {
  const { ctl, card, sent } = await open();
  for (const [links, words] of [[{ name: 'x.csv', text: 'a,b\n1,2' }, R.week.links.bad.other], [{ name: 'x.csv', why: 'big' }, R.week.links.bad.big], [{ name: 'x.csv', why: 'unreadable' }, R.week.links.bad.unreadable]]) {
    const m = card('links', { links });
    assert.ok(m.includes(words.replaceAll("'", '&#39;')) || m.includes(words), words);
    assert.doesNotMatch(m, /links-read/);
  }
  assert.match(card('links', { links: { name: 'x.csv', text: 'content_id,platform,url\ncnt_a,youtube,' } }), /No line has a link yet/);
  ctl.ask('links-read', 'a,b\n1,2');
  assert.deepEqual(sent(), []);
});

test('a hostile title, folder or link is only text', async () => {
  const { card } = await open({ state: { plan: [{ topic_id: 't1', content_id: null, status: 'planned', date: '2026-12-28', title: HOSTILE }], bundles: [{ period_start: '2026-12-21', period_end: '2026-12-27', created_at: null, data: { dir: HOSTILE, videos: 1, spare: 0, problems: [HOSTILE] } }] } });
  const m = card('scripts') + card('week') + card('links', { links: { name: HOSTILE, text: `content_id,title,platform,url\nx,<b>t</b>,youtube,${HOSTILE.replaceAll('"', '')}` } });
  assert.doesNotMatch(m, /<img|<b>t</);
  assert.doesNotMatch(m, /\sstyle=/);
});

test('a phone sees the numbers and starts nothing; the place of the folder stays on the laptop', async () => {
  const { ctl, card, sent } = await open({ phone: true });
  const m = card('scripts') + card('week') + card('links');
  assert.match(m, /have 2 topics without a video/);
  assert.doesNotMatch(m, /data-kind=|type="file"|made-up\/exports/);
  for (const kind of ['scripts-write', 'week-make']) await ctl.ask(kind);
  ctl.ask('links-read', CSV);
  await ctl.confirmYes();
  assert.deepEqual(sent(), []);
});

test('the settings that start them by themselves link to the cards, and the search of Settings finds both', () => {
  for (const [path, kind, part] of [['production.autoDraftDaysAhead', 'number', 'scripts'], ['export.weeklyBundle', 'switch', 'week']]) {
    assert.ok(String(controlView({ path, kind }, kind === 'switch' ? true : 2)).includes(`href="#/settings/operations?field=${part}"`), path);
    assert.doesNotMatch(String(controlView({ path, kind }, 2, { readOnly: true })), /operations/, 'a phone cannot start them');
    assert.deepEqual(resolveTarget(['operations'], { field: part }), { group: 'operations', field: part });
    assert.ok(INDEX.some((e) => e.live === 'operations' && e.part === part), part);
  }
  assert.doesNotMatch(String(controlView({ path: 'export.weeklyBundleTime', kind: 'time' }, '19:00')), /operations/);
});
