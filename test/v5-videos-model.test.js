// App v5 My videos: which tab a video is under, the honest words of its chip, the search across tabs, Show more and the months of Posted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, buildVideos, makingJobs, snapshot } from '../public/v2/shared/status-model.js';
import { PAGE, TAB_KEYS, videosPage } from '../public/v5/features/videos/videos.model.js';

const item = (id, state, extra = {}) => ({ id, title: `Video ${id}`, state, updated_at: '2026-12-01T10:00:00Z', current_version_id: `v-${id}`, ...extra });
const job = (contentId, status, type = 'content.render') => ({ id: `j-${contentId}-${status}`, type, status, payload: { contentId } });
const post = (contentId, platform, state, extra = {}) => ({ id: `p-${contentId}-${platform}`, content_id: contentId, platform, state, version_id: `v-${contentId}`, ...extra });
const page = (data, opts) => videosPage(buildVideos(data), opts);
const rowsOf = (p) => p.groups.flatMap((g) => g.rows);
const only = (data, tab, opts) => { const rows = rowsOf(page(data, { tab, ...opts })); assert.equal(rows.length, 1, `one video under ${tab}`); return rows[0]; };
const countsOf = (p) => Object.fromEntries(p.tabs.map((t) => [t.key, t.count]));

test('five tabs, in order; every video is under exactly one, a cancelled one under none', () => {
  assert.deepEqual([...TAB_KEYS], ['needs', 'drafts', 'making', 'ready', 'posted']);
  const states = ['idea', 'researched', 'expired', 'scripted', 'rejected', 'rendered', 'review_required', 'approved', 'scheduled', 'uploading', 'published', 'failed', 'cancelled', 'something_new'];
  const p = page({ items: states.map((s) => item(s, s)) });
  assert.deepEqual(p.tabs.map((t) => t.label), ['Needs you', 'Drafts', 'Making', 'Ready', 'Posted']);
  assert.equal(p.total, states.length - 1);
  assert.equal(p.tabs.reduce((n, t) => n + t.count, 0), p.total);
  assert.deepEqual(countsOf(p), { needs: 3, drafts: 6, making: 0, ready: 3, posted: 1 });
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.tabs) && Object.isFrozen(p.groups));
});

test('a video that could not be made needs him and says Stopped; it is never under Making', () => {
  const data = { items: [item('a', 'failed')] };
  const row = only(data, 'needs');
  assert.deepEqual([row.note, row.tone, row.to, row.action], ['Stopped', 'bad', 'review', 'See why']);
  assert.equal(countsOf(page(data)).making, 0);
  const cancelled = { ...data, posts: [post('a', 'youtube', 'cancelled')] };
  assert.equal(only(cancelled, 'needs').note, 'Stopped');
});

test('Making: a running job says its step, in the words of Home; queued is in line, paused is paused', () => {
  const note = (status, opts) => only({ items: [item('a', 'scripted')], jobs: [job('a', status)] }, 'making', opts).note;
  assert.equal(note('running'), 'Making the video');
  assert.equal(note('queued'), 'Waiting in line');
  assert.equal(note('paused'), 'Paused');
  assert.equal(note('queued', { workerPaused: true }), 'Paused', 'all background work is paused');
  assert.equal(note('running', { workerPaused: true }), 'Making the video', 'a job that already runs goes on');
  const both = { items: [item('a', 'scripted')], jobs: [job('a', 'queued'), job('a', 'running', 'voice.generate')] };
  assert.equal(only(both, 'making').note, 'Making the voice');
  const step = (type, state = 'scripted') => only({ items: [item('a', state)], jobs: [job('a', 'running', type)] }, 'making').note;
  assert.deepEqual([step('takes.join'), step('content.qc'), step('takes.transcribe', 'idea'), step('editor.window-preview')], ['Joining your takes', 'Checking the video', 'Writing down what you say', 'Making a quick preview']);
  const other = { items: [item('a', 'scripted')], jobs: [job('a', 'queued'), job('a', 'running', 'content.other')] };
  assert.equal(only(other, 'making').note, 'Waiting in line', 'a running job that makes nothing does not count');
});

test('a failed video that is being made again is under Making, and opens Review where it was started', () => {
  const row = only({ items: [item('a', 'failed')], jobs: [job('a', 'running')] }, 'making');
  assert.deepEqual([row.note, row.to], ['Making the video', 'review']);
});

test('a video rendering in the cloud is being made, though none of its own jobs is active', () => {
  const see = (state, cloudRender, tab, extra) => { const r = only({ items: [item('a', state, { cloudRender })], ...extra }, tab); return [r.note, r.to]; };
  assert.deepEqual(see('scripted', 'running', 'making'), ['Making the video', 'review'], 'the first render');
  assert.deepEqual(see('failed', 'running', 'making'), ['Making the video', 'review'], 'made again');
  assert.deepEqual(see('review_required', 'queued', 'making'), ['Waiting in line', 'review']);
  assert.deepEqual(see('failed', null, 'needs'), ['Stopped', 'review']);
  assert.deepEqual(see('approved', 'running', 'ready'), ['Ready to post', 'post']);
  assert.deepEqual(see('failed', 'nonsense', 'needs'), ['Stopped', 'review'], 'only the two known words');
});

test('a failed video whose script is written again is a draft that says so, not Stopped', () => {
  const see = (status) => { const r = only({ items: [item('a', 'failed')], jobs: [job('a', status, 'content.script')] }, 'drafts'); return [r.note, r.to]; };
  assert.deepEqual(see('running'), ['Writing the script now', 'script']);
  assert.deepEqual(see('queued'), ['Waiting in line', 'script']);
  assert.deepEqual(see('paused'), ['Paused', 'script']);
});

test('an expired idea does not say it waits for a script', () => {
  assert.equal(only({ items: [item('a', 'expired', { current_version_id: null })] }, 'drafts').note, 'Expired');
  const scripted = only({ items: [item('a', 'expired')] }, 'drafts');
  assert.deepEqual([scripted.note, scripted.action], ['Expired', 'Open the script']);
});

test('a script still in line does not say it is being written', () => {
  const note = (status) => only({ items: [item('a', 'idea')], jobs: [job('a', status, 'content.script')] }, 'drafts').note;
  assert.equal(note('running'), 'Writing the script now');
  assert.equal(note('queued'), 'Waiting in line');
  assert.equal(note('paused'), 'Paused');
});

test('a post only he can fix brings its video to Needs you and opens Post; one the app retries does not', () => {
  const live = (state, extra) => ({ items: [item('a', 'published')], posts: [post('a', 'youtube', 'published'), post('a', 'facebook', state, extra)] });
  const failed = only(live('failed'), 'needs');
  assert.deepEqual([failed.note, failed.tone, failed.to, failed.action], ['Facebook not posted', 'bad', 'post', 'Fix the post']);
  assert.equal(only(live('held_for_review'), 'needs').note, 'Facebook is on hold');
  const check = only(live('uploading', { needsManualCheck: true }), 'needs');
  assert.deepEqual([check.note, check.action], ['Check Facebook', 'Check the post']);
  assert.equal(countsOf(page(live('scheduled', { last_error: 'busy' }))).posted, 1);
});

test('the chip and the next action of every other stage', () => {
  const see = (state, tab, extra) => { const r = only({ items: [item('a', state, extra)] }, tab); return [r.note, r.to, r.action]; };
  assert.deepEqual(see('rendered', 'needs'), ['Needs your check', 'review', 'Check it']);
  assert.deepEqual(see('idea', 'drafts'), ['Waiting for a script', 'script', 'Open the idea']);
  assert.deepEqual(see('scripted', 'drafts'), ['Script ready', 'script', 'Open the script']);
  assert.deepEqual(see('scripted', 'drafts', { editable: true }), ['Script ready', 'edit', 'Open the edit']);
  assert.deepEqual(see('rejected', 'drafts'), ['Not approved', 'script', 'Open the script']);
  assert.deepEqual(see('approved', 'ready'), ['Ready to post', 'post', 'Post it']);
  assert.deepEqual(see('scheduled', 'ready'), ['Scheduled', 'post', 'See the plan']);
  assert.deepEqual(see('uploading', 'ready'), ['Posting now', 'post', 'See the post']);
  assert.deepEqual(see('published', 'posted'), ['Posted', 'post', 'See the post']);
});

test('a video being made opens Check, which says how far it is, whatever it is made from', () => {
  const see = (extra) => { const r = only({ items: [item('a', 'scripted', extra)], jobs: [job('a', 'running')] }, 'making'); return [r.to, r.action]; };
  for (const extra of [{}, { editable: true }, { editable: true, fromRecording: true }]) assert.deepEqual(see(extra), ['review', 'See progress']);
});

test('it opens on Needs you when something needs him, else on the first tab with a video; a chosen tab stays, even when it empties', () => {
  const all = { items: [item('a', 'approved'), item('b', 'rendered')] };
  assert.equal(page(all).tab, 'needs');
  assert.equal(page({ items: [item('a', 'approved')] }).tab, 'ready');
  assert.equal(page({ items: [] }).tab, 'needs');
  assert.equal(page(all, { tab: 'ready' }).tab, 'ready');
  assert.equal(page(all, { tab: 'posted' }).tab, 'posted');
  assert.equal(page(all, { tab: 'nope' }).tab, 'needs', 'an unknown tab in the address');
});

test('the search counts matches in every tab and shows a tab that has one', () => {
  const data = { items: [item('a', 'idea', { title: 'Gemini tricks' }), item('b', 'published', { title: 'Free gemini' }), item('c', 'approved', { title: 'Other' })] };
  const p = page(data, { tab: 'ready', search: '  GEMINI ' });
  assert.equal(p.searching, true);
  assert.equal(p.total, 2);
  assert.deepEqual(countsOf(p), { needs: 0, drafts: 1, making: 0, ready: 0, posted: 1 });
  assert.equal(p.tab, 'drafts', 'the chosen tab has no match');
  assert.equal(page(data, { tab: 'posted', search: 'gemini' }).tab, 'posted', 'the chosen tab has one');
  assert.equal(page(data, { tab: 'ready', search: ' ' }).searching, false);
  assert.equal(page(data, { search: 'zzz' }).total, 0);
});

test('24 rows at first, newest first, and how many are left', () => {
  assert.equal(PAGE, 24);
  const data = { items: Array.from({ length: 30 }, (_, i) => item(`n${i}`, 'scripted', { updated_at: new Date(Date.UTC(2026, 10, 1 + i)).toISOString() })) };
  const first = page(data);
  assert.equal(rowsOf(first).length, 24);
  assert.equal(first.hidden, 6);
  assert.equal(rowsOf(first)[0].id, 'n29');
  const more = page(data, { shown: 48 });
  assert.deepEqual([rowsOf(more).length, more.hidden], [30, 0]);
});

// His words, 2 January: a film that came in as a draft was not seen under "Needs you", only by searching. Every failure of the last months stood above it.
const on = (month, day) => ({ updated_at: new Date(Date.UTC(2026, month - 1, day, 10)).toISOString() });
const order = (data, tab = 'needs') => rowsOf(page(data, { tab })).map((r) => r.id);

test('the newest is first in every tab: a film made last night stands above the failures of last month', () => {
  const failures = Array.from({ length: 10 }, (_, i) => item(`bad${i}`, 'failed', on(11, i + 1)));
  const checks = Array.from({ length: 10 }, (_, i) => item(`check${i}`, 'review_required', on(10, i + 1)));
  const items = [...failures, ...checks, item('film', 'review_required', on(12, 20))];
  assert.deepEqual(order({ items }).slice(0, 2), ['film', 'bad9']);
  assert.deepEqual(order({ items: [...items, item('broken', 'failed', on(12, 21))] }).slice(0, 2), ['broken', 'film'], 'a failure that came after it is above it');
  const notWritten = item('red', 'idea', { ...on(11, 1), state_reason: 'Script not written: the AI is busy. Press Try again.' });
  assert.deepEqual(order({ items: [notWritten, item('script', 'scripted', on(12, 1))] }, 'drafts'), ['script', 'red']);
});

test('a post that stopped after its video last changed counts from then, and the row shows that day', () => {
  const planned = (day) => post('planned', 'facebook', 'missed', { updated_at: on(12, day).updated_at });
  const items = [item('planned', 'approved', on(12, 1)), item('film', 'review_required', on(12, 10))];
  assert.deepEqual(order({ items, posts: [planned(20)] }), ['planned', 'film']);
  assert.deepEqual(order({ items, posts: [planned(5)] }), ['film', 'planned']);
  assert.equal(rowsOf(page({ items, posts: [planned(20)] }))[0].date, '20 Dec');
  const both = [post('planned', 'instagram', 'failed', { updated_at: on(12, 2).updated_at }), planned(20)];
  assert.equal(order({ items, posts: both })[0], 'planned', 'the later one of two');
});

test('Posted is grouped by the month it was posted, latest first; the other tabs are one group', () => {
  const posted = (id, at) => [item(id, 'published', { updated_at: '2026-12-20T10:00:00Z' }), post(id, 'youtube', 'published', { published_at: at })];
  const rows = [posted('a', '2026-10-05T10:00:00Z'), posted('b', '2026-12-05T10:00:00Z'), posted('c', '2026-12-15T10:00:00Z')];
  const p = page({ items: rows.map((r) => r[0]), posts: rows.map((r) => r[1]) });
  assert.deepEqual(p.groups.map((g) => [g.label, g.rows.map((r) => r.id)]), [['December 2026', ['c', 'b']], ['October 2026', ['a']]]);
  assert.equal(p.groups[0].rows[0].date, '15 Dec');
  assert.deepEqual(page({ items: [item('d', 'idea')] }).groups.map((g) => g.label), ['']);
  // The posts list is capped: with no post row the day is not known, and the last change is not it.
  const old = page({ items: [item('d', 'published'), rows[0][0]], posts: [rows[0][1]] });
  assert.deepEqual(old.groups.map((g) => [g.label, g.rows[0].date]), [['October 2026', '5 Oct'], ['Earlier', '']]);
});

test('a posted video names its platforms; a scheduled one shows the day it goes out', () => {
  const data = { items: [item('x', 'published')], posts: [post('x', 'instagram', 'published'), post('x', 'youtube', 'published')] };
  assert.deepEqual([...only(data, 'posted').platforms], ['instagram', 'youtube']);
  const plan = { items: [item('y', 'scheduled')], posts: [post('y', 'instagram', 'scheduled', { scheduled_at: '2026-12-26T10:00:00Z' }), post('y', 'youtube', 'scheduled', { scheduled_at: '2026-12-25T10:00:00Z' })] };
  assert.equal(only(plan, 'ready').date, '25 Dec');
  for (const state of ['scheduled_remote', 'pending', 'uploading']) {
    const remote = { items: [item('y', 'scheduled')], posts: [post('y', 'youtube', state, { scheduled_at: '2026-12-27T10:00:00Z' })] };
    assert.equal(only(remote, 'ready').date, '27 Dec', state);
  }
});

test('only a same-origin cover reaches a card', () => {
  assert.equal(only({ items: [item('a', 'approved', { coverUrl: '/files/media/a/cover.png' })] }, 'ready').coverUrl, '/files/media/a/cover.png');
  assert.equal(only({ items: [item('a', 'approved', { coverUrl: 'https://evil.example/x.png' })] }, 'ready').coverUrl, null);
});

test('the shared stages and counts are untouched: a failed video is still "editing" for the other screens', () => {
  const videos = buildVideos({ items: [item('a', 'failed'), item('b', 'scripted')], jobs: [job('b', 'queued')] });
  assert.equal(snapshot({ videos }).counts.editing, 2);
  assert.ok(STAGES.includes('editing'));
  assert.deepEqual(makingJobs(videos[1]).map((j) => j.status), ['queued']);
});

test('a picture plan that waits for his OK is under Needs you and opens the plan; Home offers the same', async () => {
  const data = { items: [item('a', 'scripted', { planWaits: true })] };
  const row = only(data, 'needs');
  assert.deepEqual([row.note, row.tone, row.to, row.action], ['Picture plan waits for your OK', 'warn', 'plan', 'See the plan']);
  const { nextItems } = await import('../public/v5/features/home/next.model.js');
  const [first] = nextItems({ videos: buildVideos(data) });
  assert.deepEqual([first.kind, first.to], ['plan', 'plan']);
  const remade = rowsOf(page({ items: [item('a', 'scripted', { planWaits: true })], jobs: [job('a', 'running', 'content.storyboard')] }, { tab: 'needs' }));
  assert.equal(remade.length, 0, 'while the plan is made again it waits for the app, not for him');
});
